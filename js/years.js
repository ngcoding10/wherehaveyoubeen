// When someone was where: the two menus that ask for it, and the years worked out from the answers. The date is "d" on a
// place in the logbook: "2024-03", or "2015" when they only know the year.
import { store } from './store.js';

export const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const yearOf = d => +(/^(19|20)\d\d(?=-|$)/.exec(d)?.[0] || 0);
export const thisMonth = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
/** "2024-03" → "MAR 2024", "2015" → "2015" */
export function fmtWhen(d) { const [y, m] = String(d || '').split('-'); return y ? `${MONTHS[+m - 1] || ''} ${y}`.trim() : ''; }
/** For putting dates in order: a year without a month comes after that year's months, no date at all comes last. */
export const whenKey = d => !d ? '9' : String(d).length > 4 ? String(d) : `${d}-99`;

// ---- the menus: a year, and a month if they remember it. (A month box can't hold a year alone, and Firefox and Safari
// on a Mac have none.) They are the phone's own menus, so they work by thumb.
const parts = d => { const y = yearOf(d), m = +(/^\d{4}-(0[1-9]|1[0-2])(?!\d)/.exec(d)?.[1] || 0); return [y, y ? m : 0]; };
const option = (v, text, on, off) => `<option value="${v}"${on ? ' selected' : ''}${off ? ' disabled' : ''}>${text}</option>`;
function monthOptions(y, m) {
  const now = thisMonth();                                      // a month that hasn't been yet can't be picked
  return option('', 'Month', !m) + MONTHS.map((n, i) => { const v = String(i + 1).padStart(2, '0'); return option(v, n[0] + n.slice(1).toLowerCase(), m === i + 1, m !== i + 1 && `${y}-${v}` > now); }).join('');
}
function yearOptions(y) {
  const now = new Date().getFullYear(), list = Array.from({ length: 100 }, (_, i) => now - i);
  if (y && !list.includes(y)) list.push(y);                     // something older or newer that is already saved
  return option('', 'Year', !y) + list.map(n => option(n, n, n === y)).join('');
}
function menus(d, bare) {
  const [y, m] = parts(d), ys = bare ? option(y || '', y || 'Year', true) : yearOptions(y), ms = bare ? option(m ? String(m).padStart(2, '0') : '', m ? MONTHS[m - 1][0] + MONTHS[m - 1].slice(1).toLowerCase() : 'Month', true) : monthOptions(y, m);
  return `<select class="when-y" aria-label="Year">${ys}</select><select class="when-m" aria-label="Month, if you remember it"${y ? '' : ' disabled'}>${ms}</select>`;
}
/** The two menus, showing d. bare: only what is picked, for a long list: 150 rows of 100 years took a second to draw.
 *  Those get the rest from fillWhen, when they come into view. */
export const whenHTML = (d, label, attrs = '', bare = false) => `<span class="when" role="group" aria-label="${label}" ${attrs}${bare ? ' data-bare' : ''}>${menus(d, bare)}</span>`;
export function fillWhen(box) {
  if (!box.hasAttribute('data-bare')) return;
  box.removeAttribute('data-bare'); const [y, m] = box.children, was = [+y.value, +m.value];
  y.innerHTML = yearOptions(was[0]); m.innerHTML = monthOptions(...was);
}
/** Show d in a .when box. */
export function setWhen(box, d = '') { box.removeAttribute('data-bare'); box.innerHTML = menus(d); }
/** What the menus say: "2024-03", "2015", or '' when no year is picked. */
export const whenIn = box => { const [y, m] = [...box.children].map(s => s.value); return y && m ? `${y}-${m}` : y; };
/** After a change in one of the menus: put the months right for the year, and give back the date. */
export function whenChanged(e) {
  const box = e.target.closest('.when'), [y, m] = box.children;
  if (e.target === y) { const keep = `${y.value}-${m.value}` <= thisMonth() ? +m.value : 0; m.innerHTML = monthOptions(+y.value, y.value ? keep : 0); m.disabled = !y.value; }
  return whenIn(box);
}

// ---- dates typed next to a place: "Japan 2015", "Paris (May 2022)", "2015: France"
const NAMES = 'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';
const YEAR = '(?:19|20)\\d\\d', DAY = '\\d{1,2}(?:st|nd|rd|th)?', NUM = '0?[1-9]|1[0-2]';
const FORMS = [   // each with what is the month and what is the year in it
  [`(?:${DAY}\\s+)?(${NAMES})\\.?(?:\\s*[-–/&]\\s*(?:${NAMES})\\.?)?(?:\\s+${DAY})?,?\\s+(${YEAR})`, 1, 2],   // May 2022, 12 May 2022, May 12, 2022, May-June 2022
  [`(${YEAR})[-/.](${NUM})(?:[-/.]\\d{1,2})?`, 2, 1],                                                      // 2022-05, 2022-05-12
  [`\\d{1,2}[-/.]\\d{1,2}[-/.](${YEAR})`, 0, 1],                                                          // 12/05/2022: is that May or December? Just the year
  [`(${NUM})[-/.](${YEAR})`, 1, 2],                                                                       // 5/2022
  [`(${YEAR})(?:\\s*[-–/]\\s*(?:${YEAR}|\\d\\d))?`, 0, 1],                                                   // 2015, 2015-2018: the first year
].map(([re, m, y]) => ({ m, y, end: new RegExp(`^(|.*?[\\s,:([–-])(?:(?:in|on|from)\\s+)?${re}[)\\]]?[.!]?\\s*$`, 'i'), start: new RegExp(`^[([]?${re}[)\\]]?(?:\\s*[:–-]\\s*|\\s+)(?=\\D)(.+)$`, 'i') }));
const dated = (f, hit, skip) => {
  const y = hit[f.y + skip], w = f.m ? hit[f.m + skip] : '', m = !w ? 0 : /\d/.test(w) ? +w : MONTHS.indexOf(w.slice(0, 3).toUpperCase()) + 1;
  const d = m ? `${y}-${String(m).padStart(2, '0')}` : y; return d <= thisMonth() ? d : '';
};
/** Take the date off what someone typed. {text: the place, d: '' if there is none or it hasn't been yet, found, lead: the
 *  date came first}. With two dates ("Rome 2015 and 2019") it is the earliest: a place has one. */
export function takeDate(typed) {
  let text = typed.trim(), d = '', found = false;
  for (let again = true; again;) {
    again = false;
    for (const f of FORMS) {
      const hit = f.end.exec(text); if (!hit) continue;
      const got = dated(f, hit, 1); if (got && (!d || whenKey(got) < whenKey(d))) d = got;
      text = hit[1].replace(/[\s,:([–-]+$/, ''); if (/\d\s*(?:and|&|\+)$/i.test(text)) text = text.replace(/\s*(?:and|&|\+)$/i, '');
      found = again = true; break;
    }
  }
  if (!found) for (const f of FORMS) { const hit = f.start.exec(text); if (hit) return { text: hit.at(-1).trim(), d: dated(f, hit, 0), found: true, lead: true }; }
  return { text, d, found, lead: false };
}

function countryOf(kind, id, v) {
  if (kind === 'c') return id;
  if (kind === 's') return store.resolve.stateCountry(id) || v.c || '';
  return kind === 'ci' ? v.c || '' : store.landmarkPlace(id).c;
}
/**
 * list: the years with something in them, newest first: {year, countries, fresh (their first year), states, cities, lms}.
 * first: country → its earliest date, its own or that of a place in it. undated: visited countries with no date at all.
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
    const d = String(v.d); if (!first.has(c) || whenKey(d) < whenKey(first.get(c))) first.set(c, d);
  }
  const list = [...by.values()].sort((a, b) => b.year - a.year)
    .map(y => ({ ...y, countries: [...y.countries], states: [...y.states], fresh: [...y.countries].filter(c => yearOf(first.get(c)) === y.year) }));
  return { list, first, undated: store.visitedCountries().filter(c => !first.has(c)) };
}
/** The year worth looking back on: this one in December, the last one in January. 0 the rest of the time. */
export function lookBack(now = new Date()) { return now.getMonth() === 11 ? now.getFullYear() : now.getMonth() === 0 ? now.getFullYear() - 1 : 0; }
