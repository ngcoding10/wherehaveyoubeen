#!/usr/bin/env node
// Builds the static, indexable pages from data/ and js/landmarks.js:
//   country/<slug>/index.html   one page per country (about 200)
//   country/index.html          A–Z hub of every country page
//   assets/sprites/<id>.svg     every wonder's pixel sprite as a crisp SVG
//   assets/world-pixel.svg      pixel world map for the country hub
//   assets/world-example.svg    the same map with a sample logbook, for the landing view
//   assets/starfield.svg        static star tile for pages that don't run the app
//   sitemap.xml                 keeps any non-country URLs already there, then lists every page
//
// Usage:  node tools/build_pages.mjs            (from the repo root, no npm install needed)
// Write-ups live in data/country-text/<ID>.json; a country without one still gets a page built
// from data alone. Pages are plain HTML + one small stylesheet (css/country.css), no map engine.

import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { PAGE_IDS, UN195, NAMES, SLUGS, slugify, loadMeta, landNeighbours, haversine } from './country-list.mjs';
import { LANDMARKS, CATEGORIES } from '../js/landmarks.js';
import { SPRITES, SWAPS, PALETTE, OUTLINE, normalize, ICONS } from '../js/sprites.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SITE = 'https://ngcoding10.github.io/wherehaveyoubeen/';
const BUILD_DATE = new Date().toISOString().slice(0, 10);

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
  return [`<a href="${up}">The map</a>`, `<a href="${up}country/">All countries</a>`, ...extra].join('');
};
function shell({ up, title, desc, canonical, body, jsonld, ogImage }) {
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
  <nav aria-label="Site"><a href="${up}country/">Countries</a><a class="bar-cta" href="${up}">Open the map</a></nav>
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
function countryPage(id) {
  const c = meta.countries[id], name = nameOf(id), slug = PAGES[id], up = '../../';
  const t = loadText(id);
  const wonders = LANDMARKS.filter(l => l.cc === id).sort((a, b) => a.rank - b.rank);
  const { states, cities } = citiesOf(id);
  const big = cities.slice().sort((a, b) => b[4] - a[4]).slice(0, 12);
  const cap = capitalOf(id);
  const nb = neighboursOf(id);
  const isAQ = id === 'AQ';
  const app = `${up}?c=${encodeURIComponent(id)}`;
  const canonical = `${SITE}country/${slug}/`;
  const nCities = c.ncities || 0, nStates = c.nstates || states.length;
  const contLink = isAQ ? '' : `<a href="${up}country/#${slugify(c.cont)}">${esc(c.cont)}</a> <span aria-hidden="true">›</span> `;

  const desc = (t?.tagline ? t.tagline + ' ' : '') + (wonders.length ? `${wonders.length} pixel wonder${wonders.length > 1 ? 's' : ''} to collect` : `Map every region and town`) + ` in ${name} on Where Have You Been?`;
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
    ['Pixel wonders', wonders.length ? nf(wonders.length) : 'none yet'],
  ].filter(Boolean);

  const paras = t ? [
    ['overview', `About ${name}`, t.overview], ['regions', 'Regions to know', t.regions], ['sights', 'Best-known sights', t.sights],
  ].filter(([, , p]) => p) : [];
  const fallback = !t ? `<section class="prose"><h2>About ${esc(name)}</h2><p>${esc(name)} is in ${esc(c.sub || c.cont)}. ${nStates ? `The map splits it into ${nf(nStates)} regions` : 'You can stamp it on the map'}${nCities ? ` and lists ${nf(nCities)} towns and cities, from ${esc(list(big.slice(0, 3).map(b => b[1])))} down to small villages` : ''}.${wonders.length ? ` Its best-known sights in the app are ${esc(list(wonders.slice(0, 4).map(w => w.name)))}.` : ''}</p></section>` : '';

  const wonderCards = wonders.length ? wonders.map(w => `
      <li class="w-card">
        <a href="${up}?l=${encodeURIComponent(w.id)}">
          <img src="${up}assets/sprites/${w.id}.svg" alt="" width="72" height="72" loading="lazy">
          <span class="w-name">${esc(w.name)}</span>
          <span class="w-cat">${esc(CATEGORIES[w.cat])}</span>
          <span class="w-blurb">${esc(w.blurb)}</span>
        </a>
      </li>`).join('') : '';
  const wondersSection = `
  <section class="block" aria-labelledby="h-wonders">
    <h2 id="h-wonders">${wonders.length ? `Wonders to collect in ${esc(name)}` : `Wonders in ${esc(name)}`}</h2>
    ${wonders.length ? `<p class="lede">Visited one? Open it on the map and tap <b>Been there</b> to add its sprite to your Wonders collection.</p><ul class="w-grid">${wonderCards}</ul>`
      : `<div class="empty"><img src="${up}assets/sprites/_star.svg" alt="" width="40" height="36"><p>No pixel wonder for ${esc(name)} yet. You can still stamp the country${nStates ? `, colour in its ${nf(nStates)} regions` : ''}${nCities ? ` and pin any of its ${nf(nCities)} towns` : ''}.</p></div>`}
  </section>`;

  const regionsSection = (states.length || big.length) ? `
  <section class="block cols" aria-labelledby="h-places">
    <h2 id="h-places" class="span">Places you can log in ${esc(name)}</h2>
    ${big.length ? `<div><h3>Biggest towns and cities</h3><ol class="chips">${big.map(b => `<li>${esc(b[1])}</li>`).join('')}</ol></div>` : ''}
    ${states.length ? `<div><h3>${nf(states.length)} region${states.length > 1 ? 's' : ''}</h3>${states.length > 18
      ? `<details><summary>Show all ${nf(states.length)} regions</summary><ul class="chips">${states.map(s => s[1]).sort((a, b) => a.localeCompare(b)).map(s => `<li>${esc(s)}</li>`).join('')}</ul></details>`
      : `<ul class="chips">${states.map(s => s[1]).sort((a, b) => a.localeCompare(b)).map(s => `<li>${esc(s)}</li>`).join('')}</ul>`}</div>` : ''}
  </section>` : '';

  const nbCard = n => `<li><a class="nb" href="${up}country/${PAGES[n]}/"><span class="nb-name">${esc(nameOf(n))}</span><span class="nb-sub">${esc(meta.countries[n].cont)}</span></a></li>`;
  const nbSection = `
  <section class="block" aria-labelledby="h-nb">
    <h2 id="h-nb">${nb.land.length ? `Neighbours of ${esc(name)}` : `Near ${esc(name)}`}</h2>
    ${nb.land.length ? `<p class="lede">${esc(name)} shares a land border with ${nb.land.length === 1 ? 'one country' : nf(nb.land.length) + ' countries'}.</p><ul class="nb-grid">${nb.land.map(nbCard).join('')}</ul>` : ''}
    ${nb.near.length ? `${nb.land.length ? '<h3>Also nearby</h3>' : `<p class="lede">${esc(name)} has no land border with another country. These are its closest neighbours.</p>`}<ul class="nb-grid">${nb.near.map(nbCard).join('')}</ul>` : ''}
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
    ${regionsSection}
    <div class="ad-slot" data-ad-slot="country-bottom"></div>
    ${nbSection}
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
  return shell({ up, title, desc, canonical, body, jsonld });
}

// ───────────────────────── hub page ─────────────────────────
const CONTS = ['Africa', 'Asia', 'Europe', 'North America', 'South America', 'Oceania', 'Antarctica'];
function hubPage() {
  const up = '../';
  const groups = CONTS.map(cont => [cont, ids.filter(id => meta.countries[id].cont === cont).sort((a, b) => nameOf(a).localeCompare(nameOf(b)))]).filter(([, l]) => l.length);
  const count = id => LANDMARKS.filter(l => l.cc === id).length;
  const world = `<img class="world" src="${up}assets/world-pixel.svg" alt="Pixel map of the world with every country page's wonders marked in orange" width="960" height="480">`;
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
    <div class="ad-slot" data-ad-slot="hub-top"></div>
    ${groups.map(([cont, l]) => `
    <section class="block" id="${slugify(cont)}" aria-labelledby="h-${slugify(cont)}">
      <h2 id="h-${slugify(cont)}">${cont} <span class="count">${l.length}</span></h2>
      <ul class="az">${l.map(id => { const n = count(id); return `<li><a href="${PAGES[id]}/">${esc(nameOf(id))}${n ? `<span class="az-w" title="${n} pixel wonder${n > 1 ? 's' : ''}">${n}</span>` : ''}</a></li>`; }).join('')}</ul>
    </section>`).join('')}
  </div>
</main>`;
  return shell({ up, title: 'All countries: wonders, regions and places to visit · Where Have You Been?',
    desc: `Browse ${ids.length} countries on Where Have You Been?: pixel-art wonders to collect, regions and towns to colour in, and neighbouring countries.`,
    canonical: SITE + 'country/', body });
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
  if (existsSync(join(ROOT, 'tools/site.py'))) {
    // tools/site.py owns sitemap.xml: it lists every page with a canonical link, these included
    const r = spawnSync('python3', [join(ROOT, 'tools/site.py')], { cwd: ROOT, stdio: 'inherit' });
    if (r.status !== 0) writeSitemap([SITE + 'country/', ...ids.map(id => `${SITE}country/${PAGES[id]}/`)]);
  } else writeSitemap([SITE + 'country/', ...ids.map(id => `${SITE}country/${PAGES[id]}/`)]);
  console.log(`built ${ids.length} country pages (${withText} with write-ups), hub, ${LANDMARKS.length} sprites, sitemap`);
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
