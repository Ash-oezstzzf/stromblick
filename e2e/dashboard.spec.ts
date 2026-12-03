import AxeBuilder from '@axe-core/playwright';
import { Page, expect, test } from '@playwright/test';
// @ts-expect-error: plain ES module shared with the data pipeline
import { fixtureCountry } from '../scripts/fixture.mjs';

type Override = (data: Record<string, unknown>) => Record<string, unknown>;

async function serveData(page: Page, override: Override = (d) => d) {
  await page.route('**/data/*.json', async (route) => {
    const id = new URL(route.request().url()).pathname.split('/').pop()!.replace('.json', '');
    await route.fulfill({ json: override(fixtureCountry(id)) });
  });
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('seeded')) {
      localStorage.clear();
      localStorage.setItem('stromblick-lang', 'en');
      sessionStorage.setItem('seeded', '1');
    }
  });
});

test('shows the price now, the planner and all three charts', async ({ page }) => {
  await serveData(page);
  await page.goto('./');
  await expect(page).toHaveURL(/\/de$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Electricity in Germany right now',
  );
  await expect(page.getByRole('heading', { name: 'Price now' })).toBeVisible();
  await expect(page.locator('.tile-hero .value')).toContainText(/\d+\.\d{2}/);
  await expect(page.getByRole('heading', { name: 'Cheapest 3 h' })).toBeVisible();
  await expect(page.locator('app-bar-chart svg .bar').first()).toBeVisible();
  await expect(page.locator('app-stack-chart')).toHaveCount(2);
  await expect(page.getByRole('link', { name: 'Energy-Charts.info' })).toBeVisible();
});

test('the planner follows the chosen duration', async ({ page }) => {
  await serveData(page);
  await page.goto('./de');
  await page.getByRole('radio', { name: '5 h' }).check();
  await expect(page.getByRole('heading', { name: 'Cheapest 5 h' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Greenest 5 h' })).toBeVisible();
});

test('switches country and remembers it', async ({ page }) => {
  await serveData(page);
  await page.goto('./de');
  await page
    .getByRole('navigation', { name: 'Country' })
    .getByRole('link', { name: /Switzerland/ })
    .click();
  await expect(page).toHaveURL(/\/ch$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Electricity in Switzerland right now',
  );
  await page.goto('./');
  await expect(page).toHaveURL(/\/ch$/);
});

test('switches to German', async ({ page }) => {
  await serveData(page);
  await page.goto('./at');
  await page.getByLabel('Language').selectOption('de');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Strom in Österreich, jetzt gerade',
  );
  await expect(page.locator('html')).toHaveAttribute('lang', 'de');
});

test('the theme toggle persists across reloads', async ({ page }) => {
  await serveData(page);
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('./de');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.getByRole('button', { name: 'Switch to dark theme' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});

test('the price table offers the chart values as text', async ({ page }) => {
  await serveData(page);
  await page.goto('./de');
  await page.getByText('Show data as table').first().click();
  await expect(page.locator('details[open] tbody tr')).toHaveCount(24);
});

test('warns when the data is old', async ({ page }) => {
  const old = new Date(Date.now() - 6 * 3_600_000).toISOString();
  await serveData(page, (d) => ({ ...d, price: { ...(d['price'] as object), fetchedAt: old } }));
  await page.goto('./de');
  await expect(page.getByText(/This data is 6 hours old/)).toBeVisible();
});

test('explains a failed load and offers a retry', async ({ page }) => {
  await page.route('**/data/*.json', (route) =>
    route.fulfill({ status: 503, body: 'unavailable' }),
  );
  await page.goto('./de');
  await expect(page.getByRole('alert')).toContainText('could not be loaded');
  await serveData(page);
  await page.unroute('**/data/*.json');
  await serveData(page);
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('heading', { name: 'Price now' })).toBeVisible();
});

test('rejects a malformed data file without crashing', async ({ page }) => {
  await page.route('**/data/*.json', (route) => route.fulfill({ json: { version: 99 } }));
  await page.goto('./de');
  await expect(page.getByRole('alert')).toBeVisible();
});

test('unknown pages say so', async ({ page }) => {
  await page.goto('./nowhere');
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
});

for (const theme of ['light', 'dark'] as const) {
  test(`has no detectable accessibility violations (${theme})`, async ({ page }) => {
    await serveData(page);
    await page.emulateMedia({ colorScheme: theme });
    await page.goto('./de');
    await expect(page.locator('app-bar-chart svg .bar').first()).toBeVisible();
    await page
      .locator('details')
      .first()
      .evaluate((el) => ((el as HTMLDetailsElement).open = true));
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(
      results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(', ')}`),
    ).toEqual([]);
  });
}

test('keyboard users can read chart values', async ({ page }) => {
  await serveData(page);
  await page.goto('./de');
  const plot = page.locator('app-bar-chart .plot');
  await plot.focus();
  await page.keyboard.press('Home');
  await expect(plot.locator('.tooltip')).toContainText(/00:00–00:15/);
});
