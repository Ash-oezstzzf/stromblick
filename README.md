# Stromblick

**When is electricity cheapest and greenest today?** Day-ahead prices, the generation mix, an hourly CO₂ estimate and renewable forecasts for Germany, Austria and Switzerland, updated every hour.

Live: https://ash-oezstzzf.github.io/stromblick/

Since 2025, German electricity suppliers must offer dynamic tariffs that follow the wholesale price hour by hour. Stromblick answers the household question behind them: _when should I run the dishwasher or charge the car?_

## Features

- **Price now** in ct/kWh, today's low and high, and tomorrow's average once the day-ahead auction is published (about 13:00).
- **Planner:** pick a duration (1–6 h) and get the cheapest window from now on, with the saving against the current price, plus the greenest window from the renewable forecast.
- **CO₂ per kWh (estimated):** the latest value with how it compares to the last 24 hours (in words and an arrow, not colour alone), a chart of the last 24 hours with the lowest-CO₂ stretch of the chosen length marked, and a table view. See [How the CO₂ estimate works](#how-the-co2-estimate-works) for what it does and does not cover.
- **Charts, hand-built in SVG:** 15-minute price bars (negative prices included) with the cheapest window highlighted, the generation mix over the last 24 hours with consumption, and the renewable-share forecast. Hover, or focus a chart and use the arrow keys, to read values. Every chart has a table view.
- **Three countries** (DE-LU, AT, CH bidding zones), **English and German**, **light and dark theme**. Times are Central European time wherever you are.
- **Works offline** as an installable web app (service worker): the last data stays available, and the page says when it is offline or the data is old.

## Architecture

```
Energy-Charts API ──(hourly GitHub Actions job)──► validate ──► data/<country>.json ──► GitHub Pages ──► Angular app
                     paced requests, Retry-After,      │
                     SMARD.de as backup source,        │
                     then the last good data ──────────┘
```

The Energy-Charts API is rate-limited and does not allow browser requests from other sites, so the browser never calls it. A scheduled GitHub Actions job fetches the data, validates it and publishes small JSON files together with the app:

- **Polite fetching** (`scripts/fetch-data.mjs`): requests to the same endpoint are spaced 31 s apart (the API allows about two per minute), `429` answers are retried after the server's `Retry-After`, an outage is retried once, and responses are size-capped and time-limited.
- **Validation** (`scripts/energy-lib.mjs`, pure and unit-tested): regular timestamps, matching lengths, expected units, plausible price range, clamped percentages. Bad data is rejected, never published.
- **Backup source** (`scripts/smard-lib.mjs`): when Energy-Charts is down, prices (all three countries), generation and load (Germany and Austria) come from [SMARD.de](https://www.smard.de), and go through the same validation. SMARD has no renewable-share forecast, so it is calculated from its wind, solar and load forecasts plus the last day's average of hydro and biomass. Over about two days of overlapping data in December 2026 the prices were identical, the renewable share differed by about 1.6 percentage points on average and the forecast by about 2.5. There is no Swiss generation on SMARD, so that part keeps its last version.
- **CO₂ estimate** (`co2FromPower` in `scripts/energy-lib.mjs`): computed from the generation already fetched, so it adds no request. Values outside 0–1200 g/kWh are dropped, and an interval is left empty when a large source is missing from it rather than guessed.
- **Graceful degradation:** if a section cannot be fetched from either source, the last published version of that section is kept with its original timestamp. The app compares timestamps and warns when data is more than three hours old. The job fails only when nothing at all could be fetched.
- **The app validates again** (`parseCountryData`) before any component sees the data, so a broken file shows an error message rather than a broken page.

## Tech

- **Angular 22:** standalone components, signals and `computed`, zoneless change detection, `httpResource` with a validating `parse`, lazy routes, router input binding, OnPush everywhere.
- **Charts without a chart library:** two SVG components (bars, stacked areas) drawn at the container's real pixel width with a `ResizeObserver`. The categorical colours follow a palette validated for colour-vision deficiency in stacking order, with separate steps for the dark theme.
- **Translations without a library:** the language is a signal; a test checks that every key and placeholder exists in every language.
- **PWA:** `@angular/service-worker` caches the app shell; data files are network-first with a 6-second timeout and a cached fallback.
- **Security:** strict Content Security Policy (`script-src 'self'`, no inline scripts; the theme is set before first paint by a separate file), no third-party requests from the browser, all text rendered as text, never as HTML.
- **Privacy:** no cookies, no analytics, no accounts. Only the theme, language and last country are stored, in `localStorage` on the device.

## Tests

| Layer         | Tool                               | What                                                                                                                                                                                                                                                   |
| ------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Data pipeline | `node --test`                      | parsing, validation, CO₂ estimate, SMARD backup, fallback to earlier data                                                                                                                                                                              |
| Domain logic  | Vitest                             | windows, statistics, CET days across DST, file validation (also older files without CO₂), translations                                                                                                                                                 |
| End to end    | Playwright on the production build | tiles, planner, country and language switch, theme persistence, stale-data warning, error and retry, malformed data, 404, keyboard chart reading, the CO₂ tile, chart, lowest window and table, a data file from before CO₂ was added, six phone sizes |
| Accessibility | axe-core                           | WCAG 2.2 AA rules, light and dark theme                                                                                                                                                                                                                |

End-to-end tests serve deterministic fixture data (`scripts/fixture.mjs`), so they never depend on the live API.

## Run it

```bash
npm install
npm run data:fixture   # sample data in public/data (or: npm run data, for live data, ~2 min)
npm start              # http://localhost:4200
npm test               # unit tests
npm run test:data      # pipeline tests
npx ng build && npm run e2e
```

## Deployment

`.github/workflows/deploy.yml` runs on every push to `main` (all tests, then deploy) and every hour (fetch and deploy). Pages source: **GitHub Actions**. Actions are pinned to commit SHAs; Dependabot keeps them and the npm packages current.

Note: GitHub pauses scheduled workflows in a repository with no activity for 60 days. If the data stops updating, re-enable the workflow under _Actions_, or push any commit.

## How the CO₂ estimate works

The Energy-Charts API has no CO₂ data (checked against its OpenAPI catalogue in December 2026), so Stromblick **estimates** it: for every interval (15 minutes; hourly in the Swiss data), each source's generation is multiplied by its life-cycle emission factor and divided by total generation.

| Source group                          | g CO₂-eq/kWh | IPCC entry                            |
| ------------------------------------- | ------------ | ------------------------------------- |
| Coal (lignite and hard coal)          | 820          | Coal, pulverised                      |
| Gas                                   | 490          | Gas, combined cycle                   |
| Biomass                               | 230          | Biomass, dedicated                    |
| Solar                                 | 48           | Solar PV, utility                     |
| Hydro (incl. pumped storage output)   | 24           | Hydropower                            |
| Nuclear                               | 12           | Nuclear                               |
| Wind                                  | 11           | Wind onshore                          |
| Other (oil, waste, geothermal, other) | 490          | none: counted like gas, an assumption |

Factors are the median life-cycle values from IPCC AR5 Working Group III, Annex III, Table A.III.2 (Schlömer et al., 2014). Life-cycle means building the plant, supplying fuel and running it, not only what leaves the chimney.

What this means:

- It is an **estimate**, not a measurement, and it is **production-based**: power imported from neighbouring countries is not counted, exported power is. Switzerland and Austria import and export a lot, so their figure describes what is generated there, not what comes out of the socket.
- Pumped-storage output is counted at the hydro factor, although its real footprint depends on the power used to pump the water.
- It covers **hours already measured only**. There is no CO₂ forecast, so the planner's "greenest" window still comes from the renewable-share forecast, and the page says so.

## Data and licence

- Data: [Energy-Charts.info](https://www.energy-charts.info) by Fraunhofer ISE, licensed [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Price data: Bundesnetzagentur | [SMARD.de](https://www.smard.de). Values are converted from EUR/MWh to ct/kWh, and generation sources are grouped (e.g. lignite and hard coal as "Coal").
- CO₂ values are Stromblick's own estimate from that data with IPCC emission factors (see above), not data from Energy-Charts or SMARD.
- Prices are **wholesale** day-ahead prices. A household bill adds grid fees, taxes and the supplier's margin. For information only, without guarantee; not financial or energy advice.
- Code: [MIT](LICENSE).
