# Rebuilding the map data

`build_data.py` turns the raw Natural Earth + GeoNames downloads into the files in `data/`:

- `countries.geojson`, `states.geojson`: simplified borders used for drawing.
- `meta.json`: names, continents, label points, bounding boxes and areas.
- `cities/<COUNTRY>.json`: every populated place in that country. Each city is
  assigned to its state/province by testing which border it falls inside.
- `cities_index.json`: cities with 15k+ people, used for global search.
- `cities_major.json`: big cities and capitals, shown on the world view.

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
```

# Country pages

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
- `assets/sprites/*.svg`: every wonder sprite as a crisp SVG. `assets/world-pixel.svg`, `assets/world-example.svg` and
  `assets/starfield.svg` are also written here.
- `sitemap.xml`: keeps every URL outside `/country/` and lists all the country pages.

The country list lives in `country-list.mjs`. To change a write-up, edit its JSON file (`tagline`, `overview`, `regions`, `sights`,
`highlights`) and rebuild. Ad positions are the empty `<div class="ad-slot">` elements; they stay hidden until an ad is put inside them.
