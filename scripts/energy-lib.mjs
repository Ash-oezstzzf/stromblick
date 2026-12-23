// Pure functions that turn Energy-Charts API answers into the small, validated files the app reads.
// No network or file access here, so everything is unit-tested (energy-lib.test.mjs).

export const COUNTRIES = [
  { id: 'de', zone: 'DE-LU', name: 'Germany' },
  { id: 'at', zone: 'AT', name: 'Austria' },
  { id: 'ch', zone: 'CH', name: 'Switzerland' },
];

/** Generation groups shown in the mix chart, in stacking order (steady sources at the bottom). */
export const MIX_GROUPS = ['nuclear', 'coal', 'gas', 'hydro', 'biomass', 'wind', 'solar', 'other'];

const GROUP_OF = {
  Nuclear: 'nuclear',
  'Fossil brown coal / lignite': 'coal',
  'Fossil hard coal': 'coal',
  'Fossil gas': 'gas',
  'Fossil coal-derived gas': 'gas',
  'Fossil oil': 'other',
  'Hydro Run-of-River': 'hydro',
  'Hydro water reservoir': 'hydro',
  'Hydro pumped storage': 'hydro',
  Biomass: 'biomass',
  'Wind onshore': 'wind',
  'Wind offshore': 'wind',
  Solar: 'solar',
  Geothermal: 'other',
  Waste: 'other',
  Others: 'other',
};

/** Prices outside this range (EUR/MWh) are treated as data errors. The market cap is ±4000 to 9999. */
const PRICE_MIN = -5000,
  PRICE_MAX = 10000;

export class DataError extends Error {}

function finite(v) {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/** Checks that timestamps are increasing whole seconds with one constant step. Returns { start, step }. */
export function regularSeries(seconds, label) {
  if (!Array.isArray(seconds) || seconds.length < 2)
    throw new DataError(`${label}: too few timestamps`);
  const step = seconds[1] - seconds[0];
  if (!Number.isInteger(step) || step <= 0 || step > 3600)
    throw new DataError(`${label}: odd time step ${step}`);
  for (let i = 1; i < seconds.length; i++) {
    if (seconds[i] - seconds[i - 1] !== step)
      throw new DataError(`${label}: irregular timestamps at ${i}`);
  }
  return { start: seconds[0], step };
}

const round = (v, digits) => (v === null ? null : Math.round(v * 10 ** digits) / 10 ** digits);

/** /price answer -> { start, step, unit, values } in EUR/MWh. */
export function parsePrice(raw) {
  if (!raw || typeof raw !== 'object') throw new DataError('price: not an object');
  const { start, step } = regularSeries(raw.unix_seconds, 'price');
  if (!Array.isArray(raw.price) || raw.price.length !== raw.unix_seconds.length)
    throw new DataError('price: length mismatch');
  if (typeof raw.unit === 'string' && !/EUR\s*\/\s*MWh/i.test(raw.unit))
    throw new DataError(`price: unexpected unit ${raw.unit}`);
  const values = raw.price.map((v) => {
    const n = finite(v);
    return n === null || n < PRICE_MIN || n > PRICE_MAX ? null : round(n, 2);
  });
  if (values.every((v) => v === null)) throw new DataError('price: no values');
  return {
    start,
    step,
    unit: 'EUR/MWh',
    values,
    license: typeof raw.license_info === 'string' ? raw.license_info.slice(0, 200) : '',
  };
}

/** /public_power answer -> generation per group (MW), load, net import and renewable share of load (%). */
export function parsePower(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.production_types))
    throw new DataError('power: not an object');
  const { start, step } = regularSeries(raw.unix_seconds, 'power');
  const n = raw.unix_seconds.length;
  const groups = Object.fromEntries(MIX_GROUPS.map((g) => [g, new Array(n).fill(null)]));
  let load = null,
    share = null,
    trade = null;

  for (const type of raw.production_types) {
    if (
      !type ||
      typeof type.name !== 'string' ||
      !Array.isArray(type.data) ||
      type.data.length !== n
    )
      continue;
    const data = type.data.map(finite);
    if (type.name === 'Load') load = data;
    else if (type.name === 'Renewable share of load') share = data;
    else if (type.name === 'Cross border electricity trading') trade = data;
    const group = GROUP_OF[type.name];
    if (!group) continue;
    data.forEach((v, i) => {
      // Negative values (a pumped-storage unit drawing power) are not generation.
      if (v === null || v < 0) return;
      groups[group][i] = (groups[group][i] ?? 0) + v;
    });
  }

  // Trim trailing intervals that have no generation reported yet (the API includes the rest of the day).
  let last = n - 1;
  while (last >= 0 && MIX_GROUPS.every((g) => groups[g][last] === null)) last--;
  if (last < 1) throw new DataError('power: no generation values');
  const cut = (arr) => (arr ? arr.slice(0, last + 1).map((v) => round(v, 0)) : null);

  return {
    start,
    step,
    groups: Object.fromEntries(
      MIX_GROUPS.filter((g) => groups[g].some((v) => v !== null)).map((g) => [g, cut(groups[g])]),
    ),
    load: cut(load),
    netImport: cut(trade),
    renewableShare: share
      ? share
          .slice(0, last + 1)
          .map((v) => (v === null ? null : round(Math.min(100, Math.max(0, v)), 1)))
      : null,
  };
}

/** /ren_share_forecast answer -> forecast renewable share of load (%). */
export function parseForecast(raw) {
  if (!raw || typeof raw !== 'object') throw new DataError('forecast: not an object');
  const { start, step } = regularSeries(raw.unix_seconds, 'forecast');
  if (!Array.isArray(raw.ren_share) || raw.ren_share.length !== raw.unix_seconds.length)
    throw new DataError('forecast: length mismatch');
  const values = raw.ren_share.map((v) => {
    const x = finite(v);
    return x === null ? null : round(Math.min(100, Math.max(0, x)), 1);
  });
  if (values.every((v) => v === null)) throw new DataError('forecast: no values');
  return { start, step, values };
}

/**
 * Builds a country file. Each section carries its own fetchedAt, so a section kept from an
 * earlier run (because the API failed this time) is visibly older in the app.
 */
export function countryFile(country, sections, previous, now) {
  const out = {
    version: 1,
    country: country.id,
    zone: country.zone,
    generatedAt: new Date(now).toISOString(),
  };
  for (const key of ['price', 'power', 'forecast', 'co2']) {
    const fresh = sections[key];
    if (fresh) out[key] = { ...fresh, fetchedAt: new Date(now).toISOString() };
    else if (previous && previous[key] && typeof previous[key].fetchedAt === 'string')
      out[key] = previous[key];
    else out[key] = null;
  }
  return out;
}

// ---------- CO2 intensity ----------
//
// The Energy-Charts API has no CO2 data (checked against its OpenAPI catalogue, Dec 2026), so the
// intensity is estimated from the generation mix the pipeline already fetches. No extra request.
//
// Factors: life-cycle emissions, median values in gCO2eq per kWh, from IPCC AR5 WGIII Annex III,
// Table A.III.2 (Schlömer et al. 2014). Life-cycle means building, fuel supply and running the
// plant, not only the chimney. Where IPCC lists several technologies the closest one is used.
export const CO2_FACTORS = {
  coal: 820, // "Coal: PC" (lignite and hard coal together)
  gas: 490, // "Gas: Combined cycle"
  biomass: 230, // "Biomass: dedicated"
  solar: 48, // "Solar PV: utility"
  hydro: 24, // "Hydropower"
  nuclear: 12, // "Nuclear"
  wind: 11, // "Wind onshore" (offshore is 12)
  // Oil, waste, geothermal and the rest have no single IPCC value; counted like gas. An assumption.
  other: 490,
};
export const CO2_SOURCE = 'IPCC AR5 WGIII Annex III, life-cycle medians';
/** Values outside this range (g/kWh) mean bad input: even an all-coal grid stays below 1000. */
const CO2_MAX = 1200;
/** A source group smaller than this share of the largest total may be missing in an interval. */
const SMALL_GROUP = 0.02;

/**
 * Generation-weighted CO2 intensity per interval, from parsePower's output. It describes the power
 * produced in the country; imported power is not counted, exported power is.
 * An interval is left empty when a group that matters is missing, rather than guessed.
 */
export function co2FromPower(power) {
  if (!power || !power.groups) return null;
  const keys = Object.keys(power.groups).filter((k) => k in CO2_FACTORS);
  if (!keys.length) return null;
  const n = Math.max(...keys.map((k) => power.groups[k].length));
  const totals = Array.from({ length: n }, (_, i) =>
    keys.reduce((sum, k) => sum + (power.groups[k][i] ?? 0), 0),
  );
  const biggest = Math.max(...totals);
  if (!(biggest > 0)) return null;
  const big = keys.filter(
    (k) => Math.max(...power.groups[k].map((v) => v ?? 0)) >= SMALL_GROUP * biggest,
  );
  const values = totals.map((total, i) => {
    if (
      total <= 0 ||
      big.some((k) => power.groups[k][i] === null || power.groups[k][i] === undefined)
    )
      return null;
    const grams = keys.reduce((sum, k) => sum + (power.groups[k][i] ?? 0) * CO2_FACTORS[k], 0);
    const v = grams / total;
    return Number.isFinite(v) && v >= 0 && v <= CO2_MAX ? Math.round(v) : null;
  });
  if (values.every((v) => v === null)) return null;
  return { start: power.start, step: power.step, unit: 'gCO2eq/kWh', method: CO2_SOURCE, values };
}

/** Ten-character UTC day, as the API's start/end parameters accept. */
export function isoDay(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}
