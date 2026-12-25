// Logbook store: every visited place is an item keyed by type, with a timestamp.
// Removals are kept as tombstones so two devices can merge without resurrecting deleted places.
//   c:<countryId>   s:<stateId>   ci:<geonameId>   l:<landmarkId>
// Item fields besides t/m/d/note: cities keep n,c,s,lat,lon,p; landmarks keep c,s,ci (their country, state
// and city) and n for city sights; a:1 marks a city/state/country that was logged automatically because a
// landmark inside it was ticked (un-ticking that landmark can take it away again, see removeLandmark);
// g:1 on a country means the "which cities?" step was already offered for it.
const LS_KEY = 'whyb.logbook.v1';
const LS_SETTINGS = 'whyb.settings.v1';

export const DEFAULT_SETTINGS = {
  theme: 'midnight',
  projection: 'globe',
  autoParents: true,
  showLandmarks: true,
  showWishlist: true,
  colors: { country: '#3b82f6', state: '#22c55e', city: '#facc15', landmark: '#ff8a3d', wish: '#e879f9' },
};
// colours from the first version; anyone still on them gets the new scheme automatically
const OLD_DEFAULT_COLORS = { country: '#2ec4b6', state: '#ffb703', city: '#ff4d6d', landmark: '#ffd447' };

function emptyBook() { return { items: {}, removed: {}, home: null, updated: 0 }; }

const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const readRaw = key => { try { return localStorage.getItem(key); } catch { return null; } };   // storage can be blocked
function parseJSON(raw) { try { const v = JSON.parse(raw); return isObj(v) ? v : null; } catch { return null; } }
function safeWrite(key, v) { try { localStorage.setItem(key, typeof v === 'string' ? v : JSON.stringify(v)); return true; } catch { return false; } }

const LS_DAMAGED = 'whyb.logbook.damaged';   // an unreadable save is kept here word for word before anything is written over it
const PLACE_KEY = /^(w:)?(c|s|ci|l):./;
/** Read as many whole places as possible out of a save that no longer parses (cut short, for example). */
function salvage(raw) {
  const book = emptyBook();
  for (const [, key, body] of raw.matchAll(/"((?:w:)?(?:c|s|ci|l):[^"\\]+)":(\{(?:[^{}"]|"(?:[^"\\]|\\.)*")*\})/g)) { const v = parseJSON(body); if (v) book.items[key] = v; }
  const home = parseJSON(raw.match(/"home":(\{(?:[^{}"]|"(?:[^"\\]|\\.)*")*\})/)?.[1]);
  if (home) book.home = home;
  return book;
}
/** A saved logbook as an object with every part present. The places themselves are left exactly as they were saved. */
function openBook(saved) {
  const b = Object.assign(emptyBook(), saved);
  if (!isObj(b.items)) b.items = {};
  if (!isObj(b.removed)) b.removed = {};
  return b;
}

class Store extends EventTarget {
  constructor() {
    super();
    this._raw = readRaw(LS_KEY);     // what this browser holds, as far as this tab knows
    this.recovered = null;           // {places} when the save was damaged and had to be pieced together
    this.saveFailed = false;         // true while the browser refuses to store the logbook
    let saved = this._raw ? parseJSON(this._raw) : null;
    if (this._raw && !saved) {
      if (!readRaw(LS_DAMAGED)) safeWrite(LS_DAMAGED, this._raw);
      saved = salvage(this._raw);
      this.recovered = { places: Object.keys(saved.items).length };
    }
    this.book = openBook(saved || {});
    const s = parseJSON(readRaw(LS_SETTINGS)) || {};
    const colors = { ...(s.colors || {}) };
    for (const k of Object.keys(OLD_DEFAULT_COLORS)) if ((colors[k] || '').toLowerCase() === OLD_DEFAULT_COLORS[k]) delete colors[k];
    this.settings = { ...DEFAULT_SETTINGS, ...s, colors: { ...DEFAULT_SETTINGS.colors, ...colors } };
    // filled in by main.js once the data is loaded. landmarkPlace(id) → {c, s, ci} for a landmark's country/state/city
    this.resolve = { stateCountry: () => null, landmarkCountry: () => null, landmarkPlace: () => null };
    this._touch();
  }
  // ---- queries ----
  has(key) { return !!this.book.items[key]; }
  get(key) { return this.book.items[key]; }
  keys(prefix) { return this._lists()[prefix].map(([k]) => k); }
  entries(prefix) { return this._lists()[prefix].slice(); }
  /** Every place sorted by kind, worked out once per change: the map, the panel and the stats all ask many times. */
  _lists() {
    if (this._byKind) return this._byKind;
    const by = { 'c:': [], 's:': [], 'ci:': [], 'l:': [], 'w:': [] };
    for (const [k, v] of Object.entries(this.book.items)) {
      const kind = k.slice(0, k.indexOf(':') + 1);
      if (isObj(v)) by[kind]?.push([k.slice(kind.length), v]);
    }
    return (this._byKind = by);
  }
  /** Something in the logbook changed: forget everything worked out from it. */
  _touch() { this._derived = this._byKind = null; }
  /** Every place that isn't on the wishlist: [[key, data]] */
  placeEntries() { return ['c:', 's:', 'ci:', 'l:'].flatMap(kind => this._lists()[kind].map(([id, v]) => [kind + id, v])); }
  countries() { return this.keys('c:'); }
  states() { return this.keys('s:'); }
  cities() { return this.entries('ci:'); }
  landmarks() { return this.keys('l:'); }

  // ---- visited = logged directly OR implied by something logged inside it ----
  /** e.g. logging a city also lights up its state and country on the map */
  derived() {
    if (this._derived) return this._derived;
    const states = new Set(this.states()), countries = new Set(this.countries());
    const impliedStates = new Set(), impliedCountries = new Set();
    for (const [, c] of this.cities()) {
      if (c.s && !states.has(c.s)) impliedStates.add(c.s);
      if (c.c && !countries.has(c.c)) impliedCountries.add(c.c);
    }
    for (const sid of [...states, ...impliedStates]) { const cid = this.resolve.stateCountry(sid); if (cid && !countries.has(cid)) impliedCountries.add(cid); }
    for (const lid of this.landmarks()) {
      const p = this.landmarkPlace(lid);
      if (p.s && !states.has(p.s)) impliedStates.add(p.s);
      const cid = p.c || (p.s && this.resolve.stateCountry(p.s));
      if (cid && !countries.has(cid)) impliedCountries.add(cid);
    }
    return (this._derived = { states: [...states, ...impliedStates], countries: [...countries, ...impliedCountries], impliedStates, impliedCountries });
  }
  visitedStates() { return this.derived().states; }
  visitedCountries() { return this.derived().countries; }
  /** true if logged directly, or (for countries/states) implied by a city/wonder/state inside it */
  isVisited(key) {
    if (this.has(key)) return true;
    if (key.startsWith('s:')) return this.derived().impliedStates.has(key.slice(2));
    if (key.startsWith('c:')) return this.derived().impliedCountries.has(key.slice(2));
    return false;
  }
  isImpliedOnly(key) { return !this.has(key) && this.isVisited(key); }
  /** Where a logged landmark is: {c, s, ci}. From the item itself, else from the landmark data. */
  landmarkPlace(lid) {
    const it = this.book.items['l:' + lid] || {}, r = this.resolve.landmarkPlace(lid) || {};
    return { c: it.c || r.c || this.resolve.landmarkCountry(lid) || '', s: it.s ?? r.s ?? '', ci: it.ci ?? r.ci ?? 0 };
  }

  // ---- wishlist: same keys as the logbook, prefixed with "w:" (e.g. "w:c:JP", "w:ci:1850147") ----
  wishEntries() { return this.entries('w:'); }               // [[innerKey, data]]
  isWished(key) { return this.has('w:' + key); }
  toggleWish(key, data = {}) {
    if (this.isWished(key)) { this.remove('w:' + key); return false; }
    this.set('w:' + key, data); return true;
  }

  // ---- mutations ----
  /** The time to stamp a change with: now, but always later than the last change to this place. Another device's
   *  clock can run ahead, and its older change must not win over this one when the two are merged. */
  _now(key) { const it = this.book.items[key]; return Math.max(Date.now(), (it?.m || it?.t || 0) + 1, (this.book.removed[key] || 0) + 1); }
  set(key, data = {}, { silent } = {}) {
    const now = this._now(key);
    const prev = this.book.items[key];
    this.book.items[key] = { ...(prev || {}), ...data, t: prev?.t || now, m: now };
    delete this.book.removed[key];
    this._touch();
    if (!silent) this._changed([key]);
  }
  /** The date and note of a place. Saved while typing, so a change here doesn't redraw the map or the panel. */
  annotate(key, fields) {
    const it = this.book.items[key];
    if (Object.entries(fields).every(([f, v]) => (it?.[f] || '') === v)) return false;
    this.set(key, fields, { silent: true });
    this._changed([key], { minor: !!it });
    return true;
  }
  remove(key, { silent } = {}) {
    if (!this.book.items[key]) return;
    const now = this._now(key);
    delete this.book.items[key];
    this.book.removed[key] = now;
    this._touch();
    if (!silent) this._changed([key]);
  }
  /** auto: parents added now get a:1, so un-ticking a landmark can take them away again. this.lastAdded = parents added. */
  toggle(key, data, parents = [], { auto } = {}) {
    this.lastAdded = [];
    if (this.has(key)) { this.remove(key); return false; }
    this.set(key, data, { silent: true });
    const changed = [key];
    if (this.settings.autoParents) {
      for (const [pk, pdata] of parents) if (pk && !this.has(pk)) {
        this.set(pk, { ...(pdata || {}), ...(auto ? { a: 1 } : {}) }, { silent: true }); changed.push(pk); this.lastAdded.push(pk);
      }
    }
    this._changed(changed);
    return true;
  }
  /** The person logged this themselves (Quick add, the city step…): it no longer counts as added automatically. */
  adopt(key, { silent } = {}) {
    const it = this.book.items[key];
    if (!it?.a) return false;
    delete it.a; it.m = this._now(key);
    if (!silent) this._changed([key]);
    return true;
  }
  /**
   * Un-tick a landmark. Its city, state and country go too, but only if they were logged automatically for a
   * landmark (a:1), have no date or note, and nothing else logged is inside them. Anything the person logged
   * themselves always stays. Returns {removed: [parent keys removed], kept: [parent keys still logged]}.
   */
  removeLandmark(key) {
    const res = { removed: [], kept: [] };
    if (!this.has(key)) return res;
    const { c, s, ci } = this.landmarkPlace(key.slice(2));
    this.remove(key, { silent: true });
    const auto = k => { const v = this.book.items[k]; return v && v.a && !v.d && !v.note; };
    const lms = () => this.landmarks().map(id => this.landmarkPlace(id));
    const drop = k => { this.remove(k, { silent: true }); res.removed.push(k); };
    if (ci && this.has('ci:' + ci)) {
      if (auto('ci:' + ci) && !lms().some(p => +p.ci === +ci)) drop('ci:' + ci); else res.kept.push('ci:' + ci);
    }
    if (s && this.has('s:' + s)) {
      if (auto('s:' + s) && !this.cities().some(([, v]) => v.s === s) && !lms().some(p => p.s === s)) drop('s:' + s); else res.kept.push('s:' + s);
    }
    if (c && this.has('c:' + c)) {
      const inside = this.cities().some(([, v]) => v.c === c) || this.states().some(sid => this.resolve.stateCountry(sid) === c) || lms().some(p => p.c === c);
      if (auto('c:' + c) && !inside) drop('c:' + c); else res.kept.push('c:' + c);
    }
    this._changed([key, ...res.removed]);
    return res;
  }
  /** Add many places at once (never removes). entries: [[key, data, parents]] → number newly added */
  addMany(entries) {
    const changed = [];
    for (const [key, data, parents = []] of entries) {
      if (!this.has(key)) { this.set(key, data, { silent: true }); changed.push(key); }
      else if (this.adopt(key, { silent: true })) changed.push(key);
      if (this.settings.autoParents) for (const [pk, pdata] of parents) if (pk && !this.has(pk)) { this.set(pk, pdata || {}, { silent: true }); changed.push(pk); }
    }
    if (changed.length) this._changed(changed);
    return changed.length;
  }
  /** Give places the date they were visited (d: "2024-03", or "2015"). One that already has a date keeps it. */
  dateMany(keys, d) {
    const todo = d ? keys.filter(k => this.has(k) && !this.get(k).d) : [];
    for (const k of todo) this.set(k, { d }, { silent: true });
    if (todo.length) this._changed(todo);
    return todo.length;
  }
  /** Put items back as they were (prev: Map key → item, or null for "was not logged"). Used by undo. */
  restore(prev) {
    const keys = [];
    for (const [k, v] of prev) {
      const now = this._now(k);
      if (v) { this.book.items[k] = { ...v, m: now }; delete this.book.removed[k]; }
      else if (this.book.items[k]) { delete this.book.items[k]; this.book.removed[k] = now; }
      else continue;
      keys.push(k);
    }
    this._touch();
    if (keys.length) this._changed(keys);
  }
  setHome(home) { this.book.home = home ? { ...home, m: Date.now() } : { cleared: true, m: Date.now() }; this._changed(['home']); }
  get home() { return this.book.home && !this.book.home.cleared ? this.book.home : null; }

  setSetting(path, value) {
    if (path.startsWith('colors.')) this.settings.colors[path.slice(7)] = value;
    else this.settings[path] = value;
    safeWrite(LS_SETTINGS, this.settings);
    this.dispatchEvent(new CustomEvent('settings', { detail: { path, value } }));
  }

  _changed(keys, { minor = false } = {}) {
    this._touch();
    if (this._takeOther()) { keys = ['*']; minor = false; }
    this.book.updated = Date.now();
    this._save();
    this.dispatchEvent(new CustomEvent('change', { detail: { keys, minor } }));
  }
  /** Write the logbook to this browser. A refusal (storage full or blocked) is never silent: see 'saving'. */
  _save() {
    const raw = JSON.stringify(this.book), ok = safeWrite(LS_KEY, raw);
    if (ok) this._raw = raw;
    if (ok === this.saveFailed) { this.saveFailed = !ok; this.dispatchEvent(new CustomEvent('saving', { detail: { ok } })); }
    return ok;
  }
  /** Another tab may have saved since this one last looked. Take its changes in first, or saving would erase them. */
  _takeOther() {
    const raw = readRaw(LS_KEY);
    if (!raw || raw === this._raw) return false;
    this._raw = raw;
    const other = parseJSON(raw);
    return !!other && this._mergeIn(other);
  }
  /** Pick up what another tab saved (called when it says so, and when this tab is shown again). */
  refresh() {
    if (!this._takeOther()) return false;
    this.dispatchEvent(new CustomEvent('change', { detail: { keys: ['*'], minor: false } }));
    return true;
  }

  // ---- sync helpers ----
  snapshot() { return JSON.parse(JSON.stringify(this.book)); }
  /** Merge another logbook into this one (last-write-wins per key, tombstones respected). Afterwards this.ahead says
   *  whether this one holds anything the other hasn't got yet. */
  merge(other, { silent } = {}) {
    if (!isObj(other)) { this.ahead = true; return false; }
    const changed = this._mergeIn(other), ahead = this.ahead;
    this.ahead = ahead;
    if (changed) {
      this.ahead = this._takeOther() || ahead;
      this.book.updated = Date.now();
      this._save();
      if (!silent) this.dispatchEvent(new CustomEvent('change', { detail: { keys: ['*'], minor: false } }));
    }
    return changed;
  }
  _mergeIn(other) {
    const a = this.book, b = openBook(other);
    let changed = false, ahead = false;
    const keys = new Set([...Object.keys(a.items), ...Object.keys(a.removed), ...Object.keys(b.items), ...Object.keys(b.removed)]);
    for (const k of keys) {
      const ta = Math.max(a.items[k]?.m || a.items[k]?.t || 0, a.removed[k] || 0);
      const tb = Math.max(b.items[k]?.m || b.items[k]?.t || 0, b.removed[k] || 0);
      if (tb < ta) ahead = true;
      if (tb <= ta) continue;
      changed = true;
      if (b.items[k] && (b.items[k].m || b.items[k].t || 0) >= (b.removed[k] || 0)) { a.items[k] = b.items[k]; delete a.removed[k]; }
      else { delete a.items[k]; a.removed[k] = b.removed[k]; }
    }
    if (b.home && (!a.home || (b.home.m || 0) > (a.home.m || 0))) { a.home = b.home; changed = true; }
    else if (a.home && (a.home.m || 0) > (b.home?.m || 0)) ahead = true;
    this.ahead = ahead;
    if (changed) this._touch();
    return changed;
  }
  /**
   * Bring a backup file back in. It only ever adds: a place that is in the file but not in the logbook (never logged,
   * removed since, or erased by Reset) is put back, a place in both keeps whichever was changed last, and nothing is
   * removed. Entries that aren't places are left out. Returns {added, same, skipped}.
   */
  importBook(file) {
    const res = { added: 0, same: 0, skipped: 0 }, soon = Date.now() + 864e5, keys = [];
    for (const [k, v] of Object.entries(file.items)) {
      const place = k.replace(/^w:/, '');
      if (!PLACE_KEY.test(k) || !isObj(v) || (place.startsWith('ci:') && !(typeof v.n === 'string' && Number.isFinite(v.lat) && Number.isFinite(v.lon)))) { res.skipped++; continue; }
      const mine = this.book.items[k], when = x => (Number.isFinite(x) && x < soon ? x : 0);
      if (mine && (mine.m || mine.t || 0) >= when(v.m || v.t)) { res.same++; continue; }
      const now = this._now(k);
      this.book.items[k] = { ...v, t: when(v.t) || now, m: mine ? when(v.m || v.t) : now };
      delete this.book.removed[k];
      if (mine) res.same++; else res.added++;
      keys.push(k);
    }
    const h = file.home;
    if (!this.home && isObj(h) && !h.cleared && Number.isFinite(h.lat) && Number.isFinite(h.lon)) { this.book.home = { ...h, m: Math.max(Date.now(), (this.book.home?.m || 0) + 1) }; keys.push('home'); }
    if (keys.length) this._changed(keys.includes('home') ? ['*'] : keys);
    return res;
  }
  /** Erase every place. Returns what restore() needs to bring them all back. */
  clear() {
    const prev = new Map(Object.entries(this.book.items));
    for (const k of prev.keys()) this.book.removed[k] = this._now(k);
    this.book.items = {};
    this._changed(['*']);
    return prev;
  }
}

export const store = new Store();

// Two tabs share one saved logbook: take in what the other one saves as it happens, and again when this tab comes
// back to the front (a phone doesn't tell a sleeping tab about it).
if (typeof window !== 'undefined') {
  window.addEventListener('storage', e => { if (e.key === LS_KEY && e.newValue) store.refresh(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) store.refresh(); });
  window.addEventListener('pageshow', e => { if (e.persisted) store.refresh(); });
}
