// Landing view (the #boot section in index.html). Returning visitors and deep links go straight to the
// map as before; first-time visitors see the landing until they press "Open the map".
import { lmById } from './landmarks.js';
import { DATA } from './data.js';

const el = document.getElementById('boot');
const go = document.getElementById('landing-go');
const msg = document.getElementById('boot-msg');
let ready = false, wanted = false, daily = false, ui = null;

function hasLogbook() {
  try { const b = JSON.parse(localStorage.getItem('whyb.logbook.v1') || 'null'); return !!(b && b.items && Object.keys(b.items).length); }
  catch { return false; }
}
const params = new URLSearchParams(location.search);
const mapLink = /^#m=/.test(location.hash);   // someone's shared map
const deepLink = mapLink || ['c', 'l', 'add', 'daily'].some(k => params.has(k));

// While the landing covers the app, keep Tab and screen readers out of the controls hidden behind it.
let covered = [];
function coverApp(on) {
  for (const n of covered) n.removeAttribute('inert');
  covered = on ? [...document.body.children].filter(n => n !== el && !n.inert && n.id !== 'toast' && !['SCRIPT', 'NOSCRIPT'].includes(n.tagName)) : [];
  for (const n of covered) n.setAttribute('inert', '');
}
if (!el.hidden) coverApp(true);

export function dismissLanding() {
  if (!ready) { wanted = true; msg.textContent = 'Almost there… opening the map as soon as it’s ready.'; return; }
  el.classList.add('done');
  el.setAttribute('inert', '');
  el.setAttribute('aria-hidden', 'true');
  coverApp(false);
  setTimeout(() => { el.hidden = true; }, 500);
  // with a mouse, start in the search box. On a phone that would pull the keyboard up over the map, so nothing gets the focus.
  const mouse = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  if (mouse) document.getElementById('search').focus({ preventScroll: true }); else document.activeElement?.blur?.();
}
export function showLanding() {
  el.hidden = false; el.removeAttribute('inert'); el.removeAttribute('aria-hidden');
  coverApp(true);
  el.scrollTop = 0;
  requestAnimationFrame(() => { el.classList.remove('done'); go.focus({ preventScroll: true }); });
}
for (const a of el.querySelectorAll('#landing-go, [data-go]')) a.addEventListener('click', e => { e.preventDefault(); dismissLanding(); });
el.querySelector('.l-daily').addEventListener('click', e => { e.preventDefault(); if (ready) ui.openDaily(); else daily = true; dismissLanding(); });
document.addEventListener('click', e => { const b = e.target.closest('[data-landing]'); if (!b) return; b.closest('.sheet')?.setAttribute('hidden', ''); showLanding(); });
el.addEventListener('keydown', e => { if (e.key === 'Escape' && ready) dismissLanding(); });

/** Called by main.js once the map is drawn. */
export function landingReady(theUI) {
  ui = theUI; ready = true;
  el.classList.add('ready');
  msg.textContent = 'Ready. Your map saves in this browser.';
  openDeepLink();
  if (wanted || deepLink || hasLogbook()) setTimeout(dismissLanding, 250);
}
/** Called by main.js if loading fails: show what happened and a way to retry. */
export function landingError(text) {
  el.classList.add('failed');
  msg.textContent = text;
  go.textContent = 'Try again';
  go.replaceWith(go.cloneNode(true));
  const retry = document.getElementById('landing-go');
  retry.addEventListener('click', e => { e.preventDefault(); location.reload(); });
}

// ?c=PE opens a country, ?l=machu-picchu a wonder (links from the static country pages)
function openDeepLink() {
  const c = params.get('c'), l = params.get('l');
  let done = false;
  if (mapLink) { ui.openMapLink(); return; }
  if (daily || params.has('daily')) { ui.openDaily(); params.delete('daily'); done = true; }
  else if (c && DATA.meta?.countries?.[c]) { ui.select('country', c, { fly: true }); done = true; }
  else if (l && lmById(l)) { ui.select('landmark', l, { fly: true }); done = true; }
  if (done) { params.delete('c'); params.delete('l'); const q = params.toString(); history.replaceState(null, '', location.pathname + (q ? '?' + q : '') + location.hash); }
}
