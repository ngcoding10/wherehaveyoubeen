#!/usr/bin/env node
// Builds the static, indexable pages from data/ and js/landmarks.js:
//   country/<slug>/index.html   one page per country (about 200)
//   country/index.html          A–Z hub of every country page
//   wonders/index.html          the wonders, by kind; wonders/<kind>/ lists every one of that kind
//   guides/index.html           the guides; guides/<name>/ is written in tools/guides/<name>.html
//   assets/sprites/<id>.svg     every wonder's pixel sprite as a crisp SVG
//   assets/world-pixel.svg      pixel world map for the country hub
//   assets/world-example.svg    the same map with a sample logbook, for the landing view
//   assets/starfield.svg        static star tile for pages that don't run the app
//   sitemap.xml                 keeps any non-country URLs already there, then lists every page
//
// Usage:  node tools/build_pages.mjs            (from the repo root, no npm install needed)
// Write-ups live in data/country-text/<ID>.json; a country without one still gets a page built
// from data alone. The words on the wonder pages are in tools/wonders/<kind>.html. tools/place-fixes.mjs leaves
// stray records out of the lists on the pages. Pages are plain HTML + one small stylesheet (css/country.css), no map engine.

import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { PAGE_IDS, UN195, NAMES, SLUGS, slugify, loadMeta, landNeighbours, haversine } from './country-list.mjs';
import { LANDMARKS, CATEGORIES } from '../js/landmarks.js';
import { NOT_TOWNS, NOT_AN_END, REGION_NAMES, BORDER_NOTES } from './place-fixes.mjs';
import { SPRITES, SWAPS, PALETTE, OUTLINE, normalize, ICONS, loadSprites } from '../js/sprites.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SITE = 'https://ngcoding10.github.io/wherehaveyoubeen/';
const BUILD_DATE = new Date().toISOString().slice(0, 10);

await loadSprites();
const meta = loadMeta(ROOT);
const geo = JSON.parse(readFileSync(join(ROOT, 'data/countries.geojson'), 'utf8'));
geo.features = geo.features.filter(f => f.geometry);
const FEAT = Object.fromEntries(geo.features.map(f => [f.properties.id, f]));
for (const f of geo.features) f._polys = polysOf(f.geometry).map(p => ({ rings: p, bbox: ringBBox(p[0]) }));
const NB = landNeighbours(geo);
const major = JSON.parse(readFileSync(join(ROOT, 'data/cities_major.json'), 'utf8'));

const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const nf = n => n.toLocaleString('en-GB');
const ids = PAGE_IDS.filter(id => meta.countries[id]);
// Natural Earth files a few island nations under "Seven seas"; pages group them with their usual continent.
const CONT_FIX = { MV: 'Asia', MU: 'Africa', SC: 'Africa' };
for (const [id, cont] of Object.entries(CONT_FIX)) if (meta.countries[id]) meta.countries[id] = { ...meta.countries[id], cont, sub: meta.countries[id].sub?.startsWith('Seven') ? '' : meta.countries[id].sub };
const nameOf = id => NAMES[id] || meta.countries[id]?.long || meta.countries[id]?.name || id;
const slugOf = id => SLUGS[id] || slugify(nameOf(id));
const PAGES = Object.fromEntries(ids.map(id => [id, slugOf(id)]));
{ const seen = new Set(); for (const s of Object.values(PAGES)) { if (seen.has(s)) throw new Error('duplicate slug ' + s); seen.add(s); } }

// ───────────────────────── geometry ─────────────────────────
function polysOf(g) { return g.type === 'Polygon' ? [g.coordinates] : g.coordinates; }
function ringBBox(r) { let a = 180, b = 90, c = -180, d = -90; for (const [x, y] of r) { if (x < a) a = x; if (x > c) c = x; if (y < b) b = y; if (y > d) d = y; } return [a, b, c, d]; }
function inRing(x, y, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function inFeature(f, x, y) {
  for (const p of f._polys) {
    const b = p.bbox; if (x < b[0] || x > b[2] || y < b[1] || y > b[3]) continue;
    if (inRing(x, y, p.rings[0]) && !p.rings.slice(1).some(h => inRing(x, y, h))) return true;
  }
  return false;
}
function polyArea(r) { let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] + r[i][0]) * (r[j][1] - r[i][1]); return Math.abs(a / 2); }

/** Map frame for a country: its whole bbox when compact, otherwise the bbox of its biggest polygon. */
function frameFor(id) {
  const c = meta.countries[id], f = FEAT[id];
  let b = c.bbox;
  if (id === 'AQ') return 'polar';
  if (f && (b[2] - b[0] > 45 || b[3] - b[1] > 35)) {
    const big = f._polys.slice().sort((p, q) => polyArea(q.rings[0]) - polyArea(p.rings[0]))[0];
    b = big.bbox;
    if (id === 'US') b = [-125, 24, -66.5, 49.5];
    if (id === 'RU') b = [27, 41, 180, 78];
    if (id === 'FR') b = [-5.5, 41.2, 9.8, 51.2];
    if (id === 'NZ') b = [166, -47.5, 179, -34];
  }
  const minW = 1.6, minH = 1.0; // microstates: show them in context, marked with a ring
  if (b[2] - b[0] < minW && b[3] - b[1] < minH) { const cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2; b = [cx - minW / 2, cy - minH / 2, cx + minW / 2, cy + minH / 2]; }
  return padFrame(b, 0.22, 1.6);
}
function padFrame([x0, y0, x1, y1], pad, aspect) {
  let w = Math.max(x1 - x0, 0.04), h = Math.max(y1 - y0, 0.03);
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  w *= 1 + pad * 2; h *= 1 + pad * 2;
  const k = Math.cos(cy * Math.PI / 180);
  if ((w * k) / h > aspect) h = (w * k) / aspect; else w = (h * aspect) / k;
  h = Math.min(h, 170);
  return [cx - w / 2, Math.max(-90, cy - h / 2), cx + w / 2, Math.min(90, cy + h / 2)];
}

// pixel map palette — one light source, top-left: lit edges up/left, shade down/right
const MAPC = { sea: '#0b1a33', seaDot: '#12284a', land: '#2c4466', landLit: '#3c5880', landShade: '#20344f', border: '#172a44',
  me: '#3b82f6', meLit: '#8cc0ff', meShade: '#1f4ea8', wonder: '#ff8a3d', wonderEdge: '#1e1830' };

/**
 * Rasterise the frame into a W×H grid of cells and return an SVG string.
 * opts.highlight: ids drawn in the logbook blue; opts.wonders: [{lat,lon}] drawn as orange pixels.
 */
function pixelMap(frame, { W = 80, H = 50, highlight = [], wonders = [], ensure = [], label = '', cls = 'pixmap', dot = 2 } = {}) {
  const polar = frame === 'polar';
  if (polar) { frame = [-180, -90, 180, -50]; W = H = 56; }
  const [x0, y0, x1, y1] = frame;
  // polar: azimuthal equidistant around the South Pole, radius = 40° of latitude
  const toLL = (i, j) => {
    if (!polar) return [x0 + ((i + 0.5) * (x1 - x0)) / W, y1 - ((j + 0.5) * (y1 - y0)) / H];
    const u = ((i + 0.5) / W) * 2 - 1, v = ((j + 0.5) / H) * 2 - 1, r = Math.hypot(u, v);
    return [Math.atan2(u, v) * 180 / Math.PI, -90 + r * 40];
  };
  const fs = geo.features.filter(f => f._polys.some(p => !(p.bbox[2] < x0 || p.bbox[0] > x1 || p.bbox[3] < y0 || p.bbox[1] > y1)));
  const hi = new Set(highlight);
  const order = fs.sort((a, b) => (hi.has(b.properties.id) ? 1 : 0) - (hi.has(a.properties.id) ? 1 : 0));
  const grid = Array.from({ length: H }, () => Array(W).fill(null));
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const [x, y] = toLL(i, j);
    if (y > -50 && polar) continue;
    for (const f of order) if (inFeature(f, x, y)) { grid[j][i] = f.properties.id; break; }
  }
  const cellOf = (lon, lat) => {
    if (!polar) return [Math.floor(((lon - x0) / (x1 - x0)) * W), Math.floor(((y1 - lat) / (y1 - y0)) * H)];
    const r = (lat + 90) / 40, a = lon * Math.PI / 180;
    return [Math.floor(((Math.sin(a) * r + 1) / 2) * W), Math.floor(((Math.cos(a) * r + 1) / 2) * H)];
  };
  // tiny islands and microstates: make sure each highlighted polygon shows at least one pixel
  for (const id of ensure) for (const p of FEAT[id]?._polys || []) {
    const [i, j] = cellOf((p.bbox[0] + p.bbox[2]) / 2, (p.bbox[1] + p.bbox[3]) / 2);
    if (i >= 0 && i < W && j >= 0 && j < H) grid[j][i] = id;
  }
  const col = Array.from({ length: H }, () => Array(W).fill(MAPC.sea));
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const g = grid[j][i];
    if (!g) { if ((i * 7 + j * 13) % 23 === 0) col[j][i] = MAPC.seaDot; continue; }
    const up = grid[j - 1]?.[i], left = grid[j][i - 1], down = grid[j + 1]?.[i], right = grid[j][i + 1];
    if (hi.has(g)) col[j][i] = (!hi.has(up) || !hi.has(left)) ? MAPC.meLit : (!hi.has(down) || !hi.has(right)) ? MAPC.meShade : MAPC.me;
    else if ((right && right !== g && !hi.has(right)) || (down && down !== g && !hi.has(down))) col[j][i] = MAPC.border;
    else col[j][i] = (!up || !left) ? MAPC.landLit : (!down || !right) ? MAPC.landShade : MAPC.land;
  }
  const extra = [];
  for (const id of ensure) {
    let n = 0, si = 0, sj = 0;
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) if (grid[j][i] === id) { n++; si += i; sj += j; }
    if (n && n < 6) { const ci = Math.round(si / n), cj = Math.round(sj / n); extra.push(`<rect x="${ci - 3.5}" y="${cj - 3.5}" width="8" height="8" fill="none" stroke="${MAPC.meLit}" stroke-width="1"/>`); }
  }
  for (const w of wonders) {
    const [i, j] = cellOf(w.lon, w.lat);
    if (i < 0 || i >= W || j < 0 || j >= H) continue;
    extra.push(dot === 2 ? `<rect class="pm-w" x="${i - 0.5}" y="${j - 0.5}" width="2" height="2" fill="${MAPC.wonder}" stroke="${MAPC.wonderEdge}" stroke-width=".5"/>` : `<rect x="${i}" y="${j}" width="1" height="1" fill="${MAPC.wonder}"/>`);
  }
  return `<svg class="${cls}" viewBox="0 0 ${W} ${H}" width="${W * 8}" height="${H * 8}" shape-rendering="crispEdges" role="img" aria-label="${esc(label)}" preserveAspectRatio="xMidYMid meet">${runsToPaths(col, W, H)}${extra.join('')}</svg>`;
}
function runsToPaths(col, W, H) {
  const by = new Map();
  for (let j = 0; j < H; j++) {
    let i = 0;
    while (i < W) {
      const c = col[j][i]; let n = 1;
      while (i + n < W && col[j][i + n] === c) n++;
      if (!by.has(c)) by.set(c, []);
      by.get(c).push(`M${i} ${j}h${n}v1h-${n}z`);
      i += n;
    }
  }
  return [...by].map(([c, d]) => `<path fill="${c}" d="${d.join('')}"/>`).join('');
}

// ───────────────────────── sprites ─────────────────────────
function spriteGrid(key) {
  const [base, swapName] = key.split('|');
  const swap = SWAPS[swapName] || {};
  const rows = normalize(SPRITES[base] || SPRITES.ruins).map(r => [...r].map(ch => swap[ch] || ch).join(''));
  const g = Array.from({ length: 18 }, () => Array(18).fill(null));
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) { const ch = rows[y][x]; if (ch && ch !== '.') g[y + 1][x + 1] = PALETTE[ch] || '#ff00ff'; }
  const out = g.map(r => r.slice());
  for (let y = 0; y < 18; y++) for (let x = 0; x < 18; x++) if (!g[y][x] && [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => g[y + dy]?.[x + dx])) out[y][x] = OUTLINE;
  return out;
}
function gridSVG(grid, title) {
  const H = grid.length, W = grid[0].length;
  const col = grid.map(r => r.map(c => c || 'none'));
  const paths = runsToPaths(col, W, H).replace(/<path fill="none"[^>]*\/>/, '');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W * 4}" height="${H * 4}" shape-rendering="crispEdges">${title ? `<title>${esc(title)}</title>` : ''}${paths}</svg>`;
}
function iconGrid(name, color) {
  return ICONS[name].map(r => [...r].map(ch => ch === '.' ? null : ch === 'X' ? color : ch === 'K' ? OUTLINE : (PALETTE[ch] || '#f0f')));
}

// ───────────────────────── text helpers ─────────────────────────
function loadText(id) {
  const p = join(ROOT, 'data/country-text', id + '.json');
  if (!existsSync(p)) return null;
  try { return JSON.parse(readFileSync(p, 'utf8')); } catch (e) { console.warn('bad text file', id, e.message); return null; }
}
const list = a => a.length <= 1 ? (a[0] || '') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];
function citiesOf(id) {
  const p = join(ROOT, 'data/cities', id + '.json');
  if (!existsSync(p)) return { states: [], cities: [] };
  return JSON.parse(readFileSync(p, 'utf8'));
}
const regionName = s => REGION_NAMES[s] || s;
/** A country's towns, biggest first, without stray records and with each name once. */
function townsOf(id, cities) {
  const skip = NOT_TOWNS[id], seen = new Set();
  return cities.slice().sort((a, b) => b[4] - a[4]).filter(c => {
    const k = c[1].toLowerCase();
    if (skip?.has(c[1]) || seen.has(k)) return false;
    seen.add(k); return true;
  });
}
const SIGHTS = JSON.parse(readFileSync(join(ROOT, 'data/sights.json'), 'utf8')).map(([id, name, cc, lat, lon, , gid]) => ({ id, name, cc, lat, lon, gid }));
const ordinal = n => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');
/** Two significant figures: the map's borders are simplified, so more would be made up. */
const roughly = n => { const p = 10 ** Math.max(0, Math.floor(Math.log10(n)) - 1); return Math.round(n / p) * p; };
const people = n => n >= 1e9 ? `${(n / 1e9).toFixed(1)} billion` : n >= 1e7 ? `${Math.round(n / 1e6)} million` : n >= 1e6 ? `${(n / 1e6).toFixed(1).replace(/\.0$/, '')} million` : nf(roughly(n));
const km = (a, b) => haversine(a.lat, a.lon, b.lat, b.lon);
const kmText = d => d < 1 ? 'less than a kilometre' : 'about ' + kmNumber(d);
const kmNumber = d => d < 10 ? `${d.toFixed(1).replace(/\.0$/, '')} km` : `${nf(d < 100 ? Math.round(d) : Math.round(d / 10) * 10)} km`;
const THE = new Set(['BS', 'CF', 'CG', 'CD', 'DO', 'KM', 'MH', 'MV', 'NL', 'PH', 'SC', 'SB', 'AE', 'GB', 'US']);
/** The name as it reads inside a sentence: "the Netherlands", "The Gambia". */
const inText = id => (THE.has(id) ? 'the ' : '') + nameOf(id);
const cap1 = s => s[0].toUpperCase() + s.slice(1);
const poss = s => s + (/s$/.test(s) ? '’' : '’s');
const BY_AREA = UN195.filter(id => meta.countries[id]).sort((a, b) => meta.countries[b].area - meta.countries[a].area);

/** A few sentences of measurements worked out from the map data. */
function sizeText(id) {
  const c = meta.countries[id], me = cap1(inText(id)), out = [];
  const rank = BY_AREA.indexOf(id) + 1, n = BY_AREA.length;
  if (id === 'AQ') return '';
  if (c.area >= 1000) {
    out.push(`${me} covers roughly ${nf(roughly(c.area))} km² on our map${rank ? `, which makes it the ${rank === 1 ? 'largest' : rank === n ? 'smallest' : rank <= n / 2 ? ordinal(rank) + ' largest' : ordinal(n - rank + 1) + ' smallest'} of the ${n} countries we count` : ''}.`);
    const near = BY_AREA.filter(o => o !== id).map(o => [Math.abs(Math.log(meta.countries[o].area / c.area)), o]).sort((a, b) => a[0] - b[0])[0];
    if (near[0] < 0.08) out.push(`That is about the size of ${inText(near[1])}.`);
  } else if (rank) out.push(`${me} is one of the ${BY_AREA.filter(o => meta.countries[o].area < 1000).length} countries on our map smaller than 1,000 km².`);
  else out.push(`${me} is smaller than 1,000 km² on our map.`);
  if (c.pop) out.push(`About ${people(c.pop)} people live there, going by estimates from around 2019.`);
  const { states, cities } = citiesOf(id);
  // the ends of a country are where one misplaced village would show, so only towns of some size are used
  const usable = cities.filter(t => !NOT_TOWNS[id]?.has(t[1]) && !NOT_AN_END[id]?.has(t[1])), big = usable.filter(t => t[4] >= 5000);
  const towns = (big.length >= 5 ? big : usable).map(t => ({ name: t[1], lat: t[2], lon: t[3], region: regionName(states[t[5]]?.[1]) })).sort((a, b) => b.lat - a.lat);
  if (towns.length >= 5 && id !== 'SG' && id !== 'MO') {
    const a = towns[0], b = towns[towns.length - 1], d = km(a, b);
    const where = t => t.name + (d > 2000 && t.region && t.region !== t.name && t.region !== nameOf(id) ? ` (${t.region})` : ''); // far-flung parts of a country need a hint
    if (a.name !== b.name && d >= 3) out.push(`${big.length >= 5 ? 'Among towns with at least 5,000 people, the most northerly' : 'The most northerly town you can log'} is ${where(a)} and the most southerly is ${where(b)}, ${d < 100 ? 'only ' : ''}${kmText(d)} apart in a straight line.`);
  }
  return out.join(' ');
}
/** How far apart a country's wonders are. */
function wonderDistances(id, wonders) {
  if (wonders.length === 1) {
    const w = wonders[0], o = LANDMARKS.filter(l => l !== w).map(l => [km(w, l), l]).sort((a, b) => a[0] - b[0])[0];
    return `The nearest wonder to ${w.name} is ${o[1].name} in ${inText(o[1].cc)}, ${kmText(o[0])} away in a straight line.`;
  }
  const pairs = [];
  for (let i = 0; i < wonders.length; i++) for (let j = i + 1; j < wonders.length; j++) pairs.push([km(wonders[i], wonders[j]), wonders[i].name, wonders[j].name]);
  pairs.sort((a, b) => a[0] - b[0]);
  const a = pairs[0], b = pairs[pairs.length - 1];
  if (pairs.length === 1) return `${a[1]} and ${a[2]} are ${kmText(a[0])} apart in a straight line.`;
  return `The two closest together are ${a[1]} and ${a[2]}, ${kmText(a[0])} apart. The two furthest apart are ${b[1]} and ${b[2]}, ${kmText(b[0])} in a straight line.`;
}

function capitalOf(id) { const c = major.find(m => m[2] === id && m[6] === 1); return c ? c[1] : null; }

function neighboursOf(id) {
  const c = meta.countries[id];
  const land = (NB[id] || []).filter(n => PAGES[n]);
  const near = ids.filter(n => n !== id && !land.includes(n) && meta.countries[n].label)
    .map(n => [n, haversine(c.label[1], c.label[0], meta.countries[n].label[1], meta.countries[n].label[0])])
    .sort((a, b) => a[1] - b[1]).map(([n]) => n);
  return { land: land.sort((a, b) => nameOf(a).localeCompare(nameOf(b))), near: near.slice(0, Math.max(3, 6 - land.length)) };
}

// ───────────────────────── page shell ─────────────────────────
const footerLinks = up => {
  const extra = [['about', 'About'], ['privacy', 'Privacy'], ['terms', 'Terms'], ['contact', 'Contact']]
    .filter(([f]) => existsSync(join(ROOT, f + '.html')) || existsSync(join(ROOT, f, 'index.html')))
    .map(([f, t]) => `<a href="${up}${existsSync(join(ROOT, f + '.html')) ? f + '.html' : f + '/'}">${t}</a>`);
  return [`<a href="${up}">The map</a>`, `<a href="${up}country/">All countries</a>`, `<a href="${up}wonders/">Wonders</a>`, `<a href="${up}guides/">Guides</a>`, ...extra].join('');
};
const MENU = [['country/', 'Countries'], ['wonders/', 'Wonders'], ['guides/', 'Guides'], ['about.html', 'About']];
const menuLinks = (up, here) => MENU.map(([h, t]) => `<a href="${up}${h}"${h === here ? ' aria-current="page"' : ''}>${t}</a>`).join('');
function shell({ up, title, desc, canonical, body, jsonld, ogImage, here = '' }) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta http-equiv="Content-Security-Policy" content="object-src 'none'; base-uri 'self'; form-action 'self'">
<title>${esc(title.length > 70 ? title.replace(' · Where Have You Been?', '') : title)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${canonical}">
<meta name="theme-color" content="#0b1a33">
<meta property="og:type" content="article">
<meta property="og:site_name" content="Where Have You Been?">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${canonical}">
<meta property="og:image" content="${ogImage || SITE + 'assets/share.png'}">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" type="image/png" sizes="32x32" href="${up}assets/favicon-32.png">
<link rel="apple-touch-icon" href="${up}assets/apple-touch-icon.png">
<link rel="preload" href="${up}assets/fonts/press-start-2p-latin.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${up}css/country.css">
<script defer src="${up}js/analytics.js"></script>
${jsonld ? `<script type="application/ld+json">${JSON.stringify(jsonld).replace(/</g, '\\u003c')}</script>` : ''}
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<header class="site-bar">
  <a class="brand" href="${up}"><img src="${up}assets/sprites/_plane.svg" alt="" width="28" height="22"><span>WHERE HAVE YOU BEEN?</span></a>
  <nav aria-label="Site">${menuLinks(up, here)}</nav>
  <a class="bar-cta" href="${up}">Open the map</a>
</header>
${body}
<footer class="site-foot">
  <div class="ground" aria-hidden="true"></div>
  <nav aria-label="Footer">${footerLinks(up)}</nav>
  <p>Borders: Natural Earth. Towns: GeoNames (CC BY 4.0). Pixel art made for this site.</p>
</footer>
</body>
</html>
`;
}

// ───────────────────────── country page ─────────────────────────
function wonderCard(w, up, line) {
  return `
      <li class="w-card">
        <a href="${up}?l=${encodeURIComponent(w.id)}">
          <img src="${up}assets/sprites/${w.id}.svg" alt="" width="72" height="72" loading="lazy">
          <span class="w-name">${esc(w.name)}</span>
          <span class="w-cat">${esc(line)}</span>
          <span class="w-blurb">${esc(w.blurb)}</span>
        </a>
      </li>`;
}
const readNext = (up, slugs, title = 'Read next') => {
  const gs = slugs.map(s => GUIDES.find(g => g.slug === s)).filter(Boolean);
  return gs.length ? `<section class="block" aria-label="${title}">
      <h2>${title}</h2>
      <ul class="g-list">${gs.map(g => `<li><a href="${up}guides/${g.slug}/">${esc(g.title)}</a><span>${esc(g.desc)}</span></li>`).join('')}</ul>
    </section>` : '';
};
/** Three guides that fit the country. */
function guidesFor(id, wonders, land) {
  const g = [];
  if (wonders.some(w => w.cat === 'W' || w.cat === 'A')) g.push('seven-wonders');
  if (land.length === 1 || land.length >= 7) g.push('borders-and-neighbours');
  if (wonders.length >= 5) g.push('wonders-close-together');
  const rank = BY_AREA.indexOf(id);
  if ((rank >= 0 && rank < 8) || meta.countries[id].area < 1000) g.push('half-the-worlds-land');
  if (!UN195.includes(id)) g.push('how-many-countries');
  return [...new Set([...g, 'what-counts-as-visiting', 'log-a-whole-trip', 'remember-every-place'])].slice(0, 3);
}
function countryPage(id) {
  const c = meta.countries[id], name = nameOf(id), slug = PAGES[id], up = '../../';
  const t = loadText(id);
  const wonders = LANDMARKS.filter(l => l.cc === id).sort((a, b) => a.rank - b.rank);
  const { states, cities } = citiesOf(id);
  const big = townsOf(id, cities).slice(0, 12);
  const cap = capitalOf(id);
  const nb = neighboursOf(id);
  const isAQ = id === 'AQ';
  const app = `${up}?c=${encodeURIComponent(id)}`;
  const canonical = `${SITE}country/${slug}/`;
  const nCities = c.ncities || 0, nStates = c.nstates || states.length;
  const contLink = isAQ ? '' : `<a href="${up}country/#${slugify(c.cont)}">${esc(c.cont)}</a> <span aria-hidden="true">›</span> `;

  // search results cut descriptions at about 160 characters, so the extra line only goes on when it fits
  const more = wonders.length ? ` ${wonders.length} pixel wonder${wonders.length > 1 ? 's' : ''} to collect.` : ' Regions, towns and sights to log.';
  const desc = t?.tagline ? t.tagline + (t.tagline.length + more.length <= 158 ? more : '') : `${name} on Where Have You Been?:${more}`;
  const title = `${name}: wonders, regions and places to visit · Where Have You Been?`;

  const map = pixelMap(frameFor(id), { highlight: [id], ensure: [id], wonders, label: `Pixel map of ${name}${nb.land.length ? ' and its neighbours' : ''}${wonders.length ? ', with its wonders marked in orange' : ''}` });
  const hero = wonders[0];
  const heroArt = hero
    ? `<figure class="hero-close"><img src="${up}assets/sprites/${hero.id}.svg" alt="Pixel-art sprite of ${esc(hero.name)}" width="216" height="216"><figcaption>${esc(hero.name)}</figcaption></figure>`
    : `<figure class="hero-close is-pin"><img src="${up}assets/sprites/_pin.svg" alt="" width="160" height="160"><figcaption>${esc(name)}</figcaption></figure>`;

  const facts = [
    !isAQ && ['Continent', esc(c.sub && c.sub !== c.cont ? `${c.cont} · ${c.sub}` : c.cont)],
    cap && ['Capital', esc(cap)],
    nStates ? ['Regions on the map', nf(nStates)] : null,
    nCities ? ['Towns and cities on the map', nf(nCities)] : null,
    c.pop && !isAQ && ['People', 'about ' + people(c.pop)],
    wonders.length ? ['Pixel wonders', nf(wonders.length)] : null,
  ].filter(Boolean);

  const paras = t ? [
    ['overview', `About ${name}`, t.overview], ['regions', 'Regions to know', t.regions], ['sights', 'Best-known sights', t.sights],
  ].filter(([, , p]) => p) : [];
  const fallback = !t ? `<section class="prose"><h2>About ${esc(name)}</h2><p>${esc(name)} is in ${esc(c.sub || c.cont)}. ${nStates ? `The map splits it into ${nf(nStates)} regions` : 'You can stamp it on the map'}${nCities ? ` and lists ${nf(nCities)} towns and cities, from ${esc(list(big.slice(0, 3).map(b => b[1])))} down to small villages` : ''}.${wonders.length ? ` Its best-known sights in the app are ${esc(list(wonders.slice(0, 4).map(w => w.name)))}.` : ''}</p></section>` : '';

  const wonderCards = wonders.map(w => wonderCard(w, up, CATEGORIES[w.cat])).join('');
  const capTown = major.find(m => m[2] === id && m[6] === 1);
  const from = capTown ? { label: capTown[1], lat: capTown[3], lon: capTown[4] } : { label: 'the middle of the country', lat: c.label?.[1] ?? 0, lon: c.label?.[0] ?? 0 };
  const nearWonders = wonders.length ? [] : LANDMARKS.map(l => [km(from, l), l]).sort((a, b) => a[0] - b[0]).slice(0, 3);
  const wondersSection = `
  <section class="block" aria-labelledby="h-wonders">
    <h2 id="h-wonders">${wonders.length ? `Wonders to collect in ${esc(name)}` : `Wonders in ${esc(name)}`}</h2>
    ${wonders.length ? `<p class="lede">Visited one? Open it on the map and tap <b>Been there</b> to add its sprite to your Wonders collection.</p><ul class="w-grid">${wonderCards}</ul><p class="after">${esc(wonderDistances(id, wonders))} See every wonder of the world by kind on the <a href="${up}wonders/">wonders pages</a>.</p>`
      : `<p class="lede">None of the ${LANDMARKS.length} pixel wonders is in ${esc(inText(id))}. ${isAQ ? '' : 'These are the closest ones, measured in a straight line from ' + esc(from.label) + '.'}</p><ul class="w-grid">${nearWonders.map(([d, w]) => wonderCard(w, up, `${nameOf(w.cc)} · ${kmText(d)} away`)).join('')}</ul>`}
  </section>`;

  const regionsSection = (states.length || big.length) ? `
  <section class="block cols" aria-labelledby="h-places">
    <h2 id="h-places" class="span">Places you can log in ${esc(name)}</h2>
    ${big.length ? `<div><h3>Big towns and cities</h3><ol class="chips">${big.map(b => `<li>${esc(b[1])}</li>`).join('')}</ol></div>` : ''}
    ${states.length ? `<div><h3>${nf(states.length)} region${states.length > 1 ? 's' : ''}</h3>${states.length > 18
      ? `<details><summary>Show all ${nf(states.length)} regions</summary><ul class="chips">${states.map(s => regionName(s[1])).sort((a, b) => a.localeCompare(b)).map(s => `<li>${esc(s)}</li>`).join('')}</ul></details>`
      : `<ul class="chips">${states.map(s => regionName(s[1])).sort((a, b) => a.localeCompare(b)).map(s => `<li>${esc(s)}</li>`).join('')}</ul>`}</div>` : ''}
  </section>` : '';

  // the app's city sights, grouped by the city they belong to
  const byCity = new Map();
  for (const s of SIGHTS.filter(s => s.cc === id)) { if (!byCity.has(s.gid)) byCity.set(s.gid, []); byCity.get(s.gid).push(s); }
  const cityName = Object.fromEntries(cities.map(x => [x[0], x[1]]));
  const sightCities = [...byCity].filter(([g]) => cityName[g]);
  const nSights = sightCities.reduce((n, [, l]) => n + l.length, 0);
  const sightsSection = nSights ? `
  <section class="block" aria-labelledby="h-sights">
    <h2 id="h-sights">City sights to tick off</h2>
    <p class="lede">Log ${sightCities.length === 1 ? esc(cityName[sightCities[0][0]]) : 'one of these cities'} and the map gives you a checklist of its famous sights. There ${nSights === 1 ? 'is 1' : `are ${nf(nSights)}`} for ${esc(inText(id))}.</p>
    <div class="s-grid">${sightCities.map(([g, l]) => `<div><h3>${esc(cityName[g])}</h3><p>${esc(list(l.map(s => s.name)))}</p></div>`).join('')}</div>
  </section>` : '';

  const size = sizeText(id);
  const sizeSection = size ? `
  <section class="block" aria-labelledby="h-size">
    <h2 id="h-size">How big is ${esc(inText(id))}?</h2>
    <p>${esc(size)}</p>
    <p class="fine">Worked out from the map’s own simplified borders and towns, so the figures are rounded.</p>
  </section>` : '';

  const nbCard = n => `<li><a class="nb" href="${up}country/${PAGES[n]}/"><span class="nb-name">${esc(nameOf(n))}</span><span class="nb-sub">${esc(meta.countries[n].cont)}</span></a></li>`;
  const nbSection = `
  <section class="block" aria-labelledby="h-nb">
    <h2 id="h-nb">${nb.land.length ? `Neighbours of ${esc(name)}` : `Near ${esc(name)}`}</h2>
    ${nb.land.length ? `<p class="lede">On our map, ${esc(inText(id))} shares a land border with ${nb.land.length === 1 ? 'one country' : nf(nb.land.length) + ' countries'}.${BORDER_NOTES[id] ? ' ' + BORDER_NOTES[id] : ''}</p><ul class="nb-grid">${nb.land.map(nbCard).join('')}</ul>` : ''}
    ${nb.near.length ? `${nb.land.length ? '<h3>Also nearby</h3>' : `<p class="lede">${esc(cap1(inText(id)))} has no land border with another country. These are its closest neighbours.</p>`}<ul class="nb-grid">${nb.near.map(nbCard).join('')}</ul>` : ''}
  </section>`;

  const body = `
<main id="main">
  <section class="hero">
    <div class="hero-light" aria-hidden="true"></div>
    <div class="hero-in">
      <div class="hero-copy">
        <nav class="crumbs" aria-label="Breadcrumb"><a href="${up}country/">Countries</a> <span aria-hidden="true">›</span> ${contLink}<span aria-current="page">${esc(name)}</span></nav>
        <h1>${esc(name)}</h1>
        ${t?.tagline ? `<p class="tagline">${esc(t.tagline)}</p>` : ''}
        <a class="cta" href="${app}">Mark ${esc(name)} on your map <span aria-hidden="true">›</span></a>
        <p class="cta-note">Opens the free interactive map, zoomed to ${esc(name)}. No sign-up needed.</p>
      </div>
      <div class="hero-stage">
        <a class="map-card" href="${app}" aria-label="Open on the map, zoomed to ${esc(name)}">${map}<span class="map-tag">Open on the map ›</span></a>
        ${heroArt}
      </div>
    </div>
    <div class="ground" aria-hidden="true"></div>
  </section>

  <div class="page">
    <dl class="facts">${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>
    ${paras.length ? `<article class="prose">${paras.map(([k, h, p]) => `<h2 id="${k}">${esc(h)}</h2><p>${esc(p)}</p>`).join('\n')}
      ${t.highlights?.length ? `<h3>Don’t miss</h3><ul class="hl">${t.highlights.map(h => `<li>${esc(h)}</li>`).join('')}</ul>` : ''}
    </article>` : fallback}
    <div class="ad-slot" data-ad-slot="country-top"></div>
    ${wondersSection}
    ${sightsSection}
    ${sizeSection}
    ${regionsSection}
    <div class="ad-slot" data-ad-slot="country-bottom"></div>
    ${nbSection}
    ${readNext(up, guidesFor(id, wonders, nb.land))}
    <section class="block closer">
      <h2>Been to ${esc(name)}?</h2>
      <p>Stamp it, colour in the regions you visited and pin the towns. Your map saves in your browser, and you can sync it with Google sign-in.</p>
      <a class="cta" href="${app}">Mark ${esc(name)} on your map <span aria-hidden="true">›</span></a>
    </section>
  </div>
</main>`;

  const jsonld = { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [
    { '@type': 'ListItem', position: 1, name: 'Countries', item: SITE + 'country/' },
    { '@type': 'ListItem', position: 2, name, item: canonical },
  ] };
  return shell({ up, title, desc, canonical, body, jsonld, here: 'country/' });
}

// ───────────────────────── hub page ─────────────────────────
const CONTS = ['Africa', 'Asia', 'Europe', 'North America', 'South America', 'Oceania', 'Antarctica'];
function hubPage() {
  const up = '../';
  const groups = CONTS.map(cont => [cont, ids.filter(id => meta.countries[id].cont === cont).sort((a, b) => nameOf(a).localeCompare(nameOf(b)))]).filter(([, l]) => l.length);
  const count = id => LANDMARKS.filter(l => l.cc === id).length;
  const world = `<img class="world" src="${up}assets/world-pixel.svg" alt="Pixel map of the world with every country page's wonders marked in orange" width="960" height="432">`;
  const body = `
<main id="main">
  <section class="hero hero-hub">
    <div class="hero-light" aria-hidden="true"></div>
    <div class="hero-in">
      <div class="hero-copy">
        <h1>Every country</h1>
        <p class="tagline">${nf(ids.length)} country pages: the wonders you can collect, the regions and towns you can colour in, and who borders whom.</p>
        <a class="cta" href="${up}">Open the map <span aria-hidden="true">›</span></a>
        <nav class="jump" aria-label="Continents">${groups.map(([c]) => `<a href="#${slugify(c)}">${c}</a>`).join('')}</nav>
      </div>
      <div class="hero-stage wide"><div class="map-card">${world}</div></div>
    </div>
    <div class="ground" aria-hidden="true"></div>
  </section>
  <div class="page">
    <section class="prose">
      <h2>What’s on a country page</h2>
      <p>There is a page for each of the 195 countries most lists agree on: the 193 members of the United Nations plus Vatican City and Palestine. Seven more places have a page because people log them as trips of their own: Antarctica, Greenland, Hong Kong, Kosovo, Macao, Puerto Rico and Taiwan. That choice is about travel, not politics. <a href="${up}guides/how-many-countries/">How many countries are there?</a> goes through the different counts.</p>
      <p>Each page has a short introduction, the regions worth knowing, the wonders and city sights you can tick off, how big the country is, and its neighbours. Wonders are the landmarks with their own pixel sprite: an orange number below shows how many a country has. ${nf(LANDMARKS.length)} of them are spread over ${new Set(LANDMARKS.map(l => l.cc)).size} countries and territories, and you can also browse them <a href="${up}wonders/">by kind</a>.</p>
      <p>The button at the top of a country page opens the map zoomed to that country, ready to mark it. If you are trying to work out where you have been in the first place, start with <a href="${up}guides/remember-every-place/">how to remember every place you’ve been</a>.</p>
    </section>
    <div class="ad-slot" data-ad-slot="hub-top"></div>
    ${groups.map(([cont, l]) => `
    <section class="block" id="${slugify(cont)}" aria-labelledby="h-${slugify(cont)}">
      <h2 id="h-${slugify(cont)}">${cont} <span class="count">${l.length}</span></h2>
      <ul class="az">${l.map(id => { const n = count(id); return `<li><a href="${PAGES[id]}/">${esc(nameOf(id))}${n ? `<span class="az-w" title="${n} pixel wonder${n > 1 ? 's' : ''}">${n}</span>` : ''}</a></li>`; }).join('')}</ul>
    </section>`).join('')}
  </div>
</main>`;
  return shell({ up, title: 'All countries: wonders, regions and places to visit · Where Have You Been?',
    desc: `Browse ${ids.length} countries and territories: what to see, pixel-art wonders to collect, regions and towns to colour in, and who borders whom.`,
    canonical: SITE + 'country/', body, here: 'country/' });
}

// ───────────────────────── wonders pages ─────────────────────────
const KINDS = [
  ['W', 'new-seven-wonders', 'The New 7 Wonders'], ['A', 'ancient-wonders', 'The Seven Wonders of the Ancient World'],
  ['N', 'natural-wonders', 'Natural wonders'], ['F', 'forests-and-wild-places', 'Forests and wild places'],
  ['I', 'icons-and-monuments', 'Icons and monuments'], ['S', 'sacred-sites', 'Sacred sites'], ['R', 'ruins-and-history', 'Ruins and history'],
];
/** A fragment in tools/: "<!-- key: value -->" lines, then the HTML. {up} becomes the path to the site root. */
function fragment(file, up) {
  const raw = readFileSync(join(ROOT, 'tools', file), 'utf8'), f = {};
  const body = raw.replace(/^<!-- (\w+): (.*?) -->\n/gm, (_, k, v) => { f[k] = v; return ''; });
  return { ...f, body: body.trim().replaceAll('{up}', up) };
}
const heroOf = ({ h1, tagline, crumbs = '', cta = '', art, small = false }) => `
  <section class="hero hero-hub">
    <div class="hero-light" aria-hidden="true"></div>
    <div class="hero-in${art ? '' : ' solo'}">
      <div class="hero-copy">
        ${crumbs ? `<nav class="crumbs" aria-label="Breadcrumb">${crumbs}</nav>` : ''}
        <h1${small ? ' class="small"' : ''}>${esc(h1)}</h1>
        <p class="tagline">${esc(tagline)}</p>
        ${cta}
      </div>
      ${art ? `<div class="hero-stage wide"><div class="map-card">${art}</div></div>` : ''}
    </div>
    <div class="ground" aria-hidden="true"></div>
  </section>`;
const crumbLd = (...items) => ({ '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: items.map(([name, item], i) => ({ '@type': 'ListItem', position: i + 1, name, item })) });
function wonderPage([cat, slug, title]) {
  const up = '../../', f = fragment(`wonders/${slug}.html`, up), ws = LANDMARKS.filter(l => l.cat === cat);
  const art = `<img class="world" src="${up}assets/wonders-${slug}.svg" alt="Pixel world map with ${esc(title.replace(/^The /, 'the '))} marked in orange" width="960" height="432">`;
  const groups = ws.length < 10 ? [['', ws]] : CONTS.map(c => [c, ws.filter(w => contOf(w.cc) === c).sort((a, b) => nameOf(a.cc).localeCompare(nameOf(b.cc)) || a.rank - b.rank)]).filter(([, l]) => l.length);
  const body = `
<main id="main">${heroOf({ h1: title, tagline: f.tagline, art, small: title.length > 24,
    crumbs: `<a href="${up}wonders/">Wonders</a> <span aria-hidden="true">›</span> <span aria-current="page">${esc(title)}</span>` })}
  <div class="page">
    <article class="prose">${f.body}</article>
    <div class="ad-slot" data-ad-slot="wonders-top"></div>
    ${groups.map(([c, l]) => `<section class="block" aria-labelledby="h-${slugify(c || 'all')}">
      <h2 id="h-${slugify(c || 'all')}">${c ? `${c} <span class="count">${l.length}</span>` : `All ${ws.length}`}</h2>
      <ul class="w-grid">${l.map(w => wonderCard(w, up, nameOf(w.cc))).join('')}</ul>
    </section>`).join('\n')}
    <nav class="block" aria-label="Other wonders"><h2>Other kinds of wonder</h2><p class="jump">${KINDS.filter(k => k[1] !== slug).map(([, s, t]) => `<a href="${up}wonders/${s}/">${esc(t)}</a>`).join('')}</p></nav>
    ${readNext(up, (f.guides || '').split(' '))}
  </div>
</main>`;
  const canonical = `${SITE}wonders/${slug}/`;
  return shell({ up, title: `${f.title || title} · Where Have You Been?`, desc: f.desc, canonical, body, here: 'wonders/', jsonld: crumbLd(['Wonders', SITE + 'wonders/'], [title, canonical]) });
}
const contOf = cc => cc === 'AQ' ? 'Antarctica' : meta.countries[cc]?.cont;
function wondersHub() {
  const up = '../', f = fragment('wonders/index.html', up);
  const body = `
<main id="main">${heroOf({ h1: 'Pixel wonders', tagline: f.tagline, art: `<img class="world" src="${up}assets/world-pixel.svg" alt="Pixel map of the world with every wonder marked in orange" width="960" height="432">`,
    cta: `<a class="cta" href="${up}">Open the map <span aria-hidden="true">›</span></a>` })}
  <div class="page">
    <section class="block" aria-labelledby="h-kinds"><h2 id="h-kinds">Browse by kind</h2>
      <ul class="w-grid">${KINDS.map(([cat, slug, title]) => { const ws = LANDMARKS.filter(l => l.cat === cat); return `
      <li class="w-card"><a href="${slug}/"><img src="${up}assets/sprites/${ws[0].id}.svg" alt="" width="72" height="72" loading="lazy">
          <span class="w-name">${esc(title)}</span><span class="w-cat">${ws.length} to collect</span><span class="w-blurb">${esc(list(ws.slice(0, 3).map(w => w.name)))}${ws.length > 3 ? ' and more' : ''}</span></a></li>`; }).join('')}</ul>
    </section>
    <article class="prose">${f.body}</article>
    <div class="ad-slot" data-ad-slot="wonders-hub"></div>
    ${readNext(up, (f.guides || '').split(' '))}
  </div>
</main>`;
  return shell({ up, title: f.title + ' · Where Have You Been?', desc: f.desc, canonical: SITE + 'wonders/', body, here: 'wonders/' });
}

// ───────────────────────── guides ─────────────────────────
const GUIDE_ORDER = ['how-many-countries', 'what-counts-as-visiting', 'remember-every-place', 'log-a-whole-trip', 'seven-wonders', 'wonders-close-together', 'half-the-worlds-land', 'borders-and-neighbours', 'same-name-places'];
const GUIDES = GUIDE_ORDER.map(slug => ({ slug, ...fragment(`guides/${slug}.html`, '../../') }));
function guidePage(g, i) {
  const up = '../../', canonical = `${SITE}guides/${g.slug}/`;
  const next = [1, 2, 3].map(k => GUIDES[(i + k) % GUIDES.length].slug);
  const body = `
<main id="main">${heroOf({ h1: g.title, tagline: g.tagline, small: true, crumbs: `<a href="${up}guides/">Guides</a> <span aria-hidden="true">›</span> <span aria-current="page">${esc(g.short || g.title)}</span>` })}
  <div class="page narrow">
    <article class="prose guide">${g.body}
      <p class="fine">Published ${g.date}. Spotted a mistake? <a href="${up}contact.html">Tell us</a>.</p></article>
    <div class="ad-slot" data-ad-slot="guide-end"></div>
    ${readNext(up, next)}
  </div>
</main>`;
  return shell({ up, title: `${g.title} · Where Have You Been?`, desc: g.desc, canonical, body, here: 'guides/', jsonld: [
    { '@context': 'https://schema.org', '@type': 'Article', headline: g.title, description: g.desc, inLanguage: 'en', mainEntityOfPage: canonical, datePublished: g.iso, image: SITE + 'assets/share.png', publisher: { '@type': 'Organization', name: 'Where Have You Been?', url: SITE } },
    crumbLd(['Guides', SITE + 'guides/'], [g.title, canonical])] });
}
function guidesHub() {
  const up = '../';
  const body = `
<main id="main">${heroOf({ h1: 'Guides', tagline: 'Short reads about counting countries, remembering old trips and getting more out of your map.' })}
  <div class="page narrow">
    <section class="block" aria-label="All guides"><ul class="g-list">${GUIDES.map(g => `<li><a href="${g.slug}/">${esc(g.title)}</a><span>${esc(g.desc)}</span></li>`).join('')}</ul></section>
    <section class="prose"><h2>Where the numbers come from</h2>
      <p>The guides that count or measure things use the same data as the map: country borders from Natural Earth, 226,000 towns and cities from GeoNames, and our own list of ${LANDMARKS.length} wonders. Borders on the map are simplified and town lists are never complete, so figures are rounded, and each guide says where that matters.</p>
      <p>If you just want to start, <a href="${up}">open the map</a> and tap a country. You don’t need an account. If you are looking for somewhere in particular, try the <a href="${up}country/">country pages</a> or the <a href="${up}wonders/">wonders by kind</a>.</p></section>
  </div>
</main>`;
  return shell({ up, title: 'Travel map guides: counting countries, old trips and wonders · Where Have You Been?', desc: 'Guides from Where Have You Been?: how many countries there are, what counts as a visit, how to remember old trips, and where the wonders are.', canonical: SITE + 'guides/', body, here: 'guides/' });
}

// ───────────────────────── sitemap ─────────────────────────
function writeSitemap(urls) {
  const p = join(ROOT, 'sitemap.xml');
  const old = existsSync(p) ? readFileSync(p, 'utf8') : '';
  const keep = (old.match(/<url>[\s\S]*?<\/url>/g) || []).filter(u => !/\/country\//.test(u));
  const ours = urls.map(u => `  <url><loc>${u}</loc><lastmod>${BUILD_DATE}</lastmod></url>`);
  writeFileSync(p, `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${keep.map(u => '  ' + u.trim()).join('\n')}\n${ours.join('\n')}\n</urlset>\n`);
}

// ───────────────────────── run ─────────────────────────
function main() {
  // sprites
  const sd = join(ROOT, 'assets/sprites');
  mkdirSync(sd, { recursive: true });
  for (const l of LANDMARKS) writeFileSync(join(sd, l.id + '.svg'), gridSVG(spriteGrid(l.sprite)));
  writeFileSync(join(sd, '_plane.svg'), gridSVG(iconGrid('plane', '#fff')));
  writeFileSync(join(sd, '_pin.svg'), gridSVG(iconGrid('pin', '#3b82f6')));
  writeFileSync(join(sd, '_star.svg'), gridSVG(iconGrid('star', '#ffd447')));
  // world map + starfield
  const world = hl => pixelMap([-180, -60, 180, 84], { W: 160, H: 72, wonders: LANDMARKS, dot: 1, highlight: hl, label: 'Pixel world map' }).replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ');
  writeFileSync(join(ROOT, 'assets/world-pixel.svg'), world([]));
  // the landing view's "Example map": a sample logbook so first-time visitors see what a coloured-in map looks like
  writeFileSync(join(ROOT, 'assets/world-example.svg'), world(['PE', 'IT', 'JP', 'AU', 'CA', 'FR', 'MA', 'MX', 'IS', 'TH', 'KE']));
  writeFileSync(join(ROOT, 'assets/starfield.svg'), starfield());

  // pages: wipe old generated country folders so renamed slugs don't linger
  const cd = join(ROOT, 'country');
  if (existsSync(cd)) for (const d of readdirSync(cd)) if (d !== 'index.html') rmSync(join(cd, d), { recursive: true, force: true });
  mkdirSync(cd, { recursive: true });
  let withText = 0;
  for (const id of ids) {
    mkdirSync(join(cd, PAGES[id]), { recursive: true });
    if (loadText(id)) withText++;
    writeFileSync(join(cd, PAGES[id], 'index.html'), countryPage(id));
  }
  writeFileSync(join(cd, 'index.html'), hubPage());
  const page = (dir, html) => { mkdirSync(join(ROOT, dir), { recursive: true }); writeFileSync(join(ROOT, dir, 'index.html'), html); };
  page('wonders', wondersHub());
  for (const k of KINDS) {
    writeFileSync(join(ROOT, `assets/wonders-${k[1]}.svg`), pixelMap([-180, -60, 180, 84], { W: 160, H: 72, wonders: LANDMARKS.filter(l => l.cat === k[0]), dot: k[0] === 'W' || k[0] === 'A' ? 2 : 1, label: 'Pixel world map' }).replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" '));
    page('wonders/' + k[1], wonderPage(k));
  }
  page('guides', guidesHub());
  GUIDES.forEach((g, i) => page('guides/' + g.slug, guidePage(g, i)));
  if (existsSync(join(ROOT, 'tools/site.py'))) {
    // tools/site.py owns sitemap.xml: it lists every page with a canonical link, these included
    const r = spawnSync('python3', [join(ROOT, 'tools/site.py')], { cwd: ROOT, stdio: 'inherit' });
    if (r.status !== 0) writeSitemap([SITE + 'country/', ...ids.map(id => `${SITE}country/${PAGES[id]}/`)]);
  } else writeSitemap([SITE + 'country/', ...ids.map(id => `${SITE}country/${PAGES[id]}/`)]);
  console.log(`built ${ids.length} country pages (${withText} with write-ups), hub, ${KINDS.length} wonder pages, ${GUIDES.length} guides, ${LANDMARKS.length} sprites, sitemap`);
  if (withText < ids.length) console.log('missing write-ups:', ids.filter(id => !loadText(id)).join(' '));
}
function starfield() {
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const r = [];
  for (let i = 0; i < 90; i++) {
    const fill = ['#ffffff', '#ffe9a8', '#a8d8ff'][i % 3], sz = rnd() < 0.15 ? 2 : 1, op = (0.4 + rnd() * 0.6).toFixed(2);
    r.push(`<rect x="${Math.floor(rnd() * 320)}" y="${Math.floor(rnd() * 320)}" width="${sz}" height="${sz}" fill="${fill}" opacity="${op}"/>`);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="320" shape-rendering="crispEdges">${r.join('')}</svg>`;
}

main();
