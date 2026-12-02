// Analytics + error monitoring loader. Fill in the IDs below to switch them on; empty = nothing is loaded.
// Loaded with `defer` on every page and only starts after the page has loaded and gone idle,
// so it never delays the first paint or the map.
(function () {
  var ANALYTICS = {
    GA_ID: '',       // Google Analytics 4 measurement ID, e.g. 'G-XXXXXXXXXX'
    SENTRY_DSN: '',  // Sentry DSN, e.g. 'https://abc123@o0.ingest.sentry.io/0'
  };

  // Google Consent Mode v2: ad + analytics storage start "denied" in the EEA, UK and Switzerland.
  // A consent banner (e.g. AdSense's own consent message) updates this with gtag('consent', 'update', ...).
  window.dataLayer = window.dataLayer || [];
  window.gtag = window.gtag || function () { window.dataLayer.push(arguments); };
  var EEA_UK_CH = ['AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IE', 'IT', 'LV', 'LT', 'LU',
    'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE', 'IS', 'LI', 'NO', 'GB', 'CH'];
  var denied = { ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied', analytics_storage: 'denied' };
  gtag('consent', 'default', Object.assign({ region: EEA_UK_CH, wait_for_update: 500 }, denied));
  gtag('consent', 'default', { ad_storage: 'granted', ad_user_data: 'granted', ad_personalization: 'granted', analytics_storage: 'granted' });

  if (!ANALYTICS.GA_ID && !ANALYTICS.SENTRY_DSN) return;

  function addScript(src, attrs) {
    var s = document.createElement('script');
    s.src = src; s.async = true;
    for (var k in attrs || {}) s.setAttribute(k, attrs[k]);
    document.head.appendChild(s);
    return s;
  }
  function start() {
    if (ANALYTICS.GA_ID) {
      addScript('https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(ANALYTICS.GA_ID));
      gtag('js', new Date());
      gtag('config', ANALYTICS.GA_ID, { anonymize_ip: true });
    }
    if (ANALYTICS.SENTRY_DSN) {
      addScript('https://browser.sentry-cdn.com/8.55.0/bundle.min.js', {
        crossorigin: 'anonymous', integrity: 'sha384-BlRl+vkcjdIA/AKRb8zWtiqlVVXepUsSv0+vho7ZMUTsNudEyQjGUKo9W86Hc1EC',
      }).onload = function () {
        if (window.Sentry) window.Sentry.init({ dsn: ANALYTICS.SENTRY_DSN, sampleRate: 1, tracesSampleRate: 0 });
      };
    }
  }
  function whenIdle() { (window.requestIdleCallback || function (f) { setTimeout(f, 1500); })(start, { timeout: 5000 }); }
  if (document.readyState === 'complete') whenIdle();
  else window.addEventListener('load', whenIdle, { once: true });
})();
