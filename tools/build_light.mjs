// Makes the two small files the map starts with, from the two big ones it used to wait for:
//   data/core.json            names of the countries and regions            (from data/meta.json)
//   data/world-light.geojson  country outlines, simplified to about 20 km  (from data/countries.geojson)
// The big files still load, right after the map is on the screen. Run this again after changing either of them
// (test-save.mjs fails until you do):  node tools/build_light.mjs
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const DATA = new URL('../data/', import.meta.url).pathname;
export const stamp = f => createHash('sha256').update(readFileSync(DATA + f)).digest('hex').slice(0, 12);

export function makeCore() {
  const { countries, states } = JSON.parse(readFileSync(DATA + 'meta.json', 'utf8')), types = [...new Set(Object.values(states).map(s => s.type))];
  return { from: stamp('meta.json'), countries, types, states: Object.entries(states).map(([id, s]) => [id, s.name, s.cid, types.indexOf(s.type)]) };
}
function makeWorld() {
  const dir = mkdtempSync(join(tmpdir(), 'whyb-')), out = join(dir, 'w.geojson');
  try {
    execFileSync('npx', ['-y', 'mapshaper@0.8.29', DATA + 'countries.geojson', '-simplify', 'interval=20000', 'keep-shapes', '-clean', '-o', out, 'precision=0.01', 'format=geojson'], { stdio: 'inherit' });
    const g = JSON.parse(readFileSync(out, 'utf8'));
    return { type: 'FeatureCollection', from: stamp('countries.geojson'), features: g.features.filter(f => f.geometry).map(f => ({ type: 'Feature', properties: { id: f.properties.id }, geometry: f.geometry })) };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
if (import.meta.url === `file://${process.argv[1]}`) {
  writeFileSync(DATA + 'core.json', JSON.stringify(makeCore()));
  writeFileSync(DATA + 'world-light.geojson', JSON.stringify(makeWorld()));
}
