# Rebuilding the map data

`build_data.py` turns the raw Natural Earth + GeoNames downloads into the files in `data/`:

- `countries.geojson`, `states.geojson`: simplified borders used for drawing.
- `meta.json`: names, continents, label points, bounding boxes and areas.
- `cities/<COUNTRY>.json`: every populated place in that country. Each city is
  assigned to its state/province by testing which border it falls inside.
- `cities_index.json`: cities with 15k+ people, used for global search.
- `cities_major.json`: big cities and capitals, shown on the world view.
- `core.json` and `world-light.geojson`: small copies of `meta.json` and `countries.geojson` that the map starts with (see below).

Set up:

```bash
mkdir raw
cd raw
curl -LO https://download.geonames.org/export/dump/cities500.zip
unzip cities500.zip
curl -LO https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_admin_0_countries.geojson
curl -LO https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_admin_1_states_provinces.geojson
cd ..
pip install shapely
npm i -g mapshaper
```

Then rebuild:

```bash
python3 tools/build_data.py raw data
node tools/build_light.mjs
```

`build_light.mjs` makes the two files the map starts with: `core.json` (names only) and `world-light.geojson` (country outlines
simplified to about 20 km). The first picture of the globe needs nothing else. `meta.json`, `countries.geojson` and
`cities_major.json` follow once the map is up, and the detailed borders take over from zoom 1.8, or straight away on a big screen.
Run it again whenever `meta.json` or `countries.geojson` changes; `test-save.mjs` fails until you do.

# Checking the app

- `node tools/test-save.mjs`: saving, loading, old saves, two tabs, damaged and failed saves, backup, the daily wonder and the
  map link. No browser needed.
- `node tools/e2e-app.js`: the same in a real browser at phone and computer size (`SIZE=computer` for computer size only), plus sync against a stand-in account,
  offline, Quick add and the share picture. It serves the folder itself. `node tools/e2e-app.js daily offline` runs only
  those parts; `SHOTS=dir` saves screenshots; `WHYB_URL=…` tests a site that is already up.

`fixtures/old-logbook.json` is a logbook with every kind of entry the site has ever saved. **It must stay byte for byte the
same after being opened.** If a change breaks that test, the change is wrong, not the test. `fixtures/daily-first.json` holds the
first daily wonders; adding or removing a wonder reshuffles the days, so update it then.

# Names people use that aren't in the data

`python3 tools/build_known_places.py` writes `js/known-places.js`: other names for cities, regions and islands ("Cologne" is
Köln in GeoNames, Tuscany is ten provinces) that search and Quick add understand. Add names in the script; it stops if a place
doesn't exist.

# The offline copy

`sw.js` keeps the last version of the app that loaded, and uses it only when the network fails or is very slow, so a new version
still shows on the next visit. It leaves country pages, guides, wonders pages and other sites alone. How to switch it off for
everyone is written at the top of the file.

# Checking sign-in, sync and friends end to end

`e2e-emulator.js` drives the site in a headless browser against the Firebase emulators of the
backend ([backend-combination](https://github.com/ngcoding10/backend-combination)): sign-in,
cloud save, usernames, friend requests, rename, delete-my-data and the signed-out mode.
Start the emulators from the backend repo, serve this folder on port 8000, then run
`node tools/e2e-emulator.js` (needs `npm i playwright`).

`e2e-search.js` checks that the search boxes and Quick add forgive typos ("madid", "madird" → Madrid).
It needs no backend: serve this folder on port 8000 and run `node tools/e2e-search.js`.

# Landmarks, their cities and the city sights

- `landmark_places.py` attaches every curated wonder in `js/landmarks.js` to the city it is in (GeoNames id)
  and its state/region, and writes `js/landmark-places.js`. Matches were checked by hand; the overrides are
  at the top of the script. Run it again after adding a wonder.
- `build_sights.py` makes `data/sights.json`, the extra landmarks ("city sights") for the most-visited
  cities, from Wikidata: `python3 tools/build_sights.py fetch WORKDIR` downloads candidates (slow: the public
  query servers allow about one query a minute), `python3 tools/build_sights.py build WORKDIR` applies the
  rules and the hand-checked lists in the script. Sight ids end up in people's logbooks (`l:<id>`), so an id
  that has been published must never be renamed or removed.

`e2e-landmarks.js` checks that ticking a landmark logs its city and country, un-ticking, the city checklist
and the "which cities?" step after stamping a country at phone size. Serve this folder on port 8000 and run
`node tools/e2e-landmarks.js` (`SHOTS=dir` also saves screenshots).

`e2e-quicktick.js` checks one-tap ticking at phone size: a tap on a landmark in the Wonders grid, the city and
country checklists and the City sights list ticks it without leaving the screen, a second tap un-ticks it, the pin
button opens it on the map, a run of taps shares one toast with an undo, and 20 taps in a row save in well under a
second. Serve this folder on port 8000 and run `node tools/e2e-quicktick.js` (`SHOTS=dir` saves two screenshots).

# Country, wonder and guide pages

`build_pages.mjs` makes the static, indexable pages. No npm install is needed, only Node 18 or later:

```bash
node tools/build_pages.mjs
```

It reads `data/meta.json`, `data/countries.geojson`, `data/cities/*.json`, `js/landmarks.js`,
`js/sprites.js` and the write-ups in `data/country-text/<ID>.json`. It writes:

- `country/<slug>/index.html`: one page per country, covering the 195 the Stats tab counts plus Taiwan, Hong Kong, Macao, Greenland,
  Puerto Rico, Kosovo and Antarctica. Each page has a pixel map snapshot, a write-up, its wonders, regions,
  biggest towns and neighbours. Links of the form `../../?c=PE` and `?l=<wonder id>` open the app focused on that place
  (`js/landing.js` handles them).
- `country/index.html`: the A–Z hub.
- `wonders/`: a hub and one page for each of the seven kinds of wonder. The introductions are in `tools/wonders/<name>.html`.
- `guides/`: the articles, written in `tools/guides/<name>.html`. The first lines (`<!-- title: … -->` and so on) hold the title,
  description and date. To add a guide, copy one of the files, then put its name in `GUIDE_ORDER` in `build_pages.mjs`.
- `assets/sprites/*.svg`: every wonder sprite as a crisp SVG. `assets/world-pixel.svg`, `assets/world-example.svg` and
  `assets/starfield.svg` are also written here.
- `sitemap.xml`: every page that search engines should list.

The country list lives in `country-list.mjs`, and corrections to odd names in the map data in `place-fixes.mjs`. The address of a page
never changes, even when its name does (North Korea is still at `country/dem-rep-korea/`). To change a write-up, edit its JSON file (`tagline`, `overview`, `regions`, `sights`,
`highlights`) and rebuild. Ad positions are the empty `<div class="ad-slot">` elements; they stay hidden until an ad is put inside them.

Text marked `data-ads-on` or `data-ads-off` follows the ads setting in `js/analytics.js`; `site.py` switches it, and `go_live.py` runs that for you.

After a build, check every page for broken links, missing or repeated titles and descriptions, thin pages and sitemap gaps:

```bash
python3 tools/check_site.py
```
