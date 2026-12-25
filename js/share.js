// A picture of your map to post: drawn here in the browser, nothing is uploaded. Loaded when someone opens "Share".
import { DATA, loadCountries, UN195, country, flagURL, esc } from './data.js';
import { store } from './store.js';
import { THEMES } from './map.js';
import { computeStats, CONTINENTS } from './stats.js';
import { years } from './years.js';
import { LANDMARK_BY_ID, isWonder } from './landmarks.js';
import { loadSprites, renderSprite, renderIcon } from './sprites.js';
import { shareLink } from './maplink.js';
import { canShareMenu } from './send.js';

const $ = s => document.querySelector(s);
const SIZES = { post: [1080, 1080], story: [1080, 1920] };
const PIX = '"Press Start 2P"', SANS = '"Space Grotesk"';

let shape = 'post', year = 0, blob = null, url = '';   // year 0: everywhere they have ever been

export async function openShare(ui, only = 0) {
  const card = $('#share-card'), any = store.visitedCountries().length, list = years().list.map(y => y.year);
  year = list.includes(only) ? only : 0;
  card.innerHTML = `<div class="sheet-head"><h2>SHARE YOUR MAP</h2><button class="x" data-close aria-label="Close">✕</button></div>
    ${any ? `<div class="seg qmode" role="group" aria-label="Shape"><button data-shape="post">Square post</button><button data-shape="story">Tall story</button></div>
    ${list.length ? `<div class="filters share-years" role="group" aria-label="Which places">${[0, ...list].map(y => `<button class="chip" data-year="${y}">${y || 'All time'}</button>`).join('')}</div>` : ''}
    <div class="share-pic" id="share-pic"><p class="muted">Drawing your map…</p></div>
    <div class="row-btns"><button class="pix-btn primary" id="share-go" disabled>${canShareMenu() ? 'Share picture' : 'Save picture'}</button>${canShareMenu() ? '<button class="pix-btn" id="share-save" disabled>Save</button>' : ''}</div>
    <div class="p-sec"><h3>OR SEND A LINK</h3><p class="muted">Your friend opens it and sees both your maps side by side, with no account. It carries your countries, your wishlist countries and your totals. Notes, dates and your home stay here.</p>
    <button class="pix-btn small" id="share-link">${canShareMenu() ? 'Send map link' : 'Copy map link'}</button></div>`
    : `<p class="blurb">There’s nothing on your map yet. Mark the first country you’ve been to, then come back for a picture to share.</p><div class="row-btns"><button class="pix-btn primary" id="share-add">Add places</button></div>`}`;
  ui.openSheet('share-sheet', '.x');
  if (!any) { $('#share-add').onclick = () => { ui.closeSheet($('#share-sheet')); ui.openQuick(); }; return; }
  $('#share-link').onclick = () => shareLink(ui);
  for (const b of card.querySelectorAll('[data-shape]')) b.onclick = () => { shape = b.dataset.shape; make(ui); };
  for (const b of card.querySelectorAll('[data-year]')) b.onclick = () => { year = +b.dataset.year; make(ui); };
  $('#share-go').onclick = () => send(ui);
  const s = $('#share-save'); if (s) s.onclick = () => save(ui);
  await make(ui);
}
async function make(ui) {
  const now = shape + year, mark = (b, on) => { b.classList.toggle('active', on); b.setAttribute('aria-pressed', on); };
  document.querySelectorAll('#share-card [data-shape]').forEach(b => mark(b, b.dataset.shape === shape));
  document.querySelectorAll('#share-card [data-year]').forEach(b => mark(b, +b.dataset.year === year));
  const box = $('#share-pic'); box.dataset.shape = shape;
  try {
    const cv = await drawPicture(shape, year);
    const b = await new Promise(r => cv.toBlob(r, 'image/png'));
    if (now !== shape + year || !box.isConnected) return;
    blob = b; URL.revokeObjectURL(url); url = URL.createObjectURL(blob);
    const v = view(year), of = k => v.bits.find(b => b[2] === k)?.[0] || 0;
    box.innerHTML = `<img src="${url}" width="${cv.width}" height="${cv.height}" alt="Your ${year || 'map'}: ${v.n} countries, ${of('cities')} cities and ${of('wonders')} wonders">`;
    for (const id of ['#share-go', '#share-save']) if ($(id)) $(id).disabled = false;
  } catch (e) { console.warn(e); box.innerHTML = `<p class="muted">Couldn’t draw the picture: ${esc(e.message)}. Check your connection and try again.</p>`; }
}
async function send(ui) {
  const file = new File([blob], fileName(), { type: 'image/png' });
  if (canShareMenu() && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; } catch (e) { if (e?.name === 'AbortError') return; }
  }
  save(ui);
}
const fileName = () => `${year ? `where-i-went-in-${year}` : 'where-have-i-been'}-${shape}.png`;
function save(ui) {
  const a = document.createElement('a'); a.href = url; a.download = fileName(); document.body.appendChild(a); a.click(); a.remove();
  ui.toast('Picture saved. On an iPhone you can also press and hold it.');
}

// ---- drawing ----
const CELL = 6, EDGE = 36, TOP = 80, BOTTOM = -56;
const Y = lat => 1.25 * Math.log(Math.tan(Math.PI / 4 + 0.4 * lat * Math.PI / 180));   // Miller projection: keeps the north in proportion
/** The world as big square pixels: which cells are land, and which are in a visited country. */
function pixelWorld(geo, visited, W) {
  const cols = Math.floor((W - 2 * EDGE) / CELL), S = 4, k = cols / 360, yt = Y(TOP), rows = Math.round((yt - Y(BOTTOM)) / (2 * Math.PI) * cols);
  const X = lon => (lon + 180) * k * S, YY = lat => (yt - Y(Math.max(BOTTOM - 4, Math.min(TOP + 3, lat)))) / (2 * Math.PI) * cols * S;
  const layer = test => {
    const c = document.createElement('canvas'); c.width = cols * S; c.height = rows * S;
    const x = c.getContext('2d', { willReadFrequently: true }); x.beginPath();
    for (const f of geo.features) {
      if (!test(f.properties.id)) continue;
      for (const poly of f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates) for (const ring of poly) { ring.forEach(([a, b], i) => i ? x.lineTo(X(a), YY(b)) : x.moveTo(X(a), YY(b))); x.closePath(); }
    }
    x.fill('evenodd');
    const d = x.getImageData(0, 0, c.width, c.height).data, out = new Uint8Array(cols * rows);
    for (let r = 0; r < rows; r++) for (let q = 0; q < cols; q++) { let sum = 0; for (let i = 0; i < S; i++) for (let j = 0; j < S; j++) sum += d[((r * S + i) * cols * S + q * S + j) * 4 + 3]; out[r * cols + q] = sum > 255 * S * S * 0.42 ? 1 : 0; }
    return out;
  };
  const land = layer(() => true), been = layer(id => visited.has(id));
  const at = (lon, lat) => { const q = Math.floor(X(lon) / S), r = Math.floor(YY(lat) / S); return q >= 0 && q < cols && r >= 0 && r < rows ? r * cols + q : -1; };
  for (const id of visited) { const c = DATA.meta.countries[id]?.label, i = c ? at(c[0], c[1]) : -1; if (i >= 0) been[i] = 1; }   // Malta and Singapore are smaller than a pixel
  return { cols, rows, land, been, at };
}
/** Flags as chunky 24 by 18 pictures. Ones that don't load in time are left out: no connection means no flags, not no picture. */
const FW = 24, FH = 18, flags = new Map();
function loadFlags(ids) {
  const one = async id => {
    if (flags.has(id)) return;
    const svg = await fetch(flagURL(id), { signal: AbortSignal.timeout?.(4000) }).then(r => r.ok ? r.text() : Promise.reject(new Error(r.status)));
    const u = URL.createObjectURL(new Blob([svg.replace('<svg ', '<svg width="96" height="72" ')], { type: 'image/svg+xml' }));   // Firefox draws nothing without a size
    try {
      const im = new Image(); im.src = u; await im.decode();
      const c = document.createElement('canvas'); c.width = FW; c.height = FH; const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(im, 0, 0, FW, FH); flags.set(id, c);
    } finally { URL.revokeObjectURL(u); }
  };
  return Promise.race([Promise.allSettled(ids.map(one)), new Promise(r => setTimeout(r, 4000))]);
}
/** What goes in the picture: everything, or one year of it. A year with only a Greenland or Hong Kong in it counts places. */
function view(year) {
  const C = store.settings.colors, bits = (cities, states, lms, conts) => [[cities, 'city', 'cities', C.city], [states, 'state', 'states', C.state], [lms, 'wonder', 'wonders', C.landmark], [conts, 'continent', 'continents', '']].filter(b => b[0]);
  const y = year && years().list.find(y => y.year === year);
  if (!y) {
    const st = computeStats();
    return { title: 'WHERE HAVE I BEEN?', countries: store.visitedCountries(), cities: store.cities(), lms: store.landmarks(), n: st.un, line: `${st.pctWorld.toFixed(st.pctWorld < 10 ? 1 : 0)}% of the world’s land`, bits: bits(st.cities, st.states, st.lms, st.conts) };
  }
  const un = y.countries.filter(c => UN195.has(c)).length, fresh = y.fresh.filter(c => UN195.has(c)).length, conts = new Set(y.countries.map(c => country(c)?.cont).filter(c => CONTINENTS.includes(c))).size;
  const line = !fresh ? 'Back to places I love' : fresh === un ? (un === 1 ? 'My first time there' : 'All for the first time') : `${fresh} for the first time`;
  return { title: `WHERE I WENT IN ${year}`, countries: y.countries, cities: y.cities, lms: y.lms, n: un || y.countries.length, places: !un, line: un ? line : '', bits: bits(y.cities.length, y.states.length, y.lms.filter(isWonder).length, conts) };
}
export async function drawPicture(kind = 'post', year = 0) {
  const [W, H] = SIZES[kind], story = kind === 'story';
  const v = view(year), trips = v.countries.filter(c => country(c) && flagURL(c)).sort((a, b) => country(a).name.localeCompare(country(b).name));
  const [geo] = await Promise.all([loadCountries(), loadSprites(), loadFlags(trips), document.fonts?.load(`40px ${PIX}`), document.fonts?.load(`600 40px ${SANS}`)]);
  const T = THEMES[store.settings.theme] || THEMES.midnight, C = store.settings.colors, dark = !['atlas', 'daylight'].includes(store.settings.theme);
  const ink = dark ? '#eef4ff' : '#1d2433', soft = dark ? '#a9bbd8' : '#4b5768', accent = dark ? '#ffd447' : '#b4442e';
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H; const x = cv.getContext('2d'); x.imageSmoothingEnabled = false;
  x.fillStyle = T.ocean; x.fillRect(0, 0, W, H);
  if (dark) { let seed = 11; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647); for (let i = 0; i < W * H / 14000; i++) { x.globalAlpha = 0.25 + rnd() * 0.5; x.fillStyle = ['#fff', '#ffe9a8', '#a8d8ff'][i % 3]; const s = rnd() < 0.2 ? 6 : 3; x.fillRect(Math.round(rnd() * W / 3) * 3, Math.round(rnd() * H / 3) * 3, s, s); } x.globalAlpha = 1; }
  const M = 60, text = (s, px, py, font, color, align = 'left') => { x.font = font; x.fillStyle = color; x.textAlign = align; x.textBaseline = 'alphabetic'; x.fillText(s, px, py); return x.measureText(s).width; };
  const pad = story ? 210 : 0;                          // Instagram and TikTok cover the top and bottom of a story

  let y = pad + 104;
  x.drawImage(renderIcon('plane', ink, 5), M, y - 46);
  text(v.title, M + 100, y, `32px ${PIX}`, accent);
  // the big number
  y += story ? 220 : 172;
  const n = String(v.n), w = text(n, M - 4, y, `${story ? 150 : 128}px ${PIX}`, ink);
  text((v.places ? ['PLACE', 'PLACES'] : ['COUNTRY', 'COUNTRIES'])[v.n === 1 ? 0 : 1], M + w + 24, y - (story ? 84 : 66), `${story ? 34 : 30}px ${PIX}`, ink);
  text(v.line, M + w + 24, y - (story ? 24 : 12), `600 ${story ? 40 : 36}px ${SANS}`, soft);
  // the map
  y += story ? 90 : 44;
  const world = pixelWorld(geo, new Set(v.countries), W), { cols, rows, land, been, at } = world;
  for (let r = 0; r < rows; r++) for (let q = 0; q < cols; q++) {
    const i = r * cols + q; if (!land[i] && !been[i]) continue;
    x.fillStyle = been[i] ? C.country : T.land; x.fillRect(EDGE + q * CELL, y + r * CELL, CELL - 1, CELL - 1);
  }
  x.fillStyle = C.city;
  for (const i of new Set(v.cities.map(([, c]) => Number.isFinite(c.lat) && Number.isFinite(c.lon) ? at(c.lon, c.lat) : -1))) if (i >= 0) x.fillRect(EDGE + (i % cols) * CELL, y + Math.floor(i / cols) * CELL, CELL - 1, CELL - 1);
  y += rows * CELL;
  // totals
  y += story ? 110 : 62;
  const parts = v.bits.map(([k, one, many, color]) => ({ s: `${k} ${k === 1 ? one : many}`, color: color || soft })), gap = 34, dot = 18;
  const rowsOf = story && parts.length > 3 ? [parts.slice(0, 2), parts.slice(2)] : [parts];
  for (const row of rowsOf) {
    let px = M, size = story ? 42 : 36, f;
    do { f = `600 ${size}px ${SANS}`; x.font = f; } while (row.reduce((a, p) => a + x.measureText(p.s).width + dot + 12 + gap, -gap) > W - 2 * M && --size > 20);
    for (const p of row) { x.fillStyle = p.color; x.fillRect(px, y - 24, dot, dot); px += dot + 12; px += text(p.s, px, y, f, ink) + gap; }
    y += story ? 66 : 0;
  }
  // the wonders they've collected, best known first, and the flags of the countries as big as the space left over allows
  const lms = v.lms.map(id => LANDMARK_BY_ID[id]).filter(Boolean).sort((a, b) => a.rank - b.rank), got = trips.filter(c => flags.has(c));
  const foot = H - pad - 48, end = foot - 40, full = W - 2 * M, size = story ? 126 : 90;
  y += story ? 16 : 34;
  const wonders = (list, top, bottom) => { const per = Math.floor((full + 12) / (size + 12)), lines = Math.max(1, Math.floor((bottom - top + 20) / (size + 20))); list.slice(0, lines * per).forEach((l, i) => x.drawImage(renderSprite(l.sprite, 8), M + (i % per) * (size + 12), top + Math.floor(i / per) * (size + 20), size, size)); };
  const flagsIn = (left, top, w, h) => {                  // returns the height used; whole multiples of 24 by 18, so every pixel stays square
    let s = 6, gap, per, lines; do { s--; gap = s * 3 + 2; per = Math.floor((w + gap) / (FW * s + gap)); lines = Math.ceil(got.length / per); } while (s > 2 && lines * (FH * s + gap) - gap > h);
    lines = Math.min(lines, Math.floor((h + gap) / (FH * s + gap)));
    got.slice(0, lines * per).forEach((c, i) => x.drawImage(flags.get(c), left + (i % per) * (FW * s + gap), top + Math.floor(i / per) * (FH * s + gap), FW * s, FH * s));
    return lines * (FH * s + gap) - gap;
  };
  if (!got.length) wonders(lms, y, end);
  else if (story) { const used = flagsIn(M, y, full, end - y - (lms.length ? size + 30 : 0)); if (lms.length) wonders(lms, y + used + 30, end); }
  else if (lms.length < 6) { wonders(lms, y, end); const left = lms.length ? lms.length * (size + 12) + 18 : 0; flagsIn(M + left, y + 4, full - left, end - y); }   // side by side in the square
  else wonders(lms, y, end);
  text('Make yours: ' + location.host + location.pathname.replace(/index\.html$|\/$/g, ''), M, foot, `600 30px ${SANS}`, soft);
  // pixel frame
  x.fillStyle = accent; const e = 12; x.fillRect(e * 2, e, W - e * 4, e / 2); x.fillRect(e * 2, H - e * 1.5, W - e * 4, e / 2); x.fillRect(e, e * 2, e / 2, H - e * 4); x.fillRect(W - e * 1.5, e * 2, e / 2, H - e * 4);
  return cv;
}
