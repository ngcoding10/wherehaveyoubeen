// Give countries the year or the month you were there, all in one list. Every change is saved at once.
// Loaded the first time someone opens it.
import { country, flagHTML, esc, fold } from './data.js';
import { store } from './store.js';
import { years, fmtWhen, whenHTML, whenChanged, setWhen, fillWhen } from './years.js';

const $ = s => document.querySelector(s);

export function openDates(ui) {
  const sheet = $('#dates-sheet'), { first, undated } = years(), name = c => country(c)?.name || c;
  const az = l => l.sort((a, b) => name(a).localeCompare(name(b))), known = c => !!country(c);
  const groups = [['No date yet', az(undated.filter(known))], ['Has a date', az([...first.keys()].filter(c => known(c) && store.isVisited('c:' + c)))]].filter(([, l]) => l.length);
  const own = c => store.get('c:' + c)?.d || '';
  const row = c => `<div class="dt" data-c="${c}">${flagHTML(c)}<span class="nm">${esc(name(c))}${!own(c) && first.has(c) ? `<small>${fmtWhen(first.get(c))}, from a place in it</small>` : ''}</span>
    <button class="chip dt-same" hidden></button>${whenHTML(own(c), `When were you in ${esc(name(c))}?`, '', true)}</div>`;
  $('#dates-card').innerHTML = `<div class="sheet-head"><h2>WHEN WERE YOU THERE?</h2><button class="x" data-close aria-label="Close">✕</button></div>
    <p class="trip-sub">Pick a year, and the month if you remember it. Your stats, passport and year pictures fill in from this. Skip the ones you’re not sure about.</p>
    <input class="filter-input" id="dates-q" placeholder="Find a country…" autocomplete="off" aria-label="Find a country">
    <div class="ck-list trip-list tick-list" id="dates-list">${groups.map(([n, l]) => `<h3>${n} <span>${l.length}</span></h3>${l.map(row).join('')}`).join('')}<p class="muted" id="dates-none" hidden></p></div>
    <div class="trip-foot"><span class="trip-gap" id="dates-n" role="status"></span><button class="pix-btn primary" id="dates-done">Done</button></div>`;
  const list = $('#dates-list'), rows = [...list.querySelectorAll('.dt')], heads = [...list.querySelectorAll('h3')];
  $('#dates-q').hidden = rows.length < 10;
  let last = '';
  /** The total, and the offer of the date picked last to the rest: most trips are more than one country. */
  const refresh = () => {
    const now = years().first;
    $('#dates-n').innerHTML = `<b>${rows.filter(el => now.has(el.dataset.c)).length}</b> of ${rows.length} have a date`;
    for (const el of rows) { const b = el.querySelector('.dt-same'); b.hidden = !last || now.has(el.dataset.c); b.textContent = fmtWhen(last); b.setAttribute('aria-label', `${fmtWhen(last)} for ${name(el.dataset.c)} too`); }
  };
  const save = (c, d) => { if (store.isVisited('c:' + c) && store.annotate('c:' + c, { d })) { if (d) last = d; refresh(); } };
  const near = new IntersectionObserver(l => { for (const { isIntersecting, target } of l) if (isIntersecting) { fillWhen(target); near.unobserve(target); } }, { root: list, rootMargin: '300px 0px' });
  for (const box of list.querySelectorAll('.when')) near.observe(box);
  list.addEventListener('focusin', e => { const box = e.target.closest('.when'); if (box) fillWhen(box); });   // tabbing down the list
  list.onchange = e => { const el = e.target.closest('.dt'); if (el) save(el.dataset.c, whenChanged(e)); };
  list.onclick = e => { const b = e.target.closest('.dt-same'); if (!b) return; const el = b.closest('.dt'), box = el.querySelector('.when'); setWhen(box, last); save(el.dataset.c, last); box.lastElementChild.focus({ preventScroll: true }); };
  const names = new Map(rows.map(el => [el, fold(`${name(el.dataset.c)} ${country(el.dataset.c)?.long || ''}`)]));
  $('#dates-q').oninput = e => {
    const q = fold(e.target.value.trim()); let h = null, any = false;
    for (const el of rows) el.hidden = !!q && !names.get(el).includes(q);
    for (const el of list.children) if (heads.includes(el)) { if (h) h.hidden = !any; h = el; any = false; } else if (rows.includes(el) && !el.hidden) any = true;
    if (h) h.hidden = !any;
    const none = $('#dates-none'); none.hidden = rows.some(el => !el.hidden); none.textContent = `“${e.target.value.trim()}” isn’t one of the countries you’ve marked.`;
  };
  $('#dates-done').onclick = () => ui.closeSheet(sheet);
  sheet.addEventListener('closed', () => { near.disconnect(); ui.renderPanel(true); }, { once: true });
  refresh();
  ui.openSheet('dates-sheet', '.x');
}
