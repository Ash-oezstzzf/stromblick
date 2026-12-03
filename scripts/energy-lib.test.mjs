import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DataError,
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
