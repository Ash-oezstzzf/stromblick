import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CO2_FACTORS,
  DataError,
  co2FromPower,
  countryFile,
  isoDay,
  parseForecast,
  parsePower,
  parsePrice,
  regularSeries,
} from './energy-lib.mjs';

const t0 = 1_764_716_400; // a quarter-hour boundary
const seconds = (n, step = 900) => Array.from({ length: n }, (_, i) => t0 + i * step);

test('regularSeries accepts a constant step and rejects gaps', () => {
  assert.deepEqual(regularSeries(seconds(4), 'x'), { start: t0, step: 900 });
  assert.throws(() => regularSeries([t0, t0 + 900, t0 + 2700], 'x'), DataError);
  assert.throws(() => regularSeries([t0], 'x'), DataError);
  assert.throws(() => regularSeries([t0, t0], 'x'), DataError);
});

test('parsePrice keeps negative prices, rounds, and nulls impossible values', () => {
  const p = parsePrice({
    unix_seconds: seconds(4),
    price: [12.345, -3.2, 99999, null],
    unit: 'EUR / MWh',
    license_info: 'CC BY 4.0',
  });
  assert.deepEqual(p.values, [12.35, -3.2, null, null]);
  assert.equal(p.step, 900);
  assert.equal(p.unit, 'EUR/MWh');
});

test('parsePrice rejects wrong units, length mismatch and empty data', () => {
  assert.throws(
    () => parsePrice({ unix_seconds: seconds(2), price: [1, 2], unit: 'ct/kWh' }),
    DataError,
  );
  assert.throws(() => parsePrice({ unix_seconds: seconds(3), price: [1, 2] }), DataError);
  assert.throws(() => parsePrice({ unix_seconds: seconds(2), price: [null, null] }), DataError);
  assert.throws(() => parsePrice(null), DataError);
});

test('parsePower groups sources, ignores negative pumping and trims unreported intervals', () => {
  const raw = {
    unix_seconds: seconds(4),
    production_types: [
      { name: 'Wind onshore', data: [100, 110, null, null] },
      { name: 'Wind offshore', data: [50, 40, null, null] },
      { name: 'Hydro pumped storage', data: [-30, 20, null, null] },
      { name: 'Solar', data: [0, 5, null, null] },
      { name: 'Load', data: [400, 410, 420, 430] },
      { name: 'Renewable share of load', data: [37.5, 120, null, null] },
      { name: 'Cross border electricity trading', data: [-20, 15, null, null] },
      { name: 'Unknown thing', data: [1, 1, 1, 1] },
      { name: 'Broken', data: [1] },
    ],
  };
  const p = parsePower(raw);
  assert.deepEqual(p.groups.wind, [150, 150]);
  assert.deepEqual(p.groups.hydro, [null, 20]);
  assert.deepEqual(p.groups.solar, [0, 5]);
  assert.equal(p.groups.coal, undefined);
  assert.deepEqual(p.load, [400, 410]);
  assert.deepEqual(p.netImport, [-20, 15]);
  assert.deepEqual(p.renewableShare, [37.5, 100]);
});

test('parsePower fails when no generation is reported', () => {
  assert.throws(
    () =>
      parsePower({
        unix_seconds: seconds(3),
        production_types: [{ name: 'Load', data: [1, 2, 3] }],
      }),
    DataError,
  );
});

test('parseForecast clamps to 0-100', () => {
  const f = parseForecast({ unix_seconds: seconds(3, 3600), ren_share: [-1, 55.55, 101] });
  assert.deepEqual(f.values, [0, 55.6, 100]);
  assert.equal(f.step, 3600);
});

test('countryFile keeps an earlier section when a fetch failed, and stamps fresh ones', () => {
  const now = Date.UTC(2026, 11, 3, 12);
  const previous = {
    price: { start: 1, step: 900, values: [1], fetchedAt: '2026-12-03T10:00:00.000Z' },
    power: { broken: true },
  };
  const file = countryFile(
    { id: 'de', zone: 'DE-LU' },
    { price: null, power: null, forecast: { start: 1, step: 900, values: [5] } },
    previous,
    now,
  );
  assert.equal(file.price.fetchedAt, '2026-12-03T10:00:00.000Z');
  assert.equal(file.power, null);
  assert.equal(file.forecast.fetchedAt, '2026-12-03T12:00:00.000Z');
  assert.equal(file.generatedAt, '2026-12-03T12:00:00.000Z');
});

test('isoDay formats UTC days', () => {
  assert.equal(isoDay(Date.UTC(2026, 0, 5, 23, 59)), '2026-01-05');
});

test('co2FromPower weights each source by its generation', () => {
  const power = {
    start: t0,
    step: 900,
    groups: { coal: [500, 0, 100], wind: [500, 1000, 0], solar: [0, 0, 0] },
  };
  const co2 = co2FromPower(power);
  // Half coal, half wind; all wind; all coal.
  assert.deepEqual(co2.values, [Math.round((820 + 11) / 2), 11, 820]);
  assert.equal(co2.unit, 'gCO2eq/kWh');
  assert.equal(co2.start, t0);
  assert.match(co2.method, /IPCC/);
});

test('co2FromPower leaves an interval empty when a large source is missing, not when a tiny one is', () => {
  const co2 = co2FromPower({
    start: t0,
    step: 900,
    groups: { gas: [1000, null, 1000], hydro: [1000, 1000, 1000], other: [5, 5, null] },
  });
  assert.equal(co2.values[1], null);
  assert.ok(co2.values[2] !== null);
});

test('co2FromPower gives null for no generation, and every factor stays in a plausible range', () => {
  assert.equal(co2FromPower({ start: t0, step: 900, groups: { wind: [0, 0] } }), null);
  assert.equal(co2FromPower(null), null);
  for (const v of Object.values(CO2_FACTORS)) assert.ok(v > 0 && v < 1000);
});

test('countryFile keeps the last CO2 section when this run has none', () => {
  const old = {
    co2: { start: t0, step: 900, values: [300], fetchedAt: '2026-12-01T00:00:00.000Z' },
  };
  const file = countryFile(
    { id: 'de', zone: 'DE-LU' },
    { price: null, power: null, forecast: null, co2: null },
    old,
    Date.UTC(2026, 11, 2),
  );
  assert.deepEqual(file.co2, old.co2);
});
