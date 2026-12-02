"""Download historical OSM snapshots from Overpass (no API key needed).

One request per snapshot date covers all cities. Responses are cached in
pipeline/cache/ so re-runs are instant and the public servers are not hammered.

    python pipeline/fetch.py
"""
from __future__ import annotations

import json
import sys
import time
from pathlib import Path

import requests

sys.path.insert(0, str(Path(__file__).parent))
from config import BUSINESS_AMENITIES, CITIES, OVERPASS_URLS, SNAPSHOTS, USER_AGENT  # noqa: E402

CACHE = Path(__file__).parent / "cache"
CACHE.mkdir(exist_ok=True)


def _bb(b):
    s, w, n, e = b
    return f"({s},{w},{n},{e})"


def business_query(date: str, city_id: str) -> str:
    parts = []
    for c in [CITIES[city_id]]:
        bb = _bb(c["bbox"])
        parts += [
            f"nwr[shop]{bb};",
            f'nwr[amenity~"^({BUSINESS_AMENITIES})$"]{bb};',
            f'nwr[tourism~"^(hotel|guest_house|hostel|motel|apartment)$"]{bb};',
            f"nwr[leisure=fitness_centre]{bb};",
        ]
    return f'[out:json][timeout:600][date:"{date}T00:00:00Z"];({"".join(parts)});out center tags qt;'


def anchor_query() -> str:
    parts = []
    for c in CITIES.values():
        bb = _bb(c["bbox"])
        parts += [
            f"node[highway=bus_stop]{bb};",
            f"nwr[amenity~\"^(bus_station|school|kindergarten|college|university|hospital|marketplace|place_of_worship)$\"]{bb};",
            f"nwr[railway=station]{bb};",
            f"nwr[shop=mall]{bb};",
        ]
    anchors = f'[out:json][timeout:600];({"".join(parts)});out center tags qt;'
    return anchors


def demand_query(city_id: str) -> str:
    # Residential streets are a cheap, consistently-mapped proxy for where people live.
    # One query per city keeps each request small enough for busy public servers.
    bb = _bb(CITIES[city_id]["bbox"])
    return f'[out:json][timeout:300];way[highway~"^(residential|living_street)$"]{bb};out center qt;'


def places_query() -> str:
    parts = [f"node[place~\"^(suburb|neighbourhood|quarter|village|town)$\"][name]{_bb(c['bbox'])};" for c in CITIES.values()]
    return f'[out:json][timeout:300];({"".join(parts)});out body qt;'


def run(query: str, cache_name: str) -> list[dict]:
    path = CACHE / f"{cache_name}.json"
    if path.exists():
        return json.loads(path.read_text(encoding="utf-8"))
    last_err = None
    for attempt in range(10):
        url = OVERPASS_URLS[attempt % len(OVERPASS_URLS)]
        try:
            t0 = time.time()
            r = requests.post(url, data={"data": query}, headers={"User-Agent": USER_AGENT}, timeout=420)
            if r.status_code == 200 and r.text.lstrip().startswith("{"):
                elements = r.json()["elements"]
                if r.json().get("remark", "").lower().startswith("runtime error"):
                    raise RuntimeError(r.json()["remark"])
                path.write_text(json.dumps(elements), encoding="utf-8")
                print(f"  {cache_name}: {len(elements):,} elements in {time.time() - t0:.0f}s via {url}", flush=True)
                return elements
            last_err = f"HTTP {r.status_code}: {r.text[:200]}"
        except Exception as e:  # network / timeout / runtime error
            last_err = str(e)
        wait = min(300, 30 * (attempt + 1))
        print(f"  {cache_name}: attempt {attempt + 1} failed ({last_err}); retrying in {wait}s", flush=True)
        time.sleep(wait)
    raise RuntimeError(f"{cache_name} failed: {last_err}")


def main():
    print("Fetching anchors and neighbourhood names (current)…", flush=True)
    run(anchor_query(), "anchors")
    run(places_query(), "places")
    # Newest and oldest first, so a usable 2-snapshot build is possible early.
    order = [SNAPSHOTS[-1], SNAPSHOTS[0]] + SNAPSHOTS[-2:0:-1]
    for d in order:
        merged = CACHE / f"business_{d}.json"
        if merged.exists():
            continue
        print(f"Fetching business snapshot {d}…", flush=True)
        elements = []
        for cid in CITIES:
            elements += run(business_query(d, cid), f"part_business_{d}_{cid}")
            time.sleep(3)  # be polite to the public Overpass servers
        merged.write_text(json.dumps(elements), encoding="utf-8")
    print("Fetching residential-street demand proxy…", flush=True)
    for cid in CITIES:
        try:
            run(demand_query(cid), f"demand_{cid}")
        except RuntimeError as e:  # optional layer: the app works without it
            print(f"  skipped demand for {cid}: {e}", flush=True)
    print("Done.")


if __name__ == "__main__":
    main()
