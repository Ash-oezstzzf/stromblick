#!/usr/bin/env node
// Writes fixture data to public/data for offline development: npm run data:fixture
import { mkdir, writeFile } from 'node:fs/promises';
import { COUNTRIES } from './energy-lib.mjs';
import { fixtureCountry, fixtureIndex } from './fixture.mjs';

const out = process.argv[2] ?? 'public/data';
await mkdir(out, { recursive: true });
for (const { id } of COUNTRIES)
  await writeFile(`${out}/${id}.json`, JSON.stringify(fixtureCountry(id)));
await writeFile(`${out}/index.json`, JSON.stringify(fixtureIndex()));
console.log(`Fixture data written to ${out}`);
