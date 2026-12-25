// Optional cloud sync: Google sign-in + Firestore, through the shared core (js/core.js).
// The logbook is stored at whyb_users/{uid} as a JSON string and merged per-place,
// so you can log trips on your phone and laptop and both stay in sync live.
// The backend (security rules, Cloud Functions) lives in github.com/ngcoding10/backend-combination.
import { firebaseConfig, appCheckSiteKey } from './firebase-config.js';
import { createCore, loadSdkFromCdn, wantsEmulator } from './core.js';
import { store } from './store.js';

const APP = 'whyb';
const MAX_BOOK = 950000, MAX_SETTINGS = 20000; // limits in the backend's rules
/** Local testing only: localhost + ?emulator in the address talks to the Firebase emulators. */
const emulator = wantsEmulator(APP);

export const cloud = new EventTarget();
cloud.enabled = !!firebaseConfig || emulator;
cloud.ready = false;    // true once the core is loaded: only then can the sign-in button work
cloud.failed = false;   // the Firebase SDK could not be loaded
cloud.user = null;
cloud.status = 'local'; // local | connecting | synced | saving | error | off
cloud.off = false;      // signed in, but cloud sync is switched off (after "delete my data") until they turn it back on
cloud.lastError = '';

let core = null, loading = null, unsubDoc = null, saveTimer = null, applyingRemote = false, paused = false, pushing = null;

function setStatus(s, msg = '') {
  cloud.status = s; cloud.lastError = s === 'error' ? msg : '';
  cloud.dispatchEvent(new CustomEvent('status', { detail: { status: s, msg } }));
}
const fire = name => cloud.dispatchEvent(new CustomEvent(name));

// After deleting their cloud data a person can stay signed in (another app uses the same sign-in). Sync then
// stays off for them, also after a reload, so nothing is uploaded again until they ask for it.
const LS_SYNC_OFF = 'whyb.syncOff';
const syncOffFor = uid => { try { return localStorage.getItem(LS_SYNC_OFF) === uid; } catch { return false; } };
function setSyncOff(uid) { try { if (uid) localStorage.setItem(LS_SYNC_OFF, uid); else localStorage.removeItem(LS_SYNC_OFF); } catch { /* private mode */ } }

/** The shared core ({ db, F, A, account, … }), or null until initCloud() has finished loading it. */
export const getCore = () => core;

// Firebase is only started for people who use sign-in: it isn't downloaded at page load unless this browser
// has signed in before (or is finishing a redirect sign-in). Everyone else gets it when they open the account
// sheet (prepareSignIn), so the Google window can still open straight from their tap.
const SIGNED_IN_KEY = 'whyb.signedin.v1';   // '1' after a sign-in on this browser, '0' once known signed out
const REDIRECT_KEY = 'whyb.redirect';       // sessionStorage: a sign-in is in flight (it may come back by redirect)
const lsGet = (st, k) => { try { return st.getItem(k); } catch { return null; } };
const lsSet = (st, k, v) => { try { v == null ? st.removeItem(k) : st.setItem(k, v); } catch { /* private mode */ } };

/** Did this browser sign in before? Uses our own flag, or (for sessions from before the flag existed)
 *  looks for a saved Firebase user in the SDK's IndexedDB store without loading the SDK. */
async function hadSession() {
  const flag = lsGet(localStorage, SIGNED_IN_KEY);
  if (flag) return flag === '1';
  let found = false;
  try {
    const dbs = indexedDB.databases ? await indexedDB.databases() : null;
    if (dbs && dbs.some(d => d.name === 'firebaseLocalStorageDb')) {
      found = await new Promise(res => {
        const req = indexedDB.open('firebaseLocalStorageDb');
        req.onerror = () => res(false);
        req.onsuccess = () => {
          const db = req.result;
          try {
            const keys = db.transaction('firebaseLocalStorage', 'readonly').objectStore('firebaseLocalStorage').getAllKeys();
            keys.onsuccess = () => { db.close(); res(keys.result.some(k => String(k).startsWith('firebase:authUser:'))); };
            keys.onerror = () => { db.close(); res(false); };
          } catch { db.close(); res(false); }
        };
      });
    }
  } catch { /* no IndexedDB */ }
  lsSet(localStorage, SIGNED_IN_KEY, found ? '1' : '0');
  return found;
}

/** At boot: start Firebase only for people who already use sign-in. */
export async function bootCloud() {
  if (!cloud.enabled) return null;
  if (emulator || lsGet(sessionStorage, REDIRECT_KEY) || await hadSession()) return initCloud();
  return null;
}

/** Warm up sign-in (call when the person is about to need it, e.g. opens the account sheet). */
export function prepareSignIn() { return initCloud(); }

/** Load Firebase once, so that sign-in can open straight from a click. */
export function initCloud() {
  if (!cloud.enabled) return Promise.resolve(null);
  if (loading) return loading;
  cloud.failed = false;
  loading = (async () => {
    try {
      core = createCore({ appName: APP, sdk: await loadSdkFromCdn(), config: firebaseConfig, appCheckSiteKey, emulator });
      if (emulator) window.__emuSignIn = (email, name) => core.emulatorSignIn(email, name).then(u => u.uid);
      cloud.ready = true; fire('ready');
      core.onUser(user => onUser(user));
    } catch (e) {
      console.warn('Firebase failed to load', e);
      loading = null; cloud.failed = true;
      setStatus('error', 'Could not reach Google sign-in');
      fire('ready');
    }
    return core;
  })();
  return loading;
}

/** True when the app is shown inside another site's page (an iframe), e.g. on ascoding. */
export const EMBEDDED = (() => { try { return window.self !== window.top; } catch { return true; } })();
export const FULL_SITE = location.origin + location.pathname.replace(/index\.html$/, '');

/**
 * Google sign-in. Call it directly from the click handler: nothing is awaited before the sign-in
 * window opens (browsers block it otherwise). Resolves with the person, or null if they closed the window.
 */
export function signIn() {
  if (!core) { const e = new Error('Sign-in is still loading. Try again in a moment.'); e.code = 'not-ready'; return Promise.reject(e); }
  setSyncOff(null); // signing in is asking for sync
  lsSet(sessionStorage, REDIRECT_KEY, '1');
  return core.signInWithGoogle().catch(e => {
    if (core.embedded ?? EMBEDDED) {
      // Inside another site (e.g. ascoding): some browsers (Safari) block sign-in in embedded pages, and
      // Google refuses to load inside a frame, so open the full site in a new tab instead.
      window.open(FULL_SITE, '_blank', 'noopener');
      const err = new Error('Sign-in opened in a new tab'); err.code = 'embed/opened-full-site'; throw err;
    }
    throw e;
  });
}

export async function signOutUser() {
  setSyncOff(null);
  if (core) await core.signOut();
}

/** Turn cloud sync back on after it was switched off by deleting the cloud data. */
export function resumeSync() {
  setSyncOff(null);
  if (core?.user) return onUser(core.user);
}

/**
 * Delete everything this app keeps in the cloud for the signed-in person (logbook, friends profile,
 * friend requests). The copy of the logbook in this browser stays. The sign-in itself is removed (and the
 * person signed out) only when they use no other app on the shared backend. Otherwise they stay signed in
 * with cloud sync off, so nothing is uploaded again until they turn it back on.
 */
export async function deleteMyCloudData() {
  if (!core || !cloud.user) throw new Error('Sign in first');
  paused = true; disconnect();
  fire('pause'); // friends stop listening and publishing, so nothing is written back while deleting
  try {
    await pushing?.catch(() => {});
    const uid = cloud.user.uid;
    const res = await core.deleteMyData(APP); // signs out by itself when the whole account went
    paused = false;
    if (!res?.accountDeleted && core.user?.uid === uid) { setSyncOff(uid); onUser(core.user); }
    return res;
  } catch (e) {
    paused = false; onUser(core.user); // carry on as before
    throw e;
  }
}

async function onUser(user) {
  if (paused && user) return;
  disconnect();
  cloud.user = user ? { uid: user.uid, name: user.name, email: user.email, photo: user.photo } : null;
  cloud.off = !!user && syncOffFor(user.uid);
  lsSet(localStorage, SIGNED_IN_KEY, user ? '1' : '0');
  lsSet(sessionStorage, REDIRECT_KEY, null);
  cloud.dispatchEvent(new CustomEvent('user', { detail: cloud.user }));
  if (!user) { setStatus('local'); return; }
  if (cloud.off) { setStatus('off'); return; } // nothing is read or written until they turn sync back on
  await connect();
}

// The cloud copy is one document that every save replaces, so nothing may be written before that copy has been read and
// merged in: `loaded` is true only while that holds. Going offline or losing the connection sets it back to false, and
// the next save starts with a read again. Otherwise a phone that was offline would erase what a laptop saved meanwhile.
let session = 0;        // goes up on every sign-in, sign-out and pause: anything still running from before is ignored
let loaded = false, connecting = false, retryTimer = null, retryWait = 0;
let unsent = true;      // something here may not be in the cloud copy yet (a page starts out not knowing)

function disconnect() {
  session++; loaded = connecting = false; retryWait = 0; unsent = true;
  if (unsubDoc) { unsubDoc(); unsubDoc = null; }
  clearTimeout(saveTimer); clearTimeout(retryTimer); saveTimer = null;
}
const canSync = () => !!core && !!cloud.user && !paused && !cloud.off;

/** Read the cloud copy, merge it in, upload the result and listen for changes from other devices. */
async function connect() {
  if (connecting || !canSync()) return;
  const mine = session, { db, F } = core, ref = F.doc(db, 'whyb_users', cloud.user.uid);
  connecting = true; loaded = false; clearTimeout(retryTimer);
  setStatus('connecting');
  try {
    const snap = await F.getDoc(ref);
    if (mine !== session) return; // signed out (or switched) while loading
    if (!snap.exists()) unsent = true;
    else {
      const remote = parse(snap.data());
      takeRemote(remote.book);
      if (remote.settings) mergeSettings(remote.settings);
    }
    loaded = true;
    if (unsent || store.ahead) await push(); // upload the merged result (also creates the doc on first sign-in)
    else setStatus('synced');
    retryWait = 0;
  } catch (e) { if (mine === session) fail(e); }
  if (mine !== session) return;
  connecting = false;
  if (!loaded) return;
  unsubDoc?.();
  unsubDoc = F.onSnapshot(ref, s => {
    if (mine !== session || s.metadata.hasPendingWrites || !s.exists()) return;
    let remote; try { remote = parse(s.data()); } catch (e) { return fail(e); }
    takeRemote(remote.book);
    if (store.ahead) schedulePush(); // another device saved without having seen everything that is here
    else if (cloud.status !== 'error' && !saveTimer) setStatus('synced');
  }, err => { if (mine === session) { loaded = false; fail(err); } });
}
function takeRemote(book) { applyingRemote = true; try { store.merge(book); } finally { applyingRemote = false; } }

/** Say what went wrong, and try again by itself when it was the connection. */
function fail(e) {
  console.warn(e);
  if (['unavailable', 'deadline-exceeded', 'aborted', 'internal'].includes(e?.code)) {
    loaded = false;
    clearTimeout(retryTimer);
    retryWait = Math.min(300e3, retryWait * 2 || 15e3);
    retryTimer = setTimeout(connect, retryWait);
  }
  setStatus('error', syncError(e));
}
const OFFLINE = () => Object.assign(new Error('offline'), { code: 'unavailable' });
window.addEventListener('offline', () => { loaded = false; });
window.addEventListener('online', () => { if (canSync()) { retryWait = 0; connect(); } });
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { if (saveTimer) { clearTimeout(saveTimer); saveNow(); } }   // don't leave a change waiting on a page that may never come back
  else if (canSync() && !loaded && navigator.onLine !== false) connect();
});

function syncError(e) {
  if (e?.code === 'too-big') return e.message;
  if (e?.code === 'unreadable') return 'The copy in your account couldn’t be read, so it has been left as it is. Your logbook is safe in this browser.';
  if (e?.code === 'permission-denied') return 'The server refused to save your logbook. Try signing out and back in.';
  if (e?.code === 'unavailable') return 'You seem to be offline. Your logbook is safe in this browser.';
  return e?.message || String(e);
}

function parse(d) {
  let book, settings = null;
  try { book = JSON.parse(d.book || 'null'); }
  catch { throw Object.assign(new Error('unreadable'), { code: 'unreadable' }); }   // never save over a copy we couldn't read
  try { settings = d.settings ? JSON.parse(d.settings) : null; } catch { /* only colours and switches */ }
  return { book, settings };
}
function mergeSettings(s) {
  // only adopt cloud colours/theme if this browser never customised them
  try { if (!localStorage.getItem('whyb.settings.v1') && s) for (const [k, v] of Object.entries(s)) if (k !== 'colors') store.setSetting(k, v); } catch {}
}

function push() {
  if (!canSync()) return Promise.resolve();
  if (navigator.onLine === false) return Promise.reject(OFFLINE());   // a save made offline would wait in line and later replace newer ones
  if (!loaded) return connect();
  const { db, F } = core, uid = cloud.user.uid;
  const book = JSON.stringify(store.snapshot());
  let settings = JSON.stringify(store.settings);
  if (settings.length > MAX_SETTINGS) settings = '{}';
  if (book.length > MAX_BOOK) {
    const e = new Error(`Your logbook is too big to save to your account (${book.length.toLocaleString('en')} of ${MAX_BOOK.toLocaleString('en')} characters). It is still saved in this browser. Shorten some notes, or export a backup from 🎨.`);
    e.code = 'too-big';
    return Promise.reject(e);
  }
  setStatus('saving');
  unsent = false;
  pushing = F.setDoc(F.doc(db, 'whyb_users', uid), {
    book, settings, name: (cloud.user.name || '').slice(0, 200), updatedAt: F.serverTimestamp(),
  }).then(() => { if (cloud.user?.uid === uid) setStatus('synced'); }, e => { unsent = true; throw e; });
  return pushing;
}

function schedulePush() {
  if (applyingRemote || !canSync()) return;
  clearTimeout(saveTimer); unsent = true;
  if (cloud.status !== 'error') setStatus('saving');
  saveTimer = setTimeout(saveNow, 1200);
}
function saveNow() { saveTimer = null; push().catch(fail); }
store.addEventListener('change', schedulePush);
store.addEventListener('settings', schedulePush);
