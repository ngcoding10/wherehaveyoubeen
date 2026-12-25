// Keeping the logbook safe, as far as the person can see it: the warning when the browser won't save, the notice
// after a damaged save, backup files out and in, Reset with an undo, and the reminder for people without an account.
import { store } from './store.js';
import { cloud } from './cloud.js';

const $ = (s, el = document) => el.querySelector(s);
const LS_BACKUP = 'whyb.backup.v1';   // when the last backup was made or the reminder was put away (ms)
const DAY = 864e5;
const places = n => `${n.toLocaleString('en')} place${n === 1 ? '' : 's'}`;
const read = k => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k, v) => { try { localStorage.setItem(k, v); } catch { /* storage is full or blocked */ } };

const isApple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const isInstalled = () => navigator.standalone === true || window.matchMedia('(display-mode: standalone)').matches;

/** Save a file to the device. An iPhone home-screen app can't download, so there it goes through the share sheet. */
export async function saveFile(blob, name) {
  if (isApple && isInstalled()) {
    const file = new File([blob], name, { type: blob.type });
    if (navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file] }); return true; } catch (e) { if (e.name === 'AbortError') return false; }
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  return true;
}

/** Download the whole logbook as a file that Import reads back. */
export async function downloadBackup() {
  const now = new Date().toISOString();
  const blob = new Blob([JSON.stringify({ app: 'where-have-you-been', exported: now, logbook: store.snapshot() }, null, 1)], { type: 'application/json' });
  if (await saveFile(blob, `logbook-${now.slice(0, 10)}.json`)) write(LS_BACKUP, String(Date.now()));
}

/** Read a backup file into the logbook. Resolves with what to tell the person. */
export async function importFile(file) {
  let book;
  try { const j = JSON.parse(await file.text()); book = j?.logbook || j; } catch { /* not JSON */ }
  const ok = book && typeof book === 'object' && book.items && typeof book.items === 'object' && !Array.isArray(book.items);
  if (!ok) return 'That file isn’t a logbook backup, so nothing was changed.';
  const { added, same, skipped } = store.importBook(book);
  const parts = [added ? `<b>${places(added)} brought back ✓</b>` : same ? 'Everything in that backup is already in your logbook.' : 'That backup has no places in it.'];
  if (added && same) parts.push(`${same.toLocaleString('en')} already here`);
  if (skipped) parts.push(`${skipped.toLocaleString('en')} left out (not places)`);
  return parts.join(' · ');
}

/** Ask the browser to keep this site's data when it clears space. Chrome and Safari decide on their own; Firefox
 *  would put a question in front of the person, so it isn't asked there. */
let asked = false;
function askToKeep() {
  if (asked || /firefox/i.test(navigator.userAgent)) return;
  asked = true;
  navigator.storage?.persist?.().catch(() => {});
}

export function wireBackup(ui) {
  $('#export-btn').onclick = () => downloadBackup();
  $('#import-btn').onclick = () => $('#import-file').click();
  $('#import-file').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    ui.toast(await importFile(f), 6000);
    e.target.value = '';
  };
  $('#clear-btn').onclick = () => {
    const n = Object.keys(store.book.items).length;
    if (!n) return ui.toast('Your logbook is already empty.');
    if (!confirm(`Erase all ${places(n)} in your logbook? (Signed-in accounts sync this erase too.)`)) return;
    const before = store.clear();
    ui.toast(`Logbook cleared. <button class="t-undo" data-undo>Undo</button>`, 15000);
    $('#toast [data-undo]').onclick = () => { store.restore(before); ui.toast(`↩ ${places(before.size)} back in your logbook`); };
  };

  const bar = $('#save-alert');
  const show = (html, wire) => { bar.innerHTML = html; bar.hidden = false; wire(); };
  const failing = () => show(`<span><b>Your last changes aren’t saved.</b> This browser refused to store them (its storage is full or switched off). Keep this page open and download a backup.</span>
    <button class="pix-btn small primary" data-dl>Download backup</button>`, () => { $('[data-dl]', bar).onclick = () => downloadBackup(); });
  store.addEventListener('saving', e => { if (e.detail.ok) bar.hidden = true; else failing(); });
  store.addEventListener('change', askToKeep, { once: true });
  if (store.recovered) {
    show(`<span><b>Your saved logbook was damaged.</b> ${store.recovered.places ? `${places(store.recovered.places)} could still be read and ${store.recovered.places === 1 ? 'is' : 'are'} back on the map.` : 'No places could be read from it.'} If you have a backup file, import it in Settings to add anything that is missing.</span>
      <button class="pix-btn small primary" data-imp>Import backup</button><button class="pix-btn small ghost" data-ok>OK</button>`, () => {
      $('[data-imp]', bar).onclick = () => { bar.hidden = true; $('#import-file').click(); };
      $('[data-ok]', bar).onclick = () => { bar.hidden = true; };
    });
  }
}

/** A reminder for people without an account once there is something to lose. Empty when there's nothing to say. */
export function backupHint() {
  const n = Object.keys(store.book.items).length;
  if (cloud.user || !cloud.enabled || n < 5 || Date.now() - (+read(LS_BACKUP) || 0) < 60 * DAY) return '';
  const why = isApple && !isInstalled() ? 'Safari can delete it if you don’t open this page for a week.' : 'Clearing your browser data would erase it.';
  return `<div class="hint" data-hint><p><b>Saved only on this device.</b> ${why}</p>
    <div class="row-btns"><button class="pix-btn small" data-hint-in>Sign in</button><button class="pix-btn small ghost" data-hint-dl>Save a backup</button><button class="pix-btn small ghost" data-hint-no>Not now</button></div></div>`;
}
export function wireHint(root, ui) {
  const el = $('[data-hint]', root); if (!el) return;
  $('[data-hint-in]', el).onclick = () => ui.openAccount();
  $('[data-hint-dl]', el).onclick = async () => { await downloadBackup(); if (backupHint() === '') el.remove(); };
  $('[data-hint-no]', el).onclick = () => { write(LS_BACKUP, String(Date.now())); el.remove(); };
}
