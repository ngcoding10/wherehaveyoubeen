import { loadCore, dataURL } from './data.js';
import { WorldMap } from './map.js';
import { UI } from './ui.js';
import { bootCloud } from './cloud.js';
import { renderIcon, loadSprites } from './sprites.js';
import { store } from './store.js';
import { DATA } from './data.js';
import { lmById, loadSights } from './landmarks.js';
import { landingReady, landingError } from './landing.js';

const bar = document.getElementById('boot-progress');
const msg = document.getElementById('boot-msg');
/** The map engine's stylesheet loads without blocking the first paint; the map needs it before it starts. */
const mapCSS = () => new Promise(res => {
  const l = document.getElementById('ml-css');
  if (!l || l.rel === 'stylesheet' && l.sheet) return res();
  l.addEventListener('load', res, { once: true }); l.addEventListener('error', res, { once: true });
  setTimeout(res, 4000);
});
const step = (pct, text) => { bar.style.width = pct + '%'; if (text) msg.textContent = text; };

// The map's worker reads the country shapes itself, but only once the map is up. Asking for them now means they are already
// in the browser's cache by then (the globe used to sit empty for a second after "Ready").
fetch(dataURL('countries.geojson'), { priority: 'low' }).then(r => r.arrayBuffer()).catch(() => {});

(async () => {
  const bp = document.getElementById('boot-plane');
  bp.getContext('2d').drawImage(renderIcon('plane', '#fff', 6), 0, 0);
  try {
    if (!window.maplibregl) throw new Error('Map engine failed to load');
    step(15, 'Unfolding the map…');
    await Promise.all([loadCore(), mapCSS()]);
    store.resolve = {
      stateCountry: sid => DATA.meta.states[sid]?.cid,
      landmarkCountry: lid => lmById(lid)?.cc,
      landmarkPlace: lid => { const l = lmById(lid); return l ? { c: l.cc, s: l.sid, ci: l.gid } : null; },
    };
    step(60, 'Drawing 258 countries & 4,596 regions…');
    const map = await new WorldMap(document.getElementById('map')).init();
    step(90, 'Placing the wonders…');
    const ui = new UI(map);
    ui.start();
    window.__app = { map, ui };
    bootCloud();
    loadSprites().catch(() => {});
    // city sights (~250 KB) arrive after the map is on screen
    loadSights().then(() => { store._touch(); map.addSights(); ui.onSightsLoaded(); }).catch(console.warn);
    step(100, 'Bon voyage!');
    landingReady(ui);
    // once the first rush is over: keep a copy for when there is no connection
    setTimeout(() => import('./offline.js').then(m => m.wireOffline(ui)).catch(() => {}), 2500);
  } catch (e) {
    console.error(e);
    landingError('Something went wrong loading the map: ' + e.message + (location.protocol === 'file:' ? ' — open it through a local web server (see README).' : ' Check your connection and try again.'));
  }
})();
