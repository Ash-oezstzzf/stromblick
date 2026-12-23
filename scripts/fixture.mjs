// Deterministic, realistic-looking data for end-to-end tests and offline development.
// The shape matches what fetch-data.mjs writes, so the app cannot tell the difference.
import { COUNTRIES, co2FromPower } from './energy-lib.mjs';

/** Midnight in Berlin (as unix seconds) of the day containing `nowMs`. */
function berlinMidnight(nowMs) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Berlin',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(nowMs));
  const get = (t) => Number(parts.find((p) => p.type === t).value);
  const wall = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'));
  const offsetHours = Math.round((wall - Math.floor(nowMs / 60_000) * 60_000) / 3_600_000);
  return (
    Math.floor(Date.UTC(get('year'), get('month') - 1, get('day')) / 1000) - offsetHours * 3600
  );
}

export function fixtureCountry(id, nowMs = Date.now()) {
  const country = COUNTRIES.find((c) => c.id === id);
  const start = berlinMidnight(nowMs);
  const scale = { de: 1, at: 0.13, ch: 0.12 }[id];
  const stamp = new Date(nowMs).toISOString();
  const hourOf = (i) => (i * 0.25) % 24;
  const sun = (h) => Math.max(0, Math.sin(((h - 7) / 10) * Math.PI));

  // Two days of 15-minute prices: high in the evening, negative around midday on day two.
  const price = Array.from({ length: 192 }, (_, i) => {
    const h = hourOf(i);
    const base =
      85 + 40 * Math.sin(((h - 13) / 24) * 2 * Math.PI) - 70 * sun(h) * (i >= 96 ? 1.4 : 1);
    return Math.round(base * 100) / 100;
  });
  const elapsed = Math.max(2, Math.min(96, Math.floor((nowMs / 1000 - start) / 900)));
  const series = (f) => Array.from({ length: elapsed }, (_, i) => Math.round(f(hourOf(i)) * scale));
  const groups = {
    coal: series((h) => 9000 - 3000 * sun(h)),
    gas: series((h) => 6000 - 2000 * sun(h)),
    hydro: series(() => 2000),
    biomass: series(() => 4500),
    wind: series((h) => 12000 + 3000 * Math.cos(h / 4)),
    solar: series((h) => 30000 * sun(h)),
    other: series(() => 1200),
  };
  const total = (i) => Object.values(groups).reduce((s, g) => s + g[i], 0);
  const load = Array.from({ length: elapsed }, (_, i) => Math.round(total(i) * 1.05));
  const renewable = (i) => groups.hydro[i] + groups.biomass[i] + groups.wind[i] + groups.solar[i];

  const power = {
    start,
    step: 900,
    groups,
    load,
    netImport: load.map((l, i) => l - total(i)),
    renewableShare: load.map((l, i) => Math.round((renewable(i) / l) * 1000) / 10),
    fetchedAt: stamp,
  };

  return {
    version: 1,
    country: id,
    zone: country.zone,
    generatedAt: stamp,
    price: {
      start,
      step: 900,
      unit: 'EUR/MWh',
      values: price,
      license: 'CC BY 4.0 (fixture)',
      fetchedAt: stamp,
    },
    power,
    co2: { ...co2FromPower(power), fetchedAt: stamp },
    forecast: {
      start,
      step: 900,
      values: Array.from(
        { length: 192 },
        (_, i) => Math.round((45 + 35 * sun(hourOf(i))) * 10) / 10,
      ),
      fetchedAt: stamp,
    },
  };
}

export function fixtureIndex(nowMs = Date.now()) {
  return {
    version: 1,
    generatedAt: new Date(nowMs).toISOString(),
    countries: COUNTRIES.map((c) => ({ id: c.id, zone: c.zone, complete: true })),
  };
}
