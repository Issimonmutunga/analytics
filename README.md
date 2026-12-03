# business analytics

**Where are businesses opening, where are they closing, and where should you open next? Answered from OpenStreetMap's edit history.**

**Live:** https://businessanalytics.simonmapper.co.ke

business analytics diffs yearly OpenStreetMap snapshots (2019 → today) for Nairobi, Mombasa, Kisumu, Nakuru and Eldoret. It turns them into two views:

| View | What it shows |
| --- | --- |
| **Momentum** | Openings, closures and growth for each ~0.7 km² hexagon, by business category. Growth is shown *relative to the city-wide trend*, so a burst of new mapping doesn't look like an economic boom. |
| **Site finder** | Pick what you're opening (pharmacy, restaurant, hardware…) and weight what matters to you. Every hex gets a score from recent momentum, commercial buzz, footfall anchors, matatu/bus access, residential demand and nearby competition. The best spread-out locations are ranked. |

It is deliberately lightweight. The pipeline uses two Python dependencies and keyless public APIs, and outputs static JSON. The web app is one HTML page with MapLibre and an OpenFreeMap basemap. There is no server, database or API key.

## Quick start

```bash
pip install -r pipeline/requirements.txt
python pipeline/fetch.py     # downloads snapshots from Overpass (cached in pipeline/cache/, ~20–40 min first run)
python pipeline/build.py     # writes web/data/<city>.json
python -m http.server 8765 --directory web
# open http://localhost:8765
```

The `web/data/` folder is committed, so the app works without running the pipeline. Pushing to `main` deploys `web/` to GitHub Pages (enable *Settings → Pages → Source: GitHub Actions* once). The custom domain `businessanalytics.simonmapper.co.ke` is a DNS CNAME to `issimonmutunga.github.io`, set under *Settings → Pages → Custom domain*.

## How it works

```
Overpass API (date-pinned queries, 9 snapshots)
        │  pipeline/fetch.py   ── cached raw JSON
        ▼
pipeline/build.py
  • classify POIs into 10 business groups          (config.py)
  • diff consecutive snapshots → births / closures
  • re-drawn POIs (node → building, id change) matched by distance + category/name, so they don't count as churn
  • category switches (bar → pharmacy) count as a closure in one group and an opening in another
  • aggregate to H3 res-8 hexes, plus anchors, residential streets and neighbourhood names
        │
        ▼
web/data/<city>.json  →  web/app.js (all scoring runs in the browser)
```

### Measures
- **vs. city trend**: `(B + k) / (A · r + k) − 1`, where `A` and `B` are business counts in the hex plus its ring of neighbours at the start and end of the period, `r` is the city-wide growth ratio, and `k = 4` shrinks small counts toward "in line".
- **Closures**: POIs removed or stripped of business tags and not re-drawn nearby. This is the most trustworthy signal, because a mapper observed the closure.
- **Site score**: the weighted mean of within-city percentiles. Competition is inverted, and momentum is neutral (50th percentile) where nothing has been mapped yet.

### Caveats
OSM completeness varies by neighbourhood and over time. A POI "appearing" can be a new business or a newly mapped one. Use business analytics as a fast screening tool, then validate on the ground.

## Extending
- Add cities: edit `CITIES` in `pipeline/config.py` (bbox = south, west, north, east).
- Change categories: edit `GROUPS` and `_TAG_GROUP`.
- Refresh data: delete the newest `pipeline/cache/business_*.json`, add a date to `SNAPSHOTS`, and re-run both scripts.

Data © OpenStreetMap contributors, available under the ODbL.
