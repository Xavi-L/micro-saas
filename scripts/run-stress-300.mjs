#!/usr/bin/env node
/**
 * PackSKU M5 stress runner: 300 high-resolution JPEGs (>= 3.5 MB each, >= 1.05 GB
 * total) through the real Playwright Chromium build.
 *
 * The runner covers the full memory pressure path from
 * `docs/goal1-demo/05-MILESTONES-AND-ACCEPTANCE.md` (M5 line 93):
 *   1. Ingest 300 files and measure ingest time plus time-to-first-thumbnail.
 *   2. Scroll the virtualized Step 2 grid top-to-bottom while asserting the DOM
 *      card count stays bounded (true virtualization) and the page never crashes.
 *   3. Mark 20 separators and auto-number 20 SKUs.
 *   4. Export `Original` passthrough, then re-export `3:4 Portrait`, unpack the
 *      archive and verify real JPEG SOF0 dimensions.
 *
 * Usage:
 *   npm run build
 *   node scripts/run-stress-300.mjs
 *
 * This script always removes /tmp/packsku-stress-300 and stops the preview server
 * in its `finally` block, even when a crash or assertion fails.
 */

import { execFileSync, spawn } from 'node:child_process';
import { readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

import { chromium } from '@playwright/test';
import { unzipSync } from 'fflate';

const ROOT = process.cwd();
const FIXTURE_DIR = '/tmp/packsku-stress-300';
const PREVIEW_PORT = 4179;
const BASE_URL = `http://127.0.0.1:${PREVIEW_PORT}`;

const TOTAL_PHOTOS = 300;
const MARKER_EVERY = 15;
const EXPECTED_ITEMS = TOTAL_PHOTOS / MARKER_EVERY; // 20
const EXPECTED_EXPORTED = TOTAL_PHOTOS - EXPECTED_ITEMS; // 280
const MAX_DOM_CARDS = 80;

const PHOTO_CARD_SELECTOR = '[role="button"][aria-label*="IMG_"]';

let previewProcess = null;
let browser = null;

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function formatMs(ms) {
  return `${(ms / 1000).toFixed(1)} s`;
}

function formatBytes(bytes) {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(2)} GB`;
  if (bytes >= 1e6) return `${(bytes / 1e6).toFixed(2)} MB`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

/**
 * Reads the real pixel dimensions from the first SOF0 (baseline) segment. Throws
 * when the image is not a JPEG or carries no SOF0 marker.
 */
function readJpegSof0(bytes) {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    throw new Error('Not a JPEG file (missing SOI marker).');
  }

  let offset = 2;
  while (offset + 1 < bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset += 1;
      continue;
    }

    let marker = bytes[offset + 1];
    while (marker === 0xff) {
      offset += 1;
      marker = bytes[offset + 1];
    }

    // Standalone markers without a length field.
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2;
      continue;
    }
    if (marker === 0xd9) break;

    const segmentLength = (bytes[offset + 2] << 8) | bytes[offset + 3];
    if (segmentLength < 2) {
      throw new Error(`Malformed JPEG segment length at offset ${offset}.`);
    }

    if (marker === 0xc0) {
      const height = (bytes[offset + 5] << 8) | bytes[offset + 6];
      const width = (bytes[offset + 7] << 8) | bytes[offset + 8];
      return { marker, width, height };
    }

    offset += 2 + segmentLength;
  }

  throw new Error('JPEG contains no SOF0 segment.');
}

/** Polls the preview server until it answers with a 2xx/3xx response. */
async function waitForPreviewServer(timeoutMs, stderrRef) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    try {
      const response = await fetch(BASE_URL, { redirect: 'manual' });
      if (response.status < 500) return;
    } catch {
      // Server not up yet.
    }
    await sleep(250);
  }
  throw new Error(
    `Preview server did not become ready at ${BASE_URL}.${stderrRef.value ? `\n${stderrRef.value}` : ''}`,
  );
}

/** Generates the 300-file fixture batch and returns sorted absolute paths. */
function generateFixtures() {
  rmSync(FIXTURE_DIR, { recursive: true, force: true });

  execFileSync(
    'node',
    [
      'scripts/generate-fixture.mjs',
      '--out',
      FIXTURE_DIR,
      '--count',
      String(TOTAL_PHOTOS),
      '--width',
      '3072',
      '--height',
      '2304',
      '--min-bytes',
      '3500000',
    ],
    { cwd: ROOT, stdio: 'ignore' },
  );

  const files = readdirSync(FIXTURE_DIR)
    .filter((name) => name.toLowerCase().endsWith('.jpg'))
    .sort()
    .map((name) => join(FIXTURE_DIR, name));

  assert(
    files.length === TOTAL_PHOTOS,
    `Expected ${TOTAL_PHOTOS} fixture files, found ${files.length}.`,
  );

  const totalBytes = files.reduce((sum, file) => sum + statSync(file).size, 0);
  assert(
    totalBytes >= 1_040_000_000,
    `Fixture batch is only ${formatBytes(totalBytes)}; expected at least ~1.05 GB.`,
  );

  return { files, totalBytes };
}

/** Starts `vite preview` and returns its stderr accumulator. */
function startPreviewServer() {
  const stderrRef = { value: '' };
  previewProcess = spawn(
    'npx',
    [
      'vite',
      'preview',
      '--host',
      '127.0.0.1',
      '--port',
      String(PREVIEW_PORT),
      '--strictPort',
    ],
    {
      cwd: ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true,
    },
  );

  previewProcess.stdout?.on('data', () => {});
  previewProcess.stderr?.on('data', (chunk) => {
    stderrRef.value = `${stderrRef.value}${chunk.toString()}`.slice(-4000);
  });

  return stderrRef;
}

/** Marks every 15th photo as a separator through Step 2 keyboard shortcuts. */
async function markSeparators(page, assertHealthy) {
  for (let index = 0; index < EXPECTED_ITEMS; index += 1) {
    const presses = index === 0 ? MARKER_EVERY - 1 : MARKER_EVERY;
    for (let press = 0; press < presses; press += 1) {
      await page.keyboard.press('ArrowRight');
    }
    await page.keyboard.press('m');
    assertHealthy();
  }

  await page
    .getByText(
      `${TOTAL_PHOTOS} photos · ${EXPECTED_ITEMS} items · ${EXPECTED_ITEMS} markers · 0 discarded`,
    )
    .waitFor({ timeout: 120_000 });
}

async function run() {
  const distIndex = join(ROOT, 'dist', 'index.html');
  let hasBuild = false;
  try {
    hasBuild = statSync(distIndex).isFile();
  } catch {
    hasBuild = false;
  }
  assert(hasBuild, 'dist/index.html is missing. Run `npm run build` before the stress test.');

  process.stdout.write('Preparing 300 high-resolution fixtures...\n');
  const fixtureStartedAt = Date.now();
  const { files, totalBytes } = generateFixtures();
  const fixtureMs = Date.now() - fixtureStartedAt;
  process.stdout.write(
    `Fixtures ready: ${files.length} files, ${formatBytes(totalBytes)} in ${formatMs(fixtureMs)}.\n`,
  );

  const stderrRef = startPreviewServer();
  await waitForPreviewServer(60_000, stderrRef);

  browser = await chromium.launch({
    headless: true,
    channel: process.env.PW_CHANNEL || undefined,
  });

  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    acceptDownloads: true,
  });
  const page = await context.newPage();
  page.setDefaultTimeout(600_000);
  page.setDefaultNavigationTimeout(120_000);

  // Any page error or renderer crash fails the run at the next checkpoint.
  let fatalError = null;
  page.on('pageerror', (error) => {
    fatalError = fatalError ?? `pageerror: ${error.message}`;
  });
  page.on('crash', () => {
    fatalError = fatalError ?? 'Page crashed';
  });
  const assertHealthy = () => {
    if (fatalError) throw new Error(fatalError);
  };

  await page.goto(BASE_URL);
  await page.getByText('PackSKU', { exact: true }).waitFor();
  assertHealthy();

  // 1. Ingest time and time-to-first-thumbnail.
  const ingestStartedAt = Date.now();
  await page
    .locator('input[type="file"][accept*=".jpg"]')
    .setInputFiles(files);
  await page.waitForFunction(
    () => {
      const button = Array.from(document.querySelectorAll('button')).find((candidate) =>
        candidate.textContent?.includes('Continue to Split & Mark'),
      );
      return Boolean(button && !button.disabled);
    },
    undefined,
    { timeout: 600_000 },
  );
  const ingestMs = Date.now() - ingestStartedAt;
  assertHealthy();

  await page
    .getByText(`${TOTAL_PHOTOS} photos · 1 items · 0 markers · 0 discarded`)
    .waitFor();

  await page.getByRole('button', { name: 'Continue to Split & Mark →' }).click();
  await page.getByText('Marker Ends Item', { exact: true }).waitFor();

  const thumbnailStartedAt = Date.now();
  await page
    .locator(`${PHOTO_CARD_SELECTOR} img`)
    .first()
    .waitFor({ state: 'visible', timeout: 120_000 });
  const firstThumbnailMs = Date.now() - thumbnailStartedAt;
  assertHealthy();

  // 2. Scroll the virtualized grid and measure the bounded DOM footprint.
  const scrollMetrics = await page.evaluate(() => {
    const main = document.querySelector('main');
    if (!main) return null;
    for (const element of Array.from(main.querySelectorAll('div'))) {
      const style = getComputedStyle(element);
      if (!/(auto|scroll)/.test(style.overflowY)) continue;
      if (element.scrollHeight <= element.clientHeight + 10) continue;
      element.setAttribute('data-stress-scroll', 'true');
      return { scrollHeight: element.scrollHeight, clientHeight: element.clientHeight };
    }
    return null;
  });
  assert(scrollMetrics, 'Could not find the virtualized Step 2 scroll container.');

  const SCROLL_STEP_PX = 600;
  let maxDomCards = 0;
  for (let top = 0; top <= scrollMetrics.scrollHeight; top += SCROLL_STEP_PX) {
    await page.evaluate((value) => {
      const element = document.querySelector('[data-stress-scroll="true"]');
      if (element) element.scrollTop = value;
    }, top);
    await sleep(40);
    assertHealthy();

    const domCards = await page.locator(PHOTO_CARD_SELECTOR).count();
    maxDomCards = Math.max(maxDomCards, domCards);
    assert(
      domCards <= MAX_DOM_CARDS,
      `Virtualized grid rendered ${domCards} photo cards at once (limit ${MAX_DOM_CARDS}).`,
    );
  }

  await page.evaluate(() => {
    const element = document.querySelector('[data-stress-scroll="true"]');
    if (element) element.scrollTop = 0;
  });
  await sleep(100);
  assertHealthy();

  // 3. Mark 20 separators and auto-number 20 SKUs.
  const markingStartedAt = Date.now();
  await markSeparators(page, assertHealthy);
  const markingMs = Date.now() - markingStartedAt;

  await page.getByRole('button', { name: `Review ${EXPECTED_ITEMS} Items →` }).click();
  await page.getByLabel('SKU').waitFor();

  await page.getByRole('button', { name: 'Apply SKU List / Auto-Number' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.waitFor();
  await dialog.getByRole('tab', { name: 'Auto Pattern' }).click();
  await dialog.getByLabel('Prefix').fill('STRESS-');
  await dialog.getByLabel('Start #').fill('1');
  await dialog.getByLabel('Digits').fill('3');
  await dialog.getByLabel('Count').fill(String(EXPECTED_ITEMS));
  await dialog.getByRole('button', { name: `Apply SKUs (${EXPECTED_ITEMS})` }).click();
  await dialog.waitFor({ state: 'detached' });

  await page.getByText('STRESS-001').first().waitFor();
  await page
    .getByText(`STRESS-${String(EXPECTED_ITEMS).padStart(3, '0')}`)
    .first()
    .waitFor();
  assertHealthy();

  // 4. Original (passthrough) export.
  const sidebar = page
    .locator('aside')
    .filter({ hasText: 'Apply SKU List / Auto-Number' });
  await sidebar.getByRole('button', { name: 'Verify & Export →' }).click();

  const exportButtonName = new RegExp(
    `Export ZIP Pack \\(${EXPECTED_ITEMS} SKUs · ${EXPECTED_EXPORTED} Photos\\)`,
  );
  const originalExportButton = page.getByRole('button', { name: exportButtonName });
  await originalExportButton.waitFor();

  const originalStartedAt = Date.now();
  const [originalDownload] = await Promise.all([
    page.waitForEvent('download', { timeout: 1_800_000 }),
    originalExportButton.click(),
  ]);
  const originalMs = Date.now() - originalStartedAt;
  const originalPath = await originalDownload.path();
  assert(originalPath, 'Original export download has no file path.');
  const originalZipBytes = statSync(originalPath).size;
  assertHealthy();

  // 5. Switch to 3:4 Portrait padding and export again.
  await page.getByRole('button', { name: 'Change in Review' }).click();
  await page.getByLabel('Default').selectOption('3:4');
  await page.getByLabel('Apply to').selectOption('all');
  await sidebar.getByRole('button', { name: 'Verify & Export →' }).click();

  const portraitExportButton = page.getByRole('button', { name: exportButtonName });
  await portraitExportButton.waitFor();

  const portraitStartedAt = Date.now();
  const [portraitDownload] = await Promise.all([
    page.waitForEvent('download', { timeout: 1_800_000 }),
    portraitExportButton.click(),
  ]);
  const portraitMs = Date.now() - portraitStartedAt;
  const portraitPath = await portraitDownload.path();
  assert(portraitPath, '3:4 export download has no file path.');
  const portraitZipBytes = statSync(portraitPath).size;
  assertHealthy();

  // 6. Unpack the 3:4 archive and verify structure plus real JPEG pixels.
  const archive = unzipSync(new Uint8Array(readFileSync(portraitPath)));
  const entries = Object.entries(archive).filter(([name]) => !name.endsWith('/'));
  const jpgEntries = entries.filter(([name]) => name.toLowerCase().endsWith('.jpg'));

  assert(
    jpgEntries.length === EXPECTED_EXPORTED,
    `Expected ${EXPECTED_EXPORTED} JPEGs, found ${jpgEntries.length}.`,
  );

  const skuFolders = new Set(jpgEntries.map(([name]) => name.split('/')[1]));
  assert(
    skuFolders.size === EXPECTED_ITEMS,
    `Expected ${EXPECTED_ITEMS} SKU folders, found ${skuFolders.size}.`,
  );

  const expectedSkus = Array.from(
    { length: EXPECTED_ITEMS },
    (_, index) => `STRESS-${String(index + 1).padStart(3, '0')}`,
  ).sort();
  assert(
    [...skuFolders].sort().join(',') === expectedSkus.join(','),
    `SKU folders do not match STRESS-001..STRESS-${String(EXPECTED_ITEMS).padStart(3, '0')}.`,
  );

  const markerNames = Array.from(
    { length: EXPECTED_ITEMS },
    (_, index) =>
      `IMG_${String((index + 1) * MARKER_EVERY).padStart(4, '0')}.JPG`,
  );
  for (const markerName of markerNames) {
    assert(
      !jpgEntries.some(([name]) => name.includes(markerName)),
      `Marker photo ${markerName} leaked into the export.`,
    );
  }

  let dimensionChecks = 0;
  for (const [name, bytes] of jpgEntries) {
    const { marker, width, height } = readJpegSof0(bytes);
    assert(marker === 0xc0, `${name} is not a baseline SOF0 JPEG.`);
    assert(
      width === 1536 && height === 2048,
      `${name} decodes to ${width}x${height}; expected 1536x2048.`,
    );
    dimensionChecks += 1;
  }

  const manifestCount = entries.filter(([name]) => name.endsWith('/manifest.csv')).length;
  const mappingCount = entries.filter(([name]) =>
    name.endsWith('/photo_mapping.csv'),
  ).length;
  assert(manifestCount === 1, `Expected one manifest.csv, found ${manifestCount}.`);
  assert(mappingCount === 1, `Expected one photo_mapping.csv, found ${mappingCount}.`);

  const heap = await page.evaluate(() => {
    const memory = performance.memory;
    if (!memory) return null;
    return {
      usedJSHeapSize: memory.usedJSHeapSize,
      jsHeapSizeLimit: memory.jsHeapSizeLimit,
    };
  });

  const lines = [
    '',
    '=== PackSKU M5 300-Photo Stress Report ===',
    `Fixture batch:        ${files.length} JPEGs, ${formatBytes(totalBytes)} (>= 1.05 GB target)`,
    `Ingest time:          ${formatMs(ingestMs)}`,
    `First thumbnail:      ${formatMs(firstThumbnailMs)}`,
    `Grid scroll:          max ${maxDomCards} photo cards in DOM (limit ${MAX_DOM_CARDS}), no crash`,
    `Marker + SKU entry:   ${EXPECTED_ITEMS} markers, ${EXPECTED_ITEMS} SKUs in ${formatMs(markingMs)}`,
    `Original export:      ${formatMs(originalMs)}, ${formatBytes(originalZipBytes)} passthrough`,
    `3:4 export:           ${formatMs(portraitMs)}, ${formatBytes(portraitZipBytes)}`,
    `3:4 verification:     ${dimensionChecks} JPEGs, ${skuFolders.size} SKU folders, 0 markers, SOF0 1536x2048`,
    `CSV files:            manifest.csv=${manifestCount}, photo_mapping.csv=${mappingCount}`,
    heap
      ? `JS heap (post-export): ${formatBytes(heap.usedJSHeapSize)} used / ${formatBytes(heap.jsHeapSizeLimit)} limit`
      : 'JS heap (post-export): performance.memory not exposed',
    'Result:               PASS',
    '',
  ];
  process.stdout.write(`${lines.join('\n')}\n`);
}

/** Kills the preview process group and removes the fixture directory. */
function cleanup() {
  if (browser) {
    void browser.close().catch(() => {});
  }
  if (previewProcess?.pid) {
    try {
      process.kill(-previewProcess.pid, 'SIGTERM');
    } catch {
      try {
        previewProcess.kill('SIGTERM');
      } catch {
        // Already exited.
      }
    }
  }
  rmSync(FIXTURE_DIR, { recursive: true, force: true });
}

run()
  .catch((error) => {
    process.stderr.write(
      `\nStress run failed: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    if (error instanceof Error && error.stack) {
      process.stderr.write(`${error.stack}\n`);
    }
    process.exitCode = 1;
  })
  .finally(cleanup);
