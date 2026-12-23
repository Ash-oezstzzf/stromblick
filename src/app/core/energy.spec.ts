import { describe, expect, it } from 'vitest';
import { niceTicks } from '../charts/scale';
import {
  InvalidDataError,
  bestWindow,
  cetDay,
  hasDay,
  hourly,
  isStale,
  latest,
  nextDay,
  parseCountryData,
  pointsOnDay,
  priceLevel,
  stats,
  toPoints,
  valueAt,
} from './energy';

const start = Date.UTC(2026, 11, 2, 23) / 1000; // 3 Dec 2026, 00:00 CET
const quarter = (values: (number | null)[]) => ({
  start,
  step: 900,
  values,
  fetchedAt: '2026-12-03T10:00:00Z',
});

describe('parseCountryData', () => {
  it('reads the CO2 estimate, drops impossible values, and loads older files without it', () => {
    const base = { version: 1, country: 'de', generatedAt: 'x', price: quarter([1, 2]) };
    const data = parseCountryData({ ...base, co2: quarter([350, -5, 5000, null, 120]) });
    expect(data.co2?.values).toEqual([350, null, null, null, 120]);
    const old = parseCountryData(base);
    expect(old.co2).toBeNull();
    expect(old.price?.values).toEqual([1, 2]);
    expect(parseCountryData({ ...base, co2: quarter([9999]) }).co2).toBeNull();
    expect(parseCountryData({ ...base, co2: 'broken' }).co2).toBeNull();
  });

  it('accepts a valid file and drops broken sections', () => {
    const data = parseCountryData({
      version: 1,
      country: 'de',
      generatedAt: 'x',
      price: quarter([1, 2]),
      power: { start, step: 900 },
      forecast: { ...quarter([1]), values: ['a'] },
    });
    expect(data.price?.values).toEqual([1, 2]);
    expect(data.power).toBeNull();
    expect(data.forecast).toBeNull();
  });

  it('keeps only known generation groups', () => {
    const data = parseCountryData({
      version: 1,
      country: 'ch',
      generatedAt: 'x',
      power: { ...quarter([]), groups: { solar: [1, null], unicorn: [5], wind: 'no' } },
    });
    expect(data.power?.groups).toEqual({ solar: [1, null] });
  });

  it('rejects unknown versions and countries', () => {
    expect(() => parseCountryData({ version: 2, country: 'de', generatedAt: 'x' })).toThrow(
      InvalidDataError,
    );
    expect(() => parseCountryData({ version: 1, country: 'fr', generatedAt: 'x' })).toThrow(
      InvalidDataError,
    );
    expect(() => parseCountryData('<html>')).toThrow(InvalidDataError);
  });
});

describe('time helpers', () => {
  it('uses the CET calendar day, including across daylight-saving time', () => {
    expect(cetDay(Date.UTC(2026, 11, 2, 23, 30))).toBe('2026-12-03');
    expect(cetDay(Date.UTC(2026, 6, 1, 22, 30))).toBe('2026-07-02');
    expect(nextDay('2026-03-28')).toBe('2026-03-29');
    expect(nextDay('2026-12-31')).toBe('2027-01-01');
  });

  it('splits points by day and finds the value now', () => {
    const s = quarter([10, 20, null, 40]);
    expect(pointsOnDay(toPoints(s), '2026-12-03')).toHaveLength(4);
    expect(valueAt(s, start * 1000 + 950_000)).toEqual({ t: (start + 900) * 1000, v: 20 });
    expect(valueAt(s, start * 1000 + 1_900_000)).toBeNull();
    expect(valueAt(s, start * 1000 - 1)).toBeNull();
    expect(latest(s)?.v).toBe(40);
  });

  it('knows whether a whole day of prices is published', () => {
    const points = toPoints(quarter(new Array(96).fill(5)));
    expect(hasDay(points, '2026-12-03')).toBe(true);
    expect(hasDay(points, '2026-12-04')).toBe(false);
  });

  it('warns after three hours without fresh data', () => {
    const fetched = '2026-12-03T10:00:00Z';
    expect(isStale(fetched, Date.parse(fetched) + 2 * 3_600_000)).toBe(false);
    expect(isStale(fetched, Date.parse(fetched) + 4 * 3_600_000)).toBe(true);
  });
});

describe('stats and windows', () => {
  it('finds min, max and average, ignoring gaps', () => {
    const s = stats(toPoints(quarter([5, null, -2, 9])))!;
    expect(s.min.v).toBe(-2);
    expect(s.max.v).toBe(9);
    expect(s.average).toBe(4);
    expect(stats([])).toBeNull();
  });

  it('finds the cheapest window from now on', () => {
    const s = quarter([1, 1, 9, 2, 2, 3, 0, 9]);
    // Half-hour windows (2 quarters). From the start: [1,1] is cheapest.
    expect(bestWindow(s, 0.5, start * 1000, 'min')).toEqual({
      start: start * 1000,
      end: (start + 1800) * 1000,
      average: 1,
    });
    // From the fourth interval on: [2,2]=2 vs [3,0]=1.5 → the later one.
    expect(bestWindow(s, 0.5, (start + 3 * 900) * 1000 + 10, 'min')?.average).toBe(1.5);
    expect(bestWindow(s, 0.5, start * 1000, 'max')?.average).toBe(5.5);
  });

  it('skips windows with gaps and returns null when none fits', () => {
    const s = quarter([1, null, 5, 5]);
    expect(bestWindow(s, 0.5, start * 1000, 'min')?.average).toBe(5);
    expect(bestWindow(s, 2, start * 1000, 'min')).toBeNull();
  });

  it('handles hourly data with negative prices', () => {
    const s = { ...quarter([4, -10, -5, 3]), step: 3600 };
    expect(bestWindow(s, 2, start * 1000, 'min')).toMatchObject({
      average: -7.5,
      start: (start + 3600) * 1000,
    });
  });

  it('averages into hours', () => {
    expect(hourly(toPoints(quarter([1, 2, 3, null, 8]))).map((p) => p.v)).toEqual([2, 8]);
  });
});

describe('niceTicks', () => {
  it('includes zero and covers the range with round steps', () => {
    expect(niceTicks(12, 87)).toEqual([0, 25, 50, 75, 100]);
    expect(niceTicks(-12, 30)).toEqual([-20, 0, 20, 40]);
    expect(niceTicks(0, 0)).toEqual([0, 1]);
  });
});

describe('priceLevel', () => {
  const day = toPoints(quarter([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]));
  it('places a price in the lower, middle or upper third of the day', () => {
    expect(priceLevel(2, day)).toBe('low');
    expect(priceLevel(6, day)).toBe('mid');
    expect(priceLevel(11, day)).toBe('high');
  });
  it('needs enough values', () => {
    expect(priceLevel(5, day.slice(0, 4))).toBeNull();
  });
});
