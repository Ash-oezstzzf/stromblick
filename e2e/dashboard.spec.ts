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
  await expect(page.getByText(/Some of this data is 6 hours old/)).toBeVisible();
});

test('puts a date on a renewable share from an earlier day', async ({ page }) => {
  await serveData(page, (d) => {
    const power = d['power'] as { start: number };
    return { ...d, power: { ...power, start: power.start - 3 * 86_400 } };
  });
  await page.goto('./de');
  const tile = page.locator('.tile', { has: page.getByRole('heading', { name: /renewable/i }) });
  await expect(tile.locator('.note')).toHaveText(
    /of consumption, \w{3},? \d{1,2} \w{3},? \d{2}:\d{2}/,
  );
});

test('asks the server for new data on every visit instead of using a saved copy', async ({
  page,
}) => {
  // Records how each data file is requested.
  await page.addInitScript(() => {
    const modes: (string | undefined)[] = [];
    Object.assign(window, { dataCacheModes: modes });
    const original = window.fetch;
    window.fetch = (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes('data/')) modes.push(init?.cache ?? (input as Request).cache);
      return original(input, init);
    };
  });
  await serveData(page);
  await page.goto('./de');
  await expect(page.getByRole('heading', { name: 'Price now' })).toBeVisible();
  const modes = await page.evaluate(
    () => (window as unknown as { dataCacheModes: string[] }).dataCacheModes,
  );
  expect(modes.length).toBeGreaterThan(0);
  expect(new Set(modes)).toEqual(new Set(['no-cache']));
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
      .evaluateAll((els) => els.forEach((el) => ((el as HTMLDetailsElement).open = true)));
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
  const plot = page.locator('app-bar-chart .plot').first();
  await plot.focus();
  await page.keyboard.press('Home');
  await expect(plot.locator('.tooltip')).toContainText(/00:00–00:15/);
});

test('keyboard users can scroll the generation table when it is wider than the screen', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await serveData(page);
  await page.goto('./de');
  const table = page.getByRole('group', { name: 'Where the power comes from' });
  await page
    .locator('details', { has: page.locator('.table-scroll') })
    .locator('summary')
    .click();
  // Focus comes from the element itself, not only from browsers that make every scroll area focusable.
  await expect(table).toHaveAttribute('tabindex', '0');
  await table.focus();
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => table.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
});

test('shows estimated CO2 now, the last 24 hours and the lowest window, labelled as an estimate', async ({
  page,
}) => {
  // A full 24 hours of estimates (the fixture only covers today so far), lowest around midday.
  const end = Math.floor(Date.now() / 900_000) * 900;
  const values = Array.from({ length: 96 }, (_, i) =>
    Math.round(400 - 250 * Math.sin((i / 95) * Math.PI)),
  );
  await serveData(page, (d) => ({
    ...d,
    co2: { start: end - 95 * 900, step: 900, values, fetchedAt: new Date().toISOString() },
  }));
  await page.goto('./de');
  const tile = page.locator('.tile-co2');
  await expect(tile.getByRole('heading', { name: 'CO₂ per kWh' })).toBeVisible();
  await expect(tile.locator('.value')).toHaveText(/^\s*\d+ g\/kWh\s*$/);
  await expect(tile).toContainText('estimated from generation');
  // The level is spelled out, not only shown by colour.
  await expect(tile.locator('.co2-level')).toContainText(/(Low|Typical|High) for the last 24 h/);

  const card = page.locator('section', {
    has: page.getByRole('heading', { name: 'CO₂ over the last 24 hours' }),
  });
  await expect(card.getByText(/Lowest 3 h: /)).toBeVisible();
  // These are past hours: never labelled "Tomorrow".
  await expect(card.getByText(/Lowest 3 h: /)).not.toContainText('Tomorrow');
  await expect(card.locator('svg .bar.in-window').first()).toBeVisible();
  await expect(card).toContainText('An estimate, not a measurement');
  await expect(card).toContainText('not counted');

  await page.getByRole('radio', { name: '5 h' }).check();
  await expect(card.getByText(/Lowest 5 h: /)).toBeVisible();
  await expect(
    page.getByText('Based on the renewable share forecast. There is no CO₂ forecast.'),
  ).toBeVisible();

  // Table view marks the hours in the lowest window in words.
  await card.getByText('Show data as table').click();
  await expect(card.locator('tbody tr').first()).toBeVisible();
  expect(await card.locator('tbody td', { hasText: /^Yes$/ }).count()).toBeGreaterThanOrEqual(5);

  // Keyboard reading.
  const plot = card.locator('.plot');
  await plot.focus();
  await page.keyboard.press('End');
  await expect(plot.locator('.tooltip')).toContainText(/g\/kWh/);
});

test('an older data file without CO2 still loads and says the estimate is missing', async ({
  page,
}) => {
  await serveData(page, (d) => {
    const { co2: _drop, ...rest } = d;
    return rest;
  });
  await page.goto('./de');
  await expect(page.getByRole('heading', { name: 'Price now' })).toBeVisible();
  await expect(page.locator('.tile-co2')).toContainText('No value');
  await expect(page.getByText('No CO₂ estimate in this data yet.').first()).toBeVisible();
  await expect(page.locator('app-stack-chart')).toHaveCount(2);
});

test('the CO2 section is translated into German', async ({ page }) => {
  await serveData(page);
  await page.goto('./ch');
  await page.getByLabel('Language').selectOption('de');
  await expect(page.getByRole('heading', { name: 'CO₂ in den letzten 24 Stunden' })).toBeVisible();
  await expect(page.locator('.tile-co2')).toContainText('geschätzt aus der Erzeugung');
});
