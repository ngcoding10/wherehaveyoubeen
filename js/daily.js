// Daily wonder: one pixel wonder a day, the same for everyone. Name its country in six guesses by tapping the globe or typing.
// Loaded the first time someone opens it. The rules and the streak are in daily-state.js.
import { GUESSES, today, guess, save, clue, shareText, pool, dayNumber } from './daily-state.js';
import { DATA, country, flagHTML, esc } from './data.js';
import { lmById, catName } from './landmarks.js';
import { store } from './store.js';
import { loadSprites, renderSprite } from './sprites.js';
import { sendText } from './send.js';

const URL_ = new URL('./?daily', location.href.replace(/[?#].*/, '')).href;
const $ = (s, el = document) => el.querySelector(s);

export async function openDaily(ui, opts) {
  if (ui.game) return ui.game;
  await loadSprites();
  return ui.game || new Daily(ui, opts);
}

class Daily {
  constructor(ui, { practice = false } = {}) {
    this.ui = ui; ui.game = this;
    this.opener = document.activeElement;
    this.el = document.createElement('section');
    this.el.className = 'gcard'; this.el.id = 'daily'; this.el.setAttribute('aria-label', 'Daily wonder');
    document.body.appendChild(this.el);
    document.body.classList.add('gaming');
    ui.sel = null; ui.map.closePopup(); ui.map.setSelection(null);
    ui.leaveCompare();
    this.search = $('#search'); this.oldHint = this.search.placeholder;
    this.search.placeholder = 'Type a country…'; this.search.value = '';
    this.unback = ui.onBack(() => this.close());
    this.onKey = e => { if (e.key === 'Escape' && !this.unback && !e.defaultPrevented) this.close(); };
    this.onShow = () => { if (!document.hidden && !this.practice && this.s.day !== dayNumber()) this.start(false); };   // left open past midnight
    document.addEventListener('keydown', this.onKey); document.addEventListener('visibilitychange', this.onShow);
    this.sizer = window.ResizeObserver && new ResizeObserver(() => this.layout()); this.sizer?.observe(this.el);
    this.start(practice);
  }
  start(practice) {
    this.practice = practice; this.pick = null; this.msg = '';
    if (practice) { const p = pool(); let id; do { id = p[Math.floor(Math.random() * p.length)].id; } while (id === this.s?.id); this.s = { day: 0, id, guesses: [], done: 0, streak: 0 }; }
    else { this.s = today(); save(this.s); }
    this.lm = lmById(this.s.id);
    this.paint(); this.draw();
    if (this.s.done) this.reveal(); else this.ui.map.worldView();
  }
  clues() { return this.s.guesses.map(c => ({ cid: c, ...clue(this.lm, c, country(c)?.label || [0, 0]) })); }
  /** Colour the guesses on the globe, from blue (far) to red (close) and green. */
  paint() { this.ui.map.setGame({ colors: Object.fromEntries(this.clues().map(c => [c.cid, c.color])), reveal: !!this.s.done }); }

  /** A tap on the map, or a pick from the search box. */
  tap(d) {
    const cid = d.type === 'country' ? d.id : d.type === 'state' ? DATA.meta.states[d.id]?.cid : d.props?.cid;
    if (this.s.done || !country(cid)) return;
    this.msg = this.s.guesses.includes(cid) ? `You’ve already tried ${country(cid).name}.` : '';
    this.pick = this.msg ? null : cid;
    this.ui.map.setSelection(this.pick ? { type: 'country', id: cid } : null);
    this.draw();
  }
  choose(cid) { this.tap({ type: 'country', id: cid }); if (this.pick) this.ui.map.fitBBox(country(cid).bbox, { label: country(cid).label, maxZoom: 3 }); }
  submit() {
    if (!this.pick) return;
    this.s = guess(this.s, this.lm, this.pick, !this.practice); this.pick = null;
    if (!this.practice) save(this.s);
    this.ui.map.setSelection(null);
    this.paint(); this.fresh = true; this.draw(true); this.fresh = false;
    if (this.s.done) { this.reveal(); if (this.s.done === 1) this.ui.celebrate(); this.ui.refreshDaily?.(); }
  }
  reveal() { this.ui.map.flyTo(this.lm.lon, this.lm.lat, 4); }

  draw(focus) {
    const { s, lm, el } = this, clues = this.clues(), left = GUESSES - s.guesses.length, done = s.done;
    const tries = clues.map(c => `<li style="--w:${c.color}"${this.fresh && c === clues.at(-1) ? ' class="new"' : ''}><span class="g-n">${flagHTML(c.cid)}<b>${esc(country(c.cid)?.name || c.cid)}</b></span><span>${c.right ? 'Right!' : `${c.km.toLocaleString()} km <svg class="g-arrow" viewBox="0 0 24 24" role="img" aria-label="${c.way}" style="transform:rotate(${c.turn}deg)"><path d="M12 2l8 9h-5v11H9V11H4z"/></svg>`}</span></li>`).join('');
    const last = clues.at(-1);
    const hints = [`Kind: ${catName(lm)}`, s.guesses.length >= 2 ? `Name: ${lm.name}` : '', s.guesses.length >= 4 ? lm.blurb : ''].filter(Boolean);
    const head = `<div class="g-head"><canvas id="g-art" width="108" height="108" role="img" aria-label="${done ? esc(lm.name) : 'A pixel picture of today’s wonder'}"></canvas>${done === 1 ? `<span class="g-stamp${this.fresh ? ' new' : ''}" aria-hidden="true">FOUND</span>` : ''}
      <div><div class="g-kick">${this.practice ? 'PRACTICE ROUND' : `DAILY WONDER ${s.day}`}</div>`;
    if (!done) {
      el.innerHTML = `${head}<h2>Which country is this in?</h2>${hints.map(h => `<p class="g-hint">${esc(h)}</p>`).join('')}</div><button class="x" id="g-close" aria-label="Close the game">✕</button></div>
        ${tries ? `<ol class="g-tries" aria-label="Your guesses">${tries}</ol>` : ''}
        <p class="g-say" role="status">${this.msg ? esc(this.msg) : last && !this.pick ? `${last.warmth}: go ${last.way} from the middle of ${esc(country(last.cid).name)}. ${left} ${left === 1 ? 'guess' : 'guesses'} left${s.guesses.length < 4 ? `, and a hint after ${s.guesses.length < 2 ? 2 - s.guesses.length : 4 - s.guesses.length} more` : ''}.` : this.pick ? '' : 'Tap a country on the globe, or type one in the box at the top. You get 6 guesses.'}</p>
        ${this.pick ? `<button class="pix-btn primary g-go" id="g-go">Guess ${esc(country(this.pick).name)}</button>` : ''}`;
      const go = $('#g-go', el); if (go) { go.onclick = () => this.submit(); if (focus !== false) go.focus({ preventScroll: true }); }
    } else {
      const key = 'l:' + lm.id, been = store.has(key), wish = store.isWished(key);
      el.innerHTML = `${head}<h2>${esc(lm.name)}</h2><p class="g-hint">${flagHTML(lm.cc)} ${esc(country(lm.cc).name)}. ${done === 1 ? `You got it in ${s.guesses.length}.` : 'Not this time.'}</p></div><button class="x" id="g-close" aria-label="Close the game">✕</button></div>
        <p class="g-say">${esc(lm.blurb)}</p>
        <ol class="g-tries done">${tries}</ol>
        ${this.practice ? '' : `<p class="g-nums"><span><b>${s.streak}</b> day streak</span><span><b>${s.best}</b> best</span><span><b>${s.won}</b> of ${s.played} solved</span></p>`}
        <div class="row-btns">${this.practice ? '' : '<button class="pix-btn primary" id="g-share">Share result</button>'}<button class="pix-btn ${this.practice ? 'primary' : ''}" id="g-more">${this.practice ? 'Another one' : 'Practice round'}</button></div>
        <div class="row-btns"><button class="pix-btn small ghost" id="g-been" aria-pressed="${been}">${been ? '<span class="gl" aria-hidden="true">✓</span>Collected' : 'I’ve been here'}</button>${been ? '' : `<button class="pix-btn small ghost" id="g-wish" aria-pressed="${wish}">${wish ? '<span class="gl" aria-hidden="true">★</span>On your wishlist' : '<span class="gl" aria-hidden="true">☆</span>Want to go'}</button>`}</div>
        ${this.practice ? '' : `<p class="muted g-next">Next wonder in ${untilMidnight()}.</p>`}`;
      if ($('#g-share', el)) $('#g-share', el).onclick = () => this.share();
      $('#g-more', el).onclick = () => this.start(true);
      $('#g-been', el).onclick = async () => { const info = await this.ui.describe('landmark', lm.id); if (info) { this.ui.toggle(info); this.draw(false); } };
      if ($('#g-wish', el)) $('#g-wish', el).onclick = async () => { const info = await this.ui.describe('landmark', lm.id); if (info) { this.ui.toggleWish(info); this.draw(false); } };
    }
    $('#g-close', el).onclick = () => this.close();
    const x = $('#g-art', el).getContext('2d'); x.imageSmoothingEnabled = false; x.drawImage(renderSprite(lm.sprite, 6), 0, 0);
    this.layout();
  }
  async share() {
    const how = await sendText(shareText(this.s, this.clues(), URL_));
    if (how === 'copied') this.ui.toast('Result copied. Paste it anywhere.'); else if (how === 'failed') this.ui.toast('Couldn’t share from this browser.');
  }
  /** Keep the globe centred in the space the card leaves free. */
  layout() { if (this.ui.isPhone()) { const h = this.el.offsetHeight; document.documentElement.style.setProperty('--sheet-h', h + 'px'); this.ui.map.setBottomPad(h + 10); } }
  close() {
    if (this.closed) return; this.closed = true;
    const { ui } = this; this.unback?.();
    this.sizer?.disconnect(); document.removeEventListener('keydown', this.onKey); document.removeEventListener('visibilitychange', this.onShow);
    this.el.remove(); document.body.classList.remove('gaming'); ui.game = null;
    this.search.placeholder = this.oldHint; this.search.value = '';
    ui.map.setSelection(null); ui.map.setGame(null);
    ui.setSheet('peek'); ui.renderPanel(true); ui.map.worldView();
    if (this.opener?.isConnected) this.opener.focus?.({ preventScroll: true });
  }
}
function untilMidnight() {
  const n = new Date(), m = Math.ceil((new Date(n.getFullYear(), n.getMonth(), n.getDate() + 1) - n) / 60000), h = Math.floor(m / 60);
  return h ? `${h} h ${m % 60} min` : `${m} min`;
}
