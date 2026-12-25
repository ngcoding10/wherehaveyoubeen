// Everything outside the map canvas: panels, popups, search, passport, stats, settings, account.
import { store, DEFAULT_SETTINGS } from './store.js';
import { loadStates, loadCountries, loadDetail, DATA, UN195, country, stateMeta, loadCountryCities, loadCityIndex, flagHTML, fold, haversine, countryAt, stateAt, fmtPop, esc, keepLast, foldedNames } from './data.js';
import { LANDMARKS, LANDMARK_BY_ID, CATEGORIES, SIGHTS, lmById, isWonder, catName, cityLandmarks, countryLandmarks, loadSights, sightsLoaded } from './landmarks.js';
import { renderSprite, renderIcon, loadSprites, spriteReady, SPRITE_SIZE } from './sprites.js';
import { THEMES } from './map.js';
import { cloud, signIn, signOutUser, deleteMyCloudData, resumeSync, prepareSignIn, EMBEDDED } from './cloud.js';
import { computeStats, CONTINENTS } from './stats.js';
import { FriendsUI } from './friends-ui.js';
import { social } from './social.js';
import { ICON } from './icons.js';
import { wireBackup, backupHint, wireHint } from './backup.js';
import { parse as parseQuick, resolveLocal, resolveOnline, candLabel, isSure, known, countryCode } from './quickadd.js';
import { today, GUESSES } from './daily-state.js';
import { years, lookBack, fmtWhen, whenKey, whenHTML, whenIn, whenChanged, setWhen, thisMonth } from './years.js';
import { fuzzyCountries, fuzzyStates, fuzzyLandmarks, fuzzyCities, fuzzyIn, looselyIn } from './typo.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const RANKS = [[0, 'Armchair Explorer', 'Every journey starts with one click.'], [1, 'Day Tripper', 'The passport has its first stamp.'],
  [3, 'Tourist', 'You know where the good snacks are.'], [6, 'Traveler', 'Packing is muscle memory now.'], [12, 'Explorer', 'Off the beaten path.'],
  [25, 'Globetrotter', 'Jet lag is a lifestyle.'], [50, 'Voyager', 'A quarter of the planet!'], [80, 'World Nomad', 'Home is wherever the Wi-Fi is.'],
  [120, 'Legend', 'Airlines know you by name.'], [195, 'Completionist', 'You have been everywhere, man.']];
/** The title for this many countries: the same one in Stats, on the passport and in the welcome line. */
const rankOf = un => [...RANKS].reverse().find(([n]) => un >= n);

export class UI {
  constructor(map) {
    this.map = map;
    this.tab = 'explore';
    this.sel = null;
    this.lmFilter = 'all';
    this.cityLookup = new Map();
    this.friendsUI = new FriendsUI(this);
  }

  start() {
    if (EMBEDDED) document.body.classList.add('embedded');
    this.applyCSSColors();
    this.drawChrome();
    this.wireTop();
    this.wireTabs();
    this.wireControls();
    this.wireSheets();
    this.wireMap();
    this.renderRibbon();
    this.renderLegend();
    this.renderPanel();
    store.addEventListener('change', e => this.onStoreChange(e.detail.keys, e.detail.minor));
    store.addEventListener('settings', e => this.onSettings(e.detail.path));
    cloud.addEventListener('user', () => { this.renderAccountBtn(); if (!$('#account-sheet').hidden) this.renderAccount(); });
    cloud.addEventListener('status', e => {
      this.renderAccountBtn(); if (!$('#account-sheet').hidden) this.renderAccount();
      // a sync problem is never silent: say what went wrong (once per problem)
      const { status, msg } = e.detail;
      if (status === 'synced') this._syncErr = '';
      else if (status === 'error' && msg && cloud.user && msg !== this._syncErr) { this._syncErr = msg; this.toast('☁️ Sync problem: ' + esc(msg), 9000); }
    });
    cloud.addEventListener('ready', () => { if (!$('#account-sheet').hidden) this.renderAccount(); });
    // leaving the page (or locking the phone) mid-sentence keeps the note
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.saveNote?.(); }, true);
    window.addEventListener('pagehide', () => this.saveNote?.());
    this.renderAccountBtn();
    if (store.home) this.map.setMarker('home', [store.home.lon, store.home.lat], 'Home: ' + store.home.label);
  }

  // ───────────────────────── chrome ─────────────────────────
  drawChrome() {
    const plane = renderIcon('plane', '#fff', 4);
    for (const id of ['brand-plane']) { const c = $('#' + id); const ctx = c.getContext('2d'); ctx.imageSmoothingEnabled = false; ctx.clearRect(0, 0, c.width, c.height); ctx.drawImage(plane, 0, 0, c.width, c.height); }
    // pixel starfield
    const s = document.createElement('canvas'); s.width = s.height = 320;
    const x = s.getContext('2d');
    let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 90; i++) { x.fillStyle = ['#ffffff', '#ffe9a8', '#a8d8ff'][i % 3]; const sz = rnd() < 0.15 ? 2 : 1; x.globalAlpha = 0.4 + rnd() * 0.6; x.fillRect(Math.floor(rnd() * 320), Math.floor(rnd() * 320), sz, sz); }
    document.documentElement.style.setProperty('--starfield', `url(${s.toDataURL()})`);
  }

  applyCSSColors() {
    const C = store.settings.colors, r = document.documentElement.style;
    for (const k of ['country', 'state', 'city', 'landmark']) r.setProperty('--c-' + k, C[k]);
    document.documentElement.dataset.theme = store.settings.theme;
    $('meta[name=theme-color]').content = (THEMES[store.settings.theme] || THEMES.midnight).ocean;
    $$('#proj-toggle button').forEach(b => b.classList.toggle('active', b.dataset.proj === store.settings.projection));
    const pb = $('#proj-btn');
    if (pb) { const globe = store.settings.projection !== 'mercator'; pb.innerHTML = globe ? ICON.map : ICON.globe; pb.title = pb.ariaLabel = globe ? 'Switch to flat map' : 'Switch to globe'; }
  }

  toast(html, ms = 2600, { batch } = {}) {
    if (!batch) this._batch = null;                    // any other message ends a run of landmark taps
    const t = $('#toast'); t.innerHTML = html; t.classList.add('show');
    clearTimeout(this._tt);
    const hide = () => {
      if (batch && this._tickPending) return (this._tt = setTimeout(hide, 400));   // taps still landing: keep the run going
      t.classList.remove('show'); if (batch) this._batch = null;
    };
    this._tt = setTimeout(hide, ms);
  }

  // ───────────────────────── wiring ─────────────────────────
  wireTop() {
    $$('#proj-toggle button').forEach(b => b.onclick = () => { store.setSetting('projection', b.dataset.proj); });
    $('#theme-btn').onclick = () => this.openTheme();
    $('#quick-btn').onclick = () => this.openQuick();
    $('#quick-fab').onclick = () => this.openQuick();
    $('#theme-btn-m').onclick = () => this.openTheme();
    $('#proj-btn').onclick = () => store.setSetting('projection', store.settings.projection === 'mercator' ? 'globe' : 'mercator');
    $('#account-btn').onclick = () => this.openAccount();
    this.wireSearch();
  }
  wireTabs() {
    $$('.tabs button').forEach(b => b.onclick = () => this.setTab(b.dataset.tab));
    this.initSheet();
  }
  setTab(tab) {
    this.tab = tab;
    $$('.tabs button').forEach(b => { b.classList.toggle('active', b.dataset.tab === tab); b.setAttribute('aria-selected', b.dataset.tab === tab); });
    $('#panel-body').setAttribute('aria-labelledby', 'tab-' + tab);
    if (this.isPhone() && this.sheetState === 'peek') this.setSheet('half');
    this.renderPanel(true);
  }
  wireControls() {
    const m = this.map.map;
    $('#zoom-in').onclick = () => m.zoomIn();
    $('#zoom-out').onclick = () => m.zoomOut();
    $('#reset-view').onclick = () => this.map.worldView();
    $('#daily-btn').onclick = () => this.openDaily();
    this.refreshDaily();
    document.addEventListener('visibilitychange', () => { if (!document.hidden) this.refreshDaily(); });   // a new day may have started
    window.addEventListener('hashchange', () => { if (/^#m=/.test(location.hash)) this.openMapLink(); });
    $('#locate').onclick = () => this.locate();
    const lmBtn = $('#toggle-lm');
    const syncLm = () => { const on = store.settings.showLandmarks !== false; lmBtn.classList.toggle('off', !on); lmBtn.setAttribute('aria-pressed', on); lmBtn.title = on ? 'Hide wonders' : 'Show wonders'; };
    syncLm();
    lmBtn.onclick = () => {
      store.setSetting('showLandmarks', store.settings.showLandmarks === false);
      syncLm();
      this.toast(store.settings.showLandmarks ? '🏛️ Wonders shown (zoom in a little to see them)' : '🏛️ Wonders hidden');
    };
    const wBtn = $('#toggle-wish');
    const syncW = () => { const on = store.settings.showWishlist !== false; wBtn.classList.toggle('off', !on); wBtn.setAttribute('aria-pressed', on); wBtn.title = on ? 'Hide wishlist' : 'Show wishlist'; };
    syncW();
    wBtn.onclick = () => {
      store.setSetting('showWishlist', store.settings.showWishlist === false);
      syncW();
      const n = store.wishEntries().length;
      this.toast(store.settings.showWishlist ? (n ? `⭐ Wishlist shown (${n} place${n === 1 ? '' : 's'})` : '⭐ Your wishlist is empty, so tap ☆ on any place to add it') : '⭐ Wishlist hidden');
    };
    $('#go-home').onclick = () => {
      const h = store.home;
      if (!h) return this.toast('No home base yet — tap <b>📍</b> to find yourself, then “Set as home”.');
      this.map.flyTo(h.lon, h.lat, 9);
    };
  }
  wireMap() {
    const M = this.map;
    M.addEventListener('select', e => { const d = e.detail; const mode = this.game || this.mapLink; if (mode) return mode.tap(d); this.select(d.type, d.id, { lngLat: d.lngLat, props: d.props }); });
    M.addEventListener('blank', () => { M.closePopup(); });
    M.addEventListener('marker', e => { if (e.detail.kind === 'home') this.homePopup(); else this.locate(true); });
    const tip = $('#hover-tip');
    M.addEventListener('hover', e => {
      const d = e.detail;
      if (!d.point || !d.country) { tip.hidden = true; return; }
      const f = d.feature;
      let name, sub = '';
      if (f?.layer.id === 'landmarks') { name = f.properties.name; sub = store.has('l:' + f.properties.id) ? '★ collected' : f.properties.cat === 'C' ? 'city sight' : CATEGORIES[f.properties.cat]; }
      else if (f) { name = f.properties.n; sub = store.has('ci:' + f.properties.id) ? '✓ been here' : 'city'; }
      else if (d.state) { const s = stateMeta(d.state); name = s?.name; sub = country(d.country)?.name + (store.isVisited('s:' + d.state) ? ' · ✓' : ''); }
      else { name = country(d.country)?.name; sub = store.isVisited('c:' + d.country) ? '✓ visited' : ''; }
      tip.innerHTML = `${esc(name)}<small>${esc(sub)}</small>`;
      const r = M.container.getBoundingClientRect();
      tip.style.left = r.left + d.point.x + 'px'; tip.style.top = r.top + d.point.y + 'px';
      tip.hidden = false;
    });
  }

  // ───────────────────────── phone bottom sheet ─────────────────────────
  isPhone() { return window.innerWidth <= 820; }
  initSheet() {
    const p = $('#panel'), head = $('#panel-head');
    this.sheetState = 'peek';
    const order = ['peek', 'half', 'full'];
    $('#panel-grip').onclick = $('#sheet-peek').onclick = () => this.setSheet(order[(order.indexOf(this.sheetState) + 1) % 3]);
    // drag the header (grip / stats / tabs) to resize, like Apple Maps
    let drag = null;
    head.addEventListener('pointerdown', e => {
      if (!this.isPhone()) return;
      drag = { y: e.clientY, h: p.getBoundingClientRect().height, t: performance.now(), moved: false, id: e.pointerId };
    });
    window.addEventListener('pointermove', e => {
      if (!drag || e.pointerId !== drag.id) return;
      const dy = e.clientY - drag.y;
      if (!drag.moved && Math.abs(dy) < 8) return;
      if (!drag.moved) { drag.moved = true; p.classList.add('dragging'); try { head.setPointerCapture(e.pointerId); } catch {} }
      const max = window.innerHeight - 70, min = 110;
      p.style.height = Math.max(min, Math.min(max, drag.h - dy)) + 'px';
    });
    const end = e => {
      if (!drag || e.pointerId !== drag.id) return;
      const d = drag; drag = null;
      if (!d.moved) return; // a plain tap: let the button handle it
      p.classList.remove('dragging');
      const h = p.getBoundingClientRect().height, v = (h - d.h) / Math.max(1, performance.now() - d.t); // px/ms, + = flicked up
      p.style.height = '';
      const H = { peek: this.sheetHeight('peek'), half: this.sheetHeight('half'), full: this.sheetHeight('full') };
      let target = Object.entries(H).sort((a, b) => Math.abs(a[1] - h) - Math.abs(b[1] - h))[0][0];
      if (v > 0.5) target = order[Math.min(2, order.indexOf(target) + (H[target] < h ? 1 : 0))];
      if (v < -0.5) target = order[Math.max(0, order.indexOf(target) - (H[target] > h ? 1 : 0))];
      this.setSheet(target);
      // swallow the click that follows a drag
      head.addEventListener('click', ev => { ev.stopPropagation(); ev.preventDefault(); }, { capture: true, once: true });
    };
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    window.addEventListener('resize', () => this.setSheet(this.sheetState, true));
    this.setSheet('peek', true);
  }
  sheetHeight(state) {
    const vh = window.innerHeight, safeB = parseFloat(getComputedStyle($('#panel')).paddingBottom) || 0;
    return state === 'full' ? vh - 70 : state === 'half' ? vh * 0.56 : 132 + safeB;
  }
  setSheet(state, instant) {
    const p = $('#panel');
    this.sheetState = state;
    p.classList.toggle('half', state === 'half');
    p.classList.toggle('full', state === 'full');
    document.body.classList.toggle('sheet-full', state === 'full');
    document.body.classList.toggle('sheet-half', state === 'half');
    $('#panel-grip').setAttribute('aria-label', state === 'full' ? 'Collapse panel' : 'Expand panel');
    if (!this.isPhone()) return;
    if (this.game || this.mapLink) return (this.game || this.mapLink).layout();   // their card is in the sheet's place
    const h = Math.round(this.sheetHeight(state === 'full' ? 'half' : state));
    document.documentElement.style.setProperty('--sheet-h', h + 'px');
    this.map.setBottomPad(h + 10);
  }

  // ───────────────────────── store events ─────────────────────────
  onStoreChange(keys, minor) {
    if (minor) return;                                 // a date or note, saved while it is typed: nothing on screen changes
    // the map and ribbon redraw once for a run of quick taps (a map repaint is the slow part on a phone)
    clearTimeout(this._mapT);
    const redraw = () => {
      if (this._tickPending) return (this._mapT = setTimeout(redraw, 250));   // more taps on the way: wait for the run
      this.map.refreshVisited(); this.renderRibbon();
    };
    this._mapT = setTimeout(redraw, this._suppressPanel ? 250 : 0);
    if (this._suppressPanel) { this._suppressPanel = false; this.updateExploreCounts(); if (this.sel && this.map.popup?.isOpen()) this.refreshPopup(); return; }
    this.renderPanel();
    if (this.sel && this.map.popup?.isOpen()) this.refreshPopup();
    if (keys.includes('home') || keys.includes('*')) {
      const h = store.home;
      this.map.setMarker('home', h ? [h.lon, h.lat] : null, h ? 'Home: ' + h.label : '');
    }
  }
  onSettings(path) {
    this.applyCSSColors();
    if (path === 'theme') this.map.applyTheme();
    if (path === 'projection') this.map.applyProjection();
    if (path === 'showLandmarks') this.map.applyLandmarkVisibility();
    if (path === 'showWishlist') this.map.refreshVisited();
    if (path.startsWith('colors')) { this.map.refreshColors(); this.renderLegend(); this.renderRibbon(); }
    if (!$('#theme-sheet').hidden) this.renderThemeSheet();
  }

  // ───────────────────────── selection ─────────────────────────
  async select(type, id, { lngLat, fly, props, noPopup } = {}) {
    this.sel = { type, id };
    this.map.setSelection(this.sel);
    let info;
    try { info = await this.describe(type, id, props); } catch (e) { console.warn(e); return; }
    if (!info) return;
    this.sel.info = info;
    const at = lngLat || info.lngLat;
    const phone = this.isPhone();
    // the sheet first, then the flight: a full sheet would hide the place, and moving it later would cut the flight short
    if (phone) { this.map.closePopup(); if (fly || this.sheetState !== 'full') this.setSheet('half'); }
    if (fly) this.flyToSel();
    if (phone) { if (this.tab !== 'explore') return this.setTab('explore'); }
    else if (!noPopup && at) this.map.showPopup(at, this.popupHTML(), el => this.wirePopup(el));
    if (this.tab !== 'explore' && fly) this.setTab('explore');
    else if (this.tab === 'explore') this.renderPanel(true);
  }
  /** Leave the selected place: back to the whole world and the start page of the panel. */
  deselect() {
    this.sel = null; this.map.setSelection(null); this.map.closePopup();
    this.map.worldView();
    this.renderPanel(true);
  }
  flyToSel() {
    const { type, info } = this.sel;
    if (type === 'country') this.map.fitBBox(info.meta.bbox, { label: info.meta.label });
    else if (type === 'state') this.map.fitBBox(info.meta.bbox, { maxZoom: 7.5, label: info.meta.label });
    else this.map.flyTo(info.lngLat[0], info.lngLat[1], type === 'landmark' ? 9 : 9.5);
  }
  refreshPopup() {
    const el = this.map.popup?.getElement(); if (!el) return;
    this.map.popup.setHTML(this.popupHTML());
    this.wirePopup(this.map.popup.getElement());
  }

  /** Normalise any place into {key, name, sub, lngLat, toggleData, parents, ...}. */
  async describe(type, id, props) {
    if (type === 'country') {
      const c = country(id); if (!c) return null;
      return { key: 'c:' + id, cid: id, name: c.name, sub: [c.sub || c.cont, c.sov !== c.name && c.type !== 'Sovereign country' ? `${c.type} · ${c.sov}` : ''].filter(Boolean).join(' · '),
        meta: c, lngLat: c.label, data: {}, parents: [] };
    }
    if (type === 'state') {
      const s = stateMeta(id); if (!s) return null;
      if (!s.bbox) await loadDetail().catch(() => {});
      return { key: 's:' + id, cid: s.cid, name: s.name, sub: `${s.type || 'Region'} · ${country(s.cid)?.name}`, meta: s, lngLat: s.label,
        data: { c: s.cid }, parents: [['c:' + s.cid, {}]] };
    }
    if (type === 'landmark') {
      let l = lmById(id);
      if (!l) { await loadSights().catch(() => {}); l = lmById(id); }
      if (!l) return null;
      // a landmark in a city logs that city too (and its state and country), like a city logs its state and country
      const city = l.gid ? await this.getCity(l.gid, l.cc).catch(() => null) : null;
      let sid = city?.sid || l.sid;
      if (!sid) { await loadStates().catch(() => {}); sid = stateAt(l.lon, l.lat, l.cc); }
      return { key: 'l:' + id, cid: l.cc, sid, city, name: l.name, sub: [catName(l), city?.n, country(l.cc)?.name].filter(Boolean).join(' · '), lm: l, lngLat: [l.lon, l.lat],
        data: { c: l.cc, s: sid || '', ci: city?.id || 0, ...(l.sight ? { n: l.name } : {}) },
        parents: [city ? ['ci:' + city.id, cityData(city)] : null, sid ? ['s:' + sid, { c: l.cc }] : null, ['c:' + l.cc, {}]].filter(Boolean) };
    }
    if (type === 'city') {
      const c = await this.getCity(+id, props?.cid);
      if (!c) return null;
      const sname = c.sid ? stateMeta(c.sid)?.name : '';
      return { key: 'ci:' + c.id, cid: c.cid, sid: c.sid, name: c.n, city: c,
        sub: [sname, country(c.cid)?.name].filter(Boolean).join(', '), lngLat: [c.lon, c.lat],
        data: cityData(c),
        parents: [c.sid ? ['s:' + c.sid, { c: c.cid }] : null, ['c:' + c.cid, {}]].filter(Boolean) };
    }
  }
  async getCity(gid, cidHint) {
    const stored = store.get('ci:' + gid);
    const cid = cidHint || stored?.c;
    if (cid) {
      const map = await this.countryCityMap(cid).catch(() => null);   // offline, and this country was never opened
      if (map?.has(gid)) return map.get(gid);
    }
    if (stored) return { id: gid, n: stored.n, cid: stored.c, sid: stored.s, lat: stored.lat, lon: stored.lon, p: stored.p };
    const idx = await loadCityIndex();
    const row = idx.find(r => r[0] === gid);
    if (!row) return null;
    const map = await this.countryCityMap(row[2]).catch(() => null);
    if (map?.has(gid)) return map.get(gid);
    const [, n, c, lat, lon, p, region] = row;
    return { id: gid, n, cid: c, lat, lon, p, sid: (region && Object.keys(DATA.meta.states).find(s => stateMeta(s).cid === c && stateMeta(s).name === region)) || '' };
  }
  async countryCityMap(cid) {
    return keepLast(this.cityLookup, cid, 4, async () => {
      try {
        const d = await loadCountryCities(cid), map = new Map();
        for (const [gid, n, lat, lon, p, si, flag] of d.cities) map.set(gid, { id: gid, n, lat, lon, p, cid, sid: si >= 0 ? d.states[si][0] : '', cap: flag === 2 });
        return map;
      } catch (e) { this.cityLookup.delete(cid); throw e; }
    });
  }

  toggle(info) {
    this.saveNote?.();
    if (store.isImpliedOnly(info.key)) {
      const what = info.key.startsWith('c:') ? 'cities, states or wonders' : 'cities';
      this.toast(`${esc(info.name)} is lit up because you've logged ${what} in it. Remove those to clear it.`, 4200);
      return true;
    }
    const isLm = info.key.startsWith('l:');
    if (isLm && store.has(info.key)) { this.untickLandmark(info); return false; }
    const on = store.toggle(info.key, info.data, info.parents, { auto: isLm });
    const also = on && isLm && store.lastAdded.length ? ` · also logged ${listNames(store.lastAdded.map(k => this.keyName(k)))}` : '';
    if (on && store.isWished(info.key)) { this.toast(`⭐ Wishlist ✓, you made it to <b>${esc(info.name)}</b>!${also}`, 3500); this.celebrate(); }
    else if (!on && store.isVisited(info.key)) this.toast(`${esc(info.name)} stays lit up because you've logged places inside it.`, 4200);
    else if (on) {
      const what = isLm ? '★ Collected' : info.key.startsWith('c:') ? 'Stamped' : 'Logged';
      this.toast(`<b>${what}</b> ${esc(info.name)}${also}`, also ? 3600 : 2600);
      if (info.key.startsWith('c:')) this.celebrate();
    }
    // a newly stamped country: ask which cities (once per country; it can be reopened from the country panel)
    if (on && info.key.startsWith('c:') && !store.get(info.key)?.g) setTimeout(() => this.openTrip(info.cid, { auto: true }), 450);
    return on;
  }
  untickLandmark(info) {
    const { removed, kept } = store.removeLandmark(info.key);
    const keptCity = kept.find(k => k.startsWith('ci:'));
    let msg = `Un-ticked <b>${esc(info.name)}</b>`;
    if (removed.length) msg += `, and removed ${listNames(removed.map(k => this.keyName(k)))} (logged only because of it)`;
    if (keptCity) msg += `. ${esc(this.keyName(keptCity))} stays in your logbook`;
    this.toast(msg, removed.length || keptCity ? 4200 : 2600);
  }
  // ───────────────────────── quick ticking: every list of landmarks ─────────────────────────
  // One tap on a landmark (Wonders grid, city sights, the city and country checklists, the cities & sights dialog)
  // ticks it right there, lit up like the map does, and logs its city and country as before. A second tap un-ticks
  // it. Nothing navigates: the pin button on each one is the only way to the map. Taps run in order, one after the
  // other, and a run of taps shares one toast with an undo.
  wireLmToggles(root, after, opts) {
    for (const el of $$('[data-lmt]', root)) {
      el.onclick = ev => { if (!ev.target.closest('[data-loc]')) this.tapLm(el.dataset.key, after, opts); };
      if (el.tagName !== 'BUTTON') el.onkeydown = ev => { if ((ev.key === ' ' || ev.key === 'Enter') && (ev.target === el || ev.target.getAttribute('role') === 'checkbox')) { ev.preventDefault(); this.tapLm(el.dataset.key, after, opts); } };
    }
    for (const b of $$('[data-loc]', root)) b.onclick = ev => { ev.stopPropagation(); this.select('landmark', b.dataset.loc, { fly: true }); };
  }
  tapLm(key, after, opts) {
    const el = $(`[data-lmt][data-key="${key}"]`);
    this.markLm(key, !(el ? el.classList.contains('on') : store.has(key)), true);   // light up straight away
    this._tickPending = (this._tickPending || 0) + 1;
    (this._touched ||= new Set()).add(key);
    this.quickTick(key, opts).catch(e => { console.warn(e); return store.has(key); }).then(on => {
      if (--this._tickPending === 0) { for (const k of this._touched) this.markLm(k, store.has(k)); this._touched.clear(); }
      after?.(key, on);
    });
  }
  /** Show a landmark as ticked or not wherever it is listed on screen. */
  markLm(key, on, animate) {
    for (const el of $$(`[data-lmt][data-key="${key}"]`)) {
      el.classList.toggle('on', on);
      const box = el.getAttribute('role') === 'checkbox' ? el : $('[role=checkbox]', el);
      if (box) box.setAttribute('aria-checked', on); else el.setAttribute('aria-pressed', on);
      if (animate) { el.classList.remove('just', 'unjust'); void el.offsetWidth; el.classList.add(on ? 'just' : 'unjust'); }
    }
  }
  /** Tick or un-tick one landmark (un-ticking follows removeLandmark's rules). Resolves to whether it is ticked. */
  quickTick(key, { quiet } = {}) {
    // look up its city now, in parallel with the taps before it (a country's city list may still be downloading);
    // only the logging itself waits its turn
    const looked = this.describe('landmark', key.slice(2)).catch(() => null);
    const run = async () => {
      const info = await looked;
      if (!info) return store.has(key);
      if (!quiet) this.batchNote(info.key, [...info.parents.map(p => p[0]), ...placeKeys(store.landmarkPlace(info.key.slice(2)))]);
      this._suppressPanel = true;                     // the list updates itself; no full redraw per tap
      if (store.has(info.key)) store.removeLandmark(info.key);
      else store.toggle(info.key, info.data, info.parents, { auto: true });
      this._suppressPanel = false;
      if (!quiet) this.showBatch();
      return store.has(info.key);
    };
    return (this._tickQ = (this._tickQ || Promise.resolve()).then(run, run));
  }
  /** Remember how a landmark and its places were before the first tap of this run, for the toast and the undo. */
  batchNote(key, others) {
    const b = this._batch || (this._batch = { prev: new Map(), lms: [] });
    for (const k of [key, ...others]) if (!b.prev.has(k)) b.prev.set(k, store.has(k) ? { ...store.get(k) } : null);
    if (!b.lms.includes(key)) b.lms.push(key);
  }
  /** One toast for a run of taps: "★ 3 sights logged · also Paris and France  [Undo]". */
  showBatch() {
    const b = this._batch; if (!b) return;
    const was = k => !!b.prev.get(k), now = k => store.has(k);
    const added = b.lms.filter(k => !was(k) && now(k)), gone = b.lms.filter(k => was(k) && !now(k));
    const others = [...b.prev.keys()].filter(k => !k.startsWith('l:'));
    const alsoAdded = others.filter(k => !was(k) && now(k)), alsoGone = others.filter(k => was(k) && !now(k));
    if (!added.length && !gone.length) { this._batch = null; $('#toast').classList.remove('show'); return; }
    const nm = k => `<b>${esc(this.keyName(k))}</b>`;
    const noun = ks => ks.every(k => isWonder(k.slice(2))) ? 'wonders' : ks.every(k => !isWonder(k.slice(2))) ? 'sights' : 'landmarks';
    const parts = [];
    if (added.length) parts.push(added.length === 1 ? `${isWonder(added[0].slice(2)) ? '★ Collected' : '✓ Logged'} ${nm(added[0])}` : `<b>★ ${added.length} ${noun(added)} logged</b>`);
    if (gone.length) parts.push(gone.length === 1 ? `Un-ticked ${nm(gone[0])}` : `${gone.length} ${noun(gone)} un-ticked`);
    let msg = parts.join(' · ');
    if (added.some(k => store.isWished(k))) { msg = '⭐ Wishlist ✓ ' + msg; if (!b.party) { b.party = true; this.celebrate(); } }
    if (alsoAdded.length) {
      // cities and countries first; a long run names three and counts the rest
      const ord = k => k.startsWith('ci:') ? 0 : k.startsWith('c:') ? 1 : 2;
      const names = [...new Set([...alsoAdded].sort((a, b) => ord(a) - ord(b)).map(k => this.keyName(k)))];
      msg += ` · also ${names.length > 4 ? names.slice(0, 3).map(n => `<b>${esc(n)}</b>`).join(', ') + ` +${names.length - 3} more` : listNames(names)}`;
    }
    if (alsoGone.length) msg += ` · removed ${listNames(alsoGone.map(k => this.keyName(k)))} (logged only because of ${gone.length === 1 ? 'it' : 'them'})`;
    if (gone.length === 1 && !added.length) {
      const ci = placeKeys(store.landmarkPlace(gone[0].slice(2))).find(k => k.startsWith('ci:'));
      if (ci && now(ci)) msg += `. ${esc(this.keyName(ci))} stays in your logbook`;
    }
    this.toast(msg + ' <button class="t-undo" data-undo>Undo</button>', alsoAdded.length || alsoGone.length ? 4800 : 3800, { batch: true });
    $('#toast [data-undo]').onclick = () => this.undoBatch();
  }
  /** Put back every landmark and place the last run of taps changed. */
  undoBatch() {
    const b = this._batch; if (!b) return;
    this._batch = null;
    this._tickQ = (this._tickQ || Promise.resolve()).then(() => {
      store.restore(b.prev);                           // a normal change: the open panel redraws itself
      for (const k of b.lms) this.markLm(k, store.has(k));
      this.toast('↩ Undone');
    });
  }
  /** Display name of any logbook key. */
  keyName(k) {
    const i = k.indexOf(':'), t = k.slice(0, i), id = k.slice(i + 1), v = store.get(k) || {};
    return (t === 'c' ? country(id)?.name : t === 's' ? stateMeta(id)?.name : t === 'ci' ? v.n : lmById(id)?.name || v.n) || id;
  }
  /** Things that are only fetched when someone wants them. */
  async lazy(load, what) { try { return await load(); } catch (e) { console.warn(e); this.toast(`Couldn’t open ${what}. Check your connection and try again.`, 4000); } }
  openDaily(opts) { return this.lazy(async () => (await import('./daily.js')).openDaily(this, opts), 'the daily wonder'); }
  openShare(year) { return this.lazy(async () => (await import('./share.js')).openShare(this, year), 'the share page'); }
  openDates() { return this.lazy(async () => (await import('./dates.js')).openDates(this), 'the list'); }
  openTick() { return this.lazy(async () => (await import('./tick.js')).openTick(this), 'the list'); }
  openMapLink() { return this.lazy(async () => (await import('./maplink.js')).openMapLink(this), 'that map'); }
  /** Call fn when Back is pressed on Android (or Escape). Returns how to stop listening, or null where the browser can't say. */
  onBack(fn) { try { const w = new CloseWatcher(); w.onclose = fn; return () => w.destroy(); } catch { return null; } }
  leaveCompare() { this.mapLink?.close(); if (this.map.compare) this.friendsUI.exitCompare(); }
  /** The chip on the map: today's puzzle, with a dot until it is played. */
  refreshDaily() {
    const s = today(), b = $('#daily-btn');
    b.classList.toggle('new', !s.done);
    b.setAttribute('aria-label', s.done ? `Daily wonder, done today. ${s.streak} day streak` : 'Play the daily wonder');
    $('#daily-streak').textContent = s.streak ? `${s.streak}` : '';
  }
  toggleWish(info) {
    const on = store.toggleWish(info.key, info.data);
    this.toast(on ? `☆ <b>${esc(info.name)}</b> added to your wishlist` : `Removed ${esc(info.name)} from your wishlist`);
    if (on && store.settings.showWishlist === false) { store.setSetting('showWishlist', true); $('#toggle-wish').classList.remove('off'); }
    return on;
  }
  celebrate() {
    // tiny pixel confetti burst
    const n = 18, root = document.body;
    for (let i = 0; i < n; i++) {
      const p = document.createElement('i');
      const C = store.settings.colors;
      p.style.cssText = `position:fixed;z-index:50;width:6px;height:6px;left:50%;top:45%;background:${[C.country, C.state, C.city, C.landmark][i % 4]};pointer-events:none;transition:transform .9s steps(9),opacity .9s steps(9)`;
      root.appendChild(p);
      requestAnimationFrame(() => { const a = (i / n) * Math.PI * 2; p.style.transform = `translate(${Math.cos(a) * (90 + Math.random() * 90)}px,${Math.sin(a) * (90 + Math.random() * 90)}px)`; p.style.opacity = 0; });
      setTimeout(() => p.remove(), 1000);
    }
  }

  // ───────────────────────── popup ─────────────────────────
  popupHTML() {
    const { type, info } = this.sel;
    const on = store.isVisited(info.key);
    const icon = type === 'landmark' ? `<canvas data-sprite="${info.lm.sprite}"></canvas>` : flagHTML(info.cid);
    const extra = type === 'city' && info.city.p ? ` · pop. ${fmtPop(info.city.p)}` : '';
    const verb = type === 'landmark' ? (on ? '<span class="gl" aria-hidden="true">★</span>COLLECTED' : '<span class="gl" aria-hidden="true">☆</span>I’VE BEEN HERE') : (on ? '<span class="gl" aria-hidden="true">✓</span>BEEN HERE' : 'I’VE BEEN HERE');
    return `<div class="pop-h">${icon}<div><b>${esc(info.name)}</b><small>${esc(info.sub)}${extra}</small></div></div>
      <div class="pop-btns"><button class="pix-btn ${on ? 'primary' : ''}" data-act="toggle">${verb}</button>${!on || store.isWished(info.key) ? `<button class="pix-btn ghost star ${store.isWished(info.key) ? 'on' : ''}" data-act="wish" title="${store.isWished(info.key) ? 'Remove from wishlist' : 'Add to wishlist'}" aria-label="Wishlist" aria-pressed="${store.isWished(info.key)}"><span class="gl">${store.isWished(info.key) ? '★' : '☆'}</span></button>` : ''}<button class="pix-btn ghost" data-act="explore">EXPLORE ›</button></div>`;
  }
  wirePopup(el) {
    paintSprites(el);
    $('[data-act=toggle]', el).onclick = () => this.toggle(this.sel.info);
    const w = $('[data-act=wish]', el); if (w) w.onclick = () => this.toggleWish(this.sel.info);
    $('[data-act=explore]', el).onclick = () => { this.map.closePopup(); this.flyToSel(); this.setTab('explore'); };
  }
  // Escape closes the map popup when it was pressed in the popup, on the map, or with nothing in
  // particular focused (not while typing in search or using the side panel, whose own Escape handling
  // stays as it was). `from` is the key's target: the search box blurs itself on Escape before this
  // runs, so the focused element afterwards can't tell us where Escape was pressed. Focus that was
  // inside the popup goes to the map, so it isn't lost with the popup.
  escapePopup(from) {
    const pop = this.map.popup; if (!pop?.isOpen()) return;
    const canvas = this.map.map.getCanvas();
    const inPop = pop.getElement()?.contains(from);
    if (!(inPop || from === canvas || from === document.body || from === document.documentElement || !from)) return;
    this.map.closePopup();
    if (inPop) canvas.focus({ preventScroll: true });
  }

  // ───────────────────────── panel ─────────────────────────
  renderPanel(resetScroll) {
    const body = $('#panel-body');
    const scroll = resetScroll ? 0 : body.scrollTop;
    const typing = this.noteFocus();
    this.saveNote?.();                                 // what has been typed so far, before the box is drawn again
    if (this.tab === 'friends') this.friendsUI.render(body);
    else ({ explore: this.renderExplore, logbook: this.renderLogbook, passport: this.renderPassport, landmarks: this.renderLandmarks, stats: this.renderStats })[this.tab].call(this, body);
    paintSprites(body);
    if (typing?.key === this.sel?.info?.key) typing?.restore();
    body.scrollTop = scroll;
  }
  /** If a date or note is being typed, how to put the cursor back after the panel is redrawn (a sync can arrive mid-word). */
  noteFocus() {
    const el = document.activeElement, date = el?.closest('#f-date'); if (!date && el?.id !== 'f-note') return null;
    const again = date ? `#f-date .${el.className}` : '#f-note', a = date ? null : el.selectionStart, b = date ? null : el.selectionEnd;
    return { key: (date || el).dataset.key, restore: () => { const n = $(again); if (!n) return; n.focus({ preventScroll: true }); if (a != null) n.setSelectionRange(a, b); } };
  }
  /** Dates and notes save as they are typed. Waiting for the box to lose focus lost them whenever the page was closed first. */
  wireNote(key) {
    const date = $('#f-date'), note = $('#f-note'), dirty = {};
    date.dataset.key = note.dataset.key = key;
    let t;
    this.saveNote = () => {
      clearTimeout(t);
      const todo = { ...dirty };
      delete dirty.d; delete dirty.note;
      if (Object.keys(todo).length && store.isVisited(key)) store.annotate(key, todo);
    };
    const later = () => { clearTimeout(t); t = setTimeout(this.saveNote, 500); };
    note.oninput = () => { dirty.note = note.value; later(); };
    note.onchange = this.saveNote;
    date.onchange = e => { dirty.d = whenChanged(e); this.saveNote(); };
  }

  // ---- explore ----
  renderExplore(body) {
    this.saveNote = null;
    if (!this.sel?.info) return this.renderWelcome(body);
    const { type, info } = this.sel;
    const on = store.isVisited(info.key);
    const C = store.settings.colors;
    const col = { country: C.country, state: C.state, city: C.city, landmark: C.landmark }[type];
    const crumbs = [`<button data-go="world">World</button>`];
    if (type !== 'country') crumbs.push(`<button data-go="country:${info.cid}">${esc(country(info.cid)?.name)}</button>`);
    if ((type === 'city' || type === 'landmark') && info.sid) crumbs.push(`<button data-go="state:${info.sid}">${esc(stateMeta(info.sid)?.name)}</button>`);
    if (type === 'landmark' && info.city) crumbs.push(`<button data-go="city:${info.city.id}:${info.cid}">${esc(info.city.n)}</button>`);
    const head = type === 'landmark'
      ? `<div class="p-title"><canvas data-sprite="${info.lm.sprite}" data-scale="6"></canvas><h2>${esc(info.name)}</h2></div>`
      : `<div class="p-title">${flagHTML(info.cid)}<h2>${esc(info.name)}</h2></div>`;
    const item = store.get(info.key) || {};
    body.innerHTML = `${head}
      <div class="crumbs">${crumbs.join('<i>›</i>')}<span>${esc(type === 'landmark' ? catName(info.lm) : type === 'state' ? (info.meta.type || 'Region') : type === 'country' ? info.sub : 'City')}</span></div>
      ${type === 'landmark' ? `<p class="blurb">${esc(info.lm.blurb)}</p>` : ''}
      <div class="kv" id="kv"></div>
      <button class="pix-btn been ${on ? 'on' : ''}" style="--btn-on:${col}" id="been-btn"><span class="box">${on ? '✓' : ''}</span>${on ? (type === 'landmark' ? 'COLLECTED' : 'BEEN HERE') : 'I’VE BEEN HERE'}</button>
      ${on ? `<div class="field"><span>When (optional)</span>${whenHTML(item.d, 'When were you there?', 'id="f-date"')}</div>
             <label class="field"><span>Notes</span><textarea id="f-note" placeholder="Best meal, who you went with, what you'd do again…">${esc(item.note || '')}</textarea></label>` : ''}
      <div id="explore-extra"></div>`;
    $$('[data-go]', body).forEach(a => a.onclick = () => { const [t, i, c] = a.dataset.go.split(':'); if (t === 'world') this.deselect(); else this.select(t, i, { fly: true, props: { cid: c } }); });
    $('#been-btn').onclick = () => this.toggle(info);
    if (!on || store.isWished(info.key)) {
      const wb = document.createElement('button');
      wb.className = 'pix-btn wish-btn' + (store.isWished(info.key) ? ' on' : '');
      wb.innerHTML = store.isWished(info.key) ? '<span class="gl" aria-hidden="true">★</span>ON YOUR WISHLIST' : '<span class="gl" aria-hidden="true">☆</span>ADD TO WISHLIST';
      wb.onclick = () => this.toggleWish(info);
      $('#been-btn').after(wb);
    }
    if (on) this.wireNote(info.key);
    this.updateExploreCounts();
    const extra = $('#explore-extra');
    if (type === 'country') this.renderCountryExtra(extra, info);
    else if (type === 'state') this.renderStateExtra(extra, info);
    else if (type === 'city') this.renderCityExtra(extra, info);
    else if (type === 'landmark') this.renderNearby(extra, info.lngLat, 150, info.lm.id);
  }

  updateExploreCounts() {
    const kv = $('#kv'); if (!kv || !this.sel?.info) return;
    const { type, info } = this.sel;
    const visitedCities = store.cities();
    if (type === 'country') {
      const m = info.meta;
      const st = store.visitedStates().filter(s => stateMeta(s)?.cid === info.cid).length;
      const ci = visitedCities.filter(([, c]) => c.c === info.cid).length;
      const lms = LANDMARKS.filter(l => l.cc === info.cid), sights = countryLandmarks(info.cid).filter(l => l.sight);
      kv.innerHTML = `<span><b>${st}</b>/${m.nstates} regions</span><span><b>${ci}</b> ${ci === 1 ? 'city' : 'cities'}</span>${lms.length ? `<span><b>${lms.filter(l => store.has('l:' + l.id)).length}</b>/${lms.length} wonders</span>` : ''}${sights.length ? `<span><b>${sights.filter(l => store.has('l:' + l.id)).length}</b>/${sights.length} city sights</span>` : ''}<span>${esc(m.cont)}</span>${m.pop ? `<span>pop. ${fmtPop(m.pop)}</span>` : ''}`;
    } else if (type === 'state') {
      const ci = visitedCities.filter(([, c]) => c.s === this.sel.id).length;
      kv.innerHTML = `<span><b>${ci}</b> ${ci === 1 ? 'city' : 'cities'} logged</span>${info.meta.iso ? `<span>${esc(info.meta.iso)}</span>` : ''}`;
    } else if (type === 'city') {
      const c = info.city;
      kv.innerHTML = `${c.p ? `<span>pop. <b>${fmtPop(c.p)}</b></span>` : ''}${c.cap ? '<span>★ capital</span>' : ''}<span>${c.lat.toFixed(2)}°, ${c.lon.toFixed(2)}°</span>${store.home ? `<span>${Math.round(haversine(store.home.lat, store.home.lon, c.lat, c.lon)).toLocaleString()} km from home</span>` : ''}`;
    } else {
      kv.innerHTML = `<span>${info.lm.sight ? 'City sight' : `No. ${String(LANDMARKS.indexOf(info.lm) + 1).padStart(3, '0')}`}</span><span>${info.lm.lat.toFixed(3)}°, ${info.lm.lon.toFixed(3)}°</span>`;
    }
    // reflect toggle state in the big button too
    const btn = $('#been-btn');
    if (btn) { const on = store.isVisited(info.key); btn.classList.toggle('on', on); }
  }

  async renderCountryExtra(el, info) {
    const cid = info.cid;
    const lms = LANDMARKS.filter(l => l.cc === cid);
    el.innerHTML = `<button class="pix-btn small trip-open" id="trip-open"><span class="gl" aria-hidden="true">＋</span>Add cities and sights</button>
      ${lms.length ? `<div class="p-sec"><h3>WONDERS HERE <span>${lms.length}</span></h3><div class="lm-chips">${lms.map(l => lmChip(l)).join('')}</div></div>` : ''}
      <div id="sights-by-city"></div>
      <div class="p-sec"><h3>REGIONS <span>${info.meta.nstates}</span></h3><input class="filter-input" id="st-filter" placeholder="Filter regions…" aria-label="Filter regions"><div class="ck-list" id="st-list" style="margin-top:8px"></div></div>
      <div class="p-sec"><h3>CITIES & TOWNS <span>${info.meta.ncities.toLocaleString()}</span></h3><input class="filter-input" id="ci-filter" placeholder="Find a city or town…" aria-label="Find a city or town"><div class="ck-list" id="ci-list" style="margin-top:8px"><div class="muted">Loading cities…</div></div></div>`;
    paintSprites(el);
    this.wireLmToggles(el, () => { this.updateExploreCounts(); this._sbcCounts?.(); });
    $('#trip-open').onclick = () => this.openTrip(cid);
    const states = Object.entries(DATA.meta.states).filter(([, s]) => s.cid === cid).sort((a, b) => a[1].name.localeCompare(b[1].name));
    const C = store.settings.colors;
    const drawStates = () => {
      const q = fold($('#st-filter')?.value).trim();
      let shownStates = states.filter(([, s]) => !q || fold(s.name).includes(q));
      if (q.length >= 3 && !shownStates.length) shownStates = fuzzyIn(states, ([, s]) => s.name, q); // forgive typos
      $('#st-list').innerHTML = shownStates.map(([sid, s]) =>
        ckRow('s:' + sid, s.name, s.type, `--ck:${C.state}`, `state:${sid}`)).join('') || '<div class="muted">No regions</div>';
      this.wireCk($('#st-list'), key => this.describe('state', key.slice(2)));
    };
    drawStates();
    $('#st-filter').oninput = drawStates;
    const map = await this.countryCityMap(cid).catch(() => new Map());
    if (this.sel?.id !== cid || !el.isConnected) return;   // another place or tab was opened while the cities loaded
    this.renderSightsByCity($('#sights-by-city'), cid, map);
    const all = [...map.values()];
    const drawCities = () => {
      const q = fold($('#ci-filter')?.value).trim();
      let list = q ? all.filter(c => fold(c.n).includes(q)).sort((a, b) => (fold(a.n).startsWith(q) ? 0 : 1) - (fold(b.n).startsWith(q) ? 0 : 1) || b.p - a.p) : all;
      if (q.length >= 3 && list.length < 3) list = withTypos(list, all, q);
      const vis = all.filter(c => store.has('ci:' + c.id));
      if (!q) list = [...vis, ...list.filter(c => !store.has('ci:' + c.id))];
      const shown = list.slice(0, this._ciLimit || 60);
      $('#ci-list').innerHTML = shown.map(c => ckRow('ci:' + c.id, c.n, [c.sid ? stateMeta(c.sid)?.name : '', fmtPop(c.p)].filter(Boolean).join(' · '), `--ck:${C.city}`, `city:${c.id}:${cid}`, c.cap))
        .join('') + (list.length > shown.length ? `<button class="pix-btn small ghost more-btn" id="ci-more">Show more (${(list.length - shown.length).toLocaleString()} left)</button>` : '') || '<div class="muted">No matches</div>';
      this.wireCk($('#ci-list'), key => this.describe('city', key.slice(3), { cid }));
      const more = $('#ci-more'); if (more) more.onclick = () => { this._ciLimit = (this._ciLimit || 60) + 150; drawCities(); };
    };
    this._ciLimit = 60;
    drawCities();
    $('#ci-filter').oninput = debounce(() => { this._ciLimit = 60; drawCities(); }, 90);
  }

  async renderStateExtra(el, info) {
    const sid = this.sel.id, cid = info.cid, C = store.settings.colors;
    const lms = LANDMARKS.filter(l => l.cc === cid && l.sid === sid);
    el.innerHTML = `${lms.length ? `<div class="p-sec"><h3>WONDERS HERE</h3><div class="lm-chips">${lms.map(l => lmChip(l)).join('')}</div></div>` : ''}
      <div class="p-sec"><h3>CITIES & TOWNS <span id="st-count"></span></h3><input class="filter-input" id="ci-filter" placeholder="Find a city or town…" aria-label="Find a city or town"><div class="ck-list" id="ci-list" style="margin-top:8px"><div class="muted">Loading…</div></div></div>`;
    paintSprites(el); this.wireLmToggles(el);
    const map = await this.countryCityMap(cid).catch(() => new Map());
    if (this.sel?.id !== sid || !el.isConnected) return;
    const all = [...map.values()].filter(c => c.sid === sid);
    $('#st-count').textContent = all.length.toLocaleString();
    let limit = 80;
    const draw = () => {
      const q = fold($('#ci-filter').value).trim();
      if (!$('#ci-list')) return;
      let list = q ? withTypos(all.filter(c => fold(c.n).includes(q)), all, q) : [...all.filter(c => store.has('ci:' + c.id)), ...all.filter(c => !store.has('ci:' + c.id))];
      const shown = list.slice(0, limit);
      $('#ci-list').innerHTML = shown.map(c => ckRow('ci:' + c.id, c.n, fmtPop(c.p), `--ck:${C.city}`, `city:${c.id}:${cid}`, c.cap)).join('')
        + (list.length > shown.length ? `<button class="pix-btn small ghost more-btn" id="ci-more">Show more (${(list.length - shown.length).toLocaleString()} left)</button>` : '') || '<div class="muted">No cities in our database for this region.</div>';
      this.wireCk($('#ci-list'), key => this.describe('city', key.slice(3), { cid }));
      const more = $('#ci-more'); if (more) more.onclick = () => { limit += 200; draw(); };
    };
    draw();
    $('#ci-filter').oninput = debounce(() => { limit = 80; draw(); }, 90);
  }
  /** A city's own landmarks as a checklist (ticking one logs it, and the city, state and country). */
  renderCityExtra(el, info) {
    const gid = info.city.id;
    const draw = () => {
      if (this.sel?.info !== info) return;
      const lms = cityLandmarks(gid);
      const got = () => lms.filter(l => store.has('l:' + l.id)).length;
      el.innerHTML = (lms.length ? `<div class="p-sec"><h3>SIGHTS IN ${esc(info.name.toUpperCase())} <span id="city-lm-count">${got()}/${lms.length}</span></h3>
        <p class="muted small-note">Tick the ones you've been to.</p><div class="ck-list lm-list" id="city-lm-list">${lms.map(l => lmRow(l)).join('')}</div></div>`
        : sightsLoaded() ? '' : '<div class="p-sec"><div class="muted">Loading sights…</div></div>') + '<div id="city-near"></div>';
      paintSprites(el);
      const list = $('#city-lm-list', el);
      const wasOn = () => store.isVisited(info.key);
      let before = wasOn();
      if (list) this.wireLmToggles(list, key => {
        // ticking a sight can log the city itself: then redraw so the button, date and notes show it
        // (keeping keyboard focus on the row that was ticked)
        if (wasOn() !== before) {
          before = wasOn();
          const focused = list.contains(document.activeElement);
          this.renderPanel();
          if (focused) $(`#city-lm-list [data-key="${key}"] [role=checkbox]`)?.focus({ preventScroll: true });
          return this.markLm(key, store.has(key), true);
        }
        const c = $('#city-lm-count'); if (c) c.textContent = `${got()}/${lms.length}`; this.updateExploreCounts();
      });
      this.renderNearby($('#city-near', el), info.lngLat, 80, null, new Set(lms.map(l => l.id)));
    };
    draw();
    if (!sightsLoaded()) loadSights().then(draw).catch(() => {});
  }
  /** Every landmark in a country, grouped by city, as one checklist. */
  renderSightsByCity(el, cid, cityMap) {
    if (!el) return;
    const draw = () => {
      if (this.sel?.id !== cid || !el.isConnected) return;
      const all = countryLandmarks(cid);
      if (!all.length) { el.innerHTML = ''; return; }
      const groups = new Map();
      for (const l of all) { const k = l.gid && cityMap.has(l.gid) ? l.gid : 0; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(l); }
      const order = [...groups.keys()].filter(k => k).sort((a, b) => (store.has('ci:' + b) - store.has('ci:' + a)) || groups.get(b).length - groups.get(a).length || (cityMap.get(b).p - cityMap.get(a).p));
      if (groups.has(0)) order.push(0);
      const limit = this._sbcAll === cid ? order.length : 4;
      const got = all.filter(l => store.has('l:' + l.id)).length;
      el.innerHTML = `<div class="p-sec"><h3>LANDMARKS BY CITY <span>${got}/${all.length}</span></h3>${order.slice(0, limit).map(k => {
        const ls = groups.get(k), c = cityMap.get(k);
        return `<div class="lm-group"><div class="lm-group-h">${k ? `<a data-city="${k}">${esc(c.n)}</a>` : '<span>Outside the cities</span>'}<span>${ls.filter(l => store.has('l:' + l.id)).length}/${ls.length}</span></div>
          <div class="ck-list lm-list">${ls.map(l => lmRow(l)).join('')}</div></div>`;
      }).join('')}${order.length > limit ? `<button class="pix-btn small ghost more-btn" id="sbc-more">Show all ${order.length} groups</button>` : ''}</div>`;
      paintSprites(el);
      this.wireLmToggles(el, () => { this.updateExploreCounts(); redrawCounts(); });
      $$('[data-city]', el).forEach(a => a.onclick = () => this.select('city', a.dataset.city, { fly: true, props: { cid } }));
      const more = $('#sbc-more', el); if (more) more.onclick = () => { this._sbcAll = cid; draw(); };
    };
    const redrawCounts = this._sbcCounts = () => {
      if (!el.isConnected) return;
      $$('.lm-group', el).forEach(g => { const rows = $$('.ck', g); $('.lm-group-h span:last-child', g).textContent = `${rows.filter(r => r.classList.contains('on')).length}/${rows.length}`; });
      const all = countryLandmarks(cid); const h = $('h3 span', el); if (h) h.textContent = `${all.filter(l => store.has('l:' + l.id)).length}/${all.length}`;
    };
    draw();
    if (!sightsLoaded()) loadSights().then(draw).catch(() => {});
  }
  renderNearby(el, [lon, lat], km, skip, skipSet) {
    if (!el) return;
    const near = LANDMARKS.filter(l => l.id !== skip && !skipSet?.has(l.id)).map(l => [l, haversine(lat, lon, l.lat, l.lon)]).filter(([, d]) => d < km).sort((a, b) => a[1] - b[1]).slice(0, 8);
    el.innerHTML = near.length ? `<div class="p-sec"><h3>WONDERS NEARBY</h3><div class="lm-chips">${near.map(([l, d]) => lmChip(l, `${Math.round(d)} km`)).join('')}</div></div>` : '';
    paintSprites(el); this.wireLmToggles(el);
  }
  wireLmChips(el) { $$('.lm-chip[data-id]', el).forEach(b => b.onclick = () => this.select('landmark', b.dataset.id, { fly: true })); }
  wireCk(list, describeFn, after) {
    $$('.ck', list).forEach(row => {
      row.onclick = async ev => {
        if (ev.target.closest('.go')) { const [t, id, cid] = row.dataset.go.split(':'); return this.select(t, id, { fly: true, props: { cid } }); }
        const info = await describeFn(row.dataset.key);
        if (!info) return;
        this._suppressPanel = true;
        const on = this.toggle(info);
        row.classList.toggle('on', store.isVisited(row.dataset.key));
        $('.nm', row)?.setAttribute('aria-checked', row.classList.contains('on'));
        after?.();
      };
      row.onkeydown = ev => { if ((ev.key === ' ' || ev.key === 'Enter') && ev.target.classList.contains('nm')) { ev.preventDefault(); row.onclick(ev); } };
    });
  }

  renderWelcome(body) {
    const n = store.visitedCountries().length;
    const recent = store.placeEntries().sort((a, b) => (b[1].t || 0) - (a[1].t || 0)).slice(0, 8);
    const daily = today();
    const past = n ? lookBack() : 0, year = past && years().list.find(y => y.year === past);   // December and January only
    body.innerHTML = `
      <div class="p-title"><canvas data-icon="plane" style="width:56px;height:44px"></canvas><h2>${n ? `Welcome back, ${esc(rankOf(this.computeStats().un)[1].toLowerCase())}` : 'Start your logbook'}</h2></div>
      <p class="blurb">Tap any <b>country</b> to stamp it. Zoom in and tap a <b>state</b>, then the <b>city</b> dots. Hunt down all ${LANDMARKS.length} pixel <b>wonders</b>, and tick off the sights in each city.</p>
      <div class="row-btns"><button class="pix-btn small primary" id="w-tick"><span class="gl" aria-hidden="true">✓</span>Tick countries off a list</button><button class="pix-btn small" id="w-quick"><span class="gl" aria-hidden="true">＋</span>Type places</button><button class="pix-btn small" id="w-locate">${ICON.locate}Check in where I am</button>${n ? '<button class="pix-btn small" id="w-share">Share my map</button>' : ''}<button class="pix-btn small ghost" id="w-search">${ICON.search}Search</button></div>
      
      ${past ? `<div class="p-sec" id="w-past"><h3>YOUR ${past}</h3><p class="muted">${year ? `${countWords(year)} Here it is as a picture to share.` : `Date the places you went ${past === new Date().getFullYear() ? 'this' : 'last'} year, and get a picture of your ${past} to share.`}</p>
        <div class="row-btns">${year ? `<button class="pix-btn small primary" id="w-year">See my ${past}</button>` : ''}<button class="pix-btn small ${year ? 'ghost' : ''}" id="w-dates">Add dates</button></div></div>` : ''}
      <div class="p-sec"><h3>DAILY WONDER${daily.streak ? ` <span>${daily.streak} day streak</span>` : ''}</h3>
        <button class="lm-chip daily-card" id="w-daily"><canvas data-sprite="${lmById(daily.id)?.sprite || 'ruins'}" style="width:72px;height:72px"></canvas>
        <span><b>${daily.done ? (daily.done === 1 ? `Solved in ${daily.guesses.length}` : 'Played today') : daily.guesses.length ? 'Carry on guessing' : 'Which country is this in?'}</b><br><span class="muted">${daily.done ? 'See the answer, share it, or play a practice round. A new one comes at midnight.' : `A new wonder every day, the same for everyone. ${GUESSES - daily.guesses.length} guesses left.`}</span></span></button></div>
      ${recent.length ? `<div class="p-sec"><h3>RECENTLY LOGGED</h3>${recent.map(([k, v]) => this.recentTag(k, v)).join('')}</div>` : ''}
      <div class="p-sec"><h3>TIPS</h3><p class="muted">• Switch between the globe and a flat map with the globe/map button.<br>• Tap ☆ on any place to add it to your wishlist.<br>• Sign in with Google to sync your logbook across devices and compete with friends.</p></div>`;
    $('#w-locate').onclick = () => this.locate();
    $('#w-quick').onclick = () => this.openQuick();
    $('#w-tick').onclick = () => this.openTick();
    $('#w-search').onclick = () => $('#search').focus();
    $('#w-daily').onclick = () => this.openDaily();
    if ($('#w-share')) $('#w-share').onclick = () => this.openShare();
    if (past) { $('#w-dates').onclick = () => this.openDates(); if (year) $('#w-year').onclick = () => this.openShare(past); }
    this.wireLmChips(body);
    this.wireTags(body);
  }
  recentTag(k, v) {
    const [t, id] = [k.slice(0, k.indexOf(':')), k.slice(k.indexOf(':') + 1)];
    const name = t === 'c' ? country(id)?.name : t === 's' ? stateMeta(id)?.name : t === 'ci' ? v.n : lmById(id)?.name || v.n;
    const cls = { c: 'st', s: 'st', ci: 'ci', l: 'lm' }[t];
    const type = { c: 'country', s: 'state', ci: 'city', l: 'landmark' }[t];
    const style = t === 'c' ? 'style="--x:1"' : '';
    return `<button class="tag ${cls}" data-sel="${type}:${id}:${v.c || ''}" ${style}><i ${t === 'c' ? 'style="background:var(--c-country)"' : ''}></i>${esc(name || id)}</button>`;
  }
  wireTags(el) { $$('[data-sel]', el).forEach(b => b.onclick = () => { const [t, id, cid] = b.dataset.sel.split(':'); this.select(t, id, { fly: true, props: { cid } }); }); }

  // ---- logbook ----
  renderLogbook(body) {
    const nW = store.wishEntries().length;
    const sw = `<div class="seg lb-mode" role="group" aria-label="Show"><button data-lbm="been" class="${this.lbMode !== 'wish' ? 'active' : ''}"><span class="gl" aria-hidden="true">✓</span>Been</button><button data-lbm="wish" class="${this.lbMode === 'wish' ? 'active' : ''}"><span class="gl" aria-hidden="true">☆</span>Wishlist${nW ? ` (${nW})` : ''}</button></div>`;
    const wireSw = () => $$('[data-lbm]', body).forEach(b => b.onclick = () => { this.lbMode = b.dataset.lbm; this.renderPanel(true); });
    if (this.lbMode === 'wish') { this.renderWishlist(body, sw); wireSw(); return; }
    this.renderBeen(body, sw); wireSw();
  }
  renderWishlist(body, sw) {
    const W = store.wishEntries();
    const groups = { c: ['COUNTRIES', 'country'], s: ['STATES & REGIONS', 'state'], ci: ['CITIES', 'city'], l: ['WONDERS & SIGHTS', 'landmark'] };
    const nameOf = (t, id, v) => t === 'c' ? country(id)?.name : t === 's' ? stateMeta(id)?.name : t === 'ci' ? v.n : lmById(id)?.name || v.n;
    const subOf = (t, id, v) => t === 'c' ? country(id)?.cont : t === 's' ? country(stateMeta(id)?.cid)?.name : t === 'ci' ? country(v.c)?.name : country(lmById(id)?.cc || v.c)?.name;
    const iconOf = (t, id, v) => t === 'l' ? `<canvas data-sprite="${lmById(id)?.sprite || 'ruins'}" style="width:30px;height:30px"></canvas>` : flagHTML(t === 'c' ? id : t === 's' ? stateMeta(id)?.cid : v.c);
    const done = W.filter(([k]) => store.isVisited(k)).length;
    let html = sw + `<div class="row-btns" style="margin:10px 0 4px"><button class="pix-btn small primary" id="wl-quick"><span class="gl" aria-hidden="true">＋</span>Add places to wishlist</button></div>`;
    if (!W.length) html += `<div class="empty"><p>Your wishlist is empty.<br>Tap <b>☆</b> on any country, city or wonder, or use Quick add, to save places you want to go. They show on the map with diagonal stripes.</p></div>`;
    else html += `<p class="muted">${W.length} place${W.length === 1 ? '' : 's'} on your wishlist${done ? ` · ${done} already visited 🎉` : ''}. Shown on the map with stripes (toggle with ⭐).</p>`;
    for (const [t, [title, type]] of Object.entries(groups)) {
      const list = W.filter(([k]) => k.startsWith(t + ':')).map(([k, v]) => [k.slice(t.length + 1), v, k]);
      if (!list.length) continue;
      list.sort((a, b) => (nameOf(t, a[0], a[1]) || '').localeCompare(nameOf(t, b[0], b[1]) || ''));
      html += `<div class="cont-h"><span>${title}</span><span>${list.length}</span></div>` + list.map(([id, v, k]) => {
        const been = store.isVisited(k);
        return `<div class="wl ${been ? 'done' : ''}"><button class="wl-go" data-sel="${type}:${id}:${v.c || ''}">${iconOf(t, id, v)}<span><b>${esc(nameOf(t, id, v) || id)}</b><small>${esc(subOf(t, id, v) || '')}</small></span></button>
          ${been ? '<span class="wl-done">✓ been</span>' : `<button class="pix-btn small" data-been="${esc(k)}" data-type="${type}" data-id="${esc(id)}" data-cid="${esc(v.c || '')}" title="Mark as visited"><span class="gl" aria-hidden="true">✓</span>Been</button>`}
          <button class="wl-x" data-unwish="${esc(k)}" title="Remove from wishlist" aria-label="Remove from wishlist">✕</button></div>`;
      }).join('');
    }
    body.innerHTML = html;
    paintSprites(body);
    this.wireTags(body);
    $('#wl-quick').onclick = () => this.openQuick('wish');
    $$('[data-unwish]', body).forEach(b => b.onclick = () => store.remove('w:' + b.dataset.unwish));
    $$('[data-been]', body).forEach(b => b.onclick = async () => {
      const info = await this.describe(b.dataset.type, b.dataset.id, { cid: b.dataset.cid });
      if (info && !store.isVisited(info.key)) this.toggle(info);
    });
  }
  renderBeen(body, sw) {
    const cs = store.visitedCountries();
    if (!cs.length && !store.landmarks().length) {
      body.innerHTML = sw + `<div class="empty"><canvas data-icon="plane" style="width:84px;height:66px"></canvas><p>Your logbook is empty.<br>Tap a country on the map to stamp your first one, or add a whole list at once.</p><div class="row-btns"><button class="pix-btn primary small" id="lb-tick"><span class="gl" aria-hidden="true">✓</span>Tick countries off a list</button><button class="pix-btn small" id="lb-quick"><span class="gl" aria-hidden="true">＋</span>Type places</button></div></div>`;
      $('#lb-quick').onclick = () => this.openQuick(); $('#lb-tick').onclick = () => this.openTick();
      return;
    }
    const nameOf = cid => country(cid)?.name || cid;   // an id from a newer or damaged backup may not be on our map
    const byCont = {};
    for (const cid of cs) { const c = country(cid); (byCont[c?.cont || 'Other'] ||= []).push(cid); }
    const cities = store.cities(), states = store.visitedStates(), lms = store.landmarks(), { first } = years();
    let html = sw + `<div class="row-btns" style="margin:10px 0 6px;flex-wrap:nowrap"><input class="filter-input" id="lb-filter" placeholder="Filter your logbook…" aria-label="Filter your logbook"><button class="pix-btn small primary" id="lb-quick" style="white-space:nowrap"><span class="gl" aria-hidden="true">＋</span>Quick add</button></div>`;
    html += backupHint();
    for (const cont of [...CONTINENTS, 'Seven seas (open ocean)', 'Other']) {
      const list = byCont[cont]; if (!list) continue;
      list.sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
      html += `<div class="cont-h"><span>${esc(cont.toUpperCase())}</span><span>${list.length}</span></div>`;
      for (const cid of list) {
        const name = nameOf(cid);
        const st = states.filter(s => stateMeta(s)?.cid === cid);
        const ci = cities.filter(([, v]) => v.c === cid);
        const lm = lms.filter(l => store.landmarkPlace(l).c === cid);
        const d = first.get(cid);
        html += `<div class="lb-country" data-name="${esc(fold(name + ' ' + st.map(s => stateMeta(s)?.name).join(' ') + ' ' + ci.map(([, v]) => v.n).join(' ')))}">
          <div class="lb-row" data-cid="${cid}">${flagHTML(cid)}<span class="nm">${esc(name)}</span><span class="cnt">${[st.length && st.length + ' reg', ci.length && ci.length + (ci.length === 1 ? ' city' : ' cities'), lm.length && lm.length + '★', d && fmtWhen(d)].filter(Boolean).join(' · ')}</span><span class="chev">›</span></div>
          <div class="lb-inner">
            <button class="pix-btn small ghost" data-sel="country:${cid}:">Open ${esc(name)} ›</button><div style="height:6px"></div>
            ${st.map(s => `<button class="tag st" data-sel="state:${s}:"><i></i>${esc(stateMeta(s)?.name || s)}</button>`).join('')}
            ${ci.sort((a, b) => String(a[1].n || '').localeCompare(b[1].n || '')).map(([id, v]) => `<button class="tag ci" data-sel="city:${id}:${cid}"><i></i>${esc(v.n || 'City ' + id)}</button>`).join('')}
            ${lm.map(l => `<button class="tag lm" data-sel="landmark:${l}:"><i></i>${esc(this.keyName('l:' + l))}</button>`).join('')}
          </div></div>`;
      }
    }
    body.innerHTML = html;
    $$('.lb-row', body).forEach(r => r.onclick = () => r.parentElement.classList.toggle('open'));
    wireHint(body, this);
    this.wireTags(body);
    $('#lb-quick').onclick = () => this.openQuick();
    $('#lb-filter').oninput = e => {
      const q = fold(e.target.value).trim(), els = $$('.lb-country', body);
      let hits = els.filter(el => !q || el.dataset.name.includes(q));
      if (q.length >= 3 && !hits.length) hits = els.filter(el => looselyIn(q, el.dataset.name)); // forgive typos
      els.forEach(el => el.style.display = hits.includes(el) ? '' : 'none');
    };
  }

  // ---- passport ----
  renderPassport(body) {
    const { first } = years(), when = ([k]) => first.get(k.slice(2)) || '';   // the earliest date in it; stamps without one come last
    const cs = store.placeEntries().filter(([k]) => k.startsWith('c:')).sort((a, b) => whenKey(when(a)).localeCompare(whenKey(when(b))) || (a[1].t || 0) - (b[1].t || 0));
    const blank = cs.filter(e => !when(e)).length;
    const lms = store.landmarks().filter(isWonder);
    const who = [cloud.user?.name, rankOf(this.computeStats().un)[1]].filter(Boolean).join(' · ');
    body.innerHTML = `<div class="pp-cover"><canvas data-icon="plane" style="width:56px;height:44px"></canvas><div class="t">PASSPORT</div><div class="s">${esc(who)} · ${cs.length} ${cs.length === 1 ? 'stamp' : 'stamps'}</div></div>
      ${cs.length ? `<div class="row-btns"><button class="pix-btn small" id="pp-share">Share my map</button>${blank ? '<button class="pix-btn small" id="pp-dates">Date my stamps</button>' : ''}</div>` : ''}
      <div class="passport"><div class="passport-head"><span>VISAS / ENTRIES</span><span>${cs.length}</span></div>
      ${cs.length ? `<div class="stamps">${cs.map(([k, v], i) => `<div class="stamp" data-sel="country:${k.slice(2)}:" title="${esc(country(k.slice(2))?.name || k.slice(2))}">${stampSVG(k.slice(2), first.get(k.slice(2)), i)}</div>`).join('')}</div>`
        : `<div class="empty"><p>No stamps yet.<br>Every country you mark visited lands here as a stamp.</p></div>`}
      ${lms.length ? `<div class="passport-head" style="margin-top:18px"><span>WONDER STICKERS</span><span>${lms.length}</span></div>
        <div class="lm-chips">${lms.map(id => LANDMARK_BY_ID[id]).filter(Boolean).map(l => `<button class="lm-chip on" data-id="${l.id}" style="background:transparent;color:#3b2f22"><canvas data-sprite="${l.sprite}"></canvas>${esc(l.name)}</button>`).join('')}</div>` : ''}
      </div>`;
    this.wireTags(body); this.wireLmChips(body);
    if ($('#pp-share')) $('#pp-share').onclick = () => this.openShare();
    if ($('#pp-dates')) $('#pp-dates').onclick = () => this.openDates();
  }

  // ---- landmarks / wonders ----
  renderLandmarks(body) {
    const sw = `<div class="seg lb-mode" role="group" aria-label="Show"><button data-lmm="wonders" class="${this.lmMode !== 'sights' ? 'active' : ''}"><span class="gl" aria-hidden="true">★</span>Wonders</button><button data-lmm="sights" class="${this.lmMode === 'sights' ? 'active' : ''}">City sights</button></div>`;
    const wireSw = () => $$('[data-lmm]', body).forEach(b => b.onclick = () => { this.lmMode = b.dataset.lmm; this.renderPanel(true); });
    if (this.lmMode === 'sights') { this.renderSightsTab(body, sw); wireSw(); return; }
    const got = new Set(store.landmarks().filter(isWonder));
    const cats = ['all', 'got', ...Object.keys(CATEGORIES)];
    const label = c => c === 'all' ? 'All' : c === 'got' ? `Collected (${got.size})` : CATEGORIES[c];
    const list = LANDMARKS.filter(l => this.lmFilter === 'all' || (this.lmFilter === 'got' ? got.has(l.id) : l.cat === this.lmFilter));
    body.innerHTML = `${sw}<div class="kv" style="margin-top:12px"><span><b id="lm-got">${got.size}</b> / ${LANDMARKS.length} wonders collected</span></div>
      <div class="bar" style="--fill:var(--c-landmark);margin:-6px 0 14px"><i id="lm-bar" style="width:calc(${(got.size / LANDMARKS.length) * 100}% - 4px)"></i></div>
      <div class="filters">${cats.map(c => `<button class="chip ${this.lmFilter === c ? 'active' : ''}" data-f="${c}">${esc(label(c))}</button>`).join('')}</div>
      <p class="muted small-note tap-hint">Tap a wonder to tick it. ${ICON.pin} shows it on the map.</p>
      <div class="dex">${list.map(l => dexCard(l, LANDMARKS.indexOf(l) + 1)).join('')}</div>`;
    $$('.chip', body).forEach(b => b.onclick = () => { this.lmFilter = b.dataset.f; this.renderPanel(true); });
    this.wireLmToggles(body, () => {
      const n = store.landmarks().filter(isWonder).length;
      const g = $('#lm-got', body); if (g) g.textContent = n;
      const bar = $('#lm-bar', body); if (bar) bar.style.width = `calc(${(n / LANDMARKS.length) * 100}% - 4px)`;
      const c = $('.chip[data-f=got]', body); if (c) c.textContent = `Collected (${n})`;
    });
    wireSw();
  }
  /** City sights: not part of the Wonders collection. Listed per country; open one to tick its sights right here. */
  renderSightsTab(body, sw) {
    if (!sightsLoaded()) { body.innerHTML = sw + '<div class="muted" style="margin-top:14px">Loading city sights…</div>'; loadSights().then(() => { if (this.tab === 'landmarks') this.renderPanel(); }).catch(() => {}); return; }
    const got = SIGHTS.filter(l => store.has('l:' + l.id)).length;
    const byC = new Map();
    for (const l of SIGHTS) { if (!byC.has(l.cc)) byC.set(l.cc, [0, 0]); const r = byC.get(l.cc); r[1]++; if (store.has('l:' + l.id)) r[0]++; }
    const rows = [...byC.entries()].sort((a, b) => (b[1][0] > 0) - (a[1][0] > 0) || (country(a[0])?.name || '').localeCompare(country(b[0])?.name || ''));
    const open = this._sgOpen ||= new Set();
    body.innerHTML = `${sw}<div class="kv" style="margin-top:12px"><span><b id="sg-got">${got}</b> / ${SIGHTS.length} city sights ticked</span></div>
      <p class="muted">Famous sights in ${new Set(SIGHTS.map(l => l.gid)).size} of the most-visited cities. They don't count toward the Wonders collection. Open a country and tap the sights you've been to.</p>
      <input class="filter-input" id="sg-filter" placeholder="Filter countries…" aria-label="Filter countries" style="margin:6px 0 8px">
      <div class="sg-list">${rows.map(([cc, [g, n]]) => `<div class="sg-c" data-cc="${cc}" data-name="${esc(fold(country(cc)?.name || cc))}"><button class="lb-row sg-row" aria-expanded="${open.has(cc)}">${flagHTML(cc)}<span class="nm">${esc(country(cc)?.name || cc)}</span><span class="cnt">${g}/${n}</span><span class="chev">›</span></button><div class="sg-body"></div></div>`).join('')}</div>`;
    const counts = () => {
      const g = $('#sg-got', body); if (g) g.textContent = SIGHTS.filter(l => store.has('l:' + l.id)).length;
      for (const c of $$('.sg-c', body)) { const ls = SIGHTS.filter(l => l.cc === c.dataset.cc); $('.cnt', c).textContent = `${ls.filter(l => store.has('l:' + l.id)).length}/${ls.length}`; }
      for (const g of $$('.lm-group', body)) { const r = $$('.ck', g); $('.lm-group-h span:last-child', g).textContent = `${r.filter(x => x.classList.contains('on')).length}/${r.length}`; }
    };
    const fill = async c => {
      const cc = c.dataset.cc, el = $('.sg-body', c);
      const map = await this.countryCityMap(cc).catch(() => new Map());
      if (!open.has(cc) || !el.isConnected) return;
      const groups = new Map();
      for (const l of SIGHTS.filter(x => x.cc === cc)) { if (!groups.has(l.gid)) groups.set(l.gid, []); groups.get(l.gid).push(l); }
      el.innerHTML = [...groups.entries()].sort((a, b) => b[1].length - a[1].length).map(([gid, ls]) =>
        `<div class="lm-group"><div class="lm-group-h"><span>${esc(map.get(gid)?.n || 'Other')}</span><span>${ls.filter(l => store.has('l:' + l.id)).length}/${ls.length}</span></div><div class="ck-list lm-list">${ls.map(l => lmRow(l)).join('')}</div></div>`).join('')
        + `<button class="pix-btn small ghost sg-go" data-go-c="${cc}">Open ${esc(country(cc)?.name || cc)} ›</button>`;
      paintSprites(el);
      this.wireLmToggles(el, counts);
      $('[data-go-c]', el).onclick = () => this.select('country', cc, { fly: true });
    };
    for (const c of $$('.sg-c', body)) {
      if (open.has(c.dataset.cc)) { c.classList.add('open'); fill(c); }
      $('.sg-row', c).onclick = () => {
        const cc = c.dataset.cc, on = !open.has(cc);
        if (on) open.add(cc); else open.delete(cc);
        c.classList.toggle('open', on); $('.sg-row', c).setAttribute('aria-expanded', on);
        if (on) fill(c); else $('.sg-body', c).innerHTML = '';
      };
    }
    $('#sg-filter').oninput = e => { const q = fold(e.target.value).trim(); $$('.sg-c', body).forEach(r => r.style.display = !q || r.dataset.name.includes(q) ? '' : 'none'); };
  }
  onSightsLoaded() {
    if (this.tab === 'landmarks' && this.lmMode === 'sights') this.renderPanel();
    else if (this.tab === 'explore' && this.sel?.info && ['country', 'city'].includes(this.sel.type)) this.updateExploreCounts();
  }

  // ---- stats ----
  renderStats(body) {
    const st = this.computeStats();
    const r = rankOf(st.un);
    const next = RANKS.find(([n]) => n > st.un);
    body.innerHTML = `<div class="rank"><canvas data-icon="star" style="width:60px;height:54px"></canvas><div><div class="t">${esc(r[1].toUpperCase())}</div><div class="s">${esc(r[2])}${next ? ` ${next[0] - st.un} more ${next[0] - st.un === 1 ? 'country' : 'countries'} to <b>${esc(next[1])}</b>.` : ''}</div></div></div>
      <div class="row-btns"><button class="pix-btn small primary" id="st-share">Share my map</button></div>
      <div class="big-stats">
        <div class="bs"><b>${st.un}<small style="font-size:10px">/195</small></b><span>countries (UN + observers)</span></div>
        <div class="bs"><b>${st.pctWorld.toFixed(1)}%</b><span>of the world’s land area</span></div>
        <div class="bs"><b>${st.states}</b><span>states & regions</span></div>
        <div class="bs"><b>${st.cities}</b><span>cities & towns</span></div>
        <div class="bs"><b>${st.lms}<small style="font-size:10px">/${LANDMARKS.length}</small></b><span>pixel wonders</span></div>
        ${st.sights ? `<div class="bs"><b>${st.sights}</b><span>city sights</span></div>` : ''}
        <div class="bs"><b>${st.conts}<small style="font-size:10px">/7</small></b><span>continents</span></div>
        ${st.terr ? `<div class="bs wide"><b>${st.terr}</b><span>territories & other areas (not counted in the 195)</span></div>` : ''}
        ${st.far ? `<div class="bs wide"><b style="font-size:13px">${esc(st.far.n)}</b><span>furthest logged city from home · ${Math.round(st.far.d).toLocaleString()} km</span></div>` : ''}
      </div>
      ${this.yearsHTML()}
      <div class="p-sec"><h3>BY CONTINENT</h3>${CONTINENTS.map(c => { const s = st.byCont[c]; const pct = s.total ? s.got / s.total : 0;
        return `<div class="cont-row"><span>${c}</span><div class="bar"><i style="width:calc(${pct * 100}% - 4px)"></i></div><span class="n">${s.got}/${s.total}</span></div>`; }).join('')}</div>
      <div class="p-sec"><h3>WONDER CATEGORIES</h3>${Object.entries(CATEGORIES).map(([k, n]) => { const all = LANDMARKS.filter(l => l.cat === k); const got = all.filter(l => store.has('l:' + l.id)).length;
        return `<div class="cont-row"><span>${n}</span><div class="bar" style="--fill:var(--c-landmark)"><i style="width:calc(${(got / all.length) * 100}% - 4px)"></i></div><span class="n">${got}/${all.length}</span></div>`; }).join('')}</div>`;
    $('#st-share').onclick = () => this.openShare();
    this.wireYears(body);
  }
  /** A line for every year with something in it; tapping one shows what was in it. */
  yearsHTML() {
    if (!store.visitedCountries().length) return '';
    const { list, undated } = years(), most = Math.max(1, ...list.map(y => y.countries.length)), n = undated.length;
    return `<div class="p-sec" id="st-years"><h3>BY YEAR${list.length ? '<span>countries</span>' : ''}</h3>${list.map(y => `<button class="cont-row yr" data-year="${y.year}" aria-expanded="${this.openYear === y.year}"><span>${y.year}</span><div class="bar"><i style="width:calc(${(y.countries.length / most) * 100}% - 4px)"></i></div><span class="n">${y.countries.length}</span></button><div class="yr-more" ${this.openYear === y.year ? '' : 'hidden'}></div>`).join('')}
      ${n || !list.length ? `<p class="muted yr-none">${list.length ? `${n} ${n === 1 ? 'country has' : 'countries have'} no date yet.` : 'Give your countries the year you were there. Each year then gets its own line here, and its own picture to share.'}</p><div class="row-btns"><button class="pix-btn small" id="st-dates">Add dates</button></div>` : list.length ? '<div class="row-btns"><button class="pix-btn small ghost" id="st-dates">Change dates</button></div>' : ''}</div>`;
  }
  wireYears(body) {
    if (!$('#st-years', body)) return;
    $('#st-dates', body).onclick = () => this.openDates();
    const fill = b => {
      const y = years().list.find(y => y.year === +b.dataset.year), box = b.nextElementSibling; if (!y) return;
      const tag = (k, v = {}) => this.recentTag(k, v), fresh = y.fresh.length;
      box.innerHTML = `<p class="muted">${fresh ? `${fresh === y.countries.length ? (fresh === 1 ? 'Your first time there' : 'All for the first time') : `${fresh} for the first time`}. ` : ''}${countWords(y)}</p>
        <div>${y.countries.slice().sort((a, c) => (country(a)?.name || a).localeCompare(country(c)?.name || c)).map(c => tag('c:' + c)).join('')}${y.cities.slice(0, 40).map(([id, v]) => tag('ci:' + id, v)).join('')}${y.lms.slice(0, 40).map(id => tag('l:' + id, store.get('l:' + id))).join('')}</div>
        <div class="row-btns"><button class="pix-btn small primary" data-share-year>Share my ${y.year}</button></div>`;
      this.wireTags(box);
      $('[data-share-year]', box).onclick = () => this.openShare(y.year);
    };
    for (const b of $$('.yr', body)) {
      if (b.getAttribute('aria-expanded') === 'true') fill(b);
      b.onclick = () => {
        const on = b.getAttribute('aria-expanded') !== 'true'; this.openYear = on ? +b.dataset.year : 0;
        for (const o of $$('.yr', body)) { const mine = on && o === b; o.setAttribute('aria-expanded', mine); o.nextElementSibling.hidden = !mine; if (!mine) o.nextElementSibling.innerHTML = ''; }
        if (on) fill(b);
      };
    }
  }
  computeStats() { return computeStats(); }

  renderRibbon() {
    const st = this.computeStats();
    const word = (n, one, many) => n === 1 ? one : many;
    const totals = [[st.un, word(st.un, 'country', 'countries'), 'var(--c-country)'], [st.states, word(st.states, 'state', 'states'), 'var(--c-state)'],
      [st.cities, word(st.cities, 'city', 'cities'), 'var(--c-city)'], [st.lms, word(st.lms, 'wonder', 'wonders'), 'var(--c-landmark)']];
    const was = this._totals; this._totals = totals.map(([n]) => n);      // a number that just went up gives a small hop
    const up = i => was && totals[i] && totals[i][0] > was[i] ? ' class="up"' : '';
    $('#ribbon').innerHTML = [...totals,
      [st.pctWorld.toFixed(st.pctWorld < 10 ? 1 : 0) + '%', 'of world', 'var(--ink-3)'],
    ].map(([n, l, c], i) => `<div class="rb"><b${up(i)}>${n}</b><span>${l}</span><i style="background:${c}"></i></div>`).join('');
    $('#brand-sub').textContent = st.un ? `${st.un} ${word(st.un, 'country', 'countries')} & counting` : 'your world logbook';
    $('#sheet-peek').innerHTML = [...totals, [st.pctWorld.toFixed(st.pctWorld < 10 ? 1 : 0) + '%', 'world', 'var(--ink-3)']]
      .map(([n, l, c], i) => `<div class="pk"><b${up(i)}>${n}</b><span>${l}</span><i style="background:${c}"></i></div>`).join('');
  }
  renderLegend() {
    const C = store.settings.colors;
    $('#legend').innerHTML = `<div class="lg-title">LEGEND</div>
      <div class="lg"><span class="sw" style="background:${C.country}"></span>Country visited</div>
      <div class="lg"><span class="sw" style="background:${C.state}"></span>State / region</div>
      <div class="lg"><span class="sw" style="background:${C.city}"></span>City</div>
      <div class="lg"><span class="sw" style="background:${C.landmark}"></span>Wonder collected</div>
      <div class="lg"><span class="sw hatch" style="--wish:${C.wish}"></span>Wishlist</div>
      <div class="lg"><span class="sw" style="background:${(THEMES[store.settings.theme] || THEMES.midnight).land}"></span>Not yet</div>`;
  }

  // ───────────────────────── search ─────────────────────────
  wireSearch() {
    const input = $('#search'), box = $('#search-results');
    let active = -1, items = [], idxLoaded = false;
    const lists = {};
    const run = async () => {
      const q = fold(input.value.trim());
      if (q.length < 2) { box.hidden = true; return; }
      const only = !!this.game;                        // playing the daily wonder: a guess is always a country
      if (!idxLoaded && !only) { idxLoaded = true; loadCityIndex().then(() => run()).catch(() => {}); }
      const rate = f => f === q ? 0 : f.startsWith(q) ? 1 : f.includes(' ' + q) ? 2 : f.includes(q) ? 3 : 9, score = n => rate(fold(n));
      // the first n of the best kind of match, in the list's own order (cities run from the biggest down)
      const pick = (arr, nameFn, n) => {
        const names = foldedNames(arr, nameFn), found = [[], [], [], []];
        for (let i = 0; i < names.length; i++) if (names[i].includes(q)) { const b = found[rate(names[i])]; if (b.length < n) b.push(arr[i]); }
        return found.flat().slice(0, n);
      };
      lists.c ||= Object.entries(DATA.meta.countries); lists.s ||= Object.entries(DATA.meta.states);
      if (lists.l?.length !== LANDMARKS.length + SIGHTS.length) lists.l = [...LANDMARKS, ...SIGHTS];
      let cs = pick(lists.c, ([, c]) => c.name + ' ' + c.long, 5), ss = [], ls = [], ci = [], kn = [];
      if (only) { const id = countryCode(q); if (id && !cs.some(x => x[0] === id)) cs = [[id, country(id)], ...cs]; }
      else {
        ss = pick(lists.s, ([, s]) => s.name, 5);
        ls = pick(lists.l, l => l.name, 5);
        try { ci = pick(await loadCityIndex(), r => r[1], 8); } catch { /* offline: search what is here */ }
        kn = (await known(q)).filter(c => c.type !== 'country');   // "cologne" is in our data as Köln
      }
      // Nothing, or hardly anything, matched as typed: add what they most likely meant ("madird" → Madrid).
      // A guess ranks after any real match: 4 (a near miss) to 8, so groups still sort sensibly.
      const guess = new Map();
      if (q.length >= 3 && !kn.length && cs.length + ss.length + ls.length + ci.length < 3) {
        const more = (have, index, idOf, n) => {
          const seen = new Set(have.map(idOf));
          for (const { item, score: s } of index.search(q, { limit: n, minScore: 0.5 })) {
            if (have.length >= n || seen.has(idOf(item))) continue;
            have.push(item); guess.set(item, 4 + (1 - s) * 4);
          }
          return have;
        };
        cs = more(cs, fuzzyCountries(), x => x[0], 4);
        if (!only) {
        ls = more(ls, fuzzyLandmarks(), x => x.id, 4);
        ss = more(ss, fuzzyStates(), x => x[0], 4);
        try { ci = more(ci, await fuzzyCities(), x => x[0], 8); } catch { }
        // "madid" is the start of a few small towns, but far more likely a slip for Madrid: the best guess goes
        // ahead of partial matches when it is a much bigger city (20× the people). An exactly spelled name stays first.
        const top = ci.find(r => guess.has(r)), partial = ci.filter(r => !guess.has(r) && score(r[1]) > 0);
        if (top && partial.length && top[5] >= 20 * Math.max(...partial.map(r => r[5]))) {
          ci = [...ci.filter(r => !guess.has(r) && score(r[1]) === 0), top, ...partial, ...ci.filter(r => guess.has(r) && r !== top)];
        }
        }
      }
      if (fold(input.value.trim()) !== q) return;
      items = [];
      let html = '';
      const groups = [];
      const grp = (title, arr, fn, best) => { if (arr.length) groups.push({ title, arr, fn, best }); };
      const best = (arr, nameFn, adj = () => 0) => Math.min(...arr.map(x => (guess.get(x) ?? score(nameFn(x))) + adj(x)));
      grp('BEST MATCH', kn, c => [`${flagHTML(c.cid)}<span>${esc(c.label)}</span><span class="sr-sub">${esc(c.sub)}</span>`, [c.type, c.id, c.cid]], -9);
      grp('COUNTRIES', cs, ([id, c]) => [`${flagHTML(id)}<span>${esc(c.name)}</span><span class="sr-sub">${store.isVisited('c:' + id) ? '✓ ' : ''}${esc(c.cont)}</span>`, ['country', id]], best(cs, ([, c]) => c.name) - 0.5);
      grp(SIGHTS.length ? 'WONDERS & SIGHTS' : 'WONDERS', ls, l => [`<canvas data-sprite="${l.sprite}"></canvas><span>${esc(l.name)}</span><span class="sr-sub">${store.has('l:' + l.id) ? '★ ' : ''}${esc(country(l.cc)?.name || '')}</span>`, ['landmark', l.id]], best(ls, l => l.name) - 1);
      grp('STATES & REGIONS', ss, ([id, s]) => [`${flagHTML(s.cid)}<span>${esc(s.name)}</span><span class="sr-sub">${store.isVisited('s:' + id) ? '✓ ' : ''}${esc(country(s.cid)?.name)}</span>`, ['state', id]], best(ss, ([, s]) => s.name) - 0.2);
      grp('CITIES', ci, r => [`<span class="dot ${store.has('ci:' + r[0]) ? 'on' : ''}"></span><span>${esc(r[1])}</span><span class="sr-sub">${esc([r[6], country(r[2])?.name].filter(Boolean).join(', '))}</span>`, ['city', r[0], r[2]]],
        best(ci, r => r[1], r => r[5] >= 5e5 ? -1.5 : r[5] >= 1e5 ? -0.3 : 0));
      groups.sort((a, b) => a.best - b.best);
      for (const g of groups) { html += `<div class="sr-group">${g.title}</div>`; for (const x of g.arr) { const [h, sel] = g.fn(x); html += `<button class="sr-item" data-i="${items.length}">${h}</button>`; items.push(sel); } }
      box.innerHTML = html || `<div class="sr-empty">No places match “${esc(input.value)}”.<br><small>Tip: smaller towns are listed inside each country — open the country and use “Find a city”.</small></div>`;
      paintSprites(box);
      box.hidden = false; active = -1;
      $$('.sr-item', box).forEach(b => b.onmousedown = ev => { ev.preventDefault(); choose(+b.dataset.i); });
    };
    const choose = i => {
      const s = items[i]; if (!s) return;
      box.hidden = true; input.blur();
      if (this.game) { input.value = ''; return this.game.choose(s[1]); }
      this.select(s[0], s[1], { fly: true, props: { cid: s[2] } });
    };
    let t;
    input.oninput = () => { clearTimeout(t); t = setTimeout(run, 120); };
    input.onfocus = () => { if (input.value.trim().length >= 2) run(); };
    input.onblur = () => setTimeout(() => box.hidden = true, 150);
    input.onkeydown = e => {
      const btns = $$('.sr-item', box);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); active = (active + (e.key === 'ArrowDown' ? 1 : -1) + btns.length) % btns.length; btns.forEach((b, i) => b.classList.toggle('active', i === active)); btns[active]?.scrollIntoView({ block: 'nearest' }); }
      else if (e.key === 'Enter') { e.preventDefault(); choose(active >= 0 ? active : 0); }   // or the same key press would also press the button that gets the focus next
      else if (e.key === 'Escape') { e.preventDefault(); box.hidden = true; input.blur(); }
    };
    document.addEventListener('keydown', e => { if (e.key === '/' && document.activeElement.tagName !== 'INPUT' && document.activeElement.tagName !== 'TEXTAREA') { e.preventDefault(); input.focus(); } });
  }

  // ───────────────────────── location ─────────────────────────
  locate(reopen) {
    if (reopen && this._here) return this.herePopup();
    if (!navigator.geolocation) return this.toast('Your browser can’t share location.');
    this.toast('Finding you… 🛰️', 8000);
    navigator.geolocation.getCurrentPosition(async pos => {
      const { longitude: lon, latitude: lat } = pos.coords;
      this.map.setMarker('you', [lon, lat], 'You are here');
      this.map.flyTo(lon, lat, 9);
      await loadCountries().catch(() => {});
      const cid = countryAt(lon, lat);
      let city = null;
      if (cid) {
        const map = await this.countryCityMap(cid).catch(() => new Map());
        let best = Infinity;
        for (const c of map.values()) { const d = haversine(lat, lon, c.lat, c.lon); const w = d - Math.log10(c.p + 10) * 1.5; if (w < best) { best = w; city = { ...c, d }; } }
      }
      this._here = { lon, lat, cid, city };
      this.toast('Found you!');
      this.herePopup();
    }, err => this.toast(err.code === 1 ? 'Location permission was denied.' : 'Couldn’t get your location.'), { enableHighAccuracy: false, timeout: 15000, maximumAge: 300000 });
  }
  herePopup() {
    const h = this._here; if (!h) return;
    const c = h.city;
    const where = c ? `${esc(c.n)}${c.sid ? ', ' + esc(stateMeta(c.sid)?.name) : ''}` : 'Somewhere wonderful';
    const html = `<div class="pop-h">${h.cid ? flagHTML(h.cid) : ''}<div><b>You’re in ${where}</b><small>${esc(country(h.cid)?.name || 'Unknown waters')}${c ? ` · ${c.d.toFixed(1)} km from centre` : ''}</small></div></div>
      <div class="pop-btns">${c ? `<button class="pix-btn primary" data-act="checkin"><span class="gl" aria-hidden="true">✓</span>${store.has('ci:' + c.id) ? 'CHECKED IN' : 'CHECK IN'}</button>` : ''}<button class="pix-btn ghost" data-act="home">${ICON.home}SET HOME</button></div>`;
    this.map.showPopup([h.lon, h.lat], html, el => {
      const ci = $('[data-act=checkin]', el);
      if (ci) ci.onclick = async () => {
        const info = await this.describe('city', c.id, { cid: h.cid });
        if (!store.has(info.key)) this.toggle({ ...info, data: { ...info.data, d: thisMonth() } });   // they are there right now
        ci.lastChild.textContent = 'CHECKED IN';
      };
      $('[data-act=home]', el).onclick = () => {
        store.setHome({ lon: +h.lon.toFixed(4), lat: +h.lat.toFixed(4), label: c ? `${c.n}, ${country(h.cid)?.name}` : 'Home', cid: h.cid || '' });
        this.toast(`🏠 Home base saved${cloud.user ? ' to your account' : ''}.`);
      };
    });
  }
  homePopup() {
    const h = store.home; if (!h) return;
    this.map.showPopup([h.lon, h.lat], `<div class="pop-h"><canvas data-icon="house" style="width:42px;height:36px"></canvas><div><b>Home base</b><small>${esc(h.label)}</small></div></div>
      <div class="pop-btns"><button class="pix-btn ghost danger" data-act="clear">REMOVE HOME</button></div>`, el => {
      paintSprites(el);
      $('[data-act=clear]', el).onclick = () => { store.setHome(null); this.map.closePopup(); };
    });
  }

  // ───────────────────────── sheets ─────────────────────────
  wireSheets() {
    $$('.sheet').forEach(s => s.addEventListener('click', e => { if (e.target === s || e.target.closest('[data-close]')) this.closeSheet(s); }));
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape') {
        const open = $$('.sheet').filter(s => !s.hidden);
        if (open.length) open.forEach(s => this.closeSheet(s));
        else this.escapePopup(e.target);
      }
      // keep Tab inside an open dialog
      if (e.key === 'Tab') {
        const open = $$('.sheet').find(s => !s.hidden); if (!open) return;
        const f = $$('button, input, select, textarea, a[href], [tabindex]:not([tabindex="-1"])', open).filter(el => !el.disabled && el.offsetParent);
        if (!f.length) return;
        if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
        else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
      }
    });
    $('#auto-parents').onchange = e => store.setSetting('autoParents', e.target.checked);
    wireBackup(this);
  }
  // ───────────────────────── quick add ─────────────────────────
  openQuick(mode) {
    this.openSheet('quick-sheet', '#quick-text');
    this.setQuickMode(mode || this.quickMode || 'been');
    if (!this._quickWired) {
      this._quickWired = true;
      $$('[data-qm]').forEach(b => b.onclick = () => this.setQuickMode(b.dataset.qm));
      $('#quick-tick').onclick = () => { this.closeSheet($('#quick-sheet')); this.openTick(); };
      $('#quick-find').onclick = () => this.runQuick();
      $('#quick-text').onkeydown = e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) this.runQuick(); };
      $('#quick-add').onclick = () => this.addQuick();
      setWhen($('#quick-when')); $('#quick-when').onchange = whenChanged;
      $('#quick-clear').onclick = () => { this.qrows = []; $('#quick-text').value = ''; setWhen($('#quick-when')); $('#quick-status').textContent = ''; this.renderQuick(); $('#quick-text').focus(); };
    }
  }
  setQuickMode(mode) {
    this.quickMode = mode;
    $$('[data-qm]').forEach(b => b.classList.toggle('active', b.dataset.qm === mode));
    $('#quick-text').setAttribute('aria-label', mode === 'wish' ? 'Places you want to go' : 'Places you have been');
    $('#quick-text').placeholder = mode === 'wish' ? 'Iceland, Kyoto, Machu Picchu\nBali\nNew Zealand' : 'London, Beijing, Miami\nKyoto, Japan 2019\nBali, May 2022\nMachu Picchu';
    $('#quick-sheet h2').textContent = mode === 'wish' ? 'ADD TO WISHLIST' : 'QUICK ADD';
    if (this.qrows?.length) this.renderQuick();
    if (!$('#quick-sheet').hidden) $('#quick-text').focus();
  }
  async runQuick() {
    const queries = await parseQuick($('#quick-text').value);
    if (!queries.length) return;
    const run = (this._quickRun = Symbol());
    this.qrows = queries.map(q => ({ q, cands: [], pick: 0, status: 'searching', on: true }));
    $('#quick-status').textContent = 'Looking up…';
    this.renderQuick();
    await Promise.all(this.qrows.map(async r => {
      try { r.cands = await resolveLocal(r.q); } catch (e) { console.warn(e); }
      r.status = isSure(r.cands[0]) ? 'ok' : 'online';
    }));
    if (run !== this._quickRun) return;
    this.renderQuick();
    // anything not in our data: ask OpenStreetMap (one request per second)
    for (const r of this.qrows.filter(r => r.status === 'online')) {
      let online = [];
      try { online = await resolveOnline(r.q); } catch (e) { console.warn(e); }
      if (run !== this._quickRun) return;
      // nothing online either: show the closest guesses, but leave it to the person to tick one
      r.status = online.length ? 'found-online' : r.cands.length ? 'guess' : 'none';
      if (online.length) r.cands = [...online, ...r.cands];
      r.on = !!online.length;
      this.renderQuick();
    }
    const n = this.qrows.filter(r => r.on && r.cands.length).length, ask = this.qrows.some(r => r.status === 'guess');
    $('#quick-status').textContent = `${n} of ${this.qrows.length} matched${ask ? '. Not sure about the dimmed ones: tap ↺ to include one' : ''}`;
  }
  renderQuick() {
    const rows = this.qrows || [];
    const icon = r => r.status === 'searching' || r.status === 'online' ? '⏳' : r.status === 'none' ? '✕' : r.status === 'guess' ? '❓'
      : r.cands.length > 1 && r.cands[0].score - r.cands[1].score < 3 ? '❓' : r.status === 'found-online' ? '🌐' : '✓';
    $('#quick-results').innerHTML = rows.map((r, i) => `<div class="qr ${r.on ? '' : 'off'}" data-i="${i}">
      <span class="st" title="${r.status === 'found-online' ? 'Found on OpenStreetMap' : ''}">${icon(r)}</span>
      <span class="q" title="${esc(r.q.text + (r.q.qual ? ', ' + r.q.qual : ''))}">${esc(r.q.text)}${r.q.qual ? `<small class="muted">, ${esc(r.q.qual)}</small>` : ''}${r.q.d && this.quickMode !== 'wish' ? `<small class="qd">${fmtWhen(r.q.d)}</small>` : ''}</span>
      ${r.cands.length && r.status !== 'online' ? `<select aria-label="Match for ${esc(r.q.text)}">${r.cands.map((c, j) => `<option value="${j}" ${j === r.pick ? 'selected' : ''}>${esc(candLabel(c))}${this.quickMode === 'wish' ? (store.isWished(keyOf(c)) ? ' ★ already on wishlist' : store.isVisited(keyOf(c)) ? ' ✓ already visited' : '') : store.has(keyOf(c)) ? ' ✓ already logged' : ''}</option>`).join('')}</select>`
        : `<span class="nf">${r.status === 'none' ? 'Couldn’t find this place, so check the spelling' : r.status === 'online' ? 'Not in our list, so searching online…' : 'Searching…'}</span>`}
      <button class="skip" title="${r.on ? 'Skip' : 'Include'}" aria-label="${r.on ? 'Skip' : 'Include'} ${esc(r.q.text)}">${r.on ? '✕' : '↺'}</button></div>`).join('');
    $$('#quick-results .qr').forEach(el => {
      const r = rows[+el.dataset.i];
      const sel = $('select', el); if (sel) sel.onchange = () => { r.pick = +sel.value; if (!r.on) { r.on = true; this.renderQuick(); } };
      $('.skip', el).onclick = () => { r.on = !r.on; this.renderQuick(); };
    });
    const n = rows.filter(r => r.on && r.cands.length && r.status !== 'online').length;
    $('#quick-foot').hidden = !rows.length;
    const blank = rows.filter(r => !r.q.d).length;                // the menus are for the places without a date of their own
    $('#quick-when-row').hidden = !blank || this.quickMode === 'wish';
    $('#quick-when-row span').textContent = blank === rows.length ? 'When was this? (optional)' : `When ${blank === 1 ? 'was the other one' : 'were the others'}? (optional)`;
    $('#quick-text').classList.toggle('short', !!rows.length);   // on a phone, make room for the matches
    $('#quick-add').textContent = `Add ${n} place${n === 1 ? '' : 's'} to my ${this.quickMode === 'wish' ? 'wishlist' : 'logbook'}`;
    $('#quick-add').disabled = !n;
  }
  async addQuick() {
    const picks = (this.qrows || []).filter(r => r.on && r.cands.length && r.status !== 'online').map(r => ({ ...r.cands[r.pick], d: r.q.d }));
    const when = this.quickMode === 'wish' ? '' : whenIn($('#quick-when'));
    if (!picks.length) return;
    $('#quick-add').textContent = 'Adding…';
    const entries = [], found = [], dates = new Map();            // date → the places that get it
    for (const c of picks) {
      try { const info = await this.describe(c.type, c.id, { cid: c.cid }); if (info) found.push(info); const d = c.d || when; if (info && d) dates.set(d, [...(dates.get(d) || []), info.key]); if (info) entries.push(this.quickMode === 'wish' ? ['w:' + info.key, info.data, []] : [info.key, info.data, info.parents]); }
      catch (e) { console.warn(e); }
    }
    if (this.quickMode === 'wish') {
      store.addMany(entries);
      this.closeSheet($('#quick-sheet'));   // focus goes back to the button that opened it
      this.qrows = []; $('#quick-text').value = ''; this.renderQuick(); $('#quick-status').textContent = '';
      if (store.settings.showWishlist === false) { store.setSetting('showWishlist', true); $('#toggle-wish').classList.remove('off'); }
      this.toast(`<b>☆ ${entries.length} place${entries.length === 1 ? '' : 's'} added to your wishlist</b>`, 3500);
      this.lbMode = 'wish'; this.setTab('logbook'); this.showPlaces(found);
      return;
    }
    const added = store.addMany(entries);
    const kept = [...dates].flatMap(([d, keys]) => keys.filter(k => store.get(k)?.d && store.get(k).d !== d)).length;
    for (const d of [...dates.keys()].sort((a, b) => whenKey(a).localeCompare(whenKey(b)))) store.dateMany(dates.get(d), d);
    this.closeSheet($('#quick-sheet')); setWhen($('#quick-when'));
    this.qrows = []; $('#quick-text').value = ''; this.renderQuick(); $('#quick-status').textContent = '';
    this.toast(`<b>＋ ${entries.length} place${entries.length === 1 ? '' : 's'} logged</b>${added > entries.length ? ` (plus ${added - entries.length} countries/states)` : ''}${kept ? `<br>${kept} already had a date, so ${kept === 1 ? 'it' : 'they'} kept it` : ''}`, kept ? 5000 : 3500);
    this.celebrate();
    this.lbMode = 'been'; this.setTab('logbook'); this.showPlaces(found);
  }
  /** Turn the map to the places that were just added, so they are seen lighting up. */
  showPlaces(infos) {
    if (this.isPhone()) this.setSheet('half');
    if (infos.length === 1 && infos[0].meta?.bbox) return this.map.fitBBox(infos[0].meta.bbox, { maxZoom: 6 });
    this.map.fitPoints(infos.map(i => i.lngLat).filter(Boolean));
  }

  // ───────────────────────── trip: country → which cities → which sights ─────────────────────────
  /** Opened once when a country is stamped (auto), or any time from the country panel. Every step can be skipped. */
  async openTrip(cid, { auto } = {}) {
    const c = country(cid); if (!c) return;
    if (auto && $$('.sheet').some(s => !s.hidden)) return;           // never stack on another dialog
    if (auto && store.get('c:' + cid)?.g) return;                     // already offered for this country
    const item = store.get('c:' + cid);
    if (item && !item.g) store.set('c:' + cid, { g: 1 });             // offered once; synced with the logbook
    const map = await this.countryCityMap(cid).catch(() => new Map());
    await loadSights().catch(() => {});
    const all = [...map.values()];
    if (auto && !all.length) return;
    // biggest and most-visited first: population, boosted by how many sights the city has
    const score = x => (x.p || 0) * (1 + 2 * cityLandmarks(x.id).length) + (x.cap ? x.p || 0 : 0);
    all.sort((a, b) => score(b) - score(a));
    this.trip = { cid, step: 'cities', picks: [], queue: [], i: 0, q: '', all, cities: 0, seen: new Set(), before: new Set(store.landmarks()), when: '', dateCountry: !!store.get('c:' + cid) && !store.get('c:' + cid).d };
    const t = this.trip;
    $('#trip-sheet').addEventListener('closed', () => store.dateMany([...t.seen].filter(k => !t.before.has(k.slice(2))), t.when), { once: true });   // the sights ticked here
    this.renderTrip();
    $('#toast').classList.remove('show');                              // the "Stamped" note would sit on top of the list
    this.openSheet('trip-sheet', this.isPhone() ? '#trip-skip' : '#trip-q');
  }
  renderTrip() {
    const t = this.trip, card = $('#trip-card'), c = country(t.cid);
    const C = store.settings.colors;
    if (t.step === 'cities') {
      card.innerHTML = `<div class="sheet-head"><h2>${flagHTML(t.cid)} WHICH CITIES?</h2><button class="x" data-close aria-label="Close">✕</button></div>
        <p class="trip-sub">Which cities did you visit in <b>${esc(c.name)}</b>? Pick as many as you like, or skip.</p>
        <div class="field when-field"><span>When? (optional)</span>${whenHTML(t.when, 'When?', 'id="trip-when"')}</div>
        <input class="filter-input" id="trip-q" placeholder="Search cities in ${esc(c.name)}…" autocomplete="off" value="${esc(t.q)}" aria-label="Search cities">
        <div class="trip-picked" id="trip-picked"></div>
        <div class="ck-list trip-list" id="trip-list" style="--ck:${C.city}"></div>
        <div class="trip-foot"><button class="pix-btn ghost" id="trip-skip">Skip</button><button class="pix-btn primary" id="trip-next"></button></div>`;
      const drawList = () => {
        const q = fold(t.q).trim();
        let list = t.all;
        if (q) {
          // as typed first (names that start with it, then contain it); then what they most likely meant ("parsi" → Paris),
          // ahead of the partial matches when it is a much bigger place
          const pre = t.all.filter(x => fold(x.n).startsWith(q)), part = t.all.filter(x => !fold(x.n).startsWith(q) && fold(x.n).includes(q));
          const have = new Set([...pre, ...part]);
          const typos = q.length >= 3 ? fuzzyIn(t.all, x => x.n, q, { weight: x => x.p || 0 }).filter(x => !have.has(x)) : [];
          const big = typos.filter(x => (x.p || 0) >= 20 * Math.max(1, ...part.map(y => y.p || 0)));
          list = [...pre, ...big, ...part, ...typos.filter(x => !big.includes(x))];
        }
        list = list.slice(0, 40);
        $('#trip-list').innerHTML = list.map(x => {
          const logged = store.has('ci:' + x.id), on = logged || t.picks.includes(x.id), n = cityLandmarks(x.id).length;
          const sub = logged ? '✓ in logbook' : [n ? `${n} sight${n === 1 ? '' : 's'}` : '', x.sid ? stateMeta(x.sid)?.name : '', fmtPop(x.p)].filter(Boolean).join(' · ');
          return `<div class="ck ${on ? 'on' : ''} ${logged ? 'locked' : ''}" data-gid="${x.id}" role="checkbox" aria-checked="${on}" tabindex="0"><span class="bx"></span><span class="nm">${esc(x.n)}${x.cap ? ' <span class="cap">★</span>' : ''}</span><span class="sub">${esc(sub)}</span></div>`;
        }).join('') || `<div class="muted">No city called “${esc(t.q)}” in our list for ${esc(c.name)}.</div>`;
        $$('#trip-list .ck').forEach(row => {
          const flip = () => {
            const gid = +row.dataset.gid; if (store.has('ci:' + gid)) return;
            const i = t.picks.indexOf(gid); if (i >= 0) t.picks.splice(i, 1); else t.picks.push(gid);
            row.classList.toggle('on', i < 0); row.setAttribute('aria-checked', i < 0); drawFoot();
          };
          row.onclick = flip;
          row.onkeydown = e => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); flip(); } };
        });
      };
      const drawFoot = () => {
        const byId = new Map(t.all.map(x => [x.id, x]));
        $('#trip-picked').innerHTML = t.picks.map(g => `<button class="tag ci" data-unpick="${g}" title="Remove"><i></i>${esc(byId.get(g)?.n)} ✕</button>`).join('');
        $$('[data-unpick]', card).forEach(b => b.onclick = () => { t.picks = t.picks.filter(g => g !== +b.dataset.unpick); drawList(); drawFoot(); });
        const n = t.picks.length, withSights = t.picks.some(g => cityLandmarks(g).length);
        const next = $('#trip-next');
        next.hidden = !n;
        next.textContent = !n ? '' : `Add ${n} cit${n === 1 ? 'y' : 'ies'}${withSights ? ' ›' : ' ✓'}`;
        $('#trip-skip').textContent = n ? 'Cancel' : t.when ? 'Done' : 'Skip';
      };
      drawList(); drawFoot();
      const inp = $('#trip-q');
      inp.oninput = debounce(() => { if (!inp.isConnected) return; t.q = inp.value; drawList(); }, 90);
      $('#trip-when').onchange = e => {
        t.when = whenChanged(e); drawFoot();
        if (t.dateCountry) store.annotate('c:' + t.cid, { d: t.when });
      };
      $('#trip-skip').onclick = () => this.closeTrip();
      $('#trip-next').onclick = () => this.tripAddCities();
      return;
    }
    // sights for one city at a time
    const gid = t.queue[t.i], city = t.all.find(x => x.id === gid), lms = cityLandmarks(gid);
    const last = t.i === t.queue.length - 1;
    card.innerHTML = `<div class="sheet-head"><h2>BEEN TO ANY OF THESE?</h2><button class="x" data-close aria-label="Close">✕</button></div>
      <p class="trip-sub"><b>${esc(city?.n || '')}</b>${t.queue.length > 1 ? ` · city ${t.i + 1} of ${t.queue.length}` : ''}. Tick the sights you saw.</p>
      <div class="ck-list lm-list trip-list" id="trip-list">${lms.map(l => lmRow(l, { noGo: true })).join('')}</div>
      <div class="trip-foot"><button class="pix-btn ghost" id="trip-back">‹ Back</button><span class="trip-gap"></span><button class="pix-btn ghost" id="trip-skip">${last ? 'Skip' : 'Skip city'}</button><button class="pix-btn primary" id="trip-next">${last ? 'Done ✓' : 'Next city ›'}</button></div>`;
    paintSprites(card);
    lms.forEach(l => t.seen.add('l:' + l.id));
    this.wireLmToggles($('#trip-list'), null, { quiet: true });   // the dialog sums up when it closes
    $('#trip-back').onclick = () => { if (t.i > 0) t.i--; else t.step = 'cities'; this.renderTrip(); };
    const go = () => { if (last) this.closeTrip(true); else { t.i++; this.renderTrip(); $('#trip-next')?.focus(); } };
    $('#trip-skip').onclick = go;
    $('#trip-next').onclick = go;
  }
  async tripAddCities() {
    const t = this.trip;
    const entries = [];
    for (const gid of t.picks) { const info = await this.describe('city', gid, { cid: t.cid }).catch(() => null); if (info) entries.push([info.key, info.data, info.parents]); }
    const before = t.picks.filter(g => store.has('ci:' + g)).length;
    store.addMany(entries); store.dateMany(entries.map(([key]) => key), t.when);
    t.cities += t.picks.length - before;
    t.queue = t.picks.filter(g => cityLandmarks(g).length);
    t.picks = [];
    if (!t.queue.length) return this.closeTrip(true);
    t.step = 'sights'; t.i = 0;
    this.renderTrip();
    $('#trip-next')?.focus();
  }
  closeTrip(done) {
    const t = this.trip;
    this.closeSheet($('#trip-sheet'));
    if (!done || !t) return;
    t.sights = [...t.seen].filter(k => store.has(k) && !t.before.has(k.slice(2))).length;
    const parts = [t.cities && `${t.cities} cit${t.cities === 1 ? 'y' : 'ies'}`, t.sights > 0 && `${t.sights} sight${t.sights === 1 ? '' : 's'}`].filter(Boolean);
    if (parts.length) { this.toast(`<b>＋ Logged ${parts.join(' and ')}</b> in ${esc(country(t.cid)?.name)}`, 3200); this.celebrate(); }
  }

  openSheet(id, focusSel) {
    const el = $('#' + id);
    this._sheetOpener = document.activeElement;
    el.hidden = false;
    // the phone's Back button closes the dialog instead of leaving the site (Android; other browsers don't have this)
    this._back?.destroy(); this._back = null;
    try { if (window.CloseWatcher) { this._back = new CloseWatcher(); this._back.onclose = () => { this._back = null; if (!el.hidden) this.closeSheet(el); }; } } catch { /* not allowed just now */ }
    (focusSel && $(focusSel, el) || $('button, input, textarea, select', el))?.focus();
  }
  closeSheet(el) {
    if (!el.hidden) el.dispatchEvent(new Event('closed'));
    el.hidden = true;
    this._back?.destroy(); this._back = null;
    if (this._sheetOpener?.isConnected) this._sheetOpener.focus();
  }
  openTheme() { this.renderThemeSheet(); this.openSheet('theme-sheet', '.theme-card.active'); }
  renderThemeSheet() {
    const cur = store.settings.theme;
    $('#theme-grid').innerHTML = Object.entries(THEMES).map(([k, t]) => `<button class="theme-card ${k === cur ? 'active' : ''}" data-theme="${k}">
      <span class="pv" style="background:${t.ocean}"><i style="left:14%;top:22%;width:40%;height:44%;background:${t.land};box-shadow:0 0 0 2px ${t.border}"></i><i style="left:52%;top:40%;width:34%;height:40%;background:${store.settings.colors.country};box-shadow:0 0 0 2px ${t.border}"></i></span>${t.label.toUpperCase()}</button>`).join('');
    $$('.theme-card').forEach(b => b.onclick = () => store.setSetting('theme', b.dataset.theme));
    const C = store.settings.colors;
    $('#color-rows').innerHTML = [['country', 'Countries'], ['state', 'States / regions'], ['city', 'Cities'], ['landmark', 'Wonders'], ['wish', 'Wishlist']].map(([k, l]) =>
      `<label class="color-row"><input type="color" data-c="${k}" value="${C[k]}">${l}</label>`).join('') + `<button class="pix-btn small ghost" id="reset-colors">Reset colours</button>`;
    $$('#color-rows input').forEach(i => i.oninput = () => store.setSetting('colors.' + i.dataset.c, i.value));
    $('#reset-colors').onclick = () => { for (const [k, v] of Object.entries(DEFAULT_SETTINGS.colors)) store.setSetting('colors.' + k, v); };
    $('#auto-parents').checked = store.settings.autoParents;
  }

  renderAccountBtn() {
    const u = cloud.user;
    $('#acct-avatar').innerHTML = u?.photo ? `<img src="${esc(u.photo)}" alt="" referrerpolicy="no-referrer">` : (u ? esc((u.name || 'U')[0]) : 'G');
    $('#acct-label').innerHTML = u ? `<span class="sync-dot ${cloud.status}"></span> ${esc((u.name || 'Account').split(' ')[0])}` : 'Sign in';
  }
  openAccount() { if (!cloud.user) prepareSignIn(); this.renderAccount(); this.openSheet('account-sheet', '#g-signin'); }
  renderAccount() {
    const card = $('#account-card'), u = cloud.user;
    const G = `<svg viewBox="0 0 48 48"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>`;
    const head = `<div class="sheet-head"><h2>YOUR ACCOUNT</h2><button class="x" data-close aria-label="Close">✕</button></div>`;
    if (!cloud.enabled) {
      card.innerHTML = `${head}<p class="blurb">Google sign-in isn’t switched on for this copy of the app yet. Your logbook is being <b>saved in this browser</b> in the meantime (and you can export it from 🎨).</p>
        <p class="muted">Once sign-in is on, anything you logged here will be merged into your account the first time you sign in.</p>`;
    } else if (!u) {
      card.innerHTML = `${head}<p class="blurb">Sign in to save your logbook, home base and settings to your Google account, and keep them in sync across your phone and computer.</p>
        <button class="gbtn" id="g-signin" ${cloud.ready && !cloud.failed ? '' : 'disabled'}>${G} ${cloud.failed ? 'Sign-in is unavailable' : cloud.ready ? 'Sign in with Google' : 'Loading…'}</button>
        <p class="muted" style="margin-top:16px">Places you’ve already logged on this device will be merged into your account.</p>
        ${cloud.failed ? `<p class="muted" style="color:var(--c-city)">Could not reach Google sign-in. Check your connection and reload the page.</p>` : ''}`;
      // signIn() is called straight from the click, with nothing awaited first, so the browser lets the window open
      $('#g-signin').onclick = () => {
        signIn().then(user => { if (user) { this.closeSheet($('#account-sheet')); this.toast('Signed in — syncing your logbook ☁️'); } }, e => {
          if (e?.code === 'embed/opened-full-site') { this.closeSheet($('#account-sheet')); this.toast('This browser blocks Google sign-in inside other websites, so the full site opened in a new tab. Sign in there, with the same account everywhere.', 7000); }
          else this.toast('Sign-in failed: ' + esc(e?.message || e?.code || 'unknown'), 6000);
        });
      };
    } else {
      const st = { synced: 'All changes saved to your account', saving: 'Saving…', connecting: 'Connecting…', error: 'Sync problem', off: 'Cloud sync is off', local: '' }[cloud.status] || '';
      const h = store.home;
      card.innerHTML = `${head}<div class="acct-head"><span class="acct-avatar">${u.photo ? `<img src="${esc(u.photo)}" alt="" referrerpolicy="no-referrer">` : esc((u.name || 'U')[0])}</span>
        <div><b style="font-size:18px">${esc(u.name || '')}</b><div class="muted">${esc(u.email || '')}</div><div class="muted" style="margin-top:4px"><span class="sync-dot ${cloud.status}"></span> ${esc(st)}</div></div></div>
        ${cloud.status === 'error' && cloud.lastError ? `<p class="muted" id="sync-error" style="color:var(--c-city)">${esc(cloud.lastError)}</p>` : ''}
        ${cloud.off ? `<div class="p-sec" id="sync-off"><h3>CLOUD SYNC IS OFF</h3><p class="muted">Your Where Have You Been data was deleted from your account. Your logbook is saved in this browser only, and nothing is uploaded until you turn sync back on.</p><button class="pix-btn small primary" id="g-resume">Turn sync back on</button></div>` : ''}
        <div class="p-sec"><h3>HOME BASE</h3><p class="muted">${h ? `🏠 ${esc(h.label)} <button class="pix-btn small ghost" id="acct-home-go">Go</button>` : 'Not set — use 📍 on the map to find yourself and tap “Set home”.'}</p></div>
        <div class="p-sec" ${cloud.off ? 'hidden' : ''}><h3>FRIENDS</h3><p class="muted">${social.me?.username ? `You're <b>@${esc(social.me.username)}</b>.` : 'Pick a username so friends can add you.'} <button class="pix-btn small ghost" id="acct-friends">Open Friends ›</button></p></div>
        <div class="row-btns" style="margin-top:20px"><button class="pix-btn small" id="g-signout">Sign out</button><button class="pix-btn small ghost danger" id="g-delete" ${cloud.off ? 'hidden' : ''}>Delete my Where Have You Been data</button></div>
        <div id="g-delete-confirm" hidden><p class="muted" style="margin-top:14px">This permanently deletes your logbook, friends profile and friend requests from your account, and removes you from your friends’ lists. If you use no other app with this sign-in, the sign-in and your username are deleted too. The logbook saved in this browser stays.</p>
          <div class="row-btns"><button class="pix-btn small danger" id="g-delete-yes">Yes, delete it</button><button class="pix-btn small ghost" id="g-delete-no">Cancel</button></div></div>`;
      if ($('#g-resume')) $('#g-resume').onclick = () => { resumeSync(); this.toast('Cloud sync is back on ☁️'); };
      $('#g-delete').onclick = () => { $('#g-delete-confirm').hidden = false; $('#g-delete').disabled = true; };
      $('#g-delete-no').onclick = () => { $('#g-delete-confirm').hidden = true; $('#g-delete').disabled = false; };
      $('#g-delete-yes').onclick = async () => {
        this._deleting = true; this.renderAccount();
        try {
          const res = await deleteMyCloudData();
          this._deleting = false;
          if (res?.accountDeleted) this.closeSheet($('#account-sheet')); else this.renderAccount();
          this.toast(res?.accountDeleted ? 'Your data and your sign-in were deleted. Your logbook stays in this browser.' : 'Your Where Have You Been data was deleted from your account. You are still signed in, with cloud sync off. Your logbook stays in this browser.', 9000);
        } catch (e) { this._deleting = false; this.renderAccount(); this.toast('Could not delete your data: ' + esc(e?.message || 'unknown'), 7000); }
      };
      if (this._deleting) { $('#g-delete-confirm').hidden = false; $$('#account-card button:not([data-close])').forEach(b => b.disabled = true); $('#g-delete-yes').textContent = 'Deleting…'; }
      $('#acct-friends').onclick = () => { this.closeSheet($('#account-sheet')); this.setTab('friends'); };
      $('#g-signout').onclick = async () => { await signOutUser(); this.toast('Signed out. Your logbook stays on this device.'); };
      const g = $('#acct-home-go'); if (g) g.onclick = () => { $('#account-sheet').hidden = true; this.map.flyTo(h.lon, h.lat, 9); };
    }
  }
}

// ───────────────────────── helpers ─────────────────────────
function debounce(fn, ms) { let t; return () => { clearTimeout(t); t = setTimeout(fn, ms); }; }
/** A town filter that found little: add the towns they most likely meant (typos forgiven), biggest first. */
function withTypos(list, all, q) {
  if (q.length < 3 || list.length >= 3) return list;
  const have = new Set(list);
  return [...list, ...fuzzyIn(all, c => c.n, q, { weight: c => c.p || 0 }).filter(c => !have.has(c))];
}
function keyOf(c) { return ({ country: 'c:', state: 's:', city: 'ci:', landmark: 'l:' })[c.type] + c.id; }
/** A region or city as a checklist row: its name is the checkbox (for keyboards and screen readers), › shows it on the map. */
function ckRow(key, name, sub, style, go, cap) {
  const on = store.isVisited(key);
  return `<div class="ck ${on ? 'on' : ''}" data-key="${key}" data-go="${go}" style="${style}"><span class="bx"></span><span class="nm" role="checkbox" aria-checked="${on}" tabindex="0">${esc(name)}${cap ? ' <span class="cap">★</span>' : ''}</span><span class="sub">${esc(sub || '')}</span><button class="go" title="Show on map" aria-label="Show ${esc(name)} on the map">›</button></div>`;
}
function cityData(c) { return { n: c.n, c: c.cid, s: c.sid, lat: c.lat, lon: c.lon, p: c.p }; }
/** "Paris, Île-de-France and France" */
function listNames(names) { const n = [...new Set(names)].map(x => `<b>${esc(x)}</b>`); return n.length < 2 ? n.join('') : n.slice(0, -1).join(', ') + ' and ' + n[n.length - 1]; }
/** The "show it on the map" button every landmark carries: the only way a landmark list navigates. */
function locBtn(l, cls = 'loc') { return `<button class="${cls}" data-loc="${l.id}" title="Show on map" aria-label="Show ${esc(l.name)} on the map">${ICON.pin}</button>`; }
/** One landmark as a checklist row: tapping it ticks it (data-lmt), the pin shows it on the map. For keyboards and
 *  screen readers the checkbox is the row itself, or its name when the row has a pin (a button can't sit inside a checkbox). */
function lmRow(l, { noGo } = {}) {
  const on = store.has('l:' + l.id), box = `role="checkbox" aria-checked="${on}" tabindex="0"`;
  return `<div class="ck lm-ck ${on ? 'on' : ''}" data-lmt data-key="l:${l.id}" ${noGo ? box + ' ' : ''}style="--ck:var(--c-landmark)"><span class="bx"></span><canvas data-sprite="${l.sprite}"></canvas><span class="nm"${noGo ? '' : ' ' + box}>${esc(l.name)}</span>${l.sight ? '' : '<span class="sub">★ wonder</span>'}${noGo ? '' : locBtn(l, 'go loc')}</div>`;
}
/** A landmark chip (country, region and nearby lists): tap ticks it, the pin shows it on the map. */
function lmChip(l, extra) {
  const on = store.has('l:' + l.id);
  return `<span class="lm-chip-w"><button class="lm-chip ${on ? 'on' : ''}" data-lmt data-key="l:${l.id}" aria-pressed="${on}"><canvas data-sprite="${l.sprite}"></canvas><span>${esc(l.name)}${extra ? `<br><small class="muted">${extra}</small>` : ''}</span></button>${locBtn(l, 'chip-loc')}</span>`;
}
/** "5 countries, 12 cities and 2 wonders." for a year. */
function countWords(y) {
  const some = (n, one, many) => n ? [`${n} ${n === 1 ? one : many}`] : [], w = y.lms.filter(isWonder).length;
  const bits = [...some(y.countries.length, 'country', 'countries'), ...some(y.cities.length, 'city', 'cities'), ...some(w, 'wonder', 'wonders'), ...some(y.lms.length - w, 'city sight', 'city sights')];
  return bits.length > 1 ? `${bits.slice(0, -1).join(', ')} and ${bits.at(-1)}.` : `${bits[0] || 'Nothing yet'}.`;
}
/** A card in the Wonders grid: the real sprite, dimmed until ticked. */
function dexCard(l, no) {
  const on = store.has('l:' + l.id);
  return `<div class="dex-item"><button class="dex-card ${on ? 'on' : ''}" data-lmt data-key="l:${l.id}" aria-pressed="${on}" title="${esc(l.name)} — ${esc(country(l.cc)?.name || '')}"><span class="dex-no">${String(no).padStart(3, '0')}</span><canvas data-sprite="${l.sprite}"></canvas><span class="dex-nm">${esc(l.name)}</span></button>${locBtn(l, 'dex-loc')}</div>`;
}
/** The city, state and country keys of a landmark's place. */
function placeKeys(p) { return [p.ci ? 'ci:' + p.ci : '', p.s ? 's:' + p.s : '', p.c ? 'c:' + p.c : ''].filter(Boolean); }
function drawSprite(c) {
  const key = c.dataset.sprite; if (!key) return;
  if (!spriteReady(key)) return loadSprites().then(() => drawSprite(c), () => {});
  c.getContext('2d').drawImage(renderSprite(key, +(c.dataset.scale || 4)), 0, 0);
  c.removeAttribute('data-sprite');
}
const inView = window.IntersectionObserver && new IntersectionObserver(seen => {
  for (const e of seen) if (e.isIntersecting) { inView.unobserve(e.target); drawSprite(e.target); }
}, { rootMargin: '300px' });
export function paintSprites(root) {
  const list = root.querySelectorAll('canvas[data-sprite]');
  for (const c of list) {
    c.width = c.height = SPRITE_SIZE * (c.dataset.scale || 4);
    // a long list (all 469 wonders) is drawn as it scrolls into view
    if (list.length > 40 && inView) inView.observe(c); else drawSprite(c);
  }
  for (const c of root.querySelectorAll('canvas[data-icon]')) {
    const src = renderIcon(c.dataset.icon, '#fff', 4);
    c.width = src.width; c.height = src.height; c.getContext('2d').drawImage(src, 0, 0);
    c.removeAttribute('data-icon');
  }
}
function hash(s) { let h = 2166136261; for (const ch of s) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }

/** A rubber passport stamp as SVG, unique per country. It carries the month or the year they were there, or no date at all. */
function stampSVG(cid, when, i) {
  const c = country(cid); const name = (c?.name || cid).toUpperCase();
  const h = hash(cid);
  const inks = ['#b4442e', '#2b5aa8', '#2f7d4f', '#7b3f9e', '#a8741a', '#c2185b', '#00695c', '#37474f'];
  const ink = inks[h % inks.length];
  const rot = ((h >> 4) % 25) - 12;
  const shape = (h >> 9) % 4;
  const date = fmtWhen(when);
  const fs = name.length > 20 ? 6.6 : name.length > 15 ? 8 : name.length > 11 ? 9.5 : name.length > 7 ? 11.5 : 13;
  const label = ['ARRIVED', 'ENTRY', 'ADMITTED', 'VISITED'][(h >> 13) % 4];
  const plane = `<g transform="translate(52 ${shape === 1 ? 26 : 22}) scale(1.4)" fill="${ink}"><rect x="2" y="0" width="2" height="7"/><rect x="0" y="2" width="6" height="2"/><rect x="1" y="6" width="4" height="1"/></g>`;
  let frame;
  if (shape === 0) frame = `<circle cx="60" cy="60" r="54" fill="none" stroke="${ink}" stroke-width="4"/><circle cx="60" cy="60" r="46" fill="none" stroke="${ink}" stroke-width="1.5"/>`;
  else if (shape === 1) frame = `<rect x="6" y="18" width="108" height="84" rx="4" fill="none" stroke="${ink}" stroke-width="4"/><rect x="12" y="24" width="96" height="72" fill="none" stroke="${ink}" stroke-width="1.5" stroke-dasharray="4 3"/>`;
  else if (shape === 2) frame = `<ellipse cx="60" cy="60" rx="56" ry="42" fill="none" stroke="${ink}" stroke-width="4"/><ellipse cx="60" cy="60" rx="49" ry="35" fill="none" stroke="${ink}" stroke-width="1.5"/>`;
  else frame = `<polygon points="60,6 107,33 107,87 60,114 13,87 13,33" fill="none" stroke="${ink}" stroke-width="4"/><polygon points="60,14 100,37 100,83 60,106 20,83 20,37" fill="none" stroke="${ink}" stroke-width="1.5"/>`;
  return `<svg viewBox="0 0 120 120" style="transform:rotate(${rot}deg);opacity:${0.78 + ((h >> 17) % 20) / 100}">
    <defs><filter id="rough${i}"><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="${h % 100}"/><feDisplacementMap in="SourceGraphic" scale="1.6"/></filter></defs>
    <g filter="url(#rough${i})">${frame}${plane}
    <text x="60" y="${shape === 1 ? 62 : 64}" text-anchor="middle" font-family="Space Grotesk, sans-serif" font-weight="700" font-size="${fs}" fill="${ink}" letter-spacing="0.5">${esc(name)}</text>
    ${date ? `<text x="60" y="${shape === 1 ? 77 : 80}" text-anchor="middle" font-family="Press Start 2P, monospace" font-size="6.5" fill="${ink}">${esc(date)}</text>` : ''}
    <text x="60" y="${(shape === 1 ? 90 : 93) - (date ? 0 : 12)}" text-anchor="middle" font-family="Space Grotesk, sans-serif" font-weight="600" font-size="7.5" fill="${ink}" letter-spacing="1.5">${label} · ${esc(cid.length === 2 ? cid : '')}</text></g></svg>`;
}
