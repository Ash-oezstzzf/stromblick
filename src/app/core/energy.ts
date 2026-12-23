// Domain logic for the dashboard: validating the published data files and the calculations
// behind the tiles and the planner. Pure functions only, so all of it is unit-tested.

export const COUNTRY_IDS = ['de', 'at', 'ch'] as const;
export type CountryId = (typeof COUNTRY_IDS)[number];

export function isCountryId(value: unknown): value is CountryId {
  return COUNTRY_IDS.includes(value as CountryId);
}

/** Stacking order of the mix chart. It follows the validated colour order, so neighbours stay distinguishable. */
export const MIX_ORDER = [
  'hydro',
  'gas',
  'wind',
  'solar',
  'other',
  'biomass',
  'nuclear',
  'coal',
] as const;
export type MixGroup = (typeof MIX_ORDER)[number];

export type Values = (number | null)[];

export interface Series {
  /** Unix seconds of the first interval. */
  start: number;
  /** Interval length in seconds (900 or 3600). */
  step: number;
  values: Values;
  fetchedAt: string;
}

export interface PowerData {
  start: number;
  step: number;
  groups: Partial<Record<MixGroup, Values>>;
  load: Values | null;
  netImport: Values | null;
  renewableShare: Values | null;
  fetchedAt: string;
}

export interface CountryData {
  country: CountryId;
  generatedAt: string;
  /** Day-ahead price in EUR/MWh. */
  price: Series | null;
  power: PowerData | null;
  /** Forecast renewable share of load, in percent. */
  forecast: Series | null;
  /**
   * Estimated life-cycle CO2 intensity of the power generated, in gCO2eq/kWh, for the hours already
   * measured. There is no forecast. Null in files written before it was added.
   */
  co2: Series | null;
}

export interface Point {
  /** Start of the interval, epoch milliseconds. */
  t: number;
  v: number | null;
}

export type KnownPoint = Point & { v: number };

export interface Window {
  start: number;
  end: number;
  average: number;
}

export class InvalidDataError extends Error {}

// ---------- validation ----------

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isValues = (v: unknown): v is Values =>
  Array.isArray(v) && v.every((x) => x === null || (typeof x === 'number' && Number.isFinite(x)));
const isTiming = (o: Record<string, unknown>) =>
  Number.isInteger(o['start']) &&
  Number.isInteger(o['step']) &&
  (o['step'] as number) > 0 &&
  typeof o['fetchedAt'] === 'string' &&
  !Number.isNaN(Date.parse(o['fetchedAt'] as string));

function series(raw: unknown): Series | null {
  if (!isRecord(raw) || !isTiming(raw) || !isValues(raw['values'])) return null;
  return {
    start: raw['start'] as number,
    step: raw['step'] as number,
    values: raw['values'],
    fetchedAt: raw['fetchedAt'] as string,
  };
}

function power(raw: unknown): PowerData | null {
  if (!isRecord(raw) || !isTiming(raw) || !isRecord(raw['groups'])) return null;
  const groups: Partial<Record<MixGroup, Values>> = {};
  for (const key of MIX_ORDER) {
    const values = raw['groups'][key];
    if (isValues(values)) groups[key] = values;
  }
  const optional = (v: unknown) => (isValues(v) ? v : null);
  return {
    start: raw['start'] as number,
    step: raw['step'] as number,
    groups,
    load: optional(raw['load']),
    netImport: optional(raw['netImport']),
    renewableShare: optional(raw['renewableShare']),
    fetchedAt: raw['fetchedAt'] as string,
  };
}

/** Above this (g/kWh) a CO2 value is a data error; an all-coal grid stays below 1000. */
export const CO2_MAX = 1200;

function co2(raw: unknown): Series | null {
  const s = series(raw);
  if (!s) return null;
  const values = s.values.map((v) => (v === null || v < 0 || v > CO2_MAX ? null : v));
  return values.some((v) => v !== null) ? { ...s, values } : null;
}

/** Checks a published country file. A broken section becomes null; a broken file throws. */
export function parseCountryData(raw: unknown): CountryData {
  if (
    !isRecord(raw) ||
    raw['version'] !== 1 ||
    !isCountryId(raw['country']) ||
    typeof raw['generatedAt'] !== 'string'
  ) {
    throw new InvalidDataError('Unrecognised data file');
  }
  return {
    country: raw['country'],
    generatedAt: raw['generatedAt'],
    price: series(raw['price']),
    power: power(raw['power']),
    forecast: series(raw['forecast']),
    co2: co2(raw['co2']),
  };
}

// ---------- time ----------

const dayFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Berlin',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** Calendar day in Central European time ("2026-12-03"); markets in DE, AT and CH all trade on it. */
export function cetDay(ms: number): string {
  return dayFormat.format(ms);
}

/** The CET day after `day`, robust to daylight-saving changes. */
export function nextDay(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}

export function toPoints(s: { start: number; step: number; values: Values }): Point[] {
  return s.values.map((v, i) => ({ t: (s.start + i * s.step) * 1000, v }));
}

export function pointsOnDay(points: Point[], day: string): Point[] {
  return points.filter((p) => cetDay(p.t) === day);
}

/** The interval that contains `now`, if it has a value. */
export function valueAt(
  s: { start: number; step: number; values: Values },
  now: number,
): KnownPoint | null {
  const i = Math.floor((now / 1000 - s.start) / s.step);
  const v = s.values[i];
  return i >= 0 && v !== null && v !== undefined ? { t: (s.start + i * s.step) * 1000, v } : null;
}

/** The newest interval that has a value. */
export function latest(s: { start: number; step: number; values: Values }): KnownPoint | null {
  for (let i = s.values.length - 1; i >= 0; i--) {
    const v = s.values[i];
    if (v !== null) return { t: (s.start + i * s.step) * 1000, v };
  }
  return null;
}

export interface Stats {
  min: Point & { v: number };
  max: Point & { v: number };
  average: number;
  count: number;
}

export function stats(points: Point[]): Stats | null {
  const known = points.filter((p): p is Point & { v: number } => p.v !== null);
  if (!known.length) return null;
  let min = known[0],
    max = known[0],
    sum = 0;
  for (const p of known) {
    if (p.v < min.v) min = p;
    if (p.v > max.v) max = p;
    sum += p.v;
  }
  return { min, max, average: sum / known.length, count: known.length };
}

/**
 * The contiguous window of `hours` with the lowest ('min') or highest ('max') average value,
 * starting no earlier than the interval that contains `from`. Windows with gaps are skipped;
 * ties go to the earliest window.
 */
export function bestWindow(
  s: { start: number; step: number; values: Values },
  hours: number,
  from: number,
  mode: 'min' | 'max',
): Window | null {
  const n = Math.round((hours * 3600) / s.step);
  if (n < 1) return null;
  const first = Math.max(0, Math.floor((from / 1000 - s.start) / s.step));
  let best: { i: number; sum: number } | null = null;
  let sum = 0,
    gaps = 0;
  for (let i = first; i < s.values.length; i++) {
    const v = s.values[i];
    if (v === null) gaps++;
    else sum += v;
    const leaving = i - n;
    if (leaving >= first) {
      const old = s.values[leaving];
      if (old === null) gaps--;
      else sum -= old;
    }
    if (i - first + 1 >= n && gaps === 0) {
      const better = !best || (mode === 'min' ? sum < best.sum - 1e-9 : sum > best.sum + 1e-9);
      if (better) best = { i: i - n + 1, sum };
    }
  }
  if (!best) return null;
  const start = (s.start + best.i * s.step) * 1000;
  return { start, end: start + n * s.step * 1000, average: best.sum / n };
}

/** Averages points into whole hours (for the data tables). */
export function hourly(points: Point[]): Point[] {
  const buckets = new Map<number, number[]>();
  for (const p of points) {
    const hour = Math.floor(p.t / 3_600_000) * 3_600_000;
    if (!buckets.has(hour)) buckets.set(hour, []);
    if (p.v !== null) buckets.get(hour)!.push(p.v);
  }
  return [...buckets].map(([t, vs]) => ({
    t,
    v: vs.length ? vs.reduce((a, b) => a + b, 0) / vs.length : null,
  }));
}

/** Day-ahead prices come in EUR/MWh; households think in ct/kWh. 1 EUR/MWh = 0.1 ct/kWh. */
export const toCentsPerKwh = (eurPerMwh: number) => eurPerMwh / 10;

/** The pipeline runs hourly; GitHub may delay scheduled runs, so allow three hours before warning. */
export const STALE_AFTER_MS = 3 * 3_600_000;

export function isStale(fetchedAt: string, now: number): boolean {
  return now - Date.parse(fetchedAt) > STALE_AFTER_MS;
}

/** Tomorrow's prices exist once the day-ahead auction (about 12:00 CET) has been published. */
export function hasDay(points: Point[], day: string): boolean {
  return pointsOnDay(points, day).filter((p) => p.v !== null).length >= 20;
}

/** localStorage key for the last country viewed, so "/" opens it again. */
export const LAST_COUNTRY_KEY = 'stromblick-country';

export type PriceLevel = 'low' | 'mid' | 'high';

/** Where a value sits among others (a price in its day, CO2 in the last 24 h): lowest, middle or highest third. */
export function priceLevel(value: number, day: Point[]): PriceLevel | null {
  const values = day.flatMap((p) => (p.v === null ? [] : [p.v])).sort((a, b) => a - b);
  if (values.length < 8) return null;
  const at = (q: number) => values[Math.min(values.length - 1, Math.floor(q * values.length))];
  return value <= at(1 / 3) ? 'low' : value >= at(2 / 3) ? 'high' : 'mid';
}
