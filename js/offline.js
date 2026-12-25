// Opening the map without a connection (see sw.js at the top of the site). Loaded after the map is up.
const MORE = [   // used by things you may first try offline, and by the map's own worker (whose files a page can't list)
  'js/landmark-sprites.js', 'js/daily.js', 'js/tick.js', 'js/dates.js', 'js/share.js', 'js/maplink.js', 'js/send.js', 'data/sights.json', 'data/countries.geojson', 'data/meta.json', 'data/cities_major.json',
  ...['Regular', 'Medium', 'Italic'].map(w => `fonts/Noto%20Sans%20${w}/0-255.pbf`), 'fonts/Noto%20Sans%20Regular/256-511.pbf', 'fonts/Noto%20Sans%20Medium/256-511.pbf'];

export async function wireOffline(ui) {
  const say = () => ui.toast('You’re offline. The map still works, and what you add is saved in this browser.', 5000);
  window.addEventListener('offline', say);
  if (navigator.onLine === false) say();
  if (!('serviceWorker' in navigator)) return;
  try {
    await navigator.serviceWorker.register('sw.js');
    const { active } = await navigator.serviceWorker.ready;
    if (navigator.connection?.saveData) return;
    const here = new URL('./', location).href;
    const used = performance.getEntriesByType('resource').map(r => r.name).filter(u => u.startsWith(here));
    active.postMessage({ type: 'keep', urls: [...new Set([here, ...used, ...MORE.map(f => new URL(f, here).href)])] });
  } catch (e) { console.warn('Offline copy not available', e); }   // private browsing, or an old browser
}
