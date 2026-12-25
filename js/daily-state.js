// The daily wonder: which one it is today, what has been guessed, and the streak. No page code in here, so it can be tested
// on its own. Saved under its own name (whyb.daily.v1); the logbook is never touched.
import { LANDMARKS } from './landmarks.js';
import { haversine } from './data.js';

export const GUESSES = 6;
const KEY = 'whyb.daily.v1', DAY = 864e5, FIRST = Date.UTC(2026, 11, 24);   // puzzle 1 was 25 December 2026

// Left out: Antarctica (no country to name) and two sites whose country is disputed.
const SKIP = new Set(['antarctic-peninsula', 'erebus', 'jerusalem', 'nativity']);
// On a border, spread over several countries, or in a territory: any of these is right too.
const ALSO = { iguazu: ['BR'], everest: ['CN'], 'victoria-falls': ['ZW'], niagara: ['US'], titicaca: ['BO'], 'mont-blanc': ['IT'], matterhorn: ['IT'], 'dead-sea': ['IL', 'PS'],
  k2: ['CN'], sundarbans: ['IN'], bialowieza: ['BY'], gobi: ['CN'], zugspitze: ['AT'], 'fitz-roy': ['CL'], valdivian: ['AR'], pantanal: ['BO', 'PY'], 'atlantic-forest': ['AR', 'PY'],
  'borneo-rainforest': ['ID', 'BN'], amazon: ['PE', 'CO', 'EC', 'BO', 'VE', 'GY', 'SR'], 'congo-rainforest': ['CG', 'CM', 'GA', 'CF'],
  'victoria-peak': ['CN'], 'st-pauls-macau': ['CN'], ilulissat: ['DK'], 'bora-bora': ['FR'], 'el-morro': ['US'] };

const hash = s => { let h = 2166136261; for (const ch of s) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995); return (h ^ h >>> 15) >>> 0; };
let order = null;
/** Every playable wonder in one shuffled order that is the same for everybody. */
export const pool = () => order ||= LANDMARKS.filter(l => !SKIP.has(l.id)).sort((a, b) => hash(a.id) - hash(b.id));

/** Today's puzzle number, by the player's own calendar: it changes at their midnight. */
export const dayNumber = (d = new Date()) => Math.round((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - FIRST) / DAY);
export const wonderOf = day => { const p = pool(); return p[((day - 1) % p.length + p.length) % p.length]; };
export const isRight = (l, cid) => cid === l.cc || !!ALSO[l.id]?.includes(cid);

export function load() {
  let s = null; try { s = JSON.parse(localStorage.getItem(KEY)); } catch { /* start again */ }
  if (!s || typeof s !== 'object' || Array.isArray(s)) s = {};
  const n = k => Number.isFinite(s[k]) ? s[k] : 0;
  return { day: n('day'), id: typeof s.id === 'string' ? s.id : '', guesses: Array.isArray(s.guesses) ? s.guesses.filter(g => typeof g === 'string').slice(0, GUESSES) : [],
    done: n('done'), streak: n('streak'), best: n('best'), played: n('played'), won: n('won'), last: n('last') };
}
export function save(s) { try { localStorage.setItem(KEY, JSON.stringify(s)); return true; } catch { return false; } }

/** The state for today: yesterday's guesses are cleared, and a missed day ends the streak. */
export function today(day = dayNumber()) {
  const s = load();
  if (s.day !== day || !pool().some(l => l.id === s.id)) Object.assign(s, { day, id: wonderOf(day).id, guesses: [], done: 0 });
  if (s.last < day - 1 || s.last > day) s.streak = 0;
  return s;
}
/** Make a guess. Returns the new state; `counts` is false for a practice round, which leaves the streak alone. */
export function guess(s, l, cid, counts = true) {
  if (s.done || s.guesses.includes(cid)) return s;
  s = { ...s, guesses: [...s.guesses, cid] };
  s.done = isRight(l, cid) ? 1 : s.guesses.length >= GUESSES ? -1 : 0;
  if (s.done && counts) {
    s.played++;
    if (s.done === 1) { s.won++; s.streak++; s.last = s.day; s.best = Math.max(s.best, s.streak); } else s.streak = 0;
  }
  return s;
}

const ARROWS = ['⬆️', '↗️', '➡️', '↘️', '⬇️', '↙️', '⬅️', '↖️'], WAYS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
/** How far off a guess is: from the middle of the guessed country to the wonder. */
export function clue(l, cid, label) {
  if (isRight(l, cid)) return { right: true, km: 0, square: '🟩', color: '#3ddc84' };
  const [lon, lat] = label, r = Math.PI / 180, dl = (l.lon - lon) * r;
  const km = haversine(lat, lon, l.lat, l.lon);
  const b = Math.atan2(Math.sin(dl) * Math.cos(l.lat * r), Math.cos(lat * r) * Math.sin(l.lat * r) - Math.sin(lat * r) * Math.cos(l.lat * r) * Math.cos(dl));
  const i = (Math.round(b / (Math.PI / 4)) + 8) % 8;
  const [square, color, warmth] = km < 1000 ? ['🟥', '#ef4444', 'Very close'] : km < 3000 ? ['🟧', '#f97316', 'Close'] : km < 6000 ? ['🟨', '#facc15', 'Warmer'] : ['🟦', '#60a5fa', 'Far off'];
  return { right: false, km: Math.round(km), arrow: ARROWS[i], way: WAYS[i], turn: Math.round(b / r + 360) % 360, square, color, warmth };
}
/** What gets shared: the squares, never the answer. */
export function shareText(s, clues, url) {
  return `Daily Wonder ${s.day}: ${s.done === 1 ? s.guesses.length : 'X'}/${GUESSES}\n${clues.map(c => c.square + (c.arrow || '')).join(' ')}${s.streak > 1 ? `\n🔥 ${s.streak} days in a row` : ''}\n${url}`;
}
