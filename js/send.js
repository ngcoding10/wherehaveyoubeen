// Send something from the page: the phone's own share menu, or the clipboard on a computer.
export const canShareMenu = () => !!navigator.share && matchMedia('(pointer: coarse)').matches;
/** 'shared', 'copied', 'cancelled' or 'failed'. */
export async function sendText(text) {
  if (canShareMenu()) {
    try { await navigator.share({ text }); return 'shared'; }
    catch (e) { if (e?.name === 'AbortError') return 'cancelled'; }   // closed the menu; anything else: copy instead
  }
  return (await copyText(text)) ? 'copied' : 'failed';
}
export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* older browser, or not allowed: the old way */ }
  const t = document.createElement('textarea'); t.value = text; t.readOnly = true; t.style.cssText = 'position:fixed;top:0;opacity:0;font-size:16px';
  document.body.appendChild(t); t.select();
  let ok = false; try { ok = document.execCommand('copy'); } catch { /* no way to copy */ }
  t.remove(); return ok;
}
