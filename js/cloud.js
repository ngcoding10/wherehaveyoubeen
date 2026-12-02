// Optional cloud sync with Firebase Auth (Google) + Firestore.
// The logbook is stored at users/{uid} as a JSON string and merged per-place,
// so you can log trips on your phone and laptop and both stay in sync live.
import { firebaseConfig } from './firebase-config.js';
import { store } from './store.js';

const V = '12.6.0';
const CDN = `https://www.gstatic.com/firebasejs/${V}`;

export const cloud = new EventTarget();
cloud.enabled = !!firebaseConfig;
cloud.user = null;
cloud.status = 'local'; // local | connecting | synced | saving | error

let fb = null, unsubDoc = null, saveTimer = null, applyingRemote = false;

function setStatus(s, msg) { cloud.status = s; cloud.dispatchEvent(new CustomEvent('status', { detail: { status: s, msg } })); }

async function load() {
  if (fb) return fb;
  const [app, auth, fs] = await Promise.all([
    import(`${CDN}/firebase-app.js`), import(`${CDN}/firebase-auth.js`), import(`${CDN}/firebase-firestore.js`),
  ]);
  const a = app.initializeApp(firebaseConfig);
  fb = { app: a, auth: auth.getAuth(a), db: fs.getFirestore(a), A: auth, F: fs };
  // local testing only: http://localhost:…/?emulator=1 talks to the Firebase emulators instead of the real project
  if (EMULATOR) {
    auth.connectAuthEmulator(fb.auth, 'http://127.0.0.1:9099', { disableWarnings: true });
    fs.connectFirestoreEmulator(fb.db, '127.0.0.1', 8080);
    window.__emuSignIn = async (email, name) => {
      const pw = 'test-password-123';
      let cred;
      try { cred = await auth.signInWithEmailAndPassword(fb.auth, email, pw); }
      catch { cred = await auth.createUserWithEmailAndPassword(fb.auth, email, pw); await auth.updateProfile(cred.user, { displayName: name || email }); }
      return cred.user.uid;
    };
  }
  return fb;
}
/** The loaded Firebase SDK + app instances (for other modules such as friends). */
export const getFirebase = load;

// Firebase is only started for people who use sign-in: it isn't downloaded at page load unless this browser
// has signed in before (or is finishing a redirect sign-in). Everyone else gets it when they open sign-in.
const SIGNED_IN_KEY = 'whyb.signedin.v1';   // '1' after a sign-in on this browser, '0' once known signed out
const REDIRECT_KEY = 'whyb.redirect';       // sessionStorage: a redirect sign-in is in flight
const lsGet = (st, k) => { try { return st.getItem(k); } catch { return null; } };
const lsSet = (st, k, v) => { try { v == null ? st.removeItem(k) : st.setItem(k, v); } catch { /* private mode */ } };
const EMULATOR = location.hostname === 'localhost' && new URLSearchParams(location.search).has('emulator');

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

let started = null;
/** Load Firebase and start listening for the signed-in user (once). */
function start() {
  if (!started) started = (async () => {
    const { auth, A } = await load();
    A.onAuthStateChanged(auth, user => onUser(user));
    // finish a redirect sign-in (used on mobile where popups get blocked); this loads Google's auth iframe,
    // so it only runs when a redirect is actually in flight
    if (lsGet(sessionStorage, REDIRECT_KEY)) { lsSet(sessionStorage, REDIRECT_KEY, null); A.getRedirectResult(auth).catch(() => {}); }
  })().catch(e => {
    started = null;
    console.warn('Firebase failed to load', e);
    setStatus('error', 'Could not reach Google sign-in');
    throw e;
  });
  return started;
}

export async function initCloud() {
  if (!cloud.enabled) return;
  if (EMULATOR || lsGet(sessionStorage, REDIRECT_KEY) || await hadSession()) await start().catch(() => {});
}

/** Warm up sign-in (call when the user is about to need it, e.g. opens the account sheet), so the Google
 *  popup can open straight from their tap. */
export function prepareSignIn() {
  if (cloud.enabled) start().catch(() => {});
}

export async function signIn() {
  if (!cloud.enabled) throw new Error('not-configured');
  await start();
  const { auth, A } = await load();
  const provider = new A.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  try { await A.signInWithPopup(auth, provider); }
  catch (e) {
    const cancelled = /popup-closed-by-user|cancelled-popup-request|user-cancelled/.test(e?.code || '');
    if (EMBEDDED && !cancelled) {
      // Inside another site (e.g. ascoding): some browsers (Safari) block sign-in in embedded pages, and
      // Google refuses to load inside a frame, so open the full site in a new tab instead of redirecting.
      window.open(FULL_SITE, '_blank', 'noopener');
      const err = new Error('Sign-in opened in a new tab'); err.code = 'embed/opened-full-site'; throw err;
    }
    if (e?.code === 'auth/popup-blocked' || e?.code === 'auth/operation-not-supported-in-this-environment') {
      lsSet(sessionStorage, REDIRECT_KEY, '1');
      await A.signInWithRedirect(auth, provider);
    } else throw e;
  }
}

/** True when the app is shown inside another site's page (an iframe), e.g. on ascoding. */
export const EMBEDDED = (() => { try { return window.self !== window.top; } catch { return true; } })();
export const FULL_SITE = location.origin + location.pathname.replace(/index\.html$/, '');

export async function signOutUser() {
  if (!fb) return;
  await fb.A.signOut(fb.auth);
}

async function onUser(user) {
  cloud.user = user ? { uid: user.uid, name: user.displayName, email: user.email, photo: user.photoURL } : null;
  lsSet(localStorage, SIGNED_IN_KEY, user ? '1' : '0');
  cloud.dispatchEvent(new CustomEvent('user', { detail: cloud.user }));
  if (unsubDoc) { unsubDoc(); unsubDoc = null; }
  if (!user) { setStatus('local'); return; }
  setStatus('connecting');
  const { db, F } = fb;
  const ref = F.doc(db, 'users', user.uid);
  try {
    const snap = await F.getDoc(ref);
    if (snap.exists()) {
      const remote = parse(snap.data());
      applyingRemote = true; store.merge(remote.book); applyingRemote = false;
      if (remote.settings) mergeSettings(remote.settings);
    }
    await push(); // upload the merged result (also creates the doc on first sign-in)
    unsubDoc = F.onSnapshot(ref, s => {
      if (s.metadata.hasPendingWrites || !s.exists()) return;
      const remote = parse(s.data());
      applyingRemote = true; store.merge(remote.book); applyingRemote = false;
      setStatus('synced');
    }, err => setStatus('error', err.message));
    setStatus('synced');
  } catch (e) {
    console.warn(e);
    setStatus('error', e.code === 'permission-denied' ? 'Firestore rules blocked the save (see README)' : e.message);
  }
}

function parse(d) {
  try { return { book: JSON.parse(d.book || 'null'), settings: d.settings ? JSON.parse(d.settings) : null }; }
  catch { return { book: null }; }
}
function mergeSettings(s) {
  // only adopt cloud colours/theme if this browser never customised them
  try { if (!localStorage.getItem('whyb.settings.v1') && s) for (const [k, v] of Object.entries(s)) if (k !== 'colors') store.setSetting(k, v); } catch {}
}

async function push() {
  if (!fb || !cloud.user) return;
  const { db, F } = fb;
  setStatus('saving');
  await F.setDoc(F.doc(db, 'users', cloud.user.uid), {
    book: JSON.stringify(store.snapshot()),
    settings: JSON.stringify(store.settings),
    name: cloud.user.name || '', updatedAt: F.serverTimestamp(),
  });
  setStatus('synced');
}

function schedulePush() {
  if (!cloud.user || applyingRemote) return;
  clearTimeout(saveTimer);
  setStatus('saving');
  saveTimer = setTimeout(() => push().catch(e => setStatus('error', e.message)), 1200);
}
store.addEventListener('change', schedulePush);
store.addEventListener('settings', schedulePush);
