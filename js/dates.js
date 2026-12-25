// Give countries the month you were there, all in one list. Every change is saved at once.
// Loaded the first time someone opens it.
import { country, flagHTML, esc, fold } from './data.js';
import { store } from './store.js';
import { years, monthIn, fmtMonth, thisMonth } from './years.js';

const $ = s => document.querySelector(s);

export function openDates(ui) {
  const sheet = $('#dates-sheet'), { first, undated } = years(), name = c => country(c)?.name || c;
  const az = l => l.sort((a, b) => name(a).localeCompare(name(b))), known = c => !!country(c);
  const groups = [['No month yet', az(undated.filter(known))], ['Has a month', az([...first.keys()].filter(c => known(c) && store.isVisited('c:' + c)))]].filter(([, l]) => l.length);
  const own = c => store.get('c:' + c)?.d || '';
  const row = c => `<div class="dt" data-c="${c}">${flagHTML(c)}<span class="nm">${esc(name(c))}${!own(c) && first.has(c) ? `<small>${fmtMonth(first.get(c))}, from a place in it</small>` : ''}</span>
    <button class="chip dt-same" hidden></button><input type="month" max="${thisMonth()}" placeholder="2024-03" value="${esc(own(c))}" aria-label="When were you in ${esc(name(c))}?"></div>`;
  $('#dates-card').innerHTML = `<div class="sheet-head"><h2>WHEN WERE YOU THERE?</h2><button class="x" data-close aria-label="Close">✕</button></div>
    <p class="trip-sub">Pick a month and that year gets the country, in your stats, your passport and your year picture. Skip the ones you don’t remember.</p>
    <input class="filter-input" id="dates-q" placeholder="Find a country…" autocomplete="off" aria-label="Find a country">
    <div class="ck-list trip-list tick-list" id="dates-list">${groups.map(([n, l]) => `<h3>${n} <span>${l.length}</span></h3>${l.map(row).join('')}`).join('')}<p class="muted" id="dates-none" hidden></p></div>
    <div class="trip-foot"><span class="trip-gap" id="dates-n" role="status"></span><button class="pix-btn primary" id="dates-done">Done</button></div>`;
  const list = $('#dates-list'), rows = [...list.querySelectorAll('.dt')], heads = [...list.querySelectorAll('h3')];
  $('#dates-q').hidden = rows.length < 10;
  let last = '', wait = null;
  /** The total, and the offer of the month picked last to the rest: most trips are more than one country. */
  const refresh = () => {
    const now = years().first;
    $('#dates-n').innerHTML = `<b>${rows.filter(el => now.has(el.dataset.c)).length}</b> of ${rows.length} have a month`;
    for (const el of rows) { const b = el.querySelector('.dt-same'); b.hidden = !last || now.has(el.dataset.c); b.textContent = fmtMonth(last); b.setAttribute('aria-label', `${fmtMonth(last)} for ${name(el.dataset.c)} too`); }
  };
  const save = (c, d) => { if (store.isVisited('c:' + c) && store.annotate('c:' + c, { d })) { if (d) last = d; refresh(); } };
  const take = (el, end) => {
    const input = el.querySelector('input'), d = monthIn(input);
    el.classList.toggle('bad', end && d === null);
    if (d === null) { if (end && input.value) ui.toast('Pick a month that has been, like 2024-03.', 3000); return; }
    save(el.dataset.c, d);
  };
  // typing a year goes through 0002, 0020 and 0202 first, and a phone's wheel spins past other months: wait for it to settle
  const flush = () => { if (!wait) return; clearTimeout(wait.t); const { el } = wait; wait = null; take(el, false); };
  list.oninput = list.onchange = e => { const el = e.target.closest('.dt'); if (!el) return; if (wait?.el !== el) flush(); clearTimeout(wait?.t); wait = { el, t: setTimeout(flush, 300) }; };
  list.addEventListener('focusout', e => { const el = e.target.closest('.dt'); if (el && e.target.tagName === 'INPUT') { flush(); take(el, true); } });
  list.onclick = e => { const b = e.target.closest('.dt-same'); if (!b) return; const el = b.closest('.dt'), i = el.querySelector('input'); i.value = last; save(el.dataset.c, last); i.focus({ preventScroll: true }); };
  const names = new Map(rows.map(el => [el, fold(`${name(el.dataset.c)} ${country(el.dataset.c)?.long || ''}`)]));
  $('#dates-q').oninput = e => {
    const q = fold(e.target.value.trim()); let h = null, any = false;
    for (const el of rows) el.hidden = !!q && !names.get(el).includes(q);
    for (const el of list.children) if (heads.includes(el)) { if (h) h.hidden = !any; h = el; any = false; } else if (rows.includes(el) && !el.hidden) any = true;
    if (h) h.hidden = !any;
    const none = $('#dates-none'); none.hidden = rows.some(el => !el.hidden); none.textContent = `“${e.target.value.trim()}” isn’t one of the countries you’ve marked.`;
  };
  $('#dates-done').onclick = () => ui.closeSheet(sheet);
  sheet.addEventListener('closed', () => { flush(); ui.renderPanel(true); }, { once: true });
  refresh();
  ui.openSheet('dates-sheet', '.x');
}
