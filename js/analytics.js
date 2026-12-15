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

// Google AdSense. Empty ADSENSE_CLIENT = no ads and nothing loads. Set it (and AD_SLOTS) with
// `python3 tools/go_live.py --adsense ca-pub-... --slot NAME=ID` rather than by hand.
// AD_SLOTS maps each ad space on a page (its data-ad-slot or data-slot name, or 'default') to an ad unit ID.
// A space with no unit ID is removed; with no unit IDs at all, Auto ads (switched on in AdSense) place the ads.
// Consent: the Consent Mode defaults above apply, and AdSense's own consent message (Privacy & messaging) updates them.
(function () {
  var ADSENSE_CLIENT = '';
  var AD_SLOTS = {};
  if (!/^ca-pub-\d+$/.test(ADSENSE_CLIENT)) return;

  function start() {
    var s = document.createElement('script');
    s.async = true;
    s.crossOrigin = 'anonymous';
    s.src = 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=' + ADSENSE_CLIENT;
    document.head.appendChild(s);
    var boxes = document.querySelectorAll('.ad-slot');
    for (var i = 0; i < boxes.length; i++) {
      var box = boxes[i];
      var id = AD_SLOTS[box.getAttribute('data-ad-slot') || box.getAttribute('data-slot') || 'default'] || AD_SLOTS['default'];
      if (!id) { box.parentNode.removeChild(box); continue; }
      var ins = document.createElement('ins');
      ins.className = 'adsbygoogle';
      ins.style.display = 'block';
      ins.setAttribute('data-ad-client', ADSENSE_CLIENT);
      ins.setAttribute('data-ad-slot', id);
      ins.setAttribute('data-ad-format', 'auto');
      ins.setAttribute('data-full-width-responsive', 'true');
      box.textContent = '';
      box.appendChild(ins);
      box.removeAttribute('aria-hidden');
      box.classList.add('ad-on');
      document.body.classList.add('ads');
      (window.adsbygoogle = window.adsbygoogle || []).push({});
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})();
