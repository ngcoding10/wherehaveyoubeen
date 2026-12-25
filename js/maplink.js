// A link that carries your map in it, so someone can put it next to theirs. No account, and nothing is uploaded: the places
// are written into the part of the address after the #, which browsers don't send to the website.
// Only countries (been and wishlist) and three totals go in. Never notes, dates, cities by name or where home is.
import { store } from './store.js';
import { DATA, UN195, country, flagHTML, esc } from './data.js';
import { computeStats } from './stats.js';
import { sendText, canShareMenu } from './send.js';

const $ = (s, el = document) => el.querySelector(s);
const HERE = () => location.href.replace(/[?#].*/, '');

// m=1.<two-letter codes>.<three-letter codes>.<wishlist, both kinds with a dash between>.<states>-<cities>-<wonders>
export function encode({ been, wish = [], totals = [0, 0, 0] }) {
  const two = l => l.filter(c => /^[A-Z]{2}$/.test(c)).sort().join(''), three = l => l.filter(c => /^[A-Z]{3}$/.test(c)).sort().join('');
  return `m=1.${two(been)}.${three(been)}.${two(wish)}-${three(wish)}.${totals.map(n => Math.max(0, n | 0)).join('-')}`;
}
/** The map in a link, or null. `known` says which codes are on our map; anything else in there is dropped. */
export function decode(hash, known) {
  const m = /^#?m=1\.([A-Z]*)\.([A-Z]*)\.([A-Z]*)-([A-Z]*)(?:\.(\d{1,5})-(\d{1,6})-(\d{1,4}))?/.exec(hash || '');
  if (!m) return null;
  const cut = (s, n) => s.match(new RegExp(`.{${n}}`, 'g')) || [], list = (a, b) => [...new Set([...cut(a || '', 2), ...cut(b || '', 3)])].filter(known);
  const been = list(m[1], m[2]), wish = list(m[3], m[4]).filter(c => !been.includes(c));
  return been.length || wish.length ? { been, wish, totals: [+m[5] || 0, +m[6] || 0, +m[7] || 0] } : null;
}
export function myLink() {
  const st = computeStats();
  return `${HERE()}#${encode({ been: store.visitedCountries(), wish: store.wishEntries().map(([k]) => k).filter(k => k.startsWith('c:')).map(k => k.slice(2)), totals: [st.states, st.cities, st.lms] })}`;
}
export async function shareLink(ui) {
  const n = store.visitedCountries().filter(c => UN195.has(c)).length;
  const how = await sendText(`${n ? `I’ve been to ${n} ${n === 1 ? 'country' : 'countries'}. ` : ''}See my map and compare it with yours: ${myLink()}`);
  if (how === 'copied') ui.toast('Link copied. Send it to anyone.'); else if (how === 'failed') ui.toast('Couldn’t share from this browser.');
}

/** Open the map in the address bar, next to the reader's own. */
export function openMapLink(ui, hash = location.hash) {
  const them = decode(hash, c => !!DATA.meta.countries[c]);
  if (!them) return false;
  ui.game?.close(); ui.leaveCompare();
  ui.mapLink = new MapLink(ui, them);
  return true;
}
class MapLink {
  constructor(ui, them) {
    this.ui = ui; this.them = them;
    this.el = document.createElement('section');
    this.el.className = 'gcard'; this.el.id = 'map-link'; this.el.setAttribute('aria-label', 'A friend’s map');
    document.body.appendChild(this.el); document.body.classList.add('gaming');
    this.unback = ui.onBack(() => this.close());
    ui.sel = null; ui.map.closePopup(); ui.map.setSelection(null);
    this.sizer = window.ResizeObserver && new ResizeObserver(() => this.layout()); this.sizer?.observe(this.el);
    this.onChange = () => this.draw(); store.addEventListener('change', this.onChange);
    this.draw(); this.layout();
    const at = them.been.length ? them.been : them.wish;
    const points = at.map(c => country(c).label), m = ui.map.map;
    ui.map.fitPoints(points, { maxZoom: 3 });
    const turn = () => setTimeout(() => { if (!this.closed && !this.touched) ui.map.turn(points); }, 1600);
    m.getCanvasContainer().addEventListener('pointerdown', () => { this.touched = true; }, { once: true });
    if (m.isEasing()) m.once('moveend', turn); else turn();
  }
  draw() {
    const { them, ui } = this, mine = store.visitedCountries().filter(c => country(c)), has = new Set(mine), theirs = new Set(them.been);
    const both = them.been.filter(c => has.has(c)), only = them.been.filter(c => !has.has(c)), me = mine.filter(c => !theirs.has(c));
    const myWish = new Set(store.wishEntries().map(([k]) => k)), together = them.wish.filter(c => myWish.has('w:c:' + c) || myWish.has('c:' + c));
    ui.map.setCompare({ uid: 'link', mine, theirs: them.been, plain: !mine.length });
    const un = them.been.filter(c => UN195.has(c)).length, name = c => country(c).name, sort = l => l.slice().sort((a, b) => name(a).localeCompare(name(b)));
    const [states, cities, wonders] = them.totals;
    const chips = (l, add) => `<div class="g-flags">${sort(l).map(c => `<button class="tag" data-c="${c}">${flagHTML(c)}${esc(name(c))}${add && store.isWished('c:' + c) ? ' ★' : ''}</button>`).join('')}</div>`;
    this.el.innerHTML = `<div class="g-head"><div><div class="g-kick">SOMEONE SHARED THEIR MAP</div><h2>${un} ${un === 1 ? 'country' : 'countries'}</h2>
        <p class="g-hint">${[states && `${states} states and regions`, cities && `${cities} ${cities === 1 ? 'city' : 'cities'}`, wonders && `${wonders} wonders`].filter(Boolean).join(', ') || 'on their map so far'}</p></div><button class="x" id="g-close" aria-label="Close this map">✕</button></div>
      ${mine.length ? `<p class="g-key"><span><i class="sw both"></i><b>${both.length}</b> both of you</span><span><i class="sw them"></i><b>${only.length}</b> only them</span><span><i class="sw you"></i><b>${me.length}</b> only you</span></p>
        ${together.length ? `<p class="g-say">You both want to go to ${esc(sort(together).map(name).join(', '))}.</p>` : ''}
        ${only.length ? `<h3>They’ve been, you haven’t</h3><p class="muted">Tap one to put it on your wishlist.</p>${chips(only, true)}` : '<p class="g-say">You’ve been everywhere they have.</p>'}`
      : `<p class="g-say">Mark the places you’ve been and see how many you share. It’s free, with no sign-up.</p>`}
      <div class="row-btns"><button class="pix-btn primary" id="g-main">${mine.length ? (canShareMenu() ? 'Send mine back' : 'Copy a link to mine') : 'Make my own map'}</button>${mine.length ? '<button class="pix-btn ghost" id="g-own">My map</button>' : ''}</div>`;
    $('#g-close', this.el).onclick = () => this.close();
    const own = $('#g-own', this.el); if (own) own.onclick = () => this.close();
    $('#g-main', this.el).onclick = () => { if (mine.length) shareLink(ui); else { this.close(); ui.openQuick(); } };
    for (const b of this.el.querySelectorAll('[data-c]')) b.onclick = async () => { const info = await ui.describe('country', b.dataset.c); const top = this.el.scrollTop; ui.toggleWish(info); this.el.scrollTop = top; };
  }
  layout() { if (this.ui.isPhone()) { const h = this.el.offsetHeight; document.documentElement.style.setProperty('--sheet-h', h + 'px'); this.ui.map.setBottomPad(h + 10); } }
  tap() { /* looking, not logging */ }
  close() {
    if (this.closed) return; this.closed = true; this.unback?.();
    this.sizer?.disconnect(); store.removeEventListener('change', this.onChange);
    this.el.remove(); document.body.classList.remove('gaming'); this.ui.mapLink = null;
    if (/^#m=/.test(location.hash)) history.replaceState(null, '', location.pathname + location.search);
    this.ui.map.setCompare(null); this.ui.setSheet('peek'); this.ui.renderPanel(true); this.ui.map.worldView();
  }
}
