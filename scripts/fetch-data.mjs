#!/usr/bin/env node
// Fetches prices, generation mix and renewable forecasts for DE, AT and CH, estimates CO2 intensity from the Energy-Charts API
// (Fraunhofer ISE, CC BY 4.0) and writes public/data/<country>.json plus public/data/index.json.
//
// Runs hourly in GitHub Actions. The API allows about 2 requests per minute per endpoint and answers
// 429 with Retry-After when exceeded, so requests are spaced out and Retry-After is honoured.
// When Energy-Charts fails, the section comes from SMARD.de instead (smard-lib.mjs). When that fails
// too, the section from the last published file is kept (with its old fetchedAt), so one outage never
// empties the site.
//
// Usage: node scripts/fetch-data.mjs [--out=public/data] [--previous=https://.../data]
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  COUNTRIES,
  DataError,
  co2FromPower,
  countryFile,
  isoDay,
  parseForecast,
  parsePower,
  parsePrice,
} from './energy-lib.mjs';
import {
  SMARD_SERIES,
  SMARD_ZONES,
  smardForecast,
  smardMap,
  smardPower,
  smardPrice,
  weeksFor,
} from './smard-lib.mjs';

const API = 'https://api.energy-charts.info';
const SMARD = 'https://www.smard.de/app/chart_data';
const USER_AGENT = 'stromblick (open-source dashboard; https://github.com/Ash-oezstzzf/stromblick)';
const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')));
const OUT = args.out ?? 'public/data';
const PREVIOUS = args.previous ?? process.env.PREVIOUS_DATA_URL ?? '';
/** Spacing between calls to the same endpoint: 2 per minute means one every 30 s; a little margin. */
const SPACING_MS = Number(process.env.SPACING_MS ?? 31_000);
const MAX_ATTEMPTS = 4;
/** An outage (5xx or no answer) is retried once; waiting longer only holds up the backup source. */
const MAX_OUTAGES = 2;
const SMARD_SPACING_MS = 200;
const MAX_RESPONSE_BYTES = 5_000_000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const lastCall = new Map();
/** Endpoints that gave up in this run. They are not asked again for the other countries. */
const down = new Set();

async function getJson(path) {
  const endpoint = path.split('?')[0];
  if (down.has(endpoint)) throw new Error(`${endpoint}: skipped, already failed in this run`);
  let outages = 0;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const wait = (lastCall.get(endpoint) ?? 0) + SPACING_MS - Date.now();
    if (wait > 0) await sleep(wait);
    lastCall.set(endpoint, Date.now());
    let response;
    try {
      response = await fetch(API + path, {
        headers: { 'user-agent': USER_AGENT, accept: 'application/json' },
        signal: AbortSignal.timeout(30_000),
      });
    } catch (error) {
      console.warn(`  ${path}: ${error.message} (attempt ${attempt})`);
      if (++outages >= MAX_OUTAGES) break;
      await sleep(5_000);
      continue;
    }
    if (response.status >= 500 && ++outages >= MAX_OUTAGES) {
      console.warn(`  ${path}: HTTP ${response.status} (attempt ${attempt})`);
      break;
    }
    if (response.status === 429 || response.status >= 500) {
      const retryAfter = Math.min(120, Number(response.headers.get('retry-after')) || 30 * attempt);
      console.warn(
        `  ${path}: HTTP ${response.status}, waiting ${retryAfter}s (attempt ${attempt})`,
      );
      await sleep(retryAfter * 1000);
      continue;
    }
    if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
    const text = await response.text();
    if (text.length > MAX_RESPONSE_BYTES) throw new Error(`${path}: response too large`);
    return JSON.parse(text);
  }
  down.add(endpoint);
  throw new Error(`${path}: gave up`);
}

async function smardJson(path) {
  await sleep(SMARD_SPACING_MS);
  const response = await fetch(`${SMARD}/${path}`, {
    headers: { 'user-agent': USER_AGENT, accept: 'application/json' },
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`smard ${path}: HTTP ${response.status}`);
  const text = await response.text();
  if (text.length > MAX_RESPONSE_BYTES) throw new Error(`smard ${path}: response too large`);
  return JSON.parse(text);
}

/** One SMARD series for the days shown. A week that is not published yet counts as empty. */
async function smardSeries(id, region, weeks) {
  const files = [];
  for (const week of weeks) {
    try {
      files.push(await smardJson(`${id}/${region}/${id}_${region}_quarterhour_${week}.json`));
    } catch (error) {
      if (!/HTTP 404/.test(error.message)) throw error;
    }
  }
  return smardMap(files);
}

/** The backup source for one country. Every series is loaded at most once. */
function smardCountry(id, now) {
  const { price, area } = SMARD_ZONES[id];
  const from = now - 2 * 86_400_000;
  let weeks, maps;
  const loadWeeks = () =>
    (weeks ??= smardJson(`${price[0]}/${price[1]}/index_quarterhour.json`).then((index) =>
      weeksFor(index.timestamps, from, now + 2 * 86_400_000),
    ));
  const loadMaps = () =>
    (maps ??= (async () => {
      if (!area) throw new Error('smard: no generation data for this country');
      const out = {};
      for (const series of SMARD_SERIES)
        out[series] = await smardSeries(series, area, await loadWeeks());
      return out;
    })());
  return {
    price: async () => smardPrice(await smardSeries(...price, await loadWeeks()), from),
    power: async () => smardPower(await loadMaps(), from),
    forecast: async () => smardForecast(await loadMaps(), from),
  };
}

async function previousFile(id) {
  if (!PREVIOUS) return null;
  try {
    const response = await fetch(`${PREVIOUS.replace(/\/$/, '')}/${id}.json`, {
      signal: AbortSignal.timeout(20_000),
    });
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

async function section(label, load, backup, parse) {
  for (const [source, get] of [
    ['Energy-Charts', load],
    ['SMARD', backup],
  ]) {
    try {
      const data = parse(await get());
      if (source === 'SMARD') console.log(`  ${label}: from SMARD`);
      return data;
    } catch (error) {
      console.warn(
        `  ${label} from ${source} failed: ${error instanceof DataError ? 'invalid data: ' : ''}${error.message}`,
      );
    }
  }
  return null;
}

async function main() {
  await mkdir(OUT, { recursive: true });
  const now = Date.now();
  // Today and tomorrow (day-ahead prices for tomorrow are published around 13:00 CET).
  const start = isoDay(now - 86_400_000);
  const end = isoDay(now + 2 * 86_400_000);
  const index = { version: 1, generatedAt: new Date(now).toISOString(), countries: [] };
  let failures = 0;

  for (const country of COUNTRIES) {
    console.log(`${country.name}:`);
    const smard = smardCountry(country.id, now);
    const sections = {
      price: await section(
        'price',
        () => getJson(`/price?bzn=${country.zone}&start=${start}&end=${end}`),
        smard.price,
        parsePrice,
      ),
      power: await section(
        'power',
        () => getJson(`/public_power?country=${country.id}&start=${start}&end=${isoDay(now)}`),
        smard.power,
        parsePower,
      ),
      forecast: await section(
        'forecast',
        () => getJson(`/ren_share_forecast?country=${country.id}`),
        smard.forecast,
        parseForecast,
      ),
    };
    // Derived from the generation just fetched: no extra request. If power failed, CO2 is kept from
    // the last run together with it.
    const co2 = sections.power ? co2FromPower(sections.power) : null;
    const missing = Object.entries(sections)
      .filter(([, v]) => !v)
      .map(([k]) => k);
    failures += missing.length;
    const previous = missing.length || !co2 ? await previousFile(country.id) : null;
    const file = countryFile(country, { ...sections, co2 }, previous, now);
    await writeFile(join(OUT, `${country.id}.json`), JSON.stringify(file));
    index.countries.push({ id: country.id, zone: country.zone, complete: missing.length === 0 });
    console.log(missing.length ? `  kept from the last run: ${missing.join(', ')}` : '  ok');
  }

  await writeFile(join(OUT, 'index.json'), JSON.stringify(index));
  // Fail the job only when nothing at all could be fetched, so the site is still deployed with kept data.
  if (failures === COUNTRIES.length * 3) {
    console.error('No data could be fetched.');
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
