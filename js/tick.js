// Tick countries off a list: the quickest way for a thumb to get a first map. Every tap is saved at once.
// Loaded the first time someone opens it.
import { DATA, UN195, country, flagHTML, esc, fold } from './data.js';
import { store } from './store.js';
import { CONTINENTS } from './stats.js';
import { countryCode } from './quickadd.js';

const $ = s => document.querySelector(s);
const REST = 'Territories and other places';

/** Why a country can't be un-ticked here, or '': un-ticking would throw away something the person wrote or logged. */
export function keptBy(cid) {
  const it = store.get('c:' + cid);
  if (it?.note || it?.d) return it.note ? 'has notes' : 'has a date';
  return store.isImpliedOnly('c:' + cid) ? 'has places in it' : '';
}
/** Every country, by continent, then the places that aren't one of the 195 (Greenland, Hong Kong…). */
export function groups() {
  const by = Object.fromEntries([...CONTINENTS, REST].map(c => [c, []]));
  for (const [id, c] of Object.entries(DATA.meta.countries)) if (UN195.has(id) && by[c.cont]) by[c.cont].push(id); else if (c.ncities || id === 'AQ') by[REST].push(id);
  return Object.entries(by).filter(([, l]) => l.length).map(([name, l]) => [name, l.sort((a, b) => country(a).name.localeCompare(country(b).name))]);
}

export function openTick(ui) {
  const sheet = $('#tick-sheet'), all = groups(), added = new Set();
  const row = c => { const on = store.isVisited('c:' + c), why = on ? keptBy(c) : ''; return `<div class="ck ${on ? 'on' : ''}" data-c="${c}" role="checkbox" aria-checked="${on}" tabindex="0"><span class="bx"></span>${flagHTML(c)}<span class="nm">${esc(country(c).name)}</span><span class="sub">${why}</span></div>`; };
  $('#tick-card').innerHTML = `<div class="sheet-head"><h2>TICK COUNTRIES</h2><button class="x" data-close aria-label="Close">✕</button></div>
    <input class="filter-input" id="tick-q" placeholder="Find a country…" autocomplete="off" aria-label="Find a country">
    <div class="ck-list trip-list tick-list" id="tick-list" style="--ck:${store.settings.colors.country}">${all.map(([name, l]) => `<h3 data-g="${name}">${name} <span></span></h3>${l.map(row).join('')}`).join('')}<p class="muted" id="tick-none" hidden></p></div>
    <div class="trip-foot"><span class="trip-gap" id="tick-n" role="status"></span><button class="pix-btn primary" id="tick-done">Done</button></div>`;
  const list = $('#tick-list'), rows = [...list.querySelectorAll('.ck')], heads = [...list.querySelectorAll('h3')];
  const count = () => {
    const n = store.visitedCountries().filter(c => UN195.has(c)).length;
    $('#tick-n').innerHTML = `<b>${n}</b> of 195`;
    all.forEach(([, l], i) => { heads[i].lastElementChild.textContent = `${l.filter(c => store.isVisited('c:' + c)).length}/${l.length}`; });
  };
  const flip = el => {
    const c = el.dataset.c, key = 'c:' + c, why = store.isVisited(key) ? keptBy(c) : '';
    if (why) return ui.toast(`${esc(country(c).name)} ${why}, so it stays. You can remove it from its own page.`, 3500);
    ui._suppressPanel = true;                          // the panel is behind this list: it is redrawn once, at the end
    if (store.toggle(key, {})) added.add(c); else added.delete(c);
    const on = store.isVisited(key), sub = el.querySelector('.sub');
    el.classList.toggle('on', on); el.setAttribute('aria-checked', on); sub.textContent = on ? keptBy(c) : '';
    count();
  };
  list.onclick = e => { const el = e.target.closest('.ck'); if (el) flip(el); };
  list.onkeydown = e => { const el = e.target.closest('.ck'); if (el && (e.key === ' ' || e.key === 'Enter')) { e.preventDefault(); flip(el); } };
  const names = new Map(rows.map(el => [el, fold(`${country(el.dataset.c).name} ${country(el.dataset.c).long || ''}`)]));
  $('#tick-q').oninput = e => {
    const q = fold(e.target.value.trim()), code = q && countryCode(q);
    for (const el of rows) el.hidden = !!q && el.dataset.c !== code && !names.get(el).includes(q);
    let any = false, h = null;
    for (const el of list.children) if (el.tagName === 'H3') { if (h) h.hidden = !any; h = el; any = false; } else if (el.classList.contains('ck') && !el.hidden) any = true;
    if (h) h.hidden = !any;
    const none = $('#tick-none'); none.hidden = rows.some(el => !el.hidden); none.textContent = `No country called “${e.target.value.trim()}”.`;
    list.scrollTop = 0;
  };
  $('#tick-done').onclick = () => ui.closeSheet(sheet);
  sheet.addEventListener('closed', () => {
    ui.renderPanel(true);
    const infos = [...added].map(c => ({ lngLat: country(c).label, meta: country(c) }));
    if (!infos.length) return;
    ui.showPlaces(infos);
    ui.toast(`<b>${infos.length} ${infos.length === 1 ? 'country' : 'countries'}</b> added to your map`, 3500);
  }, { once: true });
  count();
  ui.openSheet('tick-sheet', '.x');
}
