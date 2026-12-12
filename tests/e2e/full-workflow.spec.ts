import { expect, test } from '@playwright/test';
import { unzipSync } from 'fflate';

import { parseCsv, readDownloadBytes, readJpegDimensions } from './helpers';

const MANIFEST_HEADER = [
  'item_index',
  'sku',
  'sku_folder',
  'photo_count',
  'cover_file',
  'ordered_files',
  'excluded_marker_file',
  'discarded_files',
  'aspect_preset',
  'aspect_scope',
];

const PHOTO_MAPPING_HEADER = [
  'sku',
  'sku_folder',
  'position',
  'is_cover',
  'output_path',
  'original_filename',
  'rotation_deg',
  'aspect_applied',
  'passthrough',
];

/**
 * Full happy-path workflow against the built-in synthetic batch: import 240
 * photos, mark every 12th photo as a separator, enter 20 SKUs, promote/rotate a
 * cover, apply 3:4 padding and audit the downloaded ZIP down to real JPEG pixels.
 */
test('20-SKU / 240-photo sample batch exports a conserved ZIP pack', async ({ page }) => {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  page.on('pageerror', (error) => pageErrors.push(error.message));

  // Step 1: land on the importer and generate the deterministic sample batch.
  await page.goto('/');
  await expect(page.getByText('PackSKU', { exact: true })).toBeVisible();
  await expect(
    page.getByText('100% Local · Photos Never Leave Your Device'),
  ).toBeVisible();

  await page
    .getByRole('button', { name: 'Load Sample Batch (20 SKUs · 240 Photos)' })
    .click();

  // Step 2: the split toolbar appears once all 240 photos have been ingested.
  await expect(page.getByText('Marker Ends Item', { exact: true })).toBeVisible({
    timeout: 90_000,
  });
  await expect(
    page.getByText('240 photos · 1 items · 0 markers · 0 discarded'),
  ).toBeVisible();
  await expect(page.getByText('Sample Demo Data', { exact: true })).toBeVisible();

  // Keyboard focus starts on the first photo in EXIF capture order.
  await expect(page.locator('[aria-current="true"]')).toHaveAttribute(
    'aria-label',
    'IMG_0001.JPG',
  );

  // Mark every 12th photo (IMG_0012.JPG … IMG_0240.JPG) as a separator.
  const markerNames: string[] = [];
  for (let round = 0; round < 20; round += 1) {
    const presses = round === 0 ? 11 : 12;
    for (let press = 0; press < presses; press += 1) {
      await page.keyboard.press('ArrowRight');
    }

    const markerName = `IMG_${String(12 * (round + 1)).padStart(4, '0')}.JPG`;
    markerNames.push(markerName);
    await expect(page.locator('[aria-current="true"]')).toHaveAttribute(
      'aria-label',
      markerName,
    );

    await page.keyboard.press('m');
    const itemCount = Math.min(round + 2, 20);
    await expect(
      page.getByText(`240 photos · ${itemCount} items · ${round + 1} markers · 0 discarded`),
    ).toBeVisible();
  }

  await expect(
    page.getByText('240 photos · 20 items · 20 markers · 0 discarded'),
  ).toBeVisible();

  // Step 3: rapid SKU entry with Enter jumping to the next item.
  await page.getByRole('button', { name: 'Review 20 Items →' }).click();
  const skuInput = page.getByLabel('SKU');
  await expect(skuInput).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Marker Reference' })).toBeVisible();

  for (let index = 1; index <= 20; index += 1) {
    await skuInput.fill(`UK-${100 + index}`);
    if (index < 20) await skuInput.press('Enter');
  }
  await expect(skuInput).toHaveValue('UK-120');

  // Leave the SKU field, then jump back to item #01 (UK-101) in the sidebar.
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /UK-101/ }).click();
  await expect(page.getByRole('heading', { name: 'Item #1 of 20' })).toBeVisible();

  // Escape guarantees the SKU input is not focused before photo shortcuts.
  await page.keyboard.press('Escape');

  // Selecting the item resets the selected photo to the current cover.
  await expect(page.locator('[aria-label="IMG_0001.JPG"]')).toHaveClass(/ring-2/);
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('[aria-label="IMG_0002.JPG"]')).toHaveClass(/ring-2/);

  // Promote the second photo to Cover #01, then rotate it +90°.
  await page.keyboard.press('c');
  await page.keyboard.press('r');

  // Apply the batch 3:4 portrait padding to every active photo.
  const sidebar = page.locator('aside').filter({ hasText: 'Apply SKU List / Auto-Number' });
  await sidebar.getByLabel('Default').selectOption('3:4');
  await sidebar.getByLabel('Apply to').selectOption('all');

  // Step 4: audit conservation and download the pack.
  await page.getByRole('button', { name: 'Verify & Export →' }).click();
  await expect(
    page.getByText('100% Accounted For · 0 Unassigned · 0 Markers in Export'),
  ).toBeVisible();
  await expect(page.getByText('Ready to Export', { exact: true })).toBeVisible();

  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 120_000 }),
    page.getByRole('button', { name: /Export ZIP Pack \(20 SKUs · 220 Photos\)/ }).click(),
  ]);

  const zipBytes = await readDownloadBytes(download);
  const archive = unzipSync(zipBytes);
  const paths = Object.keys(archive);

  // Exactly one packsku_YYYYMMDD_HHmm root, 20 SKU folders and 220 photos.
  const rootFolders = new Set(paths.map((entry) => entry.split('/')[0]));
  expect([...rootFolders]).toHaveLength(1);
  const rootFolder = [...rootFolders][0];
  expect(rootFolder).toMatch(/^packsku_\d{8}_\d{4}$/);

  const jpgPaths = paths.filter((entry) => entry.toLowerCase().endsWith('.jpg'));
  expect(jpgPaths).toHaveLength(220);

  const skuFolders = new Set(jpgPaths.map((entry) => entry.split('/')[1]));
  const expectedSkus = Array.from({ length: 20 }, (_, index) => `UK-${101 + index}`);
  expect([...skuFolders].sort()).toEqual(expectedSkus);

  // Marker photos must never leak into paths or the mapping CSV.
  for (const markerName of markerNames) {
    expect(paths.some((entry) => entry.includes(markerName))).toBe(false);
  }

  // manifest.csv: frozen header plus exactly 20 item rows.
  const decoder = new TextDecoder();
  const manifestText = decoder.decode(archive[`${rootFolder}/manifest.csv`]);
  const manifestRows = parseCsv(manifestText);
  expect(manifestRows[0]).toEqual(MANIFEST_HEADER);
  expect(manifestRows).toHaveLength(21);
  for (const row of manifestRows.slice(1)) {
    expect(row).toHaveLength(MANIFEST_HEADER.length);
    expect(row[MANIFEST_HEADER.indexOf('aspect_preset')]).toBe('3:4');
    expect(row[MANIFEST_HEADER.indexOf('aspect_scope')]).toBe('all');
    expect(row[MANIFEST_HEADER.indexOf('photo_count')]).toBe('11');
  }

  const firstItemRow = manifestRows.find(
    (row) => row[MANIFEST_HEADER.indexOf('item_index')] === '1',
  );
  expect(firstItemRow).toBeDefined();
  if (!firstItemRow) throw new Error('manifest.csv is missing item 1.');
  expect(firstItemRow[MANIFEST_HEADER.indexOf('sku')]).toBe('UK-101');
  expect(firstItemRow[MANIFEST_HEADER.indexOf('sku_folder')]).toBe('UK-101');
  expect(firstItemRow[MANIFEST_HEADER.indexOf('cover_file')]).toBe(
    'UK-101/UK-101_01.jpg',
  );
  expect(firstItemRow[MANIFEST_HEADER.indexOf('excluded_marker_file')]).toBe(
    'IMG_0012.JPG',
  );
  expect(firstItemRow[MANIFEST_HEADER.indexOf('ordered_files')]).toContain(
    'UK-101/UK-101_11.jpg',
  );

  // photo_mapping.csv: frozen header plus exactly one row per exported photo.
  const mappingText = decoder.decode(archive[`${rootFolder}/photo_mapping.csv`]);
  const mappingRows = parseCsv(mappingText);
  expect(mappingRows[0]).toEqual(PHOTO_MAPPING_HEADER);
  expect(mappingRows).toHaveLength(221);
  for (const markerName of markerNames) {
    expect(mappingText).not.toContain(markerName);
  }

  const outputPathIndex = PHOTO_MAPPING_HEADER.indexOf('output_path');
  const coverMappingRow = mappingRows.find(
    (row) => row[outputPathIndex] === 'UK-101/UK-101_01.jpg',
  );
  expect(coverMappingRow).toEqual([
    'UK-101',
    'UK-101',
    '1',
    'true',
    'UK-101/UK-101_01.jpg',
    'IMG_0002.JPG',
    '90',
    '3:4',
    'false',
  ]);

  // Real JPEG pixels: 3:4 ratio, capped at 2048 on the long edge.
  const coverEntry = archive[`${rootFolder}/UK-101/UK-101_01.jpg`];
  const rulerEntry = archive[`${rootFolder}/UK-101/UK-101_04.jpg`];
  const lastEntry = archive[`${rootFolder}/UK-120/UK-120_01.jpg`];
  expect(coverEntry).toBeDefined();
  expect(rulerEntry).toBeDefined();
  expect(lastEntry).toBeDefined();
  if (!coverEntry || !rulerEntry || !lastEntry) {
    throw new Error('Expected SKU photo entries are missing from the ZIP.');
  }

  for (const entry of [coverEntry, rulerEntry, lastEntry]) {
    const { width, height } = readJpegDimensions(entry);
    expect(Math.abs(width / height - 0.75)).toBeLessThan(0.01);
    expect(Math.max(width, height)).toBeLessThanOrEqual(2048);
  }

  // Completion card benchmark copy.
  await expect(
    page.getByText('Sample Demo Data — not a real user benchmark'),
  ).toBeVisible();
  await expect(page.getByText(/Active Session Time:/)).toBeVisible();

  expect(pageErrors, `pageerror(s):\n${pageErrors.join('\n')}`).toEqual([]);
  expect(consoleErrors, `console error(s):\n${consoleErrors.join('\n')}`).toEqual([]);
});
