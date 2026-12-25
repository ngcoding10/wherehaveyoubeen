// The years someone travelled, worked out from the months they have given their places. It only reads: a save looks the
// same as before ("d" on a place, like "2024-03").
import { store } from './store.js';

export const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const isMonth = d => /^(19|20)\d\d-(0[1-9]|1[0-2])$/.test(d);
const yearOf = d => +(/^(19|20)\d\d(?=-|$)/.exec(d)?.[0] || 0);
export const thisMonth = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
/** "2024-03" → "MAR 2024" */
export function fmtMonth(d) { const [y, m] = String(d || '').split('-'); return y ? `${MONTHS[+m - 1] || ''} ${y}`.trim() : ''; }
/** "2024-03" from what someone types where the browser has no month picker (Firefox, Safari on a Mac): 2024-03, 3/2024,
 *  March 2024. '' when empty, null when it isn't a month yet. */
export function readMonth(s) {
  s = s.trim(); if (!s) return '';
  const w = s.toUpperCase().match(/[A-Z]{3,}/), y = s.match(/(?:19|20)\d\d/);
  if (!y) return null;
  const n = w ? MONTHS.indexOf(w[0].slice(0, 3)) + 1 : +(s.replace(y[0], '').match(/\d{1,2}/)?.[0] || 0);
  return n >= 1 && n <= 12 ? `${y[0]}-${String(n).padStart(2, '0')}` : null;
}
/** What a month box holds: "2024-03", '' when empty, null when it is half typed or hasn't happened yet. */
export function monthIn(el) {
  if (el.validity?.badInput) return null;
  const d = el.type === 'month' ? el.value : readMonth(el.value);
  return d === '' ? '' : d && isMonth(d) && d <= thisMonth() ? d : null;
}

function countryOf(kind, id, v) {
  if (kind === 'c') return id;
  if (kind === 's') return store.resolve.stateCountry(id) || v.c || '';
  return kind === 'ci' ? v.c || '' : store.landmarkPlace(id).c;
}
/**
 * list: the years with something in them, newest first: {year, countries, fresh (their first year), states, cities, lms}.
 * first: country → its earliest month, its own or that of a place in it. undated: visited countries with no month at all.
 */
export function years() {
  const by = new Map(), first = new Map();
  for (const [key, v] of store.placeEntries()) {
    const year = yearOf(v.d); if (!year) continue;
    const i = key.indexOf(':'), kind = key.slice(0, i), id = key.slice(i + 1), c = countryOf(kind, id, v);
    if (!by.has(year)) by.set(year, { year, countries: new Set(), states: new Set(), cities: [], lms: [] });
    const y = by.get(year);
    if (kind === 's') y.states.add(id); else if (kind === 'l') y.lms.push(id); else if (kind === 'ci') { y.cities.push([id, v]); if (v.s) y.states.add(v.s); }
    if (!c) continue;
    y.countries.add(c);
    const d = String(v.d); if (!first.has(c) || d < first.get(c)) first.set(c, d);
  }
  const list = [...by.values()].sort((a, b) => b.year - a.year)
    .map(y => ({ ...y, countries: [...y.countries], states: [...y.states], fresh: [...y.countries].filter(c => yearOf(first.get(c)) === y.year) }));
  return { list, first, undated: store.visitedCountries().filter(c => !first.has(c)) };
}
/** The year worth looking back on: this one in December, the last one in January. 0 the rest of the time. */
export function lookBack(now = new Date()) { return now.getMonth() === 11 ? now.getFullYear() : now.getMonth() === 0 ? now.getFullYear() - 1 : 0; }
