// Shared country selection + geo helpers for the static country pages (tools/build_pages.mjs).
import { readFileSync } from 'node:fs';

// 193 UN members + Vatican + Palestine (same set the app's Stats tab counts), plus a few places
// people commonly log as their own destination.
export const UN195 = 'AF AL DZ AD AO AG AR AM AU AT AZ BS BH BD BB BY BE BZ BJ BT BO BA BW BR BN BG BF BI CV KH CM CA CF TD CL CN CO KM CG CD CR CI HR CU CY CZ DK DJ DM DO EC EG SV GQ ER EE SZ ET FJ FI FR GA GM GE DE GH GR GD GT GN GW GY HT HN HU IS IN ID IR IQ IE IL IT JM JP JO KZ KE KI KP KR KW KG LA LV LB LS LR LY LI LT LU MG MW MY MV ML MT MH MR MU MX FM MD MC MN ME MA MZ MM NA NR NP NL NZ NI NE NG MK NO OM PK PW PA PG PY PE PH PL PT QA RO RU RW KN LC VC WS SM ST SA SN RS SC SL SG SK SI SB SO ZA SS ES LK SD SR SE CH SY TJ TZ TH TL TG TO TT TN TR TM TV UG UA AE GB US UY UZ VU VE VN YE ZM ZW VA PS'.split(' ');
export const EXTRA = ['TW', 'HK', 'MO', 'GL', 'PR', 'XK', 'AQ'];
export const PAGE_IDS = [...UN195, ...EXTRA];

// Natural Earth abbreviates some names; pages use the full everyday name.
export const NAMES = {
  AG: 'Antigua and Barbuda', BA: 'Bosnia and Herzegovina', CD: 'Democratic Republic of the Congo',
  CF: 'Central African Republic', CG: 'Republic of the Congo', DO: 'Dominican Republic',
  GQ: 'Equatorial Guinea', MH: 'Marshall Islands', KN: 'Saint Kitts and Nevis', SB: 'Solomon Islands',
  SS: 'South Sudan', ST: 'São Tomé and Príncipe', SZ: 'Eswatini', VC: 'Saint Vincent and the Grenadines',
  US: 'United States', VA: 'Vatican City', CI: 'Côte d’Ivoire', CZ: 'Czechia', FM: 'Micronesia',
  TL: 'Timor-Leste', CV: 'Cabo Verde', MK: 'North Macedonia', LC: 'Saint Lucia', TR: 'Türkiye',
  RU: 'Russia', KP: 'North Korea', KR: 'South Korea', LA: 'Laos', BN: 'Brunei',
};
// Page addresses. Once published, an address stays as it is even when the name above changes.
export const SLUGS = {
  TR: 'turkey', CI: 'cote-d-ivoire', US: 'united-states', RU: 'russian-federation', KP: 'dem-rep-korea',
  KR: 'republic-of-korea', LA: 'lao-pdr', BN: 'brunei-darussalam',
};

export function slugify(s) {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[’'.]/g, '').replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

export function loadMeta(root) { return JSON.parse(readFileSync(`${root}/data/meta.json`, 'utf8')); }

/** Land neighbours from shared border vertices (the simplified borders share arcs exactly). */
export function landNeighbours(geo) {
  const owner = new Map();
  const adj = new Map();
  for (const f of geo.features) {
    if (!f.geometry) continue;
    const id = f.properties.id;
    const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
    for (const p of polys) for (const ring of p) for (const [x, y] of ring) {
      const k = x.toFixed(4) + ',' + y.toFixed(4);
      const o = owner.get(k);
      if (!o) owner.set(k, new Set([id]));
      else o.add(id);
    }
  }
  for (const set of owner.values()) {
    if (set.size < 2) continue;
    const ids = [...set];
    for (const a of ids) for (const b of ids) if (a !== b) {
      if (!adj.has(a)) adj.set(a, new Map());
      adj.get(a).set(b, (adj.get(a).get(b) || 0) + 1);
    }
  }
  // keep borders with at least 2 shared points (drops single-point touches)
  const out = {};
  for (const [a, m] of adj) out[a] = [...m].filter(([, n]) => n >= 2).map(([b]) => b);
  return out;
}

export function haversine(lat1, lon1, lat2, lon2) {
  const R = 6371, r = Math.PI / 180;
  const a = Math.sin((lat2 - lat1) * r / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin((lon2 - lon1) * r / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}
