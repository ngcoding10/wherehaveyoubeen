// The map: MapLibre GL with our own vector data, globe + flat projections, pixel-art landmarks.
import { store } from './store.js';
import { DATA, loadCountryCities, cityMinZoom, loadStates, dataURL } from './data.js';
import { LANDMARKS, SIGHTS } from './landmarks.js';
// city sights only show once you are zoomed into a city
const SIGHT_MINZOOM = 11;
const ZOOM_OK = ['>=', ['zoom'], ['get', 'mz']];
// "is this feature's id one of these?" as a lookup table. The plain 'in' test walks the whole list again for every shape on
// screen, which is what made the map slow with hundreds of places logged.
const isIn = (key, list) => list.length ? ['match', key, [...new Set(list)], true, false] : ['in', key, ['literal', []]];
const notIn = (key, list) => list.length ? ['match', key, [...new Set(list)], false, true] : true;
const ID = ['get', 'id'], CID = ['get', 'cid'];
const lmFeature = l => pt([l.lon, l.lat], { id: l.id, name: l.name, icon: 'lm-' + l.sprite, rank: l.rank, cat: l.cat, mz: l.sight ? SIGHT_MINZOOM : 0 });
import { renderSprite, renderIcon, loadSprites, spriteReady } from './sprites.js';

const maplibregl = window.maplibregl;

export const THEMES = {
  midnight: { label: 'Midnight', road: '#5a6880', road2: '#4a566b', building: '#465063', wood: '#3f6b4f', river: '#16304f', ocean: '#0c1f38', land: '#4a4e57', border: '#7d8aa3', stateLine: '#6a7891', grat: '#2a4a73',
              text: '#dfe8f5', halo: '#0c1f38', ocLabel: '#4f78ad', selected: '#ffffff', sky: '#0a1830', horizon: '#3b6fb5' },
  atlas:    { label: 'Atlas',    road: '#f4efe4', road2: '#e8e2d5', building: '#c4bdae', wood: '#a3bb8a', river: '#9ec8c4', ocean: '#b4d4d0', land: '#d3cfc7', border: '#8c8274', stateLine: '#a69c8d', grat: '#93b9b5',
              text: '#3e352c', halo: '#efe9dc', ocLabel: '#5b8b86', selected: '#2b2118', sky: '#cfe3e0', horizon: '#f2e8d2' },
  arcade:   { label: 'Arcade',   road: '#6c62b8', road2: '#575089', building: '#555170', wood: '#3e6a5c', river: '#22104a', ocean: '#170a35', land: '#4c4b55', border: '#8f7bff', stateLine: '#6c5fc0', grat: '#3a1f7a',
              text: '#f4eaff', halo: '#170a35', ocLabel: '#7d5cff', selected: '#00f5d4', sky: '#12062b', horizon: '#ff3ea5' },
  daylight: { label: 'Daylight', road: '#ffffff', road2: '#f3f4f6', building: '#cdd1d8', wood: '#bcd9b4', river: '#bfe0f2', ocean: '#cfe7f5', land: '#d9dce1', border: '#ffffff', stateLine: '#b9bfc8', grat: '#b7d7ea',
              text: '#2c3440', halo: '#f4f8fb', ocLabel: '#6c9cbd', selected: '#1d2433', sky: '#bfe0f5', horizon: '#ffffff' },
};

const OCEANS = [
  ['PACIFIC OCEAN', -150, 5], ['PACIFIC OCEAN', 165, 10], ['ATLANTIC OCEAN', -38, 22], ['ATLANTIC OCEAN', -18, -22],
  ['INDIAN OCEAN', 78, -18], ['ARCTIC OCEAN', 0, 84], ['SOUTHERN OCEAN', 40, -60], ['MEDITERRANEAN SEA', 18, 34.5],
  ['CARIBBEAN SEA', -75, 15], ['ARABIAN SEA', 64, 15], ['BAY OF BENGAL', 89, 15], ['SOUTH CHINA SEA', 114, 13],
  ['GULF OF MEXICO', -90, 25], ['CORAL SEA', 155, -17], ['TASMAN SEA', 160, -38], ['NORTH SEA', 3.5, 56],
  ['BERING SEA', -178, 58], ['SEA OF JAPAN', 135, 40], ['HUDSON BAY', -85, 60], ['RED SEA', 38, 21],
];

export class WorldMap extends EventTarget {
  constructor(container) {
    super();
    this.container = container;
    this.selected = null; // {type, id}
    this.townIds = new Map(); // cid -> ids of its towns on the map
    this.hd = new Map(); // cid -> ids of its high-detail state polygons
    this._sent = {}; // source id -> what it was last given, so unchanged pins aren't sent again
    this.popup = null;
    this._empty = {}; // layer id -> true while its filter matches nothing (layer switched off)
  }

  init() {
    const base = location.href.replace(/[#?].*$/, '').replace(/[^/]*$/, '');
    const proj = store.settings.projection === 'mercator' ? 'mercator' : 'globe';
    this.map = new maplibregl.Map({
      container: this.container,
      style: {
        version: 8,
        projection: { type: proj },
        glyphs: base + 'fonts/{fontstack}/{range}.pbf',
        sources: {}, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': THEMES.midnight.ocean } }],
        // no colour transitions while the map is being set up (each one keeps it redrawing frame after frame);
        // the normal 300 ms fade is switched back on once the map is first idle, see _build()
        transition: { duration: 0, delay: 0 },
      },
      center: startCenter(proj), zoom: worldZoom(proj, this.container, startCenter(proj)[1]), minZoom: 0, maxZoom: 17,
      attributionControl: false, renderWorldCopies: true, dragRotate: false, pitchWithRotate: false,
      localIdeographFontFamily: "'Noto Sans', sans-serif",
    });
    this.map.touchZoomRotate.disableRotation();
    this.map.addControl(new maplibregl.AttributionControl({ compact: true,
      customAttribution: 'Borders © <a href="https://www.naturalearthdata.com/" target="_blank" rel="noopener">Natural Earth</a> · Cities © <a href="https://www.geonames.org/" target="_blank" rel="noopener">GeoNames</a> (CC BY 4.0)' }), 'bottom-left');
    this._applyPadding();
    const size = () => ({ clientWidth: this.container.clientWidth, clientHeight: this.container.clientHeight });
    let was = size();
    window.addEventListener('resize', () => {
      this._applyPadding();
      if (store.settings.projection === 'mercator') return this.applyProjection();
      // the window got bigger or smaller while the whole globe was in view: keep it filling the space
      const now = size(), lat = this.map.getCenter().lat, whole = Math.abs(this.map.getZoom() - worldZoom('globe', was, lat)) < 0.05; was = now;
      if (whole && now.clientWidth > 820 && !this._flight) this.map.setZoom(worldZoom('globe', now, lat));
    });
    return new Promise(res => this.map.on('load', () => { this._build(); res(this); }));
  }
  /** Keep the map centred in the area not covered by the side panel. */
  _applyPadding(smooth) {
    const w = this.container.clientWidth, h = this.container.clientHeight;
    const pad = this.panelPad = w > 820 ? { top: 80, right: Math.min(440, w * 0.38) + 20, bottom: 0, left: 0 }
      : { top: 70, right: 0, bottom: Math.min(this.bottomPad ?? 150, h * 0.6), left: 0 };
    const now = this.map.getPadding();
    if (Object.keys(pad).every(k => Math.abs((now[k] || 0) - pad[k]) < 1)) return;
    if (this._flight) return;                          // setPadding would stop the flight dead: it is put right on landing
    if (smooth) this.map.easeTo({ padding: pad, duration: 280 }); else this.map.setPadding(pad);
  }
  /** Every flight goes through here, so the sheet opening or closing on the way can't cancel it. */
  _fly(opts) {
    const flight = this._flight = {}, m = this.map;
    m.flyTo({ speed: 1.4, padding: this.panelPad, ...opts });
    const landed = () => { if (this._flight !== flight) return; this._flight = null; this._applyPadding(); };
    if (m.isEasing()) m.once('moveend', landed); else landed();
  }
  /** phones: keep the map centred in the part not covered by the bottom sheet */
  setBottomPad(px) {
    if (this.container.clientWidth > 820) return;
    this.bottomPad = px;
    this._applyPadding(true);                          // in step with the sheet
  }

  _build() {
    const m = this.map;
    const meta = DATA.meta;
    // images: wonder sprites are drawn on demand, the first time the map needs each one (they only show from zoom 3)
    m.on('styleimagemissing', e => {
      const key = e.id.slice(3), draw = () => { if (!m.hasImage(e.id)) this._addCanvasImage(e.id, renderSprite(key, 4)); };
      if (!e.id.startsWith('lm-')) return;
      if (spriteReady(key)) draw(); else loadSprites().then(draw, () => {});
    });
    this._makePins();

    // sources
    m.addSource('omt', { type: 'vector', url: 'https://tiles.openfreemap.org/planet' }); // real OpenStreetMap data
    // the map's worker downloads and parses these itself, off the main thread
    // country shapes: light ones for the first picture of the globe, the detailed ones as soon as you zoom in (ensureBorders)
    this._borders = !DATA.world;
    m.addSource('countries', { type: 'geojson', data: DATA.world || dataURL('countries.geojson'), promoteId: 'id', tolerance: 0.3 });
    // state borders (2.4 MB) load once they can show: zoomed in past the whole-world view, or a state is in the logbook
    m.addSource('states', { type: 'geojson', data: fc([]), promoteId: 'id', tolerance: 0.3 });
    this._statesLoaded = false;
    m.addSource('states-hd', { type: 'geojson', data: fc([]), promoteId: 'id', tolerance: 0.2 });
    m.addSource('graticule', { type: 'geojson', data: graticule() });
    m.addSource('country-labels', { type: 'geojson', data: fc(Object.entries(meta.countries).map(([id, c]) =>
      pt(c.label, { id, name: c.name, area: c.area || 0, mz: c.area > 1.5e6 ? 1 : c.area > 4e5 ? 2 : c.area > 1e5 ? 3 : c.area > 2e4 ? 4 : 5 }))) });
    m.addSource('state-labels', { type: 'geojson', data: fc([]) });   // filled by addStateLabels
    m.addSource('ocean-labels', { type: 'geojson', data: fc(OCEANS.map(([name, x, y]) => pt([x, y], { name }))) });
    m.addSource('cities', { type: 'geojson', data: fc([]), promoteId: 'id' });
    m.addSource('visited-cities', { type: 'geojson', data: fc([]) });
    m.addSource('wish-cities', { type: 'geojson', data: fc([]) });
    m.addSource('landmarks', { type: 'geojson', data: fc(LANDMARKS.map(lmFeature)) });

    const T = THEMES.midnight;
    const add = l => m.addLayer(l);
    // Latin-script names only: readable for most visitors, and matches the bundled font ranges
    const NAME = ['coalesce', ['get', 'name:en'], ['get', 'name:latin'], ''];
    const NONE = ['==', ['get', 'id'], ''];
    const fillOp = (a, b, c, d) => ['interpolate', ['linear'], ['zoom'], 3, a, 6, b, 10, c, 15, d];
    // land is the background; real OSM water is drawn on top of the visited colours, so coastlines are exact
    add({ id: 'landcover', type: 'fill', source: 'omt', 'source-layer': 'landcover', filter: ['in', ['get', 'class'], ['literal', ['wood', 'forest', 'ice', 'glacier', 'sand', 'wetland', 'grass', 'rock']]],
      paint: { 'fill-color': ['match', ['get', 'class'], ['ice', 'glacier'], '#e9f1f7', 'sand', '#d9c9a0', 'rock', '#9a9aa2', T.wood],
        'fill-opacity': ['match', ['get', 'class'], ['ice', 'glacier'], 0.55, ['wood', 'forest'], 0.28, 0.14] } });
    add({ id: 'park', type: 'fill', source: 'omt', 'source-layer': 'park', minzoom: 8, paint: { 'fill-color': T.wood, 'fill-opacity': 0.25 } });
    // our own land shapes: visible when zoomed out (so the globe still has continents if OSM tiles are slow/down),
    // invisible but still used for hit-testing when zoomed in (OSM detail takes over there)
    add({ id: 'countries-fill', type: 'fill', source: 'countries', paint: { 'fill-color': T.land, 'fill-opacity': ['step', ['zoom'], 1, 5, 0] } });
    m.moveLayer('countries-fill', 'landcover');
    // invisible hit-test layers; states are only picked from zoom 3 (see _wire), so they aren't drawn below that
    add({ id: 'states-hit', type: 'fill', source: 'states', minzoom: 3, paint: { 'fill-color': '#000', 'fill-opacity': 0, 'fill-antialias': false } });
    add({ id: 'states-hit-hd', type: 'fill', source: 'states-hd', paint: { 'fill-color': '#000', 'fill-opacity': 0, 'fill-antialias': false } });
    add({ id: 'countries-visited', type: 'fill', source: 'countries', filter: NONE, paint: { 'fill-color': '#2ec4b6', 'fill-opacity': fillOp(0.92, 0.6, 0.38, 0.25) } });
    add({ id: 'countries-visited-hd', type: 'fill', source: 'states-hd', filter: NONE, paint: { 'fill-color': '#2ec4b6', 'fill-antialias': false, 'fill-opacity': fillOp(0.95, 0.75, 0.45, 0.28) } });
    add({ id: 'states-fill', type: 'fill', source: 'states', filter: NONE, paint: { 'fill-color': '#ffb703', 'fill-opacity': fillOp(0.95, 0.72, 0.48, 0.3) } });
    add({ id: 'states-fill-hd', type: 'fill', source: 'states-hd', filter: NONE, paint: { 'fill-color': '#ffb703', 'fill-opacity': fillOp(0.97, 0.85, 0.55, 0.32) } });
    add({ id: 'states-hover', type: 'fill', source: 'states', filter: NONE, minzoom: 3, paint: { 'fill-color': '#ffffff', 'fill-opacity': 0.12 } });
    add({ id: 'states-hover-hd', type: 'fill', source: 'states-hd', filter: NONE, paint: { 'fill-color': '#ffffff', 'fill-opacity': 0.12 } });
    // wishlist: light tint + diagonal stripes + dashed edge, so it never looks like a visited place
    for (const [id, src] of [['wish-c', 'countries'], ['wish-c-hd', 'states-hd'], ['wish-s', 'states'], ['wish-s-hd', 'states-hd']]) {
      add({ id: id + '-tint', type: 'fill', source: src, filter: NONE, paint: { 'fill-color': '#e879f9', 'fill-opacity': 0.13 } });
      add({ id: id + '-hatch', type: 'fill', source: src, filter: NONE, paint: { 'fill-pattern': 'wish-hatch', 'fill-opacity': 0.9 } });
    }
    add({ id: 'water', type: 'fill', source: 'omt', 'source-layer': 'water', filter: ['!=', ['get', 'brunnel'], 'tunnel'], paint: { 'fill-color': T.ocean } });
    add({ id: 'waterway', type: 'line', source: 'omt', 'source-layer': 'waterway', minzoom: 6, filter: ['!=', ['get', 'brunnel'], 'tunnel'],
      paint: { 'line-color': T.ocean, 'line-width': ['interpolate', ['exponential', 1.4], ['zoom'], 6, ['match', ['get', 'class'], 'river', 0.8, 0.3], 14, ['match', ['get', 'class'], 'river', 5, 1.5]] } });
    add({ id: 'graticule', type: 'line', source: 'graticule', maxzoom: 6, paint: { 'line-color': T.grat, 'line-width': 1, 'line-dasharray': [2, 3], 'line-opacity': 0.7 } });
    add({ id: 'building', type: 'fill', source: 'omt', 'source-layer': 'building', minzoom: 13, paint: { 'fill-color': T.building, 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 13, 0, 15, 0.7] } });
    const roadW = (minor, major) => ['interpolate', ['exponential', 1.5], ['zoom'], 5, ['match', ['get', 'class'], 'motorway', major * 0.15, 'trunk', major * 0.12, 0.1],
      10, ['match', ['get', 'class'], ['motorway', 'trunk'], major * 0.6, 'primary', major * 0.45, ['secondary', 'tertiary'], minor * 0.5, minor * 0.25],
      16, ['match', ['get', 'class'], ['motorway', 'trunk'], major * 3, 'primary', major * 2.4, ['secondary', 'tertiary'], minor * 2.2, minor * 1.6]];
    add({ id: 'road-minor', type: 'line', source: 'omt', 'source-layer': 'transportation', minzoom: 11,
      filter: ['all', ['in', ['get', 'class'], ['literal', ['minor', 'service', 'secondary', 'tertiary']]], ['!=', ['get', 'brunnel'], 'tunnel']],
      layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': T.road2, 'line-width': roadW(3, 4), 'line-opacity': ['interpolate', ['linear'], ['zoom'], 11, 0.4, 14, 0.9] } });
    add({ id: 'road-major', type: 'line', source: 'omt', 'source-layer': 'transportation', minzoom: 5,
      filter: ['all', ['in', ['get', 'class'], ['literal', ['motorway', 'trunk', 'primary']]], ['!=', ['get', 'brunnel'], 'tunnel']],
      layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': T.road, 'line-width': roadW(3, 4), 'line-opacity': ['interpolate', ['linear'], ['zoom'], 5, 0.35, 9, 0.85] } });
    add({ id: 'rail', type: 'line', source: 'omt', 'source-layer': 'transportation', minzoom: 12, filter: ['==', ['get', 'class'], 'rail'],
      paint: { 'line-color': T.road2, 'line-width': 1, 'line-dasharray': [3, 2], 'line-opacity': 0.7 } });
    // borders: simplified world lines when zoomed out, real OSM boundaries when zoomed in
    add({ id: 'states-line', type: 'line', source: 'states', minzoom: 2.2, maxzoom: 5.5, paint: {
      'line-color': T.stateLine, 'line-width': ['interpolate', ['linear'], ['zoom'], 3, 0.4, 5, 0.9],
      'line-opacity': ['interpolate', ['linear'], ['zoom'], 2.2, 0, 3.5, 0.75, 5, 0.75, 5.5, 0] } });
    add({ id: 'countries-line', type: 'line', source: 'countries', maxzoom: 5.5, paint: {
      'line-color': T.border, 'line-width': ['interpolate', ['linear'], ['zoom'], 0, 0.5, 4, 1.1],
      'line-opacity': ['interpolate', ['linear'], ['zoom'], 4.8, 1, 5.5, 0] } });
    add({ id: 'osm-state-line', type: 'line', source: 'omt', 'source-layer': 'boundary', minzoom: 4.8,
      filter: ['all', ['==', ['get', 'admin_level'], 4], ['!=', ['get', 'maritime'], 1]],
      paint: { 'line-color': T.stateLine, 'line-dasharray': [3, 2], 'line-width': ['interpolate', ['linear'], ['zoom'], 5, 0.8, 12, 1.8],
        'line-opacity': ['interpolate', ['linear'], ['zoom'], 4.8, 0, 5.5, 0.85] } });
    for (const disputed of [0, 1]) add({ id: disputed ? 'osm-disputed-line' : 'osm-country-line', type: 'line', source: 'omt', 'source-layer': 'boundary', minzoom: 4.8,
      filter: ['all', ['==', ['get', 'admin_level'], 2], ['!=', ['get', 'maritime'], 1], disputed ? ['==', ['get', 'disputed'], 1] : ['!=', ['get', 'disputed'], 1]],
      paint: { 'line-color': T.border, 'line-width': ['interpolate', ['linear'], ['zoom'], 5, 1.2, 12, 3], ...(disputed ? { 'line-dasharray': [2, 2] } : {}),
        'line-opacity': ['interpolate', ['linear'], ['zoom'], 4.8, 0, 5.5, 1] } });
    add({ id: 'countries-hover', type: 'line', source: 'countries', filter: NONE, maxzoom: 6, paint: { 'line-color': T.selected, 'line-width': 1.6, 'line-opacity': 0.7 } });
    add({ id: 'sel-state', type: 'line', source: 'states', filter: NONE, paint: { 'line-color': T.selected, 'line-width': 2.5, 'line-dasharray': [2, 1] } });
    add({ id: 'sel-state-hd', type: 'line', source: 'states-hd', filter: NONE, paint: { 'line-color': T.selected, 'line-width': 2.5, 'line-dasharray': [2, 1] } });
    add({ id: 'sel-country', type: 'line', source: 'countries', filter: NONE, paint: { 'line-color': T.selected, 'line-width': 3,
      'line-opacity': ['interpolate', ['linear'], ['zoom'], 5, 1, 8, 0.25] } });
    add({ id: 'ocean-labels', type: 'symbol', source: 'ocean-labels', maxzoom: 5, layout: {
      'text-field': ['get', 'name'], 'text-font': ['Noto Sans Italic'], 'text-size': ['interpolate', ['linear'], ['zoom'], 1, 9, 4, 13],
      'text-letter-spacing': 0.3, 'text-max-width': 6 }, paint: { 'text-color': T.ocLabel } });
    for (const line of [false, true]) add({ id: line ? 'water-names-line' : 'water-names', type: 'symbol', source: 'omt', 'source-layer': line ? 'waterway' : 'water_name', minzoom: line ? 11 : 5,
      filter: line ? ['==', ['get', 'class'], 'river'] : ['all', ['!=', ['get', 'class'], 'ocean'], ['==', ['geometry-type'], 'Point']], layout: {
      'text-field': NAME, 'text-font': ['Noto Sans Italic'], 'text-size': ['interpolate', ['linear'], ['zoom'], 5, 10, 14, 14],
      'text-letter-spacing': 0.1, 'text-max-width': 7, 'symbol-placement': line ? 'line' : 'point' },
      paint: { 'text-color': T.ocLabel, 'text-halo-color': T.ocean, 'text-halo-width': 1 } });
    add({ id: 'road-names', type: 'symbol', source: 'omt', 'source-layer': 'transportation_name', minzoom: 14, layout: {
      'text-field': NAME, 'text-font': ['Noto Sans Regular'], 'text-size': 11, 'symbol-placement': 'line', 'text-max-angle': 30 },
      paint: { 'text-color': T.text, 'text-opacity': 0.75, 'text-halo-color': T.halo, 'text-halo-width': 1.2 } });
    add({ id: 'place-names', type: 'symbol', source: 'omt', 'source-layer': 'place', minzoom: 9,
      filter: ['any', ['all', ['==', ['get', 'class'], 'island'], ['>=', ['zoom'], 9]],
                      ['all', ['in', ['get', 'class'], ['literal', ['suburb', 'borough', 'quarter']]], ['>=', ['zoom'], 11]],
                      ['all', ['==', ['get', 'class'], 'neighbourhood'], ['>=', ['zoom'], 13]]],
      layout: { 'text-field': NAME, 'text-font': ['Noto Sans Medium'], 'text-transform': 'uppercase', 'text-letter-spacing': 0.12,
        'text-size': ['match', ['get', 'class'], 'island', 12, ['suburb', 'borough'], 12, 10], 'text-max-width': 8, 'text-padding': 4 },
      paint: { 'text-color': T.text, 'text-opacity': 0.7, 'text-halo-color': T.halo, 'text-halo-width': 1.4 } });
    add({ id: 'city-dots', type: 'circle', source: 'cities', filter: ['>=', ['zoom'], ['get', 'mz']], paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 2, ['case', ['==', ['get', 'cap'], 1], 2.6, 1.8], 8, ['case', ['==', ['get', 'cap'], 1], 4.5, 3.2]],
      'circle-color': T.text, 'circle-opacity': 0.75, 'circle-stroke-color': T.halo, 'circle-stroke-width': 1 } });
    add({ id: 'city-labels', type: 'symbol', source: 'cities', filter: ['>=', ['zoom'], ['get', 'mz']], layout: {
      'text-field': ['get', 'n'], 'text-font': ['Noto Sans Regular'],
      'text-size': ['interpolate', ['linear'], ['zoom'], 2, ['case', ['==', ['get', 'cap'], 1], 11, 10], 10, ['case', ['==', ['get', 'cap'], 1], 15, 13]],
      'text-variable-anchor': ['left', 'right', 'top', 'bottom'], 'text-radial-offset': 0.6, 'text-justify': 'auto',
      'symbol-sort-key': ['-', 0, ['get', 'p']], 'text-optional': true }, paint: { 'text-color': T.text, 'text-halo-color': T.halo, 'text-halo-width': 1.4, 'text-opacity': 0.9 } });
    add({ id: 'state-labels', type: 'symbol', source: 'state-labels', minzoom: 4.2, maxzoom: 9, layout: {
      'text-field': ['get', 'name'], 'text-font': ['Noto Sans Italic'], 'text-size': ['interpolate', ['linear'], ['zoom'], 4, 9.5, 8, 13],
      'text-transform': 'uppercase', 'text-letter-spacing': 0.12, 'text-max-width': 7, 'text-padding': 6 },
      paint: { 'text-color': T.text, 'text-opacity': 0.6, 'text-halo-color': T.halo, 'text-halo-width': 1 } });
    add({ id: 'country-labels', type: 'symbol', source: 'country-labels', filter: ['>=', ['zoom'], ['get', 'mz']], maxzoom: 7.5, layout: {
      'text-field': ['get', 'name'], 'text-font': ['Noto Sans Medium'], 'text-transform': 'uppercase',
      'text-size': ['interpolate', ['linear'], ['zoom'], 1, ['case', ['>', ['get', 'area'], 3e6], 11, 9],
        6, ['case', ['>', ['get', 'area'], 3e6], 20, ['>', ['get', 'area'], 1e5], 16, ['>', ['get', 'area'], 1e4], 12, 9.5]],
      'text-letter-spacing': 0.14, 'text-max-width': 7, 'symbol-sort-key': ['-', 0, ['get', 'area']], 'text-padding': 4 },
      paint: { 'text-color': T.text, 'text-halo-color': T.halo, 'text-halo-width': 1.6 } });
    add({ id: 'wish-c-line', type: 'line', source: 'countries', filter: NONE, paint: { 'line-color': '#e879f9', 'line-width': 1.6, 'line-dasharray': [2, 2], 'line-opacity': 0.9 } });
    add({ id: 'wish-s-line', type: 'line', source: 'states', filter: NONE, minzoom: 2, paint: { 'line-color': '#e879f9', 'line-width': 1.2, 'line-dasharray': [2, 2], 'line-opacity': 0.8 } });
    add({ id: 'landmark-wish', type: 'circle', source: 'landmarks', filter: NONE, minzoom: 3, paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 3, 12, 6, 17, 9, 24], 'circle-color': 'rgba(0,0,0,0)',
      'circle-stroke-color': '#e879f9', 'circle-stroke-width': 2.5, 'circle-stroke-opacity': 0.95 } });
    add({ id: 'landmark-glow', type: 'circle', source: 'landmarks', filter: ['in', ['get', 'id'], ['literal', []]], minzoom: 3, paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 1, 9, 5, 16, 9, 24], 'circle-color': '#ffd447', 'circle-blur': 0.7, 'circle-opacity': 0.75 } });
    // wonders appear once you zoom in past the whole-globe view
    add({ id: 'landmarks', type: 'symbol', source: 'landmarks', minzoom: 3, filter: ZOOM_OK, layout: {
      'icon-image': ['get', 'icon'], 'icon-size': ['interpolate', ['linear'], ['zoom'], 3, 0.6, 5, 0.8, 9, 1.25],
      'icon-anchor': 'bottom', 'icon-padding': 1, 'symbol-sort-key': ['get', 'rank'],
      'text-field': ['step', ['zoom'], '', 5.5, ['get', 'name']], 'text-font': ['Noto Sans Medium'], 'text-size': 11,
      'text-anchor': 'top', 'text-offset': [0, 0.2], 'text-optional': true, 'text-max-width': 9 },
      paint: { 'text-color': '#ffe08a', 'text-halo-color': '#1e1830', 'text-halo-width': 1.6 } });
    add({ id: 'wish-cities', type: 'symbol', source: 'wish-cities', layout: {
      'icon-image': 'pin-wish', 'icon-anchor': 'bottom', 'icon-allow-overlap': true, 'icon-size': ['interpolate', ['linear'], ['zoom'], 1, 0.5, 6, 0.8, 10, 1],
      'text-field': ['step', ['zoom'], '', 4, ['get', 'n']], 'text-font': ['Noto Sans Italic'], 'text-size': 11,
      'text-anchor': 'top', 'text-offset': [0, 0.15], 'text-optional': true }, paint: { 'icon-opacity': 0.85, 'text-color': '#f5d0fe', 'text-halo-color': '#1e1830', 'text-halo-width': 1.4 } });
    add({ id: 'visited-cities', type: 'symbol', source: 'visited-cities', layout: {
      'icon-image': 'pin-city', 'icon-anchor': 'bottom', 'icon-allow-overlap': true, 'icon-size': ['interpolate', ['linear'], ['zoom'], 1, 0.55, 6, 0.85, 10, 1.1],
      'text-field': ['step', ['zoom'], '', 3.5, ['get', 'n']], 'text-font': ['Noto Sans Medium'], 'text-size': 12,
      'text-anchor': 'top', 'text-offset': [0, 0.15], 'text-optional': true }, paint: { 'text-color': T.text, 'text-halo-color': T.halo, 'text-halo-width': 1.6 } });

    m.moveLayer('country-labels'); // country names win label placement over sprites
    for (const l of m.getStyle().layers) if (l.filter && matchesNothing(l.filter)) this._filter(l.id, l.filter); else if (l.source === 'states-hd') this._syncVisibility(l.id);
    // the big border files wait until someone zooms in past the whole globe, which on a big screen already starts closer
    const near = () => { if (m.getZoom() >= Math.max(1.8, this._worldZoom(m.getCenter().lat) + 0.15)) { this.ensureBorders(); this.ensureStates(); } };
    m.on('zoom', near);
    m.once('idle', () => { if (m.style?.stylesheet) m.style.stylesheet.transition = { duration: 300, delay: 0 }; });
    near();
    this.applyLandmarkVisibility();
    this.applyTheme();
    this.refreshVisited();
    if (DATA.major.length) this.addMajors();
    this._wire();
    this.applyProjection(true);
  }

  _addCanvasImage(name, canvas) {
    const ctx = canvas.getContext('2d');
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    if (this.map.hasImage(name)) this.map.updateImage(name, img);
    else this.map.addImage(name, img, { pixelRatio: 2 });
  }
  _makePins() {
    this._addCanvasImage('pin-city', renderIcon('pin', store.settings.colors.city, 4));
    this._addCanvasImage('pin-wish', renderIcon('pin', store.settings.colors.wish, 4));
    // seamless diagonal stripes for wishlist areas
    const c = document.createElement('canvas'); c.width = c.height = 24;
    const x = c.getContext('2d'); x.fillStyle = store.settings.colors.wish;
    for (let i = 0; i < 24; i++) for (let j = 0; j < 24; j++) if ((i + j) % 12 < 3) x.fillRect(i, j, 1, 1);
    this._addCanvasImage('wish-hatch', c);
  }

  // ---------- theme / visited paint ----------
  applyTheme() {
    const T = THEMES[store.settings.theme] || THEMES.midnight;
    const m = this.map, P = (l, k, v) => m.getLayer(l) && m.setPaintProperty(l, k, v);
    P('bg', 'background-color', ['step', ['zoom'], T.ocean, 5, T.land]);
    P('countries-fill', 'fill-color', T.land);
    P('water', 'fill-color', T.ocean);
    P('waterway', 'line-color', T.ocean);
    P('landcover', 'fill-color', ['match', ['get', 'class'], ['ice', 'glacier'], '#e9f1f7', 'sand', '#d9c9a0', 'rock', '#9a9aa2', T.wood]);
    P('park', 'fill-color', T.wood);
    P('building', 'fill-color', T.building);
    P('road-major', 'line-color', T.road); P('road-minor', 'line-color', T.road2); P('rail', 'line-color', T.road2);
    P('graticule', 'line-color', T.grat);
    for (const l of ['states-line', 'osm-state-line']) P(l, 'line-color', T.stateLine);
    for (const l of ['countries-line', 'osm-country-line', 'osm-disputed-line']) P(l, 'line-color', T.border);
    for (const l of ['countries-hover', 'sel-state', 'sel-state-hd', 'sel-country']) P(l, 'line-color', T.selected);
    P('ocean-labels', 'text-color', T.ocLabel);
    for (const l of ['water-names', 'water-names-line']) { P(l, 'text-color', T.ocLabel); P(l, 'text-halo-color', T.ocean); }
    for (const l of ['road-names', 'place-names']) { P(l, 'text-color', T.text); P(l, 'text-halo-color', T.halo); }
    P('city-dots', 'circle-color', T.text); P('city-dots', 'circle-stroke-color', T.halo);
    for (const l of ['city-labels', 'state-labels', 'country-labels', 'visited-cities']) { P(l, 'text-color', T.text); P(l, 'text-halo-color', T.halo); }
    this.theme = T;
    this.refreshVisited();
    this._applySky();
  }

  /** Start drawing state borders (the map's worker fetches the file). Safe to call often. */
  /** Swap the light country outlines for the detailed ones. The old ones stay on screen until the new ones are ready. */
  ensureBorders() {
    if (this._borders) return;
    this._borders = true;
    this.map.getSource('countries').setData(dataURL('countries.geojson'));
  }
  /** The detailed borders are in the browser's cache. A big screen shows the difference even zoomed out; a phone doesn't. */
  bordersReady() { if (this.container.clientWidth > 820) this.ensureBorders(); }
  addStateLabels() { this.map.getSource('state-labels').setData(fc(Object.entries(DATA.meta.states).filter(([, s]) => s.label).map(([id, s]) => pt(s.label, { id, name: s.name, cid: s.cid })))); }
  ensureStates() {
    if (this._statesLoaded) return;
    this._statesLoaded = true;
    this.map.getSource('states').setData(dataURL('states.geojson'));
  }

  refreshVisited() {
    const m = this.map; if (!m.getLayer('countries-fill')) return;
    const C = store.settings.colors, T = this.theme || THEMES.midnight;
    let vc = store.visitedCountries(), vs = store.visitedStates();
    const vl = store.landmarks();
    // comparing with a friend: colour countries by who has been there, hide states
    let fill = C.country;
    if (this.compare) {
      const mine = new Set(this.compare.mine), theirs = new Set(this.compare.theirs);
      const both = [...mine].filter(c => theirs.has(c)), onlyThem = [...theirs].filter(c => !mine.has(c));
      vc = [...new Set([...mine, ...theirs])]; vs = [];
      const which = ['coalesce', CID, ID];
      fill = ['case', isIn(which, both), '#a855f7', isIn(which, onlyThem), this.compare.plain ? C.country : '#f43f5e', C.country];
    }
    // the daily game: only the guesses are coloured, by how close they were
    if (this.game) {
      const g = Object.entries(this.game.colors); vc = g.map(([id]) => id); vs = [];
      fill = g.length ? ['match', ['coalesce', CID, ID], ...g.flat(), C.country] : C.country;
    }
    // countries whose high-detail borders are loaded draw from the HD source, the rest from the simplified one
    const hd = [...this.hd.keys()];
    const notHd = notIn(CID, hd);
    this._filter('countries-visited', ['all', isIn(ID, vc), notIn(ID, hd)]);
    this._filter('countries-visited-hd', isIn(CID, vc));
    this._filter('states-fill', ['all', isIn(ID, vs), notHd]);
    this._filter('states-fill-hd', isIn(ID, vs));
    for (const l of ['countries-visited', 'countries-visited-hd']) m.setPaintProperty(l, 'fill-color', fill);
    for (const l of ['states-fill', 'states-fill-hd']) m.setPaintProperty(l, 'fill-color', C.state);
    this._filter('landmark-glow', ['all', ZOOM_OK, isIn(ID, vl)]);
    // wishlist (hidden while comparing with a friend, or when switched off); places already visited drop off
    const wishOn = store.settings.showWishlist !== false && !this.compare && !this.game;
    const W = wishOn ? store.wishEntries() : [];
    const vcSet = new Set(vc), vsSet = new Set(vs);
    if (vs.length || W.some(([k]) => k.startsWith('s:'))) this.ensureStates();
    const wc = W.filter(([k]) => k.startsWith('c:')).map(([k]) => k.slice(2)).filter(c => !vcSet.has(c));
    const ws = W.filter(([k]) => k.startsWith('s:')).map(([k]) => k.slice(2)).filter(s => !vsSet.has(s));
    const wl = W.filter(([k]) => k.startsWith('l:')).map(([k]) => k.slice(2)).filter(l => !store.has('l:' + l));
    const wci = W.filter(([k]) => k.startsWith('ci:') && !store.has(k));
    for (const part of ['-tint', '-hatch']) {
      this._filter('wish-c' + part, ['all', isIn(ID, wc), notIn(ID, hd)]);
      this._filter('wish-c-hd' + part, isIn(CID, wc));
      this._filter('wish-s' + part, ['all', isIn(ID, ws), notHd]);
      this._filter('wish-s-hd' + part, isIn(ID, ws));
    }
    for (const l of ['wish-c-tint', 'wish-c-hd-tint', 'wish-s-tint', 'wish-s-hd-tint']) m.setPaintProperty(l, 'fill-color', C.wish);
    this._filter('wish-c-line', isIn(ID, wc));
    this._filter('wish-s-line', isIn(ID, ws));
    for (const l of ['wish-c-line', 'wish-s-line']) m.setPaintProperty(l, 'line-color', C.wish);
    this._filter('landmark-wish', ['all', ZOOM_OK, isIn(ID, wl)]);
    m.setPaintProperty('landmark-wish', 'circle-stroke-color', C.wish);
    this._pins('wish-cities', wci.map(([k, c]) => [k.slice(3), c]));
    m.setPaintProperty('landmark-glow', 'circle-color', C.landmark);
    m.setPaintProperty('landmarks', 'icon-opacity', vl.length ? ['match', ID, [...new Set(vl)], 1, 0.82] : 0.82);
    const pins = this.game || this.compare?.uid === 'link' ? [] : store.cities();
    this._pins('visited-cities', pins);
    // hide the plain dot/label for cities already shown as pins
    const notVisited = notIn(ID, pins.map(([id]) => +id).filter(Number.isSafeInteger));
    this._filter('city-dots', ['all', ['>=', ['zoom'], ['get', 'mz']], notVisited]);
    this._filter('city-labels', ['all', ['>=', ['zoom'], ['get', 'mz']], notVisited]);
  }
  /** Give a pin layer its cities, but only when they changed: ticking a country has nothing to do with them. */
  _pins(source, cities) {
    const list = cities.filter(([, c]) => Number.isFinite(c.lat) && Number.isFinite(c.lon));
    const sig = list.map(([id, c]) => id + c.n).join('|');
    if (this._sent[source] === sig) return;
    this._sent[source] = sig;
    this.map.getSource(source).setData(fc(list.map(([id, c]) => pt([c.lon, c.lat], { id: +id, n: c.n, cid: c.c }))));
  }
  /** City sights arrive after the map is up: put them on it (zoomed in only). Their icons are drawn when first needed. */
  addSights() {
    const m = this.map; if (!m.getSource('landmarks')) return;
    m.getSource('landmarks').setData(fc([...LANDMARKS, ...SIGHTS].map(lmFeature)));
    this.refreshVisited();
  }
  applyLandmarkVisibility() {
    for (const l of ['landmarks', 'landmark-glow']) this._syncVisibility(l);
  }
  /** setFilter, and switch the layer off while its filter can't match anything. Every drawn layer costs
   *  GPU time on each frame (a lot on phones and software renderers), even when it has nothing to show. */
  _filter(id, filter) {
    this.map.setFilter(id, filter, { validate: false });   // built above, never typed in: checking it cost more than using it
    this._empty[id] = matchesNothing(filter);
    this._syncVisibility(id);
  }
  _syncVisibility(id) {
    const m = this.map, layer = m.getLayer(id); if (!layer) return;
    // the daily game hides the wonders, or the answer would be on the map
    const userOff = id.startsWith('landmark') && (this.game ? !(this.game.reveal && id === 'landmarks') : id !== 'landmark-wish' && store.settings.showLandmarks === false);
    const v = userOff || this._empty[id] || (layer.source === 'states-hd' && !this.hd.size) ? 'none' : 'visible';
    if (m.getLayoutProperty(id, 'visibility') !== v) m.setLayoutProperty(id, 'visibility', v);
  }
  setCompare(cmp) { this.compare = cmp; this.refreshVisited(); }
  /** {colors: {cid: colour}, reveal} while the daily wonder is being played, null after. */
  setGame(game) { this.game = game; for (const l of ['landmarks', 'landmark-glow', 'landmark-wish']) this._syncVisibility(l); this.refreshVisited(); }
  refreshColors() { this._makePins(); this.refreshVisited(); }

  // ---------- projection ----------
  applyProjection(initial) {
    const p = store.settings.projection === 'mercator' ? 'mercator' : 'globe';
    const m = this.map;
    if (!initial || m.getProjection()?.type !== p) m.setProjection({ type: p }); // re-setting it restarts the globe's animation
    this.container.classList.toggle('is-globe', p === 'globe');
    if (p === 'globe') m.setMinZoom(0);
    else {
      const minZ = Math.max(0, Math.log2((this.container.clientWidth - (this.panelPad?.right || 0)) / 512) - 0.05);
      m.setMinZoom(minZ);
      if (!initial && m.getZoom() < minZ) m.easeTo({ zoom: minZ });
    }
    this._applySky();
  }
  _applySky() {
    const T = this.theme || THEMES.midnight;
    try {
      this.map.setSky({ 'sky-color': T.sky, 'horizon-color': T.horizon, 'fog-color': T.horizon,
        'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 1, 4, 0.6, 7, 0] });
    } catch { /* older engines */ }
  }

  // ---------- cities ----------
  /** The big cities of every country (or just these ones): always on the map. */
  _majors(cids) {
    return DATA.major.filter(r => !cids || cids.includes(r[2])).map(([gid, n, cid, lat, lon, p, cap]) => pt([lon, lat], { id: gid, n, cid, p, cap, mz: cap ? 2 : cityMinZoom(p, 0) }));
  }
  /** The big cities have arrived. Countries whose full town list got here first already have theirs. */
  addMajors() { this._change('cities', { remove: [], add: this._majors().filter(f => !this.townIds.has(f.properties.cid)) }); }
  /** Put all the towns of these countries on the map. Only what changed is sent to the map's worker: it used to get the
   *  full lists of up to 14 countries again (100,000 towns) for every new one. */
  async ensureCities(cids) {
    const todo = cids.filter(c => !this.townIds.has(c) && DATA.meta.countries[c]?.ncities);
    if (!todo.length) return;
    const add = [], remove = [];
    for (const c of todo) this.townIds.set(c, []);       // asked for: a second call mustn't fetch them again
    await Promise.all(todo.map(async cid => {
      const d = await loadCountryCities(cid).catch(e => { this.townIds.delete(cid); if (DATA.major.length) this._change('cities', { remove: [], add: this._majors([cid]) }); throw e; });
      if (!this.townIds.has(cid)) return;
      this.townIds.set(cid, d.cities.map(c => c[0]));
      for (const [gid, n, lat, lon, p, si, flag] of d.cities)
        add.push(pt([lon, lat], { id: gid, n, cid, sid: si >= 0 ? d.states[si][0] : '', p, cap: flag === 2 ? 1 : 0, mz: cityMinZoom(p, flag) }));
    }));
    // keep memory bounded: the countries visited longest ago go back to their big cities only
    const old = [...this.townIds.keys()].slice(0, Math.max(0, this.townIds.size - 14)).filter(c => !cids.includes(c));
    for (const c of old) { remove.push(...this.townIds.get(c)); this.townIds.delete(c); }
    this._change('cities', { remove, add: old.length ? [...this._majors(old), ...add] : add });
  }
  /** Add and take out some of a source's features, leaving the rest where they are. */
  _change(source, { remove, add }) {
    if (remove.length || add.length) this.map.getSource(source).updateData({ remove, add });
  }
  _autoLoadCities() {
    const m = this.map;
    if (m.getZoom() < 3.6) return;
    const feats = m.queryRenderedFeatures({ layers: ['countries-fill'] });
    const ids = [...new Set(feats.map(f => f.properties.id))];
    if (ids.length > 10) return;
    this.ensureCities(ids).catch(console.warn);
    if (m.getZoom() >= 4.3) this.ensureDetail(ids).catch(console.warn);
  }
  /** Load full-resolution Natural Earth state/province polygons for these countries. */
  async ensureDetail(cids) {
    const busy = this._hdBusy ||= new Set();
    const todo = cids.filter(c => !this.hd.has(c) && !busy.has(c) && DATA.meta.countries[c]?.nstates);
    if (!todo.length) return;
    const add = [], remove = [];
    await Promise.all(todo.map(async cid => {
      busy.add(cid);
      try { const d = await fetch(`data/detail/${cid}.json`).then(r => r.ok ? r.json() : null); if (d) { this.hd.set(cid, d.features.map(f => f.properties.id)); add.push(...d.features); } }
      catch { /* fall back to simplified borders */ }
      busy.delete(cid);
    }));
    if (!add.length) return;
    for (const c of [...this.hd.keys()].slice(0, Math.max(0, this.hd.size - 16))) if (!cids.includes(c)) { remove.push(...this.hd.get(c)); this.hd.delete(c); }
    this._change('states-hd', { remove, add });
    for (const l of this.map.getStyle().layers) if (l.source === 'states-hd') this._syncVisibility(l.id);
    this.refreshVisited();
  }

  // ---------- interaction ----------
  _wire() {
    const m = this.map;
    let hoverC = '', hoverS = '';
    const clickable = ['landmarks', 'visited-cities', 'city-dots', 'city-labels']; // hidden layers return no hits
    m.on('mousemove', e => {
      const z = m.getZoom();
      const top = m.queryRenderedFeatures(e.point, { layers: clickable });
      const c = this._countryAtPoint(e.point);
      const s = z >= 3 ? this._stateAtPoint(e.point) : '';
      if (c !== hoverC) { hoverC = c; this._filter('countries-hover', ['==', ['get', 'id'], c]); }
      if (s !== hoverS) { hoverS = s; this._filter('states-hover', ['all', ['==', ['get', 'id'], s], notIn(CID, [...this.hd.keys()])]); this._filter('states-hover-hd', ['==', ['get', 'id'], s]); }
      m.getCanvas().style.cursor = top.length || c ? 'pointer' : '';
      this.dispatchEvent(new CustomEvent('hover', { detail: { country: c, state: s, point: e.point, feature: top[0] } }));
    });
    m.on('mouseout', () => { this._filter('countries-hover', ['==', ['get', 'id'], '']); this._filter('states-hover', ['==', ['get', 'id'], '']); this._filter('states-hover-hd', ['==', ['get', 'id'], '']); hoverC = hoverS = '';
      this.dispatchEvent(new CustomEvent('hover', { detail: {} })); });
    m.on('click', e => {
      const pad = 6, bb = [[e.point.x - pad, e.point.y - pad], [e.point.x + pad, e.point.y + pad]];
      const hit = m.queryRenderedFeatures(bb, { layers: clickable });
      const lm = hit.find(f => f.layer.id === 'landmarks');
      if (lm) return this.emitSelect('landmark', lm.properties.id, e.lngLat);
      const city = hit.find(f => f.layer.id !== 'landmarks');
      if (city) return this.emitSelect('city', city.properties.id, e.lngLat, city.properties);
      const z = m.getZoom();
      const cid = this._countryAtPoint(e.point);
      if (!cid) { this.dispatchEvent(new CustomEvent('blank')); return; }
      const sid = z >= 3 ? this._stateAtPoint(e.point) : '';
      // first click on a country selects the country; clicking inside an already-selected country picks the state
      if (sid && (z >= 4.2 || (this.selected && (this.selected.type === 'country' && this.selected.id === cid || this.selected.type === 'state'))))
        return this.emitSelect('state', sid, e.lngLat);
      this.emitSelect('country', cid, e.lngLat);
    });
    m.on('moveend', () => this._autoLoadCities());
    m.on('zoomend', () => this.dispatchEvent(new CustomEvent('zoom', { detail: m.getZoom() })));
  }
  _countryAtPoint(point) {
    return this.map.queryRenderedFeatures(point, { layers: ['states-hit-hd'] })[0]?.properties.cid
      || this.map.queryRenderedFeatures(point, { layers: ['countries-fill'] })[0]?.properties.id || '';
  }
  _stateAtPoint(point) {
    return this.map.queryRenderedFeatures(point, { layers: ['states-hit-hd'] })[0]?.properties.id
      || this.map.queryRenderedFeatures(point, { layers: ['states-hit'] })[0]?.properties.id || '';
  }
  emitSelect(type, id, lngLat, props) {
    this.dispatchEvent(new CustomEvent('select', { detail: { type, id, lngLat, props } }));
  }

  setSelection(sel) {
    this.selected = sel;
    const m = this.map;
    const cid = sel?.type === 'country' ? sel.id : sel?.type === 'state' ? DATA.meta.states[sel.id]?.cid : '';
    this._filter('sel-country', ['==', ['get', 'id'], sel?.type === 'country' ? sel.id : '']);
    this._filter('sel-state', ['==', ['get', 'id'], sel?.type === 'state' ? sel.id : '']);
    if (cid && !this.game) this.ensureCities([cid]).catch(console.warn);
    if (sel?.type === 'state') this.ensureStates();
    this._filter('sel-state', ['all', ['==', ['get', 'id'], sel?.type === 'state' ? sel.id : ''], notIn(CID, [...this.hd.keys()])]);
    this._filter('sel-state-hd', ['==', ['get', 'id'], sel?.type === 'state' ? sel.id : '']);
  }

  // ---------- camera ----------
  fitBBox(b, opts = {}) {
    if (!b) return;                                     // a region opened without a connection, before its box ever arrived
    // Alaska, Fiji and a few others straddle the date line, so their box runs the whole way round: go to their middle instead
    if (b[2] - b[0] > 170 && opts.label) return this._fly({ center: opts.label, zoom: opts.maxZoom > 7 ? 3.4 : 2.4 });
    const small = this.container.clientWidth <= 820;
    const pad = small ? 16 : 40;
    const m = this.map, bounds = [[b[0], b[1]], [b[2], b[3]]], was = m.getPadding();
    m.stop(); m.setPadding(this.panelPad);              // measure for the space that will be free, then start from where we are
    const cam = m.cameraForBounds(bounds, { padding: pad, maxZoom: opts.maxZoom || 9 });
    m.setPadding(was);
    if (cam) this._fly(cam);
    else this._fly({ center: [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2], zoom: 4 });
  }
  flyTo(lon, lat, zoom = 8) { this._fly({ center: [lon, lat], zoom }); }
  /** Show several places at once: [[lon, lat]]. When they are too far apart for one side of the globe, the middle of them. */
  fitPoints(points, opts) {
    if (!points.length) return;
    const lats = points.map(p => p[1]), lons = points.map(p => p[0]).sort((a, b) => a - b);
    // the shortest stretch of the globe that holds them all: everything except the widest empty gap (Tokyo and Los Angeles
    // are neighbours across the Pacific)
    let gap = lons[0] + 360 - lons.at(-1), west = lons[0], east = lons.at(-1);
    for (let i = 1; i < lons.length; i++) if (lons[i] - lons[i - 1] > gap) { gap = lons[i] - lons[i - 1]; west = lons[i]; east = lons[i - 1] + 360; }
    const s = Math.min(...lats), n = Math.max(...lats);
    const mid = Math.max(-50, Math.min(50, (s + n) / 2));
    if (east - west > 100 || n - s > 100) return this._fly({ center: [((west + east) / 2 + 540) % 360 - 180, mid], zoom: this._worldZoom(mid) });
    this.fitBBox([west, s, east, n], { maxZoom: 5.5, ...opts });
  }
  /** One slow turn of the globe, so places round the back are seen too. Any touch stops it. */
  turn(points) {
    const m = this.map, { lng, lat } = m.getCenter(), r = Math.PI / 180;
    const hidden = points.some(([a, b]) => Math.sin(b * r) * Math.sin(lat * r) + Math.cos(b * r) * Math.cos(lat * r) * Math.cos((a - lng) * r) < 0.2);
    if (!hidden || store.settings.projection !== 'globe' || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let step = 0; const box = m.getCanvasContainer(), stop = () => { step = 9; for (const e of ['pointerdown', 'wheel', 'keydown']) box.removeEventListener(e, stop); };
    for (const e of ['pointerdown', 'wheel', 'keydown']) box.addEventListener(e, stop, { passive: true });
    const flight = this._flight;                        // any other flight (closing the card, picking a place) ends the turn too
    const go = () => { if (step >= 4 || this._flight !== flight) return stop(); step++; m.easeTo({ center: [lng - step * 90, lat], duration: 4500, easing: t => t }); m.once('moveend', go); };
    go();
  }
  /** Back out to the whole world, facing the person's own side of it. */
  worldView() {
    const center = startCenter(store.settings.projection);
    this._fly({ center, zoom: this._worldZoom(center[1]), speed: 1.6 });
  }
  /** The zoom that shows the whole world, smaller on a phone when a card takes up the lower half. */
  _worldZoom(lat = 0) {
    const proj = store.settings.projection, z = worldZoom(proj, this.container, lat), p = this.panelPad;
    if (proj !== 'globe' || !p || this.container.clientWidth > 820) return z;
    return Math.max(0, Math.min(z, z + Math.log2(Math.max(80, this.container.clientHeight - p.top - p.bottom) / 310)));
  }

  showPopup(lngLat, html, onOpen) {
    if (this.popup) this.popup.remove();
    this.popup = new maplibregl.Popup({ closeButton: true, maxWidth: '330px', offset: { top: [0, 12], bottom: [0, -22], left: [16, -6], right: [-16, -6], 'top-left': [10, 10], 'top-right': [-10, 10], 'bottom-left': [10, -16], 'bottom-right': [-10, -16], center: [0, 0] }, className: 'pix-popup', focusAfterOpen: false })
      .setLngLat(lngLat).setHTML(html).addTo(this.map);
    onOpen?.(this.popup.getElement());
    return this.popup;
  }
  closePopup() { this.popup?.remove(); this.popup = null; }

  // ---------- markers ----------
  setMarker(kind, lonlat, title) {
    this.markers = this.markers || {};
    this.markers[kind]?.remove();
    if (!lonlat) { delete this.markers[kind]; return; }
    const el = document.createElement('div');
    el.className = 'pix-marker pix-' + kind;
    el.title = title || '';
    const cv = renderIcon(kind === 'home' ? 'house' : 'you', '#fff', 3);
    el.appendChild(cv);
    this.markers[kind] = new maplibregl.Marker({ element: el, anchor: kind === 'home' ? 'bottom' : 'center' }).setLngLat(lonlat).addTo(this.map);
    el.addEventListener('click', ev => { ev.stopPropagation(); this.dispatchEvent(new CustomEvent('marker', { detail: { kind, lngLat: lonlat } })); });
  }
}

// ---------- helpers ----------
export function worldZoom(proj, el, lat = 0) {
  const w = el.clientWidth, h = el.clientHeight, side = w > 820 ? Math.min(440, w * 0.38) + 20 : 0;
  if (proj !== 'globe') return Math.max(0, Math.log2((w - side) / 512) - 0.05);
  if (w <= 820) return w <= 480 ? 0.95 : 1.2;
  // Beside the panel the globe fills the space there is. It used to be one size for every screen: small on a big monitor.
  // r is the radius it should have on screen, d how far off the map's camera is; a ball looks smaller than it is, so it
  // has to be a little bigger (R), and the map draws it bigger still away from the equator.
  const r = Math.max(120, Math.min(w - side - 80, h - 130) * 0.48), d = h * 1.5, R = (r * r + r * Math.hypot(r, d)) / d;
  return Math.max(0.6, Math.min(2.95, Math.log2(R * Math.cos(lat * Math.PI / 180) * 2 * Math.PI / 512)));   // from 3 the wonders show
}
/** Where the globe faces when it opens: their home, else the middle of the places they've been, else roughly where they
 *  are, going by the clock's time zone. It used to open on Africa for everyone, with their own places round the back. */
function startCenter(proj) {
  if (proj === 'mercator') return [10, 25];
  const h = store.home; if (h) return [h.lon, clampLat(h.lat)];
  let x = 0, y = 0, z = 0;
  for (const id of store.visitedCountries()) {
    const c = DATA.meta.countries[id]?.label; if (!c) continue;
    const [a, b] = [c[0] * Math.PI / 180, c[1] * Math.PI / 180];
    x += Math.cos(b) * Math.cos(a); y += Math.cos(b) * Math.sin(a); z += Math.sin(b);
  }
  if (Math.hypot(x, y, z) > 0.2) return [Math.atan2(y, x) * 180 / Math.PI, clampLat(Math.atan2(z, Math.hypot(x, y)) * 180 / Math.PI)];
  const yr = new Date().getFullYear(), off = Math.max(new Date(yr, 0, 1).getTimezoneOffset(), new Date(yr, 6, 1).getTimezoneOffset());
  return [Math.max(-120, Math.min(150, -off / 4)), 25];
}
const clampLat = lat => Math.max(-35, Math.min(45, lat));
function fc(features) { return { type: 'FeatureCollection', features }; }
function pt(coords, properties) { return { type: 'Feature', geometry: { type: 'Point', coordinates: coords }, properties }; }
function graticule() {
  const f = [];
  for (let x = -180; x <= 180; x += 20) { const c = []; for (let y = -80; y <= 80; y += 2) c.push([x, y]); f.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: c }, properties: {} }); }
  for (let y = -60; y <= 80; y += 20) { const c = []; for (let x = -180; x <= 180; x += 2) c.push([x, y]); f.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: c }, properties: {} }); }
  return fc(f);
}

/** True for the filters this file uses to mean "nothing": ['==', ['get', k], ''], ['in', x, ['literal', []]],
 *  or an 'all' that contains one of those. */
function matchesNothing(f) {
  if (!Array.isArray(f)) return false;
  if (f[0] === '==' && f[2] === '' && Array.isArray(f[1]) && f[1][0] === 'get') return true;
  if (f[0] === 'in' && Array.isArray(f[2]) && f[2][0] === 'literal' && Array.isArray(f[2][1]) && !f[2][1].length) return true;
  if (f[0] === 'all') return f.slice(1).some(matchesNothing);
  return false;
}
