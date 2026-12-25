// Checks saving, loading and the rules behind each feature. No browser and no server needed: node tools/test-save.mjs
// (Node 22 or newer.) The same things are checked in a real browser by tools/e2e-app.js.
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

let failed = 0, total = 0;
const check = (name, ok, detail = '') => { total++; if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail !== '' ? '  — ' + detail : ''}`); };
const same = (name, a, b) => check(name, JSON.stringify(a) === JSON.stringify(b), `got ${JSON.stringify(a)?.slice(0, 300)}, wanted ${JSON.stringify(b)?.slice(0, 300)}`);
const ROOT = new URL('../', import.meta.url), file = p => readFileSync(new URL(p, ROOT), 'utf8');

// a browser's localStorage, with a switch to make it refuse
const disk = new Map(); let full = false, writes = 0;
globalThis.localStorage = { getItem: k => disk.has(k) ? disk.get(k) : null, setItem(k, v) { if (full) throw new DOMException('full', 'QuotaExceededError'); writes++; disk.set(k, String(v)); }, removeItem: k => disk.delete(k) };
globalThis.location = { href: 'https://example.test/app/', hash: '', search: '', pathname: '/app/', origin: 'https://example.test' };
const KEY = 'whyb.logbook.v1', OLD = file('tools/fixtures/old-logbook.json').trim();
let n = 0;
/** Open the page: a new copy of the store that reads what is saved. */
const open = async () => (await import(`../js/store.js?visit=${++n}`)).store;
const saved = () => JSON.parse(disk.get(KEY));
const reset = v => { disk.clear(); full = false; if (v !== undefined) disk.set(KEY, v); };

console.log('\n— saving and loading');
{
  reset(); let s = await open();
  check('a first visit writes nothing', !disk.has(KEY));
  s.set('c:FR', {}); s.toggle('ci:2988507', { n: 'Paris', c: 'FR', s: 'FRA-5262', lat: 48.85, lon: 2.35, p: 2138551 }, [['s:FRA-5262', { c: 'FR' }]]);
  s.annotate('c:FR', { d: '2024-05', note: 'Bread' }); s.toggleWish('c:JP'); s.setHome({ lat: 51.5, lon: -0.1, name: 'London' });
  const before = s.snapshot(); s = await open();
  same('everything is back on the next visit', s.book, before);
  same('the parts of a save are items, removed, home, updated', Object.keys(saved()), ['items', 'removed', 'home', 'updated']);
  same('a place keeps date, note and both times', Object.keys(saved().items['c:FR']).sort(), ['d', 'm', 'note', 't']);
  s.remove('c:FR'); s = await open();
  check('a removed place stays removed, and still lights up through its city', !s.has('c:FR') && s.isVisited('c:FR') && saved().removed['c:FR'] > 0);
  let events = []; s.addEventListener('change', e => events.push(e.detail)); s.annotate('ci:2988507', { note: 'x' }); s.annotate('ci:2988507', { note: 'x' });
  check('typing a note is a small change, and typing nothing new is none', events.length === 1 && events[0].minor);
}

console.log('\n— saves made by older versions');
{
  reset(OLD); writes = 0; let s = await open();
  check('opening an old save writes nothing', writes === 0 && disk.get(KEY) === OLD);
  s.derived(); s.placeEntries(); s.wishEntries(); s.visitedCountries(); s.refresh();
  check('reading it leaves it byte for byte as it was', disk.get(KEY) === OLD);
  same('nothing in it is changed in memory either', s.book, JSON.parse(OLD));
  same('all its countries count', [...s.visitedCountries()].sort(), ['FR', 'ID', 'JP', 'PE', 'SOL', 'XX_FROM_A_NEWER_VERSION']);
  s.set('c:IT', {}); const now = saved(), was = JSON.parse(OLD); delete now.items['c:IT']; now.updated = was.updated;
  check('adding a country changes nothing else, not even a field this version has never heard of', JSON.stringify(now) === JSON.stringify(was));
  for (const [what, raw] of [['with no "removed" or "home"', '{"items":{"c:FR":{"t":1,"m":1}}}'], ['with an empty logbook', '{"items":{},"removed":{},"home":null,"updated":0}'], ['with home cleared', '{"items":{"c:FR":{}},"removed":{},"home":{"cleared":true,"m":5},"updated":5}']]) {
    reset(raw); s = await open(); check(`a save ${what} opens and stays as it was`, disk.get(KEY) === raw && s.home === null && s.countries().length === Object.keys(JSON.parse(raw).items).length);
  }
}

console.log('\n— when things go wrong');
{
  reset(OLD); let s = await open(); const said = []; s.addEventListener('saving', e => said.push(e.detail.ok));
  full = true; s.set('c:BR', {}); s.set('c:AR', {});
  check('a full browser: said once, and the old save is untouched', said.join() === 'false' && s.saveFailed && disk.get(KEY) === OLD);
  full = false; s.set('c:CL', {});
  check('once there is room, everything added meanwhile is saved', said.join() === 'false,true' && ['c:BR', 'c:AR', 'c:CL'].every(k => saved().items[k]));
  const cut = OLD.slice(0, 700); reset(cut); s = await open();
  check('a save cut short: the whole places in it are read', s.recovered?.places >= 4 && s.has('c:PE') && s.has('c:JP') && s.get('c:JP').note.includes('桜'), JSON.stringify(s.recovered));
  check('and the damaged text is kept word for word', disk.get('whyb.logbook.damaged') === cut);
  s.set('c:IT', {}); check('also after the next save', disk.get('whyb.logbook.damaged') === cut && saved().items['c:PE'] && saved().items['c:IT']);
  for (const junk of ['null', '[]', '"x"', '{"items":[1,2]}', '{"items":{"c:FR":null,"c:IT":5,"nonsense":{}}}']) { reset(junk); s = await open(); let ok = true; try { s.derived(); s.placeEntries(); s.set('c:PT', {}); } catch { ok = false; } check(`junk in storage (${junk.slice(0, 24)}) doesn't stop the app`, ok && saved().items['c:PT']); }
}

console.log('\n— two tabs and two devices');
{
  reset(); const a = await open(), b = await open();
  a.set('c:FR', {}); b.set('c:JP', {}); a.set('c:IT', {});
  same('two tabs keep both sets of places', Object.keys(saved().items).sort(), ['c:FR', 'c:IT', 'c:JP']);
  b.refresh(); b.remove('c:FR'); a.set('c:ES', {});
  check('a place removed in one tab is not brought back by the other', !saved().items['c:FR'] && saved().items['c:ES']);
  reset(OLD); const phone = await open(), laptop = JSON.parse(OLD); laptop.items['c:PE'].note = 'Laptop'; laptop.items['c:PE'].m += 5; delete laptop.items['c:SOL']; laptop.removed['c:SOL'] = Date.now(); laptop.items['c:KE'] = { t: 9, m: 9 };
  phone.set('c:GR', {}); phone.merge(laptop);
  check('another device: newest change wins, removals hold, nothing else moves', phone.get('c:PE').note === 'Laptop' && !phone.has('c:SOL') && phone.has('c:KE') && phone.has('c:GR') && phone.ahead);
  const other = phone.snapshot(); check('merging the same thing again changes nothing', phone.merge(other) === false && !phone.ahead);
  phone.book.items['c:NO'] = { t: 1, m: Date.now() + 36e5 }; phone.remove('c:NO'); check('a clock that runs ahead can\'t undo a removal', phone.book.removed['c:NO'] > Date.now() + 36e5 - 1);
}

console.log('\n— backup, reset and undo');
{
  reset(OLD); const s = await open(), file = s.snapshot(), was = Object.keys(file.items).length;
  const prev = s.clear(); check('reset empties the logbook', !Object.keys(saved().items).length);
  s.restore(prev); check('undo brings every place back with its notes', Object.keys(saved().items).length === was && s.get('c:JP').note === file.items['c:JP'].note && s.get('c:JP').t === file.items['c:JP'].t);
  s.clear(); const r = s.importBook(file); check('a backup restores everything after a reset', Object.keys(s.book.items).length === was - r.skipped && r.added === was - r.skipped, JSON.stringify(r));
  check('the same backup twice adds nothing', s.importBook(file).added === 0);
  const odd = s.importBook({ items: { 'c:FR': null, 'ci:5': { m: 9e15 }, hello: { m: 1 }, '__proto__x': {}, 'c:DE': { m: 9e15, t: 9e15 } } });
  check('odd entries in a file are left out, and a date in the far future is not believed', odd.skipped === 4 && odd.added === 1 && s.get('c:DE').m < Date.now() + 1000, JSON.stringify(odd));
}

console.log('\n— daily wonder');
{
  const D = await import('../js/daily-state.js'), { LANDMARKS } = await import('../js/landmarks.js');
  const pool = D.pool(), ids = pool.map(l => l.id), meta = JSON.parse(file('data/meta.json')).countries;
  check('every wonder comes up once before any comes back', new Set(ids).size === ids.length && ids.length > LANDMARKS.length - 10 && new Set(Array.from({ length: ids.length }, (_, i) => D.wonderOf(i + 1).id)).size === ids.length);
  check('every answer is a country on the map, with a middle to measure from', pool.every(l => meta[l.cc]?.label?.length === 2), pool.filter(l => !meta[l.cc]?.label).map(l => l.id).join());
  // Everyone gets the same wonder on the same day only while this list stays put. A new wonder changes it: that's fine, just update these.
  same('the first wonders are the ones already played', [1, 2, 3].map(d => D.wonderOf(d).id), JSON.parse(file('tools/fixtures/daily-first.json')));
  check('days are counted on the player\'s own calendar', D.dayNumber(new Date(2026, 11, 25, 0, 1)) === 1 && D.dayNumber(new Date(2026, 11, 25, 23, 59)) === 1 && D.dayNumber(new Date(2026, 11, 26, 0, 0)) === 2 && D.dayNumber(new Date(2027, 11, 25, 12)) === 366);
  reset(OLD); const play = (day, right = true) => { let s = D.today(day); const l = pool.find(x => x.id === s.id); const wrong = Object.keys(meta).filter(c => !D.isRight(l, c)); if (!right) for (const c of wrong.slice(0, 6)) s = D.guess(s, l, c); else s = D.guess(D.guess(s, l, wrong[0]), l, l.cc); D.save(s); return s; };
  play(10); play(11); check('two days in a row make a streak of two', D.today(12).streak === 2 && D.today(12).best === 2);
  check('the next day starts clean', D.today(12).guesses.length === 0 && D.today(12).done === 0);
  check('coming back the same day finds the finished game', D.today(11).done === 1 && D.today(11).guesses.length === 2);
  check('guessing after the end does nothing', D.guess(D.today(11), pool[0], 'FR').guesses.length === 2);
  check('a missed day ends the streak but not the best', D.today(13).streak === 0 && D.today(13).best === 2);
  check('six wrong guesses end the game and the streak', play(12, false).done === -1 && D.today(13).streak === 0 && D.today(13).played === 3);
  check('a practice round leaves the numbers alone', D.guess({ ...D.today(20), streak: 4 }, pool[0], pool[0].cc, false).streak === 4);
  check('none of it touches the logbook', disk.get(KEY) === OLD);
  disk.set('whyb.daily.v1', '{"guesses":"FR","streak":"lots"}'); check('a damaged game save starts again', D.today(5).streak === 0 && D.today(5).guesses.length === 0);
  const lm = id => LANDMARKS.find(l => l.id === id), taj = lm('taj-mahal'), c = D.clue(taj, 'PK', meta.PK.label);
  check('clues: right, near and which way', D.clue(taj, 'IN', meta.IN.label).right && c.km > 500 && c.km < 1500 && c.way === 'east' && D.clue(taj, 'BR', meta.BR.label).square === '🟦', JSON.stringify(c));
  check('a wonder on a border accepts both countries', ['AR', 'BR'].every(x => D.isRight(lm('iguazu'), x)) && !D.isRight(lm('iguazu'), 'PY'));
  const text = D.shareText({ day: 3, done: 1, guesses: ['PK', 'IN'], streak: 5 }, [c, D.clue(taj, 'IN', meta.IN.label)], 'https://x/?daily');
  check('the shared result doesn\'t give the answer away', text.startsWith('Daily Wonder 3: 2/6\n') && !/taj|india/i.test(text) && text.includes('5 days') && text.endsWith('https://x/?daily'), text);
}

console.log('\n— map link');
{
  const { DATA } = await import('../js/data.js'); DATA.meta = JSON.parse(file('data/meta.json'));
  globalThis.document ||= { querySelector: () => null }; globalThis.matchMedia ||= () => ({ matches: false });
  const L = await import('../js/maplink.js'), known = c => !!DATA.meta.countries[c], all = Object.keys(DATA.meta.countries);
  const odd = all.filter(c => !/^[A-Z]{2,3}$/.test(c)); same('every country on the map fits in a link', odd, []);
  const me = { been: ['FR', 'SOL', 'GB', 'SCR'], wish: ['JP', 'CYN'], totals: [3, 40, 7] }, back = L.decode('#' + L.encode(me), known);
  same('what goes in comes out', [back.been.sort(), back.wish.sort(), back.totals], [me.been.sort(), me.wish.sort(), me.totals]);
  same('all of them at once too', L.decode(L.encode({ been: all }), known).been.sort(), all.slice().sort());
  check('the longest link still fits in a message', L.encode({ been: all }).length < 700, L.encode({ been: all }).length);
  check('links cut short, changed or empty are no trouble', L.decode('#m=1.FRITX.', known) === null && L.decode('#m=1...-.0-0-0', known) === null && L.decode('#m=2.FR..-.0-0-0', known) === null && L.decode('', known) === null);
  same('codes that aren\'t countries are dropped', L.decode('#m=1.FRZZ<script>', known), null);
  same('unknown codes too', L.decode('#m=1.FRZZIT..QQ-.1-2-3', known).been, ['FR', 'IT']);
  reset(OLD); const { store } = await import('../js/store.js');
  for (const [k, v] of Object.entries(JSON.parse(OLD).items)) store.book.items[k] = v; store._touch();
  store.setHome({ lat: 51.5, lon: -0.1, name: 'London' }); const link = L.myLink();
  check('my link holds no notes, dates, city names or home', !/ramen|hanami|2019|Lima|Paris|London|51\.5/i.test(decodeURIComponent(link)) && link.startsWith('https://example.test/app/#m=1.'), link);
  const got = L.decode(new URL(link).hash, known); check('and does hold the countries and the wishlist', ['PE', 'JP', 'FR', 'ID', 'SOL'].every(c => got.been.includes(c)) && got.wish.join() === 'NZ', JSON.stringify(got));
}

console.log('\n— ticking countries off a list');
{
  const { DATA, UN195, fixContinents } = await import('../js/data.js'), { store } = await import('../js/store.js'), { groups, keptBy } = await import('../js/tick.js'), { computeStats } = await import('../js/stats.js');
  fixContinents(DATA.meta.countries); const g = Object.fromEntries(groups()), listed = Object.entries(g).filter(([n]) => !n.startsWith('Territories')).flatMap(([, l]) => l);
  same('all 195 countries are on it once, under a continent', listed.slice().sort(), [...UN195].sort());
  check('Africa has 54', g.Africa.length === 54, g.Africa.length);
  check('and the continents in Stats add up to 195 as well', Object.entries(computeStats().byCont).filter(([n]) => n !== 'Antarctica').reduce((a, [, c]) => a + c.total, 0) === 195);
  store.book.items = { 'c:FR': { t: 1, m: 1, note: 'x' }, 'c:IT': { t: 1, m: 1 }, 'c:ES': { t: 1, m: 1, d: '2024-01' }, 'ci:1': { n: 'Lima', c: 'PE', lat: 0, lon: 0 } }; store._touch();
  check('only a plain tick can be taken off there', keptBy('FR') && keptBy('ES') && keptBy('PE') && !keptBy('IT'));
}

console.log('\n— months and years');
{
  const { store } = await import('../js/store.js'), Y = await import('../js/years.js'), box = (y, m = '') => Y.whenIn({ children: [{ value: y }, { value: m }] });
  const put = items => { store.book.items = items; store._touch(); };
  same('the menus give a month, a year alone, or nothing', [box('2024', '03'), box('2015'), box(''), box('', '03')], ['2024-03', '2015', '', '']);
  const shown = d => [...Y.whenHTML(d, 'When').matchAll(/<option value="(\d*)" selected/g)].map(m => m[1]);
  same('and show what is saved, odd dates included', ['2024-03', '2015', 2018, '1911-05', '2024-03-15', 'x', undefined].map(shown), [['2024', '03'], ['2015', ''], ['2018', ''], ['1911', '05'], ['2024', '03'], ['', ''], ['', '']]);
  same('a bare row for a long list says the same', ['2024-03', '2015', ''].map(d => Y.whenHTML(d, 'When', '', true).match(/<option[^>]*>[^<]*/g).map(o => o.replace(/^<option value="|" selected>/g, m => m[0] === '"' ? ' ' : ''))), [['2024 2024', '03 Mar'], ['2015 2015', ' Month'], [' Year', ' Month']]);
  const thisYear = new Date().getFullYear(), late = [...Y.whenHTML(String(thisYear), 'When').matchAll(/<option value="(\d\d)" disabled/g)].map(m => +m[1]);
  same('a month that hasn\'t been yet can\'t be picked', late, Array.from({ length: 11 - new Date().getMonth() }, (_, i) => new Date().getMonth() + 2 + i));
  same('dates go in order: a year without a month after its months, none at all last', ['', '2019', '2020-01', '2019-12', '2018'].sort((a, b) => Y.whenKey(a).localeCompare(Y.whenKey(b))), ['2018', '2019-12', '2019', '2020-01', '']);
  put(JSON.parse(OLD).items); const was = JSON.stringify(store.book), old = Y.years();
  check('working out the years of an old save changes nothing in it', JSON.stringify(store.book) === was);
  same('and finds its two years, newest first', old.list.map(y => [y.year, y.countries.join(), y.fresh.join(), y.cities.length]), [[2024, 'ID', 'ID', 1], [2019, 'JP', 'JP', 0]]);
  same('a country gets the month of a place in it; the rest have none', [old.first.get('ID'), old.undated.includes('ID'), old.undated.includes('PE')], ['2024-11', false, true]);
  put({ 'c:FR': { t: 1, m: 1, d: '2019-04' }, 'ci:2988507': { n: 'Paris', c: 'FR', s: 'FRA-5262', d: '2022-05', t: 1 }, 'c:IT': { t: 1, d: '2022-05' }, 'c:ES': { t: 1, d: '2017' }, 'c:DE': { t: 1, d: 2018 }, 'c:PT': { t: 1, d: 'x' }, 'c:JP': { t: 1, d: '' } });
  const y = Y.years(), of = n => y.list.find(e => e.year === n);
  check('going back counts for that year, but only the first year is new', of(2022).countries.sort().join() === 'FR,IT' && of(2022).fresh.join() === 'IT' && of(2019).fresh.join() === 'FR', JSON.stringify(of(2022)));
  same('odd dates don\'t break it', [y.list.map(e => e.year), y.undated.sort(), Y.fmtWhen(y.first.get('ES')), Y.fmtWhen('2019-04')], [[2022, 2019, 2018, 2017], ['JP', 'PT'], '2017', 'APR 2019']);
  same('a month for several places leaves the ones that have one alone', [store.dateMany(['c:FR', 'c:JP', 'c:NOT_LOGGED'], '2020-01'), store.get('c:FR').d, store.get('c:JP').d, store.has('c:NOT_LOGGED'), store.dateMany(['c:PT'], '')], [1, '2019-04', '2020-01', false, 0]);
  same('and is saved the way a date always was', Object.keys(saved().items['c:JP']).sort(), ['d', 'm', 't']);
  put({ 'c:FR': { t: 1, d: '2015' }, 'ci:2988507': { n: 'Paris', c: 'FR', d: '2015-06', t: 1 }, 'c:IT': { t: 1, d: '2012' }, 'ci:3169070': { n: 'Rome', c: 'IT', d: '2015-06', t: 1 }, 'c:JP': { t: 1 } });
  same('a year alone counts for its year; a month in the same year says more', [Y.years().list.map(e => [e.year, e.countries.length]), Y.years().first.get('FR'), Y.years().first.get('IT')], [[[2015, 2], [2012, 1]], '2015-06', '2012']);
  store.annotate('c:JP', { d: '2015' }); same('it is saved as just the year', saved().items['c:JP'].d, '2015');
  store.dateMany(['c:JP', 'c:FR'], '2015-08'); same('and a month for several places leaves it alone', [store.get('c:JP').d, store.get('c:FR').d], ['2015', '2015']);
  const read = s => { const r = Y.takeDate(s); return `${r.text}|${r.d}`; };
  same('a date typed after a place is read', ['Japan 2015', 'Paris May 2022', 'Rome (2018)', 'Rome - 2018.', 'Rome in Sept. 2018', 'Rome 12 May 2018', 'Rome 5/2018', 'Rome 2018-05-12', 'Trinidad and Tobago 2010'].map(read), ['Japan|2015', 'Paris|2022-05', 'Rome|2018', 'Rome|2018', 'Rome|2018-09', 'Rome|2018-05', 'Rome|2018-05', 'Rome|2018-05', 'Trinidad and Tobago|2010']);
  same('or before it, or on its own', ['2015: France', 'May 2015 - France', '2015 France', '2015'].map(read), ['France|2015', 'France|2015-05', 'France|2015', '|2015']);
  same('of two dates it takes the first year; 12/05 could be May or December, so just the year', ['Rome 2015-2018', 'Rome 2019 and 2015', 'Rome 12/05/2018'].map(read), ['Rome|2015', 'Rome|2015', 'Rome|2018']);
  same('names that only look like a date are left whole', ['Marrakesh', 'Mayotte', 'Silver Spring', '1770', 'Guinea-Bissau', 'Area 51', '20155'].map(read), ['Marrakesh|', 'Mayotte|', 'Silver Spring|', '1770|', 'Guinea-Bissau|', 'Area 51|', '20155|']);
  same('a year that hasn\'t been yet is not a date', [read('Japan 2098'), read(`Japan ${thisYear}`)], ['Japan|', `Japan|${thisYear}`]);
  same('the year to look back on: this one in December, the last in January', [new Date(2026, 11, 1), new Date(2027, 0, 31), new Date(2027, 1, 1)].map(d => Y.lookBack(d)), [2026, 2026, 0]);
}

console.log('\n— the light files the map starts with');
{
  const { makeCore, stamp } = await import('./build_light.mjs'), core = file('data/core.json'), world = JSON.parse(file('data/world-light.geojson')), full = JSON.parse(file('data/countries.geojson'));
  check('core.json matches meta.json (if not: node tools/build_light.mjs)', core === JSON.stringify(makeCore()));
  check('world-light.geojson matches countries.geojson (if not: node tools/build_light.mjs)', world.from === stamp('countries.geojson'), world.from);
  const ids = new Set(world.features.map(f => f.properties.id)), missing = full.features.map(f => f.properties.id).filter(i => !ids.has(i));
  same('only specks are left out of the light outlines', missing.sort(), ['BJN', 'CSI', 'SCR', 'SER', 'VA']);
  check('they are small: under 75 KB each, zipped', [core, file('data/world-light.geojson')].every(f => gzipSync(f).length < 75000));
}

console.log('\n— files');
{
  const seen = new Set(), walk = f => { if (seen.has(f)) return; seen.add(f); for (const [, d] of file('js/' + f).matchAll(/^\s*(?:import|export)\s[^'"()]*?from\s+'\.\/([\w-]+\.js)'/gm)) if (d) walk(d); };
  walk('main.js'); check('the modules the app starts with are found', seen.size > 15 && seen.has('store.js') && seen.has('ui.js'), [...seen].join());
  for (const f of ['daily.js', 'tick.js', 'dates.js', 'share.js', 'maplink.js', 'offline.js', 'send.js']) check(`${f} is only fetched when it is needed`, !seen.has(f));
  const js = readdirSync(new URL('js/', ROOT)), more = [...file('js/offline.js').matchAll(/'js\/([\w-]+\.js)'/g)].map(m => m[1]);
  check('the offline list names real files', more.length > 3 && more.every(f => js.includes(f)), more.filter(f => !js.includes(f)).join());
  const { KNOWN } = await import('../js/known-places.js'), meta = JSON.parse(file('data/meta.json'));
  check('known place names point at real countries', Object.values(KNOWN).every(v => v.split('|').every(p => meta.countries[p.split(':')[0]])));
}
console.log(`\n${total - failed}/${total} passed`);
process.exit(failed ? 1 : 0);
