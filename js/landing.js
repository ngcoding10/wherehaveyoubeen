// Landing view (the #boot section in index.html). Returning visitors and deep links go straight to the
// map as before; first-time visitors see the landing until they press "Open the map".
import { LANDMARK_BY_ID } from './landmarks.js';
import { DATA } from './data.js';

const el = document.getElementById('boot');
const go = document.getElementById('landing-go');
const msg = document.getElementById('boot-msg');
let ready = false, wanted = false, ui = null;

function hasLogbook() {
  try { const b = JSON.parse(localStorage.getItem('whyb.logbook.v1') || 'null'); return !!(b && b.items && Object.keys(b.items).length); }
  catch { return false; }
}
const params = new URLSearchParams(location.search);
const deepLink = ['c', 'l', 'add'].some(k => params.has(k));

export function dismissLanding() {
  if (!ready) { wanted = true; msg.textContent = 'Almost there… opening the map as soon as it’s ready.'; return; }
  el.classList.add('done');
  el.setAttribute('inert', '');
  el.setAttribute('aria-hidden', 'true');
  setTimeout(() => { el.hidden = true; }, 500);
  document.getElementById('search')?.focus({ preventScroll: true });
}
export function showLanding() {
  el.hidden = false; el.removeAttribute('inert'); el.removeAttribute('aria-hidden');
  el.scrollTop = 0;
  requestAnimationFrame(() => { el.classList.remove('done'); go.focus({ preventScroll: true }); });
}
for (const a of el.querySelectorAll('#landing-go, [data-go]')) a.addEventListener('click', e => { e.preventDefault(); dismissLanding(); });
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
  if (c && DATA.meta?.countries?.[c]) { ui.select('country', c, { fly: true }); done = true; }
  else if (l && LANDMARK_BY_ID[l]) { ui.select('landmark', l, { fly: true }); done = true; }
  if (done) { params.delete('c'); params.delete('l'); const q = params.toString(); history.replaceState(null, '', location.pathname + (q ? '?' + q : '') + location.hash); }
}
