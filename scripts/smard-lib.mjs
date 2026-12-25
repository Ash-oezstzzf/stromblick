// Backup source: SMARD.de (Bundesnetzagentur, CC BY 4.0). Pure functions that turn SMARD series into
// the answer format of the Energy-Charts API, so the same parsers and checks run on both sources.
//
// SMARD has prices for all three zones, and generation, load and forecasts for Germany and Austria.
// Swiss generation is not available there, so that section is kept from the last run.
import { DataError } from './energy-lib.mjs';

/** SMARD publishes one file per series and week, in quarter hours. */
export const SMARD_STEP = 900;
const WEEK_MS = 7 * 86_400_000;

/** Filter ids. Prices sit under a region of their own; `area` is used for everything else. */
export const SMARD_ZONES = {
  de: { price: [4169, 'DE'], area: 'DE' },
  at: { price: [4170, 'AT'], area: 'AT' },
  ch: { price: [259, 'DE'], area: null },
};

/** Generation: id -> name in the Energy-Charts API. "Other renewables" is landfill gas, geothermal and similar. */
export const SMARD_GENERATION = {
  1223: 'Fossil brown coal / lignite',
  4069: 'Fossil hard coal',
  4071: 'Fossil gas',
  1226: 'Hydro Run-of-River',
  4070: 'Hydro pumped storage',
  4066: 'Biomass',
  1225: 'Wind offshore',
  4067: 'Wind onshore',
  4068: 'Solar',
  1227: 'Others',
  1228: 'Geothermal',
};
export const SMARD_LOAD = 410;
const SOLAR = 4068;
const STEADY_RENEWABLES = [1226, 4066, 1228];
const RENEWABLES = [...STEADY_RENEWABLES, 1225, 4067, SOLAR];
const LOAD_FORECAST = 411;
const SOLAR_FORECAST = 125;
/** Onshore wind, solar, offshore wind (Austria has none). */
const FORECASTS = [123, SOLAR_FORECAST, 3791];
export const SMARD_SERIES = [
  ...Object.keys(SMARD_GENERATION).map(Number),
  SMARD_LOAD,
  LOAD_FORECAST,
  ...FORECASTS,
];
/** A source below this share of the largest load may be missing in an interval. */
const SMALL = 0.02;

/** Week files needed for the time from `from` to `to` (epoch ms). */
export function weeksFor(timestamps, from, to) {
  if (!Array.isArray(timestamps)) throw new DataError('smard: no week index');
  return timestamps.filter((t) => Number.isInteger(t) && t + WEEK_MS > from && t <= to);
}

/** Week answers -> Map of unix seconds to value. */
export function smardMap(files) {
  const map = new Map();
  for (const file of files) {
    if (!file || !Array.isArray(file.series)) continue;
    for (const row of file.series) {
      if (!Array.isArray(row) || !Number.isInteger(row[0])) continue;
      if (typeof row[1] === 'number' && Number.isFinite(row[1])) map.set(row[0] / 1000, row[1]);
    }
  }
  return map;
}

/** Every quarter hour from `from` to the last one that has a value in `map`. */
function axis(map, from, label) {
  const end = Math.max(...map.keys());
  const seconds = [];
  for (let t = Math.ceil(from / 1000 / SMARD_STEP) * SMARD_STEP; t <= end; t += SMARD_STEP)
    seconds.push(t);
  if (seconds.length < 2) throw new DataError(`smard ${label}: no current values`);
  return seconds;
}

export function smardPrice(map, from) {
  const seconds = axis(map, from, 'price');
  return {
    unix_seconds: seconds,
    price: seconds.map((t) => map.get(t) ?? null),
    unit: 'EUR/MWh',
    license_info: 'CC BY 4.0, Bundesnetzagentur | SMARD.de',
  };
}

/** `maps` holds one Map per filter id. Energy per quarter hour (MWh) becomes average power (MW). */
export function smardPower(maps, from) {
  const load = maps[SMARD_LOAD];
  if (!load?.size) throw new DataError('smard power: no load');
  const get = (id, t) => {
    const v = maps[id]?.get(t);
    if (v !== undefined) return v;
    // Solar is reported late at night. Where the forecast is zero too, it is zero.
    return id === SOLAR && maps[SOLAR_FORECAST]?.get(t) === 0 ? 0 : null;
  };
  let seconds = axis(load, from, 'power');
  const ids = Object.keys(SMARD_GENERATION)
    .map(Number)
    .filter((id) => maps[id]?.size);
  const limit = SMALL * Math.max(...seconds.map((t) => load.get(t) ?? 0));
  const big = ids.filter((id) => seconds.some((t) => (get(id, t) ?? 0) >= limit));
  // The newest intervals arrive source by source: stop at the last complete one.
  const complete = (t) => load.has(t) && big.every((id) => get(id, t) !== null);
  const last = seconds.findLastIndex(complete);
  if (!big.length || last < 1) throw new DataError('smard power: no complete interval');
  seconds = seconds.slice(0, last + 1);

  const toMw = 3600 / SMARD_STEP;
  const mw = (id) =>
    seconds.map((t) => {
      const v = get(id, t);
      return v === null ? null : v * toMw;
    });
  return {
    unix_seconds: seconds,
    production_types: [
      ...ids.map((id) => ({ name: SMARD_GENERATION[id], data: mw(id) })),
      { name: 'Load', data: mw(SMARD_LOAD) },
      {
        name: 'Renewable share of load',
        data: seconds.map((t) =>
          complete(t) && load.get(t) > 0
            ? (100 * RENEWABLES.reduce((sum, id) => sum + (get(id, t) ?? 0), 0)) / load.get(t)
            : null,
        ),
      },
    ],
  };
}

/**
 * Forecast renewable share: SMARD's wind and solar forecasts plus hydro and biomass, over its load
 * forecast. SMARD has no hydro or biomass forecast; they change slowly, so their average over the last
 * day is used.
 */
export function smardForecast(maps, from) {
  const load = maps[LOAD_FORECAST];
  if (!load?.size) throw new DataError('smard forecast: no load forecast');
  const steady = STEADY_RENEWABLES.reduce((sum, id) => {
    const recent = [...(maps[id] ?? [])].sort((a, b) => a[0] - b[0]).slice(-96);
    return recent.length ? sum + recent.reduce((s, [, v]) => s + v, 0) / recent.length : sum;
  }, 0);
  const parts = FORECASTS.filter((id) => maps[id]?.size);
  if (!parts.includes(123) || !parts.includes(SOLAR_FORECAST))
    throw new DataError('smard forecast: no wind or solar forecast');
  const seconds = axis(load, from, 'forecast');
  return {
    unix_seconds: seconds,
    ren_share: seconds.map((t) => {
      const demand = load.get(t);
      if (!(demand > 0) || parts.some((id) => !maps[id].has(t))) return null;
      return (100 * (steady + parts.reduce((sum, id) => sum + maps[id].get(t), 0))) / demand;
    }),
  };
}
