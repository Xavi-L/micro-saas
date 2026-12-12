import { execFileSync } from 'node:child_process';
import { readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { expect, test, type Page } from '@playwright/test';
import { unzipSync } from 'fflate';

import { readDownloadBytes } from './helpers';

const FIXTURE_DIR = '/tmp/packsku-e2e-fixture';
const FIXTURE_COUNT = 9;

let fixtureFiles: string[] = [];

/** Returns the first `count` fixture paths in deterministic capture order. */
function fixtureBatch(count: number): string[] {
  return fixtureFiles.slice(0, count);
}

/** Uploads real JPEG fixture files through the Step 1 photo picker. */
async function uploadFixture(page: Page, count: number): Promise<void> {
  await page
    .locator('input[type="file"][accept*=".jpg"]')
    .setInputFiles(fixtureBatch(count));
}

/** Advances from Step 1 to Step 2 once ingestion has finished. */
async function continueToSplit(page: Page): Promise<void> {
  const continueButton = page.getByRole('button', {
    name: 'Continue to Split & Mark →',
  });
  await expect(continueButton).toBeEnabled({ timeout: 60_000 });
  await continueButton.click();
  await expect(page.getByText('Marker Ends Item', { exact: true })).toBeVisible();
}

/** Presses ArrowRight `times` times in the virtualized Step 2 grid. */
async function pressRight(page: Page, times: number): Promise<void> {
  for (let i = 0; i < times; i += 1) {
    await page.keyboard.press('ArrowRight');
  }
}

/** The Step 3 left column is the only aside that owns the batch SKU controls. */
function reviewSidebar(page: Page) {
  return page.locator('aside').filter({ hasText: 'Apply SKU List / Auto-Number' });
}

test.describe('validation, recovery and offline execution', () => {
  test.beforeAll(() => {
    rmSync(FIXTURE_DIR, { recursive: true, force: true });
    execFileSync(
      'node',
      [
        'scripts/generate-fixture.mjs',
        '--out',
        FIXTURE_DIR,
        '--count',
        String(FIXTURE_COUNT),
        '--width',
        '640',
        '--height',
        '480',
        '--min-bytes',
        '20000',
      ],
      { cwd: process.cwd(), stdio: 'pipe' },
    );

    fixtureFiles = readdirSync(FIXTURE_DIR)
      .filter((name) => name.toLowerCase().endsWith('.jpg'))
      .sort()
      .map((name) => join(FIXTURE_DIR, name));

    expect(fixtureFiles).toHaveLength(FIXTURE_COUNT);
  });

  test.afterAll(() => {
    rmSync(FIXTURE_DIR, { recursive: true, force: true });
  });

  test('blocking validation catches empty, duplicate and sanitized SKUs', async ({
    page,
  }) => {
    // Step 1-2: import nine photos and mark #3, #6 and #9 as item separators.
    await page.goto('/');
    await uploadFixture(page, 9);
    await continueToSplit(page);

    await pressRight(page, 2);
    await page.keyboard.press('m');
    await pressRight(page, 3);
    await page.keyboard.press('m');
    await pressRight(page, 3);
    await page.keyboard.press('m');

    await expect(
      page.getByText('9 photos · 3 items · 3 markers · 0 discarded'),
    ).toBeVisible();

    // Step 3: UK-101, a case-insensitive duplicate, and one empty item.
    await page.getByRole('button', { name: 'Review 3 Items →' }).click();
    const skuInput = page.getByLabel('SKU');
    await skuInput.fill('UK-101');
    await skuInput.press('Enter');
    await skuInput.fill('uk-101');
    await skuInput.press('Enter');
    await expect(
      page.getByRole('heading', { name: 'Item #3 of 3' }),
    ).toBeVisible();

    // Step 4: export stays blocked and both blocking issue kinds are listed.
    await page.getByRole('button', { name: 'Verify & Export →' }).click();
    await expect(page.getByText('Export Blocked', { exact: true })).toBeVisible();
    await expect(
      page.getByRole('button', { name: /Export ZIP Pack/ }),
    ).toBeDisabled();
    await expect(
      page.getByText('Item #03 [Empty SKU] is missing a SKU.'),
    ).toBeVisible();
    await expect(
      page.getByText(/Duplicate SKUs or folder-name collisions detected/),
    ).toBeVisible();

    // The jump-back fix lands on item #3 with the SKU input focused.
    await page.getByRole('button', { name: 'Fix SKU in Review' }).click();
    await expect(
      page.getByRole('heading', { name: 'Item #3 of 3' }),
    ).toBeVisible();
    await expect(page.getByLabel('SKU')).toBeFocused();

    // A/1 and A-1 sanitize to the same folder name, so the second collision is
    // purely a folder-name conflict.
    await page.getByLabel('SKU').fill('A/1');
    const sidebar = reviewSidebar(page);
    await sidebar.getByRole('button', { name: /#02/ }).click();
    await page.getByLabel('SKU').fill('A-1');

    await sidebar.getByRole('button', { name: 'Verify & Export →' }).click();
    await expect(
      page.getByRole('button', { name: /Export ZIP Pack/ }),
    ).toBeDisabled();

    // Repair both colliding SKUs, then the pack becomes exportable.
    await page.getByRole('button', { name: 'Change in Review' }).click();
    await sidebar.getByRole('button', { name: /#02/ }).click();
    await page.getByLabel('SKU').fill('UK-102');
    await sidebar.getByRole('button', { name: /#03/ }).click();
    await page.getByLabel('SKU').fill('UK-103');

    await sidebar.getByRole('button', { name: 'Verify & Export →' }).click();
    await expect(page.getByText('Ready to Export', { exact: true })).toBeVisible();
    await expect(
      page.getByRole('button', { name: /Export ZIP Pack \(3 SKUs · 6 Photos\)/ }),
    ).toBeEnabled();
  });

  test('IndexedDB session survives a page refresh', async ({ page }) => {
    // Step 1-3: import six photos, split them into two items and enter SKUs.
    await page.goto('/');
    await uploadFixture(page, 6);
    await continueToSplit(page);

    await pressRight(page, 2);
    await page.keyboard.press('m');
    await pressRight(page, 3);
    await page.keyboard.press('m');
    await expect(
      page.getByText('6 photos · 2 items · 2 markers · 0 discarded'),
    ).toBeVisible();

    await page.getByRole('button', { name: 'Review 2 Items →' }).click();
    const skuInput = page.getByLabel('SKU');
    await skuInput.fill('REC-01');
    await skuInput.press('Enter');
    await skuInput.fill('REC-02');

    // Let the 400 ms debounced metadata save and async blob writes settle.
    await page.waitForTimeout(1000);

    // Reload: the recovery banner appears and restores the saved review step.
    await page.reload();
    await expect(
      page.getByText(/Resume previous batch \(6 photos, 2 items/),
    ).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Resume' }).click();

    await expect(
      page.getByText('6 photos · 2 items · 2 markers · 0 discarded'),
    ).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'Item #1 of 2' }),
    ).toBeVisible();
    await expect(page.getByLabel('SKU')).toHaveValue('REC-01');

    const sidebar = reviewSidebar(page);
    await expect(sidebar.getByText('REC-01')).toBeVisible();
    await sidebar.getByRole('button', { name: /#02/ }).click();
    await expect(page.getByLabel('SKU')).toHaveValue('REC-02');
    await expect(sidebar.getByText('REC-02')).toBeVisible();

    // Step 4: export the restored batch and verify the archive contents.
    await sidebar.getByRole('button', { name: 'Verify & Export →' }).click();
    const exportButton = page.getByRole('button', {
      name: /Export ZIP Pack \(2 SKUs · 4 Photos\)/,
    });
    await expect(exportButton).toBeEnabled();

    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 120_000 }),
      exportButton.click(),
    ]);

    const archive = unzipSync(await readDownloadBytes(download));
    const paths = Object.keys(archive).filter((entry) => !entry.endsWith('/'));

    expect(paths.filter((entry) => entry.toLowerCase().endsWith('.jpg'))).toHaveLength(
      4,
    );
    expect(paths.filter((entry) => entry.endsWith('/manifest.csv'))).toHaveLength(1);
    expect(
      paths.filter((entry) => entry.endsWith('/photo_mapping.csv')),
    ).toHaveLength(1);

    const skuFolders = new Set(
      paths
        .filter((entry) => entry.toLowerCase().endsWith('.jpg'))
        .map((entry) => entry.split('/')[1]),
    );
    expect([...skuFolders].sort()).toEqual(['REC-01', 'REC-02']);
  });

  test('offline PWA completes the workflow with zero external requests', async ({
    page,
    context,
  }) => {
    const appOrigin = new URL(
      test.info().project.use.baseURL ?? 'http://127.0.0.1:4173',
    ).origin;
    const externalRequests: string[] = [];
    page.on('request', (request) => {
      const url = request.url();
      if (!/^https?:/i.test(url)) return;
      if (new URL(url).origin !== appOrigin) externalRequests.push(url);
    });

    // Register the service worker, then reload so it controls this page.
    await page.goto('/');
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await page.reload();
    await page.waitForFunction(
      () => navigator.serviceWorker.controller !== null,
      undefined,
      { timeout: 30_000 },
    );

    await context.setOffline(true);
    try {
      // A full offline reload must still boot the cached app shell.
      await page.reload();
      await expect(page.getByText('PackSKU', { exact: true })).toBeVisible();
      await expect(
        page.getByRole('button', { name: 'Select Photos' }),
      ).toBeVisible();

      // Import four photos and mark the last one as the separator.
      await uploadFixture(page, 4);
      await continueToSplit(page);
      await pressRight(page, 3);
      await page.keyboard.press('m');
      await expect(
        page.getByText('4 photos · 1 items · 1 markers · 0 discarded'),
      ).toBeVisible();

      await page.getByRole('button', { name: 'Review 1 Items →' }).click();
      await page.getByLabel('SKU').fill('OFF-01');

      await reviewSidebar(page)
        .getByRole('button', { name: 'Verify & Export →' })
        .click();
      const exportButton = page.getByRole('button', {
        name: /Export ZIP Pack \(1 SKUs · 3 Photos\)/,
      });
      await expect(exportButton).toBeEnabled();

      const [download] = await Promise.all([
        page.waitForEvent('download', { timeout: 120_000 }),
        exportButton.click(),
      ]);

      const archive = unzipSync(await readDownloadBytes(download));
      const paths = Object.keys(archive).filter((entry) => !entry.endsWith('/'));

      expect(
        paths.filter((entry) => entry.toLowerCase().endsWith('.jpg')),
      ).toHaveLength(3);
      expect(paths.filter((entry) => entry.endsWith('/manifest.csv'))).toHaveLength(1);
      expect(
        paths.filter((entry) => entry.endsWith('/photo_mapping.csv')),
      ).toHaveLength(1);
      expect(externalRequests).toEqual([]);
    } finally {
      await context.setOffline(false);
    }
  });
});
