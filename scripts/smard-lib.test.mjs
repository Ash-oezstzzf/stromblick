import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DataError, parseForecast, parsePower, parsePrice } from './energy-lib.mjs';
import { smardForecast, smardMap, smardPower, smardPrice, weeksFor } from './smard-lib.mjs';

const t0 = 1_764_716_400;
const from = t0 * 1000;
const week = (values, start = t0) => ({
  series: values.map((v, i) => [(start + i * 900) * 1000, v]),
});
const map = (values) => smardMap([week(values)]);

test('weeksFor takes every week that touches the range', () => {
  const day = 86_400_000;
  const weeks = [0, 7, 14, 21].map((d) => d * day);
  assert.deepEqual(weeksFor(weeks, 13 * day, 16 * day), [7 * day, 14 * day]);
  assert.throws(() => weeksFor(undefined, 0, 1), DataError);
});

test('smardMap joins weeks and skips empty or broken rows', () => {
  const m = smardMap([week([1, null]), null, week([3], t0 + 1800), { series: [['x', 1], 5] }]);
  assert.deepEqual(
    [...m],
    [
      [t0, 1],
      [t0 + 1800, 3],
    ],
  );
});

test('smardPrice passes the normal price parser and leaves a gap empty', () => {
  const p = parsePrice(smardPrice(map([10, -5.555, null, 30, null]), from));
  assert.deepEqual(p.values, [10, -5.55, null, 30]);
  assert.equal(p.step, 900);
  assert.match(p.license, /SMARD/);
});

test('smardPrice rejects a series that ends before the requested time', () => {
  assert.throws(() => smardPrice(map([1, 2]), from + 86_400_000), DataError);
});

test('smardPower turns quarter-hour energy into power and works out the renewable share', () => {
  const p = parsePower(
    smardPower(
      { 410: map([100, 100]), 4067: map([30, 40]), 4066: map([10, 10]), 4071: map([50, 40]) },
      from,
    ),
  );
  assert.deepEqual(p.groups.wind, [120, 160]);
  assert.deepEqual(p.groups.gas, [200, 160]);
  assert.deepEqual(p.load, [400, 400]);
  assert.deepEqual(p.renewableShare, [40, 50]);
});

test('smardPower stops where a large source is not reported yet', () => {
  const raw = smardPower(
    { 410: map([100, 100, 100]), 4067: map([30, 40, null]), 4071: map([50, 40, 45]) },
    from,
  );
  assert.equal(raw.unix_seconds.length, 2);
});

test('smardPower counts unreported solar as zero only when the forecast is zero', () => {
  const maps = (forecast) => ({
    410: map([100, 100, 100]),
    4067: map([30, 30, 30]),
    4068: map([20, 0, null]),
    125: map(forecast),
  });
  assert.equal(smardPower(maps([20, 0, 0]), from).unix_seconds.length, 3);
  assert.equal(smardPower(maps([20, 0, 15]), from).unix_seconds.length, 2);
});

test('smardForecast adds steady hydro and biomass to the wind and solar forecast', () => {
  const maps = {
    411: map([100, 100, 50]),
    123: map([20, 30, 60]),
    125: map([10, 0, 0]),
    1226: map([4, 6, 5]),
    4066: map([5, 5, 5]),
  };
  assert.deepEqual(parseForecast(smardForecast(maps, from)).values, [40, 40, 100]);
  assert.throws(() => smardForecast({ ...maps, 123: undefined }, from), DataError);
});
