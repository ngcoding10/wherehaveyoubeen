// Lets the map open without a connection: on a plane, abroad without data, or on hotel wifi that goes nowhere.
//
// The network always comes first, so a new version of the site shows up on the next visit exactly as it did before this
// file existed. The saved copy is only used when the network fails or takes too long. It looks after the app page and its
// files, nothing else: country pages, guides, wonders pages and anything from another site (map tiles, ads, sign-in) go
// straight to the network.
//
// To switch it off for everyone, replace this file with:
//   self.addEventListener('install', () => self.skipWaiting());
//   self.addEventListener('activate', e => e.waitUntil(self.registration.unregister()));
const APP = 'whyb-app-1', PLACES = 'whyb-places-1';   // PLACES: town lists and detailed borders, one file per country
const MAX_PLACES = 40;                                 // the rest can be fetched again
const BASE = new URL('./', self.location).pathname;
const PAGE_WAIT = 4000, FILE_WAIT = 8000;              // how long a saved copy waits for a slow network
const MINE = /^(js|css|vendor|data|fonts|assets)\//, OTHERS = /^(country|guides|wonders)(\/|$)/, PER_COUNTRY = /^data\/(cities|detail)\//;

const pathIn = url => { const u = new URL(url); return u.origin === self.location.origin && u.pathname.startsWith(BASE) ? u.pathname.slice(BASE.length) : null; };
const isPage = path => path === '' || path === 'index.html';
const wait = ms => new Promise(r => setTimeout(r, ms));
const savedPages = new Set();                          // tabs that opened from the saved copy: their files come from it too, so versions never mix

self.addEventListener('install', e => {
  self.skipWaiting();
  // Chrome can skip this file altogether for the pages it doesn't look after
  try { e.addRoutes?.([...'country guides wonders'.split(' ')].map(d => ({ condition: { urlPattern: new URLPattern({ pathname: `${BASE}${d}/*` }) }, source: 'network' })))?.catch?.(() => {}); } catch { /* not supported */ }
});
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('whyb-') && k !== APP && k !== PLACES) await caches.delete(k);
  await self.clients.claim();
})()));

self.addEventListener('fetch', e => {
  const { request } = e;
  if (request.method !== 'GET' || request.headers.has('range')) return;
  const path = pathIn(request.url);
  if (path === null) return;
  if (request.mode === 'navigate') { if (isPage(path)) page(e); return; }
  if (!MINE.test(path) || OTHERS.test(pathIn(request.referrer || request.url) || '')) return;
  file(e, PER_COUNTRY.test(path) ? PLACES : APP);
});

function page(e) {
  const net = fetch(e.request);
  e.waitUntil(net.then(res => res.ok && keep(APP, BASE, res.clone())).catch(() => {}));
  e.respondWith((async () => {
    const saved = await caches.open(APP).then(c => c.match(BASE)).catch(() => null);
    if (!saved) return net;
    const res = await Promise.race([net.catch(() => null), wait(PAGE_WAIT)]);
    if (res && res.status < 500) return res;
    savedPages.add(e.resultingClientId);
    return saved;
  })());
}

function file(e, cache) {
  const find = () => caches.open(cache).then(c => c.match(e.request, { ignoreVary: true })).catch(() => null);
  const get = () => { const net = fetch(e.request); done(net.then(res => res.ok && keep(cache, e.request, res.clone())).catch(() => {})); return net; };
  let done; e.waitUntil(new Promise(r => { done = r; }));
  e.respondWith((async () => {
    if (savedPages.has(e.clientId)) { const saved = await find(); if (saved) { done(); return saved; } }
    const net = get();
    const res = await Promise.race([net.catch(() => null), wait(FILE_WAIT)]);
    return res && res.status < 500 ? res : (await find()) || net;
  })());
}

/** Save a response, unless it is the copy we already have. */
async function keep(name, key, res) {
  try {
    const cache = await caches.open(name), old = await cache.match(key, { ignoreVary: true }), tag = res.headers.get('etag');
    if (old && tag && old.headers.get('etag') === tag) return res.body?.cancel();
    await cache.put(key, res);
    if (name === PLACES) for (const k of (await cache.keys()).slice(0, -MAX_PLACES)) await cache.delete(k);
  } catch { /* no room, or private browsing: the site works as before, only not offline */ }
}

// On the first visit the page is already loaded by the time this starts, so it sends the list of files it used.
self.addEventListener('message', e => {
  if (e.data?.type !== 'keep' || !Array.isArray(e.data.urls)) return;
  e.waitUntil((async () => {
    const cache = await caches.open(APP);
    for (const url of e.data.urls) {
      const path = pathIn(url); if (path === null || !(isPage(path) || MINE.test(path)) || PER_COUNTRY.test(path)) continue;
      const key = isPage(path) ? BASE : url;
      if (await cache.match(key, { ignoreVary: true })) continue;
      const res = await fetch(url).catch(() => null);
      if (res?.ok) await keep(APP, key, res);
    }
  })());
});
