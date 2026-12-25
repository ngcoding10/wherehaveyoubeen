// Checks the app in a real browser at phone and computer size: saving, loading, old saves, two tabs, failed saves, undo, sync,
// offline, Quick add, and the daily wonder, share picture and map link. Nothing else has to be running: node tools/e2e-app.js
//   (needs `npm i playwright`; WHYB_URL tests a site that is already up; SHOTS=dir saves screenshots;
//    SIZE=computer runs the phone parts at computer size too;
//    node tools/e2e-app.js daily offline   runs only the parts whose names start with those words)
const { chromium, devices } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');

const ROOT = path.join(__dirname, '..'), KEY = 'whyb.logbook.v1', OLD = fs.readFileSync(path.join(__dirname, 'fixtures/old-logbook.json'), 'utf8').trim();
const PHONE = { ...devices['iPhone 13'], defaultBrowserType: undefined, deviceScaleFactor: 1 }, DESK = { viewport: { width: 1440, height: 900 } };
const USUAL = process.env.SIZE === 'computer' ? { ...DESK, hasTouch: true } : PHONE;
const TYPES = { html: 'text/html', js: 'text/javascript', css: 'text/css', json: 'application/json', geojson: 'application/json', svg: 'image/svg+xml', png: 'image/png', woff2: 'font/woff2' };
const QUICK = process.env.SIZE === 'computer' ? '#quick-btn' : '#quick-fab';   // the button that opens Quick add
let failed = 0, total = 0;
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, ms = 15000) { const end = Date.now() + ms; for (;;) { try { const v = await fn(); if (v) return v; } catch { } if (Date.now() > end) return null; await sleep(60); } }

/** This folder as a website, under a sub-path like the real one. */
function serve(port = 0) {
  const open = new Set(), srv = http.createServer((q, r) => {
    let f = path.normalize(decodeURIComponent(new URL(q.url, 'http://x').pathname).replace(/^\/app\//, '/'));
    if (f.endsWith('/')) f += 'index.html';
    fs.readFile(path.join(ROOT, f), (e, d) => { r.writeHead(e ? 404 : 200, { 'content-type': TYPES[f.split('.').pop()] || 'application/octet-stream', 'cache-control': 'no-cache' }); r.end(e ? '' : d); });
  });
  srv.on('connection', c => { open.add(c); c.on('close', () => open.delete(c)); });
  return new Promise(res => srv.listen(port, '127.0.0.1', () => res({ port: srv.address().port, stop: () => new Promise(d => { srv.close(d); for (const c of open) c.destroy(); }) })));
}

// A stand-in for js/core.js: sign-in and one document, kept in the page's localStorage under "cloud". No real account is touched.
const FAKE_CORE = `
export const CORE_VERSION = 'fake', normalizeUsername = s => String(s ?? ''), validUsername = () => true, wantsEmulator = () => false;
export const loadSdkFromCdn = async () => ({});
const read = () => JSON.parse(localStorage.getItem('cloud') || 'null');
export function createCore() {
  const log = window.__cloud = { calls: [], down: false, delay: 0, watchers: new Set(), push() { for (const w of this.watchers) w(snap()); } };
  const snap = () => { const d = read(); return { exists: () => !!d, data: () => d, metadata: { hasPendingWrites: false } }; };
  const gone = () => Object.assign(new Error('offline'), { code: 'unavailable' });
  const F = {
    doc: (db, ...p) => p.join('/'), serverTimestamp: () => 0, collection: () => '', query: () => '', where: () => '', limit: () => '', orderBy: () => '',
    getDocs: async () => ({ docs: [], forEach() {}, empty: true }),
    async getDoc(ref) { if (!ref.startsWith('whyb_users')) return { exists: () => false, data: () => null }; log.calls.push('read'); await new Promise(r => setTimeout(r, log.delay)); if (log.down) throw gone(); return snap(); },
    async setDoc(ref, d) { if (!ref.startsWith('whyb_users')) return; log.calls.push('write'); if (log.down) throw gone(); localStorage.setItem('cloud', JSON.stringify(d)); },
    onSnapshot(ref, cb) { if (typeof ref !== 'string' || !ref.startsWith('whyb_users')) return () => {}; log.watchers.add(cb); setTimeout(() => cb(snap())); return () => log.watchers.delete(cb); },
  };
  const user = { uid: 'u1', name: 'Test', email: '', photo: '' };
  const none = async () => null, account = new Proxy({}, { get: () => none });
  return new Proxy({ db: {}, F, A: {}, user, embedded: false, account, onUser(cb) { cb(user); return () => {}; }, call: none }, { get: (t, k) => k in t ? t[k] : k === 'then' ? undefined : none });
}`;

const only = process.argv.slice(2), tests = {}, shots = process.env.SHOTS;

(async () => {
  const site = process.env.WHYB_URL ? null : await serve(), BASE = (process.env.WHYB_URL || `http://127.0.0.1:${site.port}/app`).replace(/\/?$/, '/');
  const proxy = process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY, bypass: 'localhost,127.0.0.1' } : undefined;
  const browser = await chromium.launch({ proxy });

  /** One visitor. seed: what is in their browser already. cloud: sign them in to the stand-in. */
  async function visitor(t, { dev = USUAL, seed = {}, cloud = false, sw = 'block' } = {}) {
    const c = await browser.newContext({ ...dev, serviceWorkers: sw, acceptDownloads: true });
    if (sw === 'block') {
      await c.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, r => r.request().url().startsWith(BASE) ? r.continue() : r.abort());   // no tiles, no flags, no real backend
      if (cloud) await c.route('**/js/core.js', r => r.fulfill({ contentType: 'text/javascript', body: FAKE_CORE }));
      await c.route('**/js/firebase-config.js', r => r.fulfill({ contentType: 'text/javascript', body: `export const firebaseConfig = ${cloud ? '{}' : 'null'};\nexport const appCheckSiteKey = null;\n` }));
    }
    if (cloud) seed = { 'whyb.signedin.v1': '1', ...seed };
    await c.addInitScript(s => { if (localStorage.getItem('seeded')) return; localStorage.setItem('seeded', '1'); for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v); }, seed);
    const v = { c, errs: [] };
    v.open = async (q = '', { start = true } = {}) => {
      const p = await c.newPage(); p.on('pageerror', e => v.errs.push(e.message)); p.on('dialog', d => d.accept());
      p.on('console', m => { if (m.type() === 'error' && !/Failed to load|net::|WebGL|tile|glyph|AJAX|Failed to fetch/i.test(m.text())) v.errs.push(m.text().slice(0, 200)); });
      await p.goto(BASE + q); if (start) await v.start(p); return p;
    };
    v.start = async p => {
      await p.waitForSelector('#boot.ready', { state: 'attached', timeout: 60000 });
      await p.evaluate(() => { if (!document.getElementById('boot').classList.contains('done')) document.getElementById('landing-go').click(); });
      await p.waitForSelector('#boot.done', { state: 'attached', timeout: 20000 });
    };
    v.saved = p => p.evaluate(k => localStorage.getItem(k), KEY);
    v.items = async p => Object.keys(JSON.parse(await v.saved(p) || '{"items":{}}').items).sort();
    v.shot = async (p, n) => { if (shots) { await sleep(700); await p.screenshot({ path: path.join(shots, n + '.png') }); } };
    v.end = async () => { t.check('no errors in the page', !v.errs.length, v.errs.join(' | ')); await c.close(); };
    return v;
  }
  const pick = async (p, q) => { await p.fill('#search', q); await p.waitForSelector('.sr-item'); await p.locator('.sr-item').first().dispatchEvent('mousedown'); };
  const store = (p, f, a) => p.evaluate(`(async () => { const { store } = await import(new URL('./js/store.js', location.href).href); return (${f})(store, ${JSON.stringify(a ?? null)}); })()`);
  const wide = p => p.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

  tests['visit: add places, close, come back'] = async t => {
    const v = await visitor(t); let p = await v.open('', { start: false });
    await p.waitForSelector('#boot.ready', { state: 'attached', timeout: 60000 }); await p.tap('#landing-go'); await p.waitForSelector('#boot.done', { state: 'attached' });
    t.check('opening the map doesn\'t bring up the keyboard', await p.evaluate(() => !document.activeElement.matches('input, textarea')));
    await pick(p, 'peru'); await p.waitForSelector('.p-title h2');
    t.check('picking a country moves the map to it', await until(() => p.evaluate(() => { const c = window.__app.map.map.getCenter(); return Math.abs(c.lng + 75) < 8 && Math.abs(c.lat + 9) < 9; })));
    await p.evaluate(() => window.__app.ui.setSheet('half')); await p.locator('#been-btn, .maplibregl-popup [data-act=toggle]').first().click();
    t.check('one tap marks it', (await until(async () => (await v.items(p)).includes('c:PE'))));
    await p.close(); p = await v.open();
    t.check('it is still there on the next visit', (await v.items(p)).includes('c:PE') && /1\s*country/i.test(await p.textContent('#sheet-peek')), await p.textContent('#sheet-peek'));
    t.check('nothing sticks out sideways', await wide(p));
    await v.end();
  };
  tests['start: light files first, the rest behind'] = async t => {
    const v = await visitor(t, { seed: { [KEY]: OLD } }), asked = []; v.c.on('request', r => { const f = /data\/([\w-]+\.(?:geo)?json)/.exec(r.url()); if (f) asked.push(f[1]); });
    const p = await v.open(), first = f => asked.indexOf(f), src = () => p.evaluate(() => { const d = window.__app.map.map.getSource('countries').serialize().data; return typeof d === 'object' && d.from ? 'light' : 'detailed'; });
    t.check('the light outlines and names come before the big files', first('core.json') >= 0 && first('world-light.geojson') >= 0 && ['meta.json', 'cities_major.json', 'sights.json'].every(f => first(f) < 0 || first(f) > Math.max(first('core.json'), first('world-light.geojson'))), asked.join());
    t.check('zoomed out, the globe is drawn from the light outlines', await until(() => p.evaluate(() => window.__app.map.map.queryRenderedFeatures({ layers: ['countries-fill'] }).length > 20)) && await src() === 'light', await src());
    t.check('the big cities and the region names arrive', await until(() => p.evaluate(async () => { const { DATA } = await import(new URL('./js/data.js', location.href).href); return DATA.major.length > 500 && Object.values(DATA.meta.states).every(s => s.bbox && s.label); })));
    await p.evaluate(() => window.__app.ui.select('country', 'IT', { fly: true }));
    t.check('zooming in brings the detailed borders', await until(async () => await src() === 'detailed') && await until(() => p.evaluate(() => { const m = window.__app.map.map; return m.isSourceLoaded('countries') && m.queryRenderedFeatures({ layers: ['countries-fill'] }).some(f => f.properties.id === 'IT'); })));
    await v.end();
    const w = await visitor(t); await w.c.route(/data\/(meta|cities_major)\.json/, r => r.abort()); const q = await w.open();
    const sid = await q.evaluate(async () => { const { DATA } = await import(new URL('./js/data.js', location.href).href); return Object.keys(DATA.meta.states).find(k => DATA.meta.states[k].name === 'Texas'); });
    await q.evaluate(id => window.__app.ui.select('state', id, { fly: true }), sid); await store(q, '(s, id) => s.set("s:" + id, { c: "US" })', sid);
    t.check('a region can still be opened and saved if the rest never arrives', /Texas/.test(await q.textContent('#panel-body, #panel')) && (await w.items(q)).join() === 's:' + sid, (await w.items(q)).join());
    w.errs.length = 0; await w.end();
    const x = await visitor(t); await x.c.route('**/data/world-light.geojson', r => r.abort()); const y = await x.open();
    t.check('without the light outlines it starts from the detailed ones', await until(() => y.evaluate(() => window.__app.map.map.queryRenderedFeatures({ layers: ['countries-fill'] }).length > 20))); await x.end();
  };
  tests['look: dialogs, numbers and the friends tab'] = async t => {
    const v = await visitor(t, { seed: { [KEY]: OLD } }); const p = await v.open(), cy = s => p.evaluate(s => { const r = document.querySelector(s).getBoundingClientRect(); return r.top; }, s);
    await p.evaluate(() => window.__app.ui.openTick()); await p.waitForSelector('#tick-list .ck'); const top = await until(async () => { const a = await cy('#tick-sheet .sheet-card'); await sleep(80); return a === await cy('#tick-sheet .sheet-card') && a; });
    await p.evaluate(() => window.__app.ui.closeSheet(document.querySelector('#tick-sheet'))); t.check('a closed dialog lets taps through at once', await p.evaluate(y => !document.elementFromPoint(190, y + 40)?.closest('.sheet'), top)); t.check('and is gone after its short exit', await until(async () => !(await p.isVisible('#tick-sheet')), 5000));
    await store(p, 's => s.set("c:IT", {})'); t.check('a total that goes up says so', await until(() => p.evaluate(() => document.querySelector('#sheet-peek .pk b')?.classList.contains('up'))) && !(await p.evaluate(() => document.querySelectorAll('#sheet-peek .pk b')[3].classList.contains('up'))));
    await p.evaluate(() => { window.__app.ui.setTab('friends'); window.__app.ui.setSheet('full'); window.__app.ui.friendsUI.renderSignedOut(document.querySelector('#panel-body')); }); await p.waitForSelector('#f-link'); await p.evaluate(() => { navigator.share = async d => { window.sent = d.text; }; }); await p.tap('#f-link');
    t.check('the friends tab can send a map link without an account', /#m=1\./.test(await until(() => p.evaluate(() => window.sent)) || ''));
    await p.evaluate(() => { window.__app.ui.setTab('logbook'); }); await p.waitForSelector('.lb-mode button');
    t.check('the labels sit in the middle of the two-way switches', await p.evaluate(() => [...document.querySelectorAll('.lb-mode button')].every(b => { const r = document.createRange(); r.selectNodeContents(b); const a = r.getBoundingClientRect(), c = b.getBoundingClientRect(); return Math.abs((a.left + a.right) / 2 - (c.left + c.right) / 2) < 3; })));
    t.check('the hint in the search box fits', await p.evaluate(() => { const i = document.querySelector('#search'), c = document.createElement('canvas').getContext('2d'); c.font = getComputedStyle(i).font; const s = getComputedStyle(i); return c.measureText(i.placeholder).width < i.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight); }));
    await v.end();
  };
  tests['screen: the globe, the credits and the buttons at every window size'] = async t => {
    for (const [width, height] of [[1024, 640], [1440, 900], [1920, 1080], [2560, 1300]]) {
      const v = await visitor(t, { dev: { viewport: { width, height } }, seed: { [KEY]: OLD } }), big = []; v.c.on('request', r => { if (/data\/states\.geojson/.test(r.url())) big.push(r.url()); });
      const p = await v.open(), wide = () => p.evaluate(() => { const m = window.__app.map.map, t = m.transform, y = t.centerPoint.y, w = innerWidth; let n = 0; for (let x = 0; x < w; x += 4) if (t.isPointOnMapSurface({ x, y })) n += 4; return n; });
      const space = Math.min(width - Math.min(440, width * 0.38) - 100, height - 130), got = await wide(); t.check(`${width} by ${height}: the globe fills the space beside the panel`, got > space * 0.9 && got <= space * 1.02, `${got} of ${space}`);
      const hit = await p.evaluate(() => { const a = document.querySelector('.maplibregl-ctrl-attrib').getBoundingClientRect(), over = s => { const b = document.querySelector(s).getBoundingClientRect(); return a.right > b.left && a.left < b.right && a.bottom > b.top + 1 && a.top < b.bottom - 1; }; return ['#panel', '.map-ctrls', '.legend', '#daily-btn'].filter(over).join(); }); t.check('the map credits are clear of the panel and the buttons', !hit, hit);
      if (width === 1024) {
        await p.evaluate(() => window.__app.ui.select('country', 'DE', { fly: true })); await p.waitForSelector('.pop-btns');
        t.check('the buttons in the map bubble stay on one line, inside it', await until(() => p.evaluate(() => { const r = document.querySelector('.maplibregl-popup-content').getBoundingClientRect(); return [...document.querySelectorAll('.pop-btns .pix-btn')].every(b => { const q = b.getBoundingClientRect(); return q.height <= 44 && q.right <= r.right - 8; }); }), 3000));
        await p.evaluate(() => window.__app.map.worldView()); await p.waitForFunction(() => !window.__app.map.map.isMoving()); await p.setViewportSize({ width: 1600, height: 1000 }); t.check('a window made bigger gets a bigger globe', await until(async () => await wide() > 760, 4000), await wide());
      }
      await v.end();
    }
  };
  tests['titles: the same one everywhere'] = async t => {
    const all = 'FR IT ES PT DE NL BE CH AT GR JP TH US MX PE EG'.split(' '), book = n => JSON.stringify({ items: Object.fromEntries(all.slice(0, n).map(c => ['c:' + c, { t: 1, m: 1 }])), removed: {} });
    const read = async p => { const tab = x => p.evaluate(x => window.__app.ui.setTab(x), x); await tab('stats'); const stats = await p.textContent('.rank .t'); await tab('passport'); const pass = await p.textContent('.pp-cover .s'); await tab('explore'); return [stats, pass, await p.textContent('#panel-body .p-title h2')].map(s => s.trim().toLowerCase()); };
    for (const [n, title] of [[1, 'day tripper'], [6, 'traveler'], [16, 'explorer']]) {
      const v = await visitor(t, { dev: DESK, seed: { [KEY]: book(n) } }), p = await v.open(), [stats, pass, hello] = await read(p);
      t.check(`${n} ${n === 1 ? 'country' : 'countries'}: ${title} in Stats, on the passport and in the welcome`, stats === title && pass.startsWith(title + ' · ') && hello === 'welcome back, ' + title, [stats, pass, hello].join(' | '));
      t.check('looking changes nothing in the save', await v.saved(p) === book(n)); await v.end();
    }
    const v = await visitor(t, { dev: DESK, cloud: true, seed: { [KEY]: book(16) } }), p = await v.open(); await until(() => p.evaluate(() => window.__cloud?.calls.length > 1));
    const pass = (await read(p))[1]; t.check('signed in, the passport has the name and the title', pass.startsWith('test · explorer · 16'), pass); await v.end();
  };
  /** pick a date in the two menus: "2019-10", "2019" or '' */
  const setDate = async (p, box, d) => { const [y, m = ''] = d.split('-'); await p.selectOption(`${box} .when-y`, y); if (y) await p.selectOption(`${box} .when-m`, m); }, picked = (p, box) => p.$$eval(`${box} select`, l => l.map(s => s.value).filter(Boolean).join('-'));
  tests['years: months, years and the year picture'] = async t => {
    const at = (d, more = {}) => ({ ...more, ...(d ? { d } : {}), t: 1764100000000, m: 1764100000000 }), items = { 'c:FR': at('2019-04'), 'c:JP': at(), 'c:TH': at(), 'c:PE': at(), 'ci:3936456': at('', { n: 'Lima', c: 'PE', s: '', lat: -12.04, lon: -77.03, p: 7737002 }), 'ci:3530597': at('2026-02', { n: 'Mexico City', c: 'MX', s: '', lat: 19.43, lon: -99.13, p: 12294193 }) };
    const v = await visitor(t, { dev: DESK, seed: { [KEY]: JSON.stringify({ items, removed: {}, home: null, updated: 1 }) } }), get = async (p, k) => JSON.parse(await v.saved(p)).items[k], ui = (p, f) => p.evaluate(`window.__app.ui.${f}`);
    let p = await v.open(); await ui(p, 'setTab("passport")');
    const stamp = c => p.textContent(`.stamp[data-sel^="country:${c}"] svg`);
    t.check('a stamp shows the month they were there, or no date: never the day it was ticked', /APR 2019/.test(await stamp('FR')) && !/20\d\d/.test(await stamp('JP')), await stamp('JP'));
    await p.click('#pp-dates'); await p.waitForSelector('.dt');
    t.check('the list has every country, the ones without a date first', (await p.$$eval('.dt', l => l.map(e => e.dataset.c))).join() === 'JP,PE,TH,FR,MX', (await p.$$eval('.dt', l => l.map(e => e.dataset.c))).join());
    await setDate(p, '.dt[data-c=JP]', '2019-10'); t.check('a month is saved as it is picked', await until(async () => (await get(p, 'c:JP')).d === '2019-10', 3000));
    await p.click('.dt[data-c=TH] .dt-same'); t.check('the next country can take the same month in one tap', (await get(p, 'c:TH')).d === '2019-10' && await picked(p, '.dt[data-c=TH]') === '2019-10');
    t.check('no month without a year', await p.isDisabled('.dt[data-c=PE] .when-m') && !(await get(p, 'c:PE')).d); await v.shot(p, 'dates');
    t.check('nothing else about the places changed', await (async () => { const now = JSON.parse(await v.saved(p)).items; for (const k of ['c:JP', 'c:TH']) { delete now[k].d; now[k].m = items[k].m; } return JSON.stringify(now) === JSON.stringify(items); })());
    await p.click('#dates-done'); await ui(p, 'setTab("stats")');
    t.check('Stats has a line for each year', await until(async () => (await p.$$eval('.yr', l => l.map(e => e.textContent))).join() === '20261,20193'), (await p.$$eval('.yr', l => l.map(e => e.textContent))).join());
    await p.click('.yr[data-year="2019"]'); const more = await p.textContent('.yr[data-year="2019"] + .yr-more'); t.check('a tap opens the year', /All for the first time\. 3 countries\./.test(more) && /France.*Japan.*Thailand/s.test(more), more);
    await p.click('[data-share-year]'); await p.waitForSelector('#share-pic img');
    const alt = () => p.getAttribute('#share-pic img', 'alt'); t.check('and gives a picture of just that year', /Your 2019: 3 countries, 0 cities/.test(await alt()), await alt()); await v.shot(p, 'year-picture');
    const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#share-go')]); t.check('saved under its own name', dl.suggestedFilename() === 'where-i-went-in-2019-post.png', dl.suggestedFilename());
    await p.click('#share-card [data-year="0"]'); t.check('one tap goes back to the whole map', await until(async () => /Your map: 5 countries, 2 cities/.test(await alt())), await alt());
    await p.reload(); await v.start(p); t.check('the months are there on the next visit', (await get(p, 'c:TH')).d === '2019-10'); await v.end();
  };
  tests['years: just the year'] = async t => {
    // an old save, then a year with no month in every place that asks
    const items = { 'c:FR': { d: '2019-04', note: 'Bread', t: 1764100000000, m: 1764100000000 }, 'c:JP': { t: 1764100000000, m: 1764100000000 }, 'c:PE': { t: 1764100000000, m: 1764100000000 } }, before = JSON.stringify({ items, removed: {}, home: null, updated: 1 });
    const v = await visitor(t, { dev: DESK, seed: { [KEY]: before } }), all = async p => JSON.parse(await v.saved(p)).items, ui = (p, f) => p.evaluate(`window.__app.ui.${f}`);
    let p = await v.open('?c=JP'); await p.waitForSelector('#f-date');
    for (const tab of ['logbook', 'passport', 'stats', 'explore']) await ui(p, `setTab("${tab}")`); await ui(p, 'openDates()'); await p.waitForSelector('.dt'); await p.click('#dates-done');
    t.check('looking at every date leaves an old save as it was, letter for letter', await v.saved(p) === before);
    await p.waitForSelector('#f-date'); t.check('no year yet, so no month to pick', await p.isDisabled('#f-date .when-m'));
    await setDate(p, '#f-date', '2015'); t.check('a year is enough', await until(async () => (await all(p))['c:JP'].d === '2015'));
    t.check('nothing else in the save changed', await (async () => { const now = await all(p); delete now['c:JP'].d; now['c:JP'].m = items['c:JP'].m; return JSON.stringify(now) === JSON.stringify(items); })());
    await v.shot(p, 'year-only'); await p.reload(); await v.start(p); await ui(p, 'select("country", "JP")'); await p.waitForSelector('#f-date');
    t.check('and it is there on the next visit', await picked(p, '#f-date') === '2015' && (await all(p))['c:JP'].d === '2015');
    await p.focus('#f-date .when-y'); await store(p, 's => s.merge({ items: { "c:NO": { t: 1, m: 1 } }, removed: {} })'); await sleep(300);
    t.check('another device syncing keeps your place in the menu', await p.evaluate(() => document.activeElement?.className) === 'when-y');
    await ui(p, 'setTab("logbook")'); t.check('the logbook says 2015', /2015/.test(await p.textContent('.lb-row[data-cid=JP]')));
    await ui(p, 'setTab("passport")'); t.check('so does the stamp', /JAPAN\s*2015\s/.test(await p.textContent('.stamp[data-sel^="country:JP"] svg')), await p.textContent('.stamp[data-sel^="country:JP"] svg'));
    await ui(p, 'setTab("stats")'); t.check('and Stats', (await p.$$eval('.yr', l => l.map(e => e.textContent))).join() === '20191,20151');
    await p.click('#st-dates'); await p.waitForSelector('.dt'); await setDate(p, '.dt[data-c=PE]', '2012'); await p.waitForSelector('.dt[data-c=NO] .dt-same:not([hidden])'); const offer = await p.textContent('.dt[data-c=NO] .dt-same'); await p.click('.dt[data-c=NO] .dt-same');
    t.check('the list takes a year, and offers it to the next one', offer === '2012' && (await all(p))['c:PE'].d === '2012' && (await all(p))['c:NO'].d === '2012', offer);
    await setDate(p, '.dt[data-c=PE]', ''); t.check('it can be taken away again', !(await all(p))['c:PE'].d && await p.isDisabled('.dt[data-c=PE] .when-m')); await p.click('#dates-done');
    await ui(p, 'openQuick()'); await p.fill('#quick-text', 'Greece'); await p.click('#quick-find'); await until(async () => /1 place/.test(await p.textContent('#quick-add'))); await setDate(p, '#quick-when', '2001'); await p.click('#quick-add');
    t.check('Quick add takes a year', await until(async () => (await all(p))['c:GR']?.d === '2001')); await v.end();
    // a long list only builds the menus of the rows in view, and the rest as they come up
    const many = await visitor(t, { dev: DESK, seed: { [KEY]: JSON.stringify({ items: Object.fromEntries('FR JP PE IT ES PT TH US MX MA EG GB GR DE AT CH BE NL DK SE NO FI PL CZ HU HR SI RO BG TR IN CN VN KH LA MY SG ID AU NZ BR AR CL CO EC BO UY'.split(' ').map(c => ['c:' + c, { t: 1, m: 1 }])), removed: {} }) } }), l = await many.open();
    await l.evaluate(() => window.__app.ui.openDates()); await l.waitForSelector('.dt'); const bare = () => l.$$eval('.dt [data-bare]', x => x.length), left = await until(async () => { const n = await bare(); return n > 0 && n < 47 && n; });
    t.check('a long list only builds the menus near the screen', left > 10, left); await l.evaluate(() => document.querySelector('.dt[data-c=VN]').scrollIntoView()); await setDate(l, '.dt[data-c=VN]', '1995-02');
    t.check('and the last row works like the first', await until(async () => JSON.parse(await many.saved(l)).items['c:VN'].d === '1995-02')); await many.end();
    // a year out of a backup file, and one older than the menu goes
    const w = await visitor(t, { dev: DESK, seed: { [KEY]: JSON.stringify({ items: { 'c:IT': { d: '1911', t: 1, m: 1 } }, removed: {} }) } }), q = await w.open('?c=IT'); await q.waitForSelector('#f-date'); t.check('a year older than the menu still shows', await picked(q, '#f-date') === '1911');
    await store(q, `s => s.importBook({ items: { "c:DE": { d: "1998", t: 2, m: 2 } }, removed: {} })`); t.check('a backup with a year in it comes back whole', JSON.parse(await w.saved(q)).items['c:DE'].d === '1998'); await w.end();
  };
  tests['quick add: dates typed next to places'] = async t => {
    const v = await visitor(t, { dev: DESK, seed: { [KEY]: JSON.stringify({ items: { 'c:IT': { d: '2009-06', note: 'Gelato', t: 1, m: 1 }, 'c:NO': { t: 1, m: 1 } }, removed: {}, home: null, updated: 1 }) } }), p = await v.open(), all = async () => JSON.parse(await v.saved(p)).items;
    const find = async text => { await p.evaluate(() => window.__app.ui.openQuick()); await p.fill('#quick-text', text); await p.click('#quick-find'); await until(async () => /matched/.test(await p.textContent('#quick-status'))); return p.$$eval('.qr', l => l.map(e => [e.querySelector('.q').firstChild.textContent, e.querySelector('.qd')?.textContent || ''].join(' '))); };
    const rows = await find('Japan 2015, Norway May 2012, Italy 2020\nKyoto, Japan 2019\n2001: Greece, Egypt\nPeru'); t.check('each place shows the date typed with it', rows.join('|') === 'Japan 2015|Norway MAY 2012|Italy 2020|Kyoto 2019|Greece 2001|Egypt 2001|Peru ', rows.join('|'));
    t.check('the menus are for the one without', /the other one/.test(await p.textContent('#quick-when-row'))); await v.shot(p, 'quick-dates'); await setDate(p, '#quick-when', '1999'); await p.click('#quick-add'); await until(async () => (await all())['c:PE']?.d);
    const now = await all(), d = k => now['c:' + k]?.d; t.check('and they are saved', [d('JP'), d('GR'), d('EG'), d('PE'), Object.values(now).find(i => i.n === 'Kyoto')?.d].join() === '2015,2001,2001,1999,2019', JSON.stringify(now));
    t.check('a place already in the logbook gets its first date this way', d('NO') === '2012-05'); t.check('but one that has a date keeps it, and it says so', d('IT') === '2009-06' && now['c:IT'].note === 'Gelato' && /1 already had a date/.test(await p.textContent('#toast')), await p.textContent('#toast'));
    const under = await find('2018\nSpain\nPortugal\nMay 2019\nMexico, Cuba 2020\nFrance, Belgium, 2017'); t.check('a year on its own line is for the lines under it', under.join('|') === 'Spain 2018|Portugal 2018|Mexico MAY 2019|Cuba 2020|France 2017|Belgium 2017', under.join('|')); t.check('nothing left to ask then', !(await p.isVisible('#quick-when')));
    await p.click('[data-qm=wish]'); t.check('a wishlist has no dates', !(await p.$('.qd'))); await p.click('#quick-add'); await until(async () => (await all())['w:c:CU']); t.check('and saves none', !('d' in (await all())['w:c:CU'])); await v.end();
  };
  tests['years: a month while adding places'] = async t => {
    const old = { 'c:IT': { d: '2015-06', t: 1, m: 1 } }, v = await visitor(t, { dev: DESK, seed: { [KEY]: JSON.stringify({ items: old, removed: {}, home: null, updated: 1 }) } }), get = async (p, k) => JSON.parse(await v.saved(p)).items[k];
    const p = await v.open(); await p.evaluate(() => window.__app.ui.openQuick()); t.check('Quick add asks when only once there is something to add', !(await p.isVisible('#quick-when')));
    await p.fill('#quick-text', 'Italy, Vienna, Greece'); await p.click('#quick-find'); await until(() => p.isEnabled('#quick-add')); await until(async () => /3 places/.test(await p.textContent('#quick-add')));
    await setDate(p, '#quick-when', '2023-07'); await p.click('#quick-add'); await until(async () => await get(p, 'c:GR'));
    const vienna = (await v.items(p)).find(k => k.startsWith('ci:'));
    t.check('what is added gets the month, what had one keeps it', (await get(p, 'c:GR')).d === '2023-07' && (await get(p, vienna)).d === '2023-07' && (await get(p, 'c:IT')).d === '2015-06', await v.saved(p));
    await p.evaluate(() => window.__app.ui.openQuick()); await p.fill('#quick-text', 'Norway'); await p.click('#quick-find'); await until(async () => /1 place/.test(await p.textContent('#quick-add'))); await p.click('#quick-add'); await until(async () => await get(p, 'c:NO'));
    t.check('the next batch starts without a date', !('d' in await get(p, 'c:NO')));
    await store(p, 's => s.set("c:JP", {})'); await p.evaluate(() => window.__app.ui.openTrip('JP')); await p.waitForSelector('#trip-list .ck'); await setDate(p, '#trip-when', '2024-04');
    t.check('the cities dialog gives the country the month', await until(async () => (await get(p, 'c:JP')).d === '2024-04'));
    await p.locator('#trip-list .ck', { hasText: 'Kyoto' }).first().click(); await p.click('#trip-next'); await p.waitForSelector('#trip-list [data-lmt]'); await p.locator('#trip-list [data-lmt]').first().click();
    const lm = await until(async () => (await v.items(p)).find(k => k.startsWith('l:'))); await p.click('#trip-next');
    const city = async n => Object.values(JSON.parse(await v.saved(p)).items).find(i => i.n === n); t.check('and the cities and sights ticked there too', await until(async () => (await city('Kyoto'))?.d === '2024-04' && (await get(p, lm)).d === '2024-04'), await v.saved(p));
    await p.evaluate(() => { const u = window.__app.ui; u._here = { lon: 2.35, lat: 48.85, cid: 'FR', city: { id: 2988507, n: 'Paris', cid: 'FR', sid: 'FRA-5262', d: 1 } }; u.herePopup(); }); await p.click('[data-act=checkin]');
    const month = await p.evaluate(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; }); t.check('checking in where you are writes down this month', await until(async () => (await get(p, 'ci:2988507'))?.d === month), JSON.stringify(await get(p, 'ci:2988507')));
    await v.end();
    for (const [day, want] of [['2026-12-25', 'YOUR 2026'], ['2027-01-10', 'YOUR 2026'], ['2027-03-01', '']]) {
      const w = await visitor(t, { dev: DESK, seed: { [KEY]: JSON.stringify({ items: { 'c:IT': { d: '2026-06', t: 1, m: 1 } }, removed: {} }) } }); await w.c.addInitScript(d => { const R = Date, now = R.parse(d + 'T12:00:00') - R.now(); window.Date = class extends R { constructor(...a) { a.length ? super(...a) : super(R.now() + now); } static now() { return R.now() + now; } }; }, day);
      const q = await w.open(), got = await q.$eval('#panel-body', e => e.querySelector('#w-past h3')?.textContent || ''); t.check(`${day}: ${want ? `the welcome looks back on 2026` : 'no look back in March'}`, got === want && (!want || await q.isVisible('#w-year')), got); await w.end();
    }
  };
  tests['old save: opened, used and reloaded'] = async t => {
    const v = await visitor(t, { seed: { [KEY]: OLD } }); let p = await v.open();
    t.check('opening it changes nothing', await v.saved(p) === OLD);
    for (const tab of ['logbook', 'passport', 'landmarks', 'stats', 'explore']) { await p.evaluate(x => { window.__app.ui.setTab(x); window.__app.ui.setSheet('full'); }, tab); await sleep(150); }
    await p.evaluate(() => window.__app.ui.setSheet('peek')); await p.evaluate(() => window.__app.ui.openDaily()); await p.waitForSelector('#daily'); await p.tap('#g-close');
    await p.evaluate(() => window.__app.ui.openShare()); await p.waitForSelector('#share-pic img');
    await p.evaluate(() => { window.__app.ui.closeSheet(document.querySelector('#share-sheet')); window.__app.ui.openDates(); }); await p.waitForSelector('.dt'); await p.evaluate(() => document.querySelector('#dates-done').click());
    t.check('every tab, the daily wonder and the picture leave it byte for byte the same', await v.saved(p) === OLD);
    await p.reload(); await v.start(p); t.check('and so does a reload', await v.saved(p) === OLD);
    await store(p, 's => s.set("c:IT", {})'); const now = JSON.parse(await v.saved(p)), was = JSON.parse(OLD); delete now.items['c:IT']; now.updated = was.updated;
    t.check('adding one place adds one place', JSON.stringify(now) === JSON.stringify(was));
    await v.end();
  };
  tests['tabs: two open at once'] = async t => {
    const v = await visitor(t, { dev: DESK }); const [a, b] = await Promise.all([v.open(), v.open()]);
    await store(a, 's => s.set("c:FR", {})'); await store(b, 's => s.set("c:JP", {})'); await store(a, 's => s.set("c:IT", {})');
    t.check('both tabs\' places are saved', (await v.items(a)).join() === 'c:FR,c:IT,c:JP', (await v.items(a)).join());
    t.check('and each tab shows them', await until(async () => /3/.test(await b.textContent('#ribbon')) && /3/.test(await a.textContent('#ribbon'))));
    await v.end();
  };
  tests['failed save: said out loud'] = async t => {
    const v = await visitor(t); const p = await v.open();
    await p.evaluate(() => { window.realSet = Storage.prototype.setItem; Storage.prototype.setItem = () => { throw new DOMException('full', 'QuotaExceededError'); }; });
    await store(p, 's => s.set("c:FR", {})'); t.check('a banner says it isn\'t saved', await until(() => p.isVisible('#save-alert'), 3000)); await v.shot(p, 'save-failed');
    await p.evaluate(() => { Storage.prototype.setItem = window.realSet; }); await store(p, 's => s.set("c:JP", {})');
    t.check('it goes away once saving works, and nothing was lost', !(await p.isVisible('#save-alert')) && (await v.items(p)).join() === 'c:FR,c:JP');
    await v.end();
  };
  tests['damaged save: pieced together'] = async t => {
    const cut = OLD.slice(0, 700), v = await visitor(t, { seed: { [KEY]: cut } }); const p = await v.open();
    t.check('it says what it could read', /\d+ places/.test(await p.textContent('#save-alert')) && await p.isVisible('#save-alert'));
    await store(p, 's => s.set("c:IT", {})');
    t.check('the readable places are kept, and so is the damaged text', (await v.items(p)).includes('c:JP') && await p.evaluate(() => localStorage.getItem('whyb.logbook.damaged')) === cut);
    await v.end();
  };
  tests['backup: export, reset, undo, import'] = async t => {
    const v = await visitor(t, { dev: DESK, seed: { [KEY]: OLD } }); const p = await v.open(), n = (await v.items(p)).length;
    await p.click('#theme-btn, [aria-label*="ettings"]').catch(() => p.evaluate(() => window.__app.ui.openTheme()));
    const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#export-btn')]); const f = await dl.path();
    t.check('the backup file holds the whole logbook', JSON.stringify(JSON.parse(fs.readFileSync(f, 'utf8')).logbook) === OLD);
    await p.click('#clear-btn'); t.check('reset empties it', (await v.items(p)).length === 0);
    await p.locator('#toast [data-undo]').dispatchEvent('click'); t.check('undo brings it all back', (await v.items(p)).length === n);
    await p.locator('#clear-btn').dispatchEvent('click'); await p.setInputFiles('#import-file', { name: 'b.json', mimeType: 'application/json', buffer: fs.readFileSync(f) });
    t.check('so does importing the file', await until(async () => (await v.items(p)).length === n - 0) !== null, `${(await v.items(p)).length} of ${n}`);
    await v.end();
  };
  tests['notes and dates: saved as you type'] = async t => {
    const v = await visitor(t, { seed: { [KEY]: OLD } }); let p = await v.open('?c=PE'); await p.waitForSelector('#f-note');
    await p.focus('#f-note'); await p.keyboard.type('Ceviche by the sea'); await store(p, 's => s.merge({ items: { "c:NO": { t: 1, m: 1 } }, removed: {} })');
    t.check('another device syncing doesn\'t wipe the box', await p.inputValue('#f-note') === 'Ceviche by the sea');
    await sleep(900); await p.close(); p = await v.open('?c=PE'); await p.waitForSelector('#f-note');
    t.check('the note is there without tapping away first', await p.inputValue('#f-note') === 'Ceviche by the sea' && JSON.parse(await v.saved(p)).items['c:PE'].note === 'Ceviche by the sea');
    await setDate(p, '#f-date', '2023-08'); t.check('the month too', await until(async () => JSON.parse(await v.saved(p)).items['c:PE'].d === '2023-08'));
    await v.end();
  };
  tests['quick add: lists and phone layout'] = async t => {
    const v = await visitor(t); const p = await v.open(); await p.tap(QUICK); await p.fill('#quick-text', 'Paris, Rome\nCrete\nSeville, Spain\nCologne'); await p.tap('#quick-find');
    await until(async () => /matched/.test(await p.textContent('#quick-status'))); await v.shot(p, 'quick-add');
    const box = await p.locator('.qr').first().boundingBox(), foot = await p.locator('#quick-foot').boundingBox();
    t.check('the matches can be seen above the buttons', box && foot && box.y + box.height <= foot.y + 1, JSON.stringify([box, foot]));
    await p.tap('#quick-add'); await until(() => v.saved(p)); const it = JSON.parse(await v.saved(p)).items, names = Object.values(it).map(x => x.n).filter(Boolean);
    t.check('a list with commas is one place each, and the right ones', ['Paris', 'Rome', 'Köln'].every(n => names.includes(n)) && !it['c:CO'] && it['c:ES'] && it['c:GR'], names.join() + ' ' + Object.keys(it).join());
    await v.end();
  };
  tests['tick: countries off a list'] = async t => {
    const v = await visitor(t); let p = await v.open(); await p.tap(QUICK); await p.tap('#quick-tick'); await p.waitForSelector('#tick-list .ck');
    t.check('the list opens without the keyboard', await p.evaluate(() => !document.activeElement.matches('input, textarea')));
    for (const c of ['DZ', 'EG', 'KE']) await p.tap(`#tick-list [data-c=${c}]`);
    t.check('each tap is saved at once', (await v.items(p)).join() === 'c:DZ,c:EG,c:KE'); await p.tap('#tick-list [data-c=EG]'); await v.shot(p, 'tick');
    t.check('a second tap takes it off, and the count follows', (await v.items(p)).join() === 'c:DZ,c:KE' && /2 of 195/.test(await p.textContent('#tick-n')));
    await p.fill('#tick-q', 'uk'); t.check('the box finds short names', await p.isVisible('#tick-list [data-c=GB]') && !(await p.isVisible('#tick-list [data-c=KE]'))); await p.tap('#tick-list [data-c=GB]');
    if (USUAL === PHONE) t.check('rows are big enough for a thumb', (await p.locator('#tick-list [data-c=GB]').boundingBox()).height >= 44);
    await p.tap('#tick-done'); t.check('Done shows them on the map', await until(async () => !(await p.isVisible('#tick-sheet')), 5000) && await until(async () => /3\s*countries/i.test(await p.textContent('#sheet-peek')))); await v.end();
    const w = await visitor(t, { seed: { [KEY]: OLD } }); p = await w.open(); await p.evaluate(() => window.__app.ui.openTick()); await p.waitForSelector('#tick-list .ck');
    for (const c of ['JP', 'ID', 'FR']) await p.tap(`#tick-list [data-c=${c}]`);
    t.check('a country with notes or places in it can\'t be un-ticked by accident', await w.saved(p) === OLD); await w.end();
  };
  tests['back button: closes a sheet'] = async t => {
    const v = await visitor(t); const p = await v.open(); await p.tap(QUICK); await p.keyboard.press('Escape');
    t.check('Escape (Back on Android) closes it and leaves the map', await until(async () => !(await p.isVisible('#quick-sheet')), 1500) && await p.isVisible(QUICK)); await v.end();
  };
  tests['daily: a whole game on a phone'] = async t => {
    const v = await visitor(t, { seed: { [KEY]: OLD } }); let p = await v.open('?daily'); await p.waitForSelector('#daily');
    const lm = await p.evaluate(() => { const g = window.__app.ui.game; return { id: g.lm.id, cc: g.lm.cc, name: g.lm.name, day: g.s.day }; }), country = c => p.evaluate(async c => (await import(new URL('./js/data.js', location.href).href)).country(c).name, c);
    t.check('the link opens the game, not the landing page', await p.isVisible('#daily') && !p.url().includes('daily'));
    t.check('nothing gives the answer away', !(await p.textContent('#daily')).includes(lm.name) && await p.evaluate(() => window.__app.map.map.getLayoutProperty('landmarks', 'visibility') === 'none'));
    // tap the globe
    await until(() => p.evaluate(() => !window.__app.map._flight && window.__app.map.map.queryRenderedFeatures({ layers: ['countries-fill'] }).length > 10));
    const at = await p.evaluate(() => { const m = window.__app.map.map, q = m.project([17, 27]); return [q.x, q.y]; });
    await p.touchscreen.tap(at[0], at[1]); const go = await until(() => p.isVisible('#g-go'), 6000);
    t.check('tapping a country on the globe offers it as a guess', go && /Guess Libya/i.test(await p.textContent('#g-go')), go ? await p.textContent('#g-go') : 'no button'); await v.shot(p, 'daily-tap');
    const wrong = ['LY', 'BR', 'NZ', 'IS'].filter(c => c !== lm.cc).slice(0, 2);
    for (const c of wrong) { await pick(p, await country(c)); await p.tap('#g-go'); }
    t.check('wrong guesses are listed with how far and which way', await p.locator('.g-tries li').count() === 2 && /km/.test(await p.textContent('.g-tries')) && await p.locator('.g-tries .g-arrow').count() === 2);
    t.check('the arrow points the way it says', await p.evaluate(() => { const way = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west']; return [...document.querySelectorAll('.g-arrow')].every(a => way[Math.round(+/rotate\((\d+)deg/.exec(a.getAttribute('style'))[1] / 45) % 8] === a.getAttribute('aria-label')); }));
    t.check('its name comes as a hint after two', (await p.textContent('#daily')).includes(lm.name));
    await p.reload(); await v.start(p); await p.tap('#daily-btn'); await p.waitForSelector('#daily'); t.check('a reload keeps the guesses', await p.locator('.g-tries li').count() === 2);
    await pick(p, await country(lm.cc)); await p.tap('#g-go'); await p.waitForSelector('#g-share'); await v.shot(p, 'daily-done');
    const s = await p.evaluate(() => JSON.parse(localStorage.getItem('whyb.daily.v1')));
    t.check('finding it stamps the picture', /FOUND/.test(await p.textContent('.g-stamp')));
    t.check('the right country ends it, with a streak of one', s.done === 1 && s.streak === 1 && s.guesses.length === 3, JSON.stringify(s));
    await p.evaluate(() => { navigator.share = async d => { window.sent = d.text; }; }); await p.tap('#g-share');
    const text = await until(() => p.evaluate(() => window.sent)); t.check('Share sends squares and a link, not the answer', /^Daily Wonder \d+: 3\/6/.test(text || '') && !text.includes(lm.name) && /\?daily$/.test(text), text);
    t.check('playing leaves the logbook alone', await v.saved(p) === OLD);
    await p.tap('#g-more'); await until(async () => /PRACTICE/.test(await p.textContent('#daily'))); await p.tap('#g-close');
    t.check('closing brings the map and the panel back', !(await p.$('#daily')) && await p.isVisible('#panel') && await p.evaluate(() => window.__app.map.map.getLayoutProperty('landmarks', 'visibility') !== 'none'));
    await v.end();
  };
  tests['daily: on a computer'] = async t => {
    const v = await visitor(t, { dev: DESK }); const p = await v.open(); await p.click('#daily-btn'); await p.waitForSelector('#daily'); await p.fill('#search', 'dubai'); await sleep(500);
    t.check('while playing, the search box only finds countries', !/Dubai/.test(await p.textContent('#search-results')));
    await p.fill('#search', 'uk'); await p.waitForSelector('.sr-item'); t.check('short names work', /United Kingdom/.test(await p.locator('.sr-item').first().textContent()));
    await p.keyboard.press('Enter'); await p.waitForSelector('#g-go'); await v.shot(p, 'daily-desk'); t.check('picking one doesn\'t guess it yet', !(await p.locator('.g-tries li').count())); await p.keyboard.press('Enter'); t.check('it can be played with the keyboard alone', await until(async () => await p.locator('.g-tries li').count() === 1));
    await p.keyboard.press('Escape'); t.check('Escape closes it', await until(async () => !(await p.$('#daily'))));
    t.check('nothing on the screen covers anything else', await p.evaluate(() => { const r = ['#daily-btn', '.legend', '#ribbon', '.map-ctrls', '#panel', '.maplibregl-ctrl-attrib'].map(s => document.querySelector(s)?.getBoundingClientRect()).filter(x => x?.width); return r.every((a, i) => r.every((b, j) => i === j || a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top)); }));
    await v.end();
  };
  tests['share: the picture'] = async t => {
    const v = await visitor(t, { seed: { [KEY]: OLD } }); const p = await v.open(); await p.evaluate(() => { window.__app.ui.setTab('stats'); window.__app.ui.setSheet('full'); }); await p.tap('#st-share'); await p.waitForSelector('#share-pic img'); await v.shot(p, 'share');
    const size = () => p.evaluate(async () => { const i = document.querySelector('#share-pic img'); await i.decode(); const c = document.createElement('canvas'); c.width = i.naturalWidth; c.height = i.naturalHeight; const x = c.getContext('2d'); x.drawImage(i, 0, 0); const d = x.getImageData(0, 0, c.width, c.height).data; let n = 0; for (let k = 0; k < d.length; k += 4) if (d[k] === 0x3b && d[k + 1] === 0x82 && d[k + 2] === 0xf6) n++; return [c.width, c.height, n]; });
    t.check('without a connection for the flags there is still a picture', await p.isVisible('#share-pic img'));
    const a = await size(); t.check('a square picture with the visited countries coloured in', a[0] === 1080 && a[1] === 1080 && a[2] > 1500, a.join());
    await p.tap('[data-shape=story]'); const b = await until(async () => { const s = await size(); return s[1] === 1920 && s; }); t.check('and a tall one for stories', b && b[2] > 1500);
    await p.evaluate(() => { navigator.canShare = () => true; navigator.share = async d => { window.sent = d.files?.[0] ? [d.files[0].type, d.files[0].size] : d.text; }; }); await p.tap('#share-go');
    const f = await until(() => p.evaluate(() => window.sent)); t.check('Share hands the phone a PNG', f?.[0] === 'image/png' && f[1] > 10000, String(f));
    await p.evaluate(() => { window.sent = null; }); await p.tap('#share-link'); const link = await until(() => p.evaluate(() => window.sent)); t.check('the link button sends a map link', /#m=1\./.test(link || ''), link);
    t.check('nothing sticks out sideways', await wide(p)); await v.end();
    // with the flags: every one of this visitor's countries, drawn in one flat colour here so they can be counted
    const w = await visitor(t, { seed: { [KEY]: JSON.stringify({ items: { 'c:FR': {}, 'c:JP': {}, 'c:BR': {} }, removed: {} }) } }); let n = 0;
    await w.c.route('https://cdn.jsdelivr.net/**', r => { n++; r.fulfill({ contentType: 'image/svg+xml', headers: { 'access-control-allow-origin': '*' }, body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 480"><path fill="#ff00aa" d="M0 0h640v480H0z"/></svg>' }); });
    const q = await w.open(), pink = kind => q.evaluate(async k => { const c = await (await import(new URL('./js/share.js', location.href).href)).drawPicture(k), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] === 255 && d[i + 1] === 0 && d[i + 2] === 0xaa) n++; return n; }, kind);
    const ps = await pink('post'), st = await pink('story'), one = s => 3 * 24 * s * 18 * s; t.check('the flags of the visited countries are in both pictures', n >= 3 && [2, 3, 4, 5].some(s => ps === one(s)) && st === one(5), `${ps} ${st}`); await w.end();
  };
  tests['map link: opened by someone else'] = async t => {
    const v = await visitor(t); let p = await v.open('#m=1.FRITJP..NZ-.4-9-3'); await p.waitForSelector('#map-link'); await v.shot(p, 'link-new');
    t.check('someone new sees the map and a way to start their own', /3 countries/.test(await p.textContent('#map-link')) && /Make my own/.test(await p.textContent('#g-main')));
    t.check('looking saves nothing', !(await v.items(p)).length);
    await p.close(); p = await v.open('#m=1.FRITPENZ..-.4-9-3'); await p.waitForSelector('#map-link'); await until(() => p.evaluate(() => !window.__app.map._flight));
    const lng = () => p.evaluate(() => window.__app.map.map.getCenter().lng), l0 = await lng();
    t.check('the globe turns to show the ones round the back', await until(async () => Math.abs(await lng() - l0) > 12, 12000));
    await p.touchscreen.tap(195, 200); await sleep(200); const l1 = await lng(); await sleep(700); t.check('and a touch stops it', Math.abs(await lng() - l1) < 0.01, `${l1} ${await lng()}`);
    await p.tap('#g-main'); t.check('which opens Quick add', await p.isVisible('#quick-sheet')); await p.close();
    const w = await visitor(t, { seed: { [KEY]: OLD } }); p = await w.open('#m=1.FRITJP..NZ-.4-9-3'); await p.waitForSelector('#map-link'); await w.shot(p, 'link-both');
    const text = (await p.textContent('.g-key')).replace(/\s+/g, ' '); t.check('with places of your own it says what you share', /2 ?both of you.*1 ?only them.*4 ?only you/.test(text), text);
    t.check('and what you both want to see', /want to go to New Zealand/.test(await p.textContent('#map-link')));
    t.check('looking saves nothing here either', await w.saved(p) === OLD);
    await p.tap('[data-c=IT]'); t.check('a tap puts one on the wishlist', await until(async () => (await w.items(p)).includes('w:c:IT')));
    await p.tap('#g-close'); t.check('closing gives you your own map and a clean address', !(await p.$('#map-link')) && !p.url().includes('#m='));
    await p.evaluate(() => { location.hash = 'm=1.<img src=x onerror=alert(1)>'; }); await sleep(300); t.check('a broken link does nothing', !(await p.$('#map-link')));
    await w.end(); await v.end();
  };
  tests['sync: with a stand-in account'] = async t => {
    const cloudBook = { items: { 'c:KE': { t: 5, m: 5 }, 'c:PE': { t: 5, m: 9e12, note: 'from the laptop' } }, removed: {}, home: null, updated: 5 };
    const v = await visitor(t, { cloud: true, seed: { [KEY]: OLD, cloud: JSON.stringify({ book: JSON.stringify(cloudBook) }) } }); const p = await v.open();
    const cloud = () => p.evaluate(() => JSON.parse(JSON.parse(localStorage.getItem('cloud')).book)), calls = () => p.evaluate(() => window.__cloud.calls.join());
    t.check('it reads the account before it writes to it', await until(async () => (await calls()).startsWith('read,write')), await calls());
    let c = await cloud(); t.check('both sets of places end up in both', c.items['c:KE'] && c.items['c:JP'] && c.items['c:PE'].note === 'from the laptop' && (await v.items(p)).includes('c:KE'));
    // the connection drops, a laptop saves something, then this phone comes back
    await p.evaluate(() => { window.__cloud.down = true; window.dispatchEvent(new Event('offline')); window.__cloud.calls.length = 0; }); await store(p, 's => s.set("c:CL", {})'); await sleep(1500);
    c = await cloud(); c.items['c:EG'] = { t: 7, m: 7 }; await p.evaluate(b => { localStorage.setItem('cloud', JSON.stringify({ book: JSON.stringify(b) })); window.__cloud.down = false; window.dispatchEvent(new Event('online')); }, c);
    t.check('after a break in the connection nothing from either side is lost', await until(async () => { const b = await cloud(); return b.items['c:EG'] && b.items['c:CL']; }, 6000) && (await v.items(p)).includes('c:EG'), await calls());
    await p.evaluate(() => { localStorage.setItem('cloud', JSON.stringify({ book: '{"items":{"c:F' })); window.__cloud.calls.length = 0; window.dispatchEvent(new Event('offline')); window.dispatchEvent(new Event('online')); }); await sleep(600); await store(p, 's => s.set("c:MA", {})'); await sleep(1600);
    t.check('an account copy that can\'t be read is never written over', !(await calls()).includes('write') && await p.evaluate(() => JSON.parse(localStorage.getItem('cloud')).book) === '{"items":{"c:F', await calls());
    await v.end();
  };
  if (site) tests['offline: opens and saves with no connection'] = async t => {
    let srv = await serve(); const url = `http://127.0.0.1:${srv.port}/app/`;
    const b = await chromium.launch({ args: ['--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1'] }), c = await b.newContext(USUAL), p = await c.newPage(), errs = []; p.on('pageerror', e => errs.push(e.message));
    const start = async () => { await p.waitForSelector('#boot.ready', { state: 'attached', timeout: 60000 }); await p.evaluate(() => { if (!document.getElementById('boot').classList.contains('done')) document.getElementById('landing-go').click(); }); await p.waitForSelector('#boot.done', { state: 'attached' }); };
    try {
      await p.goto(url); await start(); await store(p, 's => s.set("c:FR", {})');
      t.check('the first visit saves a copy of the app', await until(() => p.evaluate(async () => { const k = (await (await caches.open('whyb-app-1')).keys()).map(r => r.url); return ['js/daily.js', 'js/share.js', 'js/maplink.js', 'js/send.js', 'data/countries.geojson', 'data/core.json', 'data/world-light.geojson', 'data/meta.json', 'js/landmark-sprites.js'].every(f => k.some(u => u.endsWith(f))); }), 30000));
      await sleep(400); await srv.stop(); const t0 = Date.now(); await p.goto(url); await start();
      t.check('it opens with the server gone', (await p.textContent('#sheet-peek')).includes('1'), `${Date.now() - t0} ms`);
      await store(p, 's => s.set("c:JP", {})'); await p.reload(); await start(); t.check('and keeps what you add', await p.evaluate(k => Object.keys(JSON.parse(localStorage.getItem(k)).items).join(), KEY) === 'c:FR,c:JP');
      await p.evaluate(() => window.__app.ui.openDaily()); t.check('the daily wonder works too', await until(() => p.isVisible('#daily'))); await p.evaluate(() => { window.__app.ui.game.close(); window.__app.ui.openShare(); }); t.check('and the picture', await until(() => p.isVisible('#share-pic img')));
      srv = await serve(srv.port); await p.goto(url); await start(); t.check('back online it carries on as before', !errs.length, errs.join());
    } finally { await b.close(); await srv.stop().catch(() => {}); }
  };

  // a few at a time: each is its own visitor with its own storage
  const queue = Object.entries(tests).filter(([n]) => !only.length || only.some(o => n.startsWith(o))), t0 = Date.now();
  await Promise.all(Array.from({ length: Math.min(4, Math.max(1, require('os').cpus().length)) }, async () => {
    for (let job; (job = queue.shift());) {
      const [name, run] = job, out = [`\n— ${name}`], t = { check(what, ok, detail = '') { total++; if (!ok) failed++; out.push(`${ok ? 'PASS' : 'FAIL'}  ${what}${!ok && detail ? '  — ' + detail : ''}`); } };
      try { await run(t); } catch (e) { t.check('finished', false, e.message.split('\n').slice(0, 3).join(' ')); }
      console.log(out.join('\n'));
    }
  }));
  await browser.close(); await site?.stop();
  console.log(`\n${total - failed}/${total} passed in ${Math.round((Date.now() - t0) / 1000)} s`);
  process.exit(failed ? 1 : 0);
})();
