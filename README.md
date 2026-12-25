# Where Have You Been? 🌍✈️

An interactive world map that works as your travel logbook. Click countries, then
states and cities inside them, and they light up in your colours. Collect 8-bit pixel
landmarks along the way.

## What it does

- **Globe mode and flat Map mode.** Switch at the top. Globe lets you zoom right out and
  spin the planet. Map is a classic flat world map you can zoom into.
- **Countries, states and cities each get their own colour.** Defaults: countries blue, states green, cities yellow pins and wonders orange. You can change all of them
  (🎨 button). Places you haven't been stay grey.
- **Real map detail when you zoom in.** Coastlines, islands, lakes, rivers, roads,
  parks, buildings and neighbourhood names come from OpenStreetMap, through the free
  OpenFreeMap tiles. Zoom into New York and you'll see Manhattan, the piers and the
  street grid.
- **State and province borders appear as you zoom in.** There are 4,596 of them,
  covering every country. Full-resolution borders load for each country as you get
  close.
- **226,382 cities, towns and villages.** This is every populated place with 500+
  people in GeoNames. They load one country at a time as you zoom in. Bigger cities
  appear first, smaller towns show up as you get closer.
- **469 pixel-art landmarks, each with its own unique 16×16 sprite.** These cover the New 7
  Wonders, the Ancient Wonders, natural wonders, great forests and rainforests, icons like
  the Burj Khalifa and the Statue of Liberty, sacred sites and ruins. No two sprites are the
  same. Look-alike nature spots get a signature animal, plant or building (a panda, a bison,
  the Lake Bled island church…). Collect them in the **Wonders** tab, which works like a
  pokédex: uncollected ones show as silhouettes.
- **Tabs:**
  - **Explore**: details for the selected place. Includes a checklist of its regions and
    cities, a searchable list of all its towns, nearby wonders, and a visit date and
    notes for every place you log.
  - **Logbook**: everything grouped by continent → country → states/cities/wonders.
  - **Passport**: an auto-generated rubber stamp for every country, with the month or the year you were there if you gave one.
  - **Stats**: x/195 countries, % of the world's land, a line per year, progress per continent and
    your traveller rank.
- **📍 Locate me / check in.** Finds the nearest town to you, logs it in one tap and
  can save it as your 🏠 home base.
- **Wishlist:** tap ☆ on any country, state, city or wonder, or switch Quick add to
  *Wishlist*, to save places you want to go. They show on the map with a light tint and
  diagonal stripes (⭐ toggles them). Marking one visited ticks it off.
- **Tick countries off a list:** every country by continent, one tap each, saved as you go. The quickest way to a first map.
- **Quick add:** type a whole list like `London, Beijing, Miami, Paris, Texas, Japan, Eiffel Tower`
  and log everything at once. It matches against the app's own 226k places, and anything not
  in there (a tiny village, "Tuscany") is looked up on OpenStreetMap's free Nominatim
  service. No API key needed. Pick a different match from the dropdown if a name is
  ambiguous.
- **Search** across countries, states, cities and wonders. Press `/` to jump to it.
  Every search box forgives typos: "madird" still finds Madrid, "frnace" finds France.
- **Daily wonder:** one pixel wonder a day, the same for everyone. Name its country in six guesses by tapping the
  globe or typing. Each guess says how far off it is and which way to go. It keeps a streak, shares a result without
  the answer, and has practice rounds. `?daily` opens it directly.
- **Share your map:** a picture with your flags for a post (1080×1080) or a story (1080×1920), drawn in the browser, or a link that
  carries your countries, wishlist countries and totals. Whoever opens the link sees both maps side by side. No account
  needed, nothing is uploaded, and notes, dates and home are never in the link.
- **Dates and years:** type them next to places in Quick add (*Japan 2015, Rome May 2022*, or a year on its own line
  above a list). *Add dates* in Stats lists your countries with two menus each, a year and an optional month, and offers
  the date you picked last to the rest of the trip. Quick add and the cities dialog also ask *When?*, and checking in
  writes down this month. A country without a date of its own takes the earliest one of a place in it. Each year then
  has its own line in Stats and its own picture to share; in December and January the welcome page looks back on the
  year.
- **Works offline** after the first visit (`sw.js`), for when you're on a plane or have no data abroad.
- **4 map styles:** Midnight, Atlas (vintage paper), Arcade (neon 8-bit) and Daylight.
- **Saving:**
  - Without an account, everything saves in your browser automatically.
  - With **Sign in with Google**, your logbook, home base and settings sync to your
    account live, across devices.
  - You can also export or import a JSON backup. Importing only adds places. Reset has an Undo.
  - Two open tabs share one logbook, a warning shows if the browser refuses to save, and a damaged save is pieced
    together and kept word for word under `whyb.logbook.damaged`.

## Run it

It's a static site with no build step. Serve the folder with any web server:

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000. Opening `index.html` directly from disk won't work,
because browsers block loading the data files that way.

### Test it

```bash
node tools/test-save.mjs    # saving, loading, old saves and the rules of each feature: no browser, under a second
node tools/e2e-app.js       # the same in a real browser at phone and computer size, about a minute (needs playwright)
```

More in [tools/README.md](tools/README.md).

### Publish it on GitHub Pages

The site is published with **Settings → Pages → Deploy from a branch → `main` / root**. Every
push to `main` goes live within a minute or two. There's no build step.

### Contact email and site address

`tools/site.json` holds the site's public address and its contact email. The contact email is empty
for now, so the Contact, Privacy and Terms pages say there's no email yet and point people to GitHub
issues and the in-app export and delete instead. To add one, set `"contact_email"` and run
`python3 tools/site.py`: the email sentences appear on all three pages and the fallback text goes.
The same script rewrites every page's links and `sitemap.xml` when `"base_url"` changes.

## Sign-in and the backend

Google sign-in and cloud saving use Firebase. **The backend is not in this repo.** The
security rules, Cloud Functions and their tests live in
[github.com/ngcoding10/backend-combination](https://github.com/ngcoding10/backend-combination),
one Firebase project shared by several apps. This repo holds only the website and the
public web config:

- [`js/firebase-config.js`](js/firebase-config.js): `firebaseConfig` and `appCheckSiteKey`,
  both public values pasted from the Firebase console. While `firebaseConfig` is `null`
  the app works signed-out and saves in the browser only.
- [`js/core.js`](js/core.js): the shared Firebase module, copied unchanged from the
  backend repo (`web/core.js`). Don't edit it here; edit it there and copy it again.

This app's data is `whyb_users/{uid}` (your private logbook), `whyb_profiles/{uid}` (what
friends see) and `whyb_requests/{to}_{from}` (friend requests). When you first sign in,
anything you logged while signed out is merged into your account. Merges are done place
by place, with the newest change winning, and deletions sync too. **Delete my Where Have
You Been data** in the account sheet removes all of it from the cloud.

To test against the backend's local emulators, start them from the backend repo, serve
this folder and open `http://localhost:8000/?emulator`. See [`tools/README.md`](tools/README.md)
for the end-to-end check.

## Friends & leaderboard

Signed-in users pick a unique **username** (3–20 lowercase letters, numbers, dots or
underscores; it is the same username in every app on the shared backend, so someone who
already has one isn't asked again) and add each other with friend requests,
or by sharing an invite link (`…/?add=username`). Friendship is mutual, so you only
see someone's map after they accept. The 👥 Friends tab has:

- A **leaderboard** of you and your friends: countries, states, cities, wonders, % of the world.
- A **head-to-head** with any friend: win/loss score and side-by-side bars for each stat.
- **Overlap**: countries you've both been to, only you, and only them. You can also
  colour it on the map (purple = both, blue = only you, pink = only them).

Friends see your username, stats and visited places. They never see your notes, dates
or home base, which stay in your private logbook.

## Data & credits

| What | Source | License |
|---|---|---|
| Street-level basemap (coastlines, water, roads, buildings, place names) | [OpenStreetMap](https://www.openstreetmap.org/copyright) via [OpenFreeMap](https://openfreemap.org/) / OpenMapTiles | ODbL |
| Country & state/province borders | [Natural Earth](https://www.naturalearthdata.com/) 1:10m | Public domain |
| Cities, towns, villages | [GeoNames](https://www.geonames.org/) `cities500` | CC BY 4.0 |
| Map engine | [MapLibre GL JS](https://maplibre.org/) 5.23 (vendored) | BSD-3 |
| Map label fonts | Noto Sans via [protomaps basemaps-assets](https://github.com/protomaps/basemaps-assets) | SIL OFL |
| Flags | [flag-icons](https://github.com/lipis/flag-icons) (loaded from jsDelivr) | MIT |
| Landmark list & pixel art | Made for this project | — |

To rebuild the data, for example to pick up a newer GeoNames dump, see
[`tools/README.md`](tools/README.md).

### Known limits

- Coastlines, roads and borders lines at close zoom come from OpenStreetMap and are
  exact. The *coloured fills* for visited countries and states use Natural Earth
  shapes. Along land borders they can sit a little off the exact OSM border line when
  you're zoomed in to street level.
- Cities come from GeoNames' list of places with 500+ people. Tiny hamlets aren't
  included. Population figures come from GeoNames and some are out of date.
- The "195 countries" count is the 193 UN members plus Vatican City and Palestine. You
  can still log territories like Greenland, Puerto Rico or Hong Kong. They're counted
  separately.
- Some borders are disputed. They follow Natural Earth's default de-facto view.
- Landmark coordinates were checked against the country borders. They're accurate to a
  site or park, not to an exact entrance.
