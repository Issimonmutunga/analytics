"""Turn cached Overpass snapshots into per-city H3 datasets for the web app.

    python pipeline/build.py

For every pair of consecutive snapshots we diff the set of business POIs:
  * birth   – a POI that appears (newly opened *or* newly mapped)
  * closure – a POI that disappears or loses its business tags
A POI that is merely re-drawn (e.g. a node replaced by a building outline)
is matched to its predecessor by distance + category/name, so it is not
counted as a closure and a birth.
"""
from __future__ import annotations

import json
import math
import re
import sys
from collections import defaultdict
from pathlib import Path

import h3

sys.path.insert(0, str(Path(__file__).parent))
from config import ANCHORS, CITIES, GROUPS, H3_RES, SNAPSHOTS, classify, classify_anchor  # noqa: E402

CACHE = Path(__file__).parent / "cache"


def _have(date, city_id):
    return (CACHE / f"business_{date}.json").exists() or (CACHE / f"part_business_{date}_{city_id}.json").exists()


# Build with whatever has been fetched so far: the snapshot dates available for
# the first city, and only the cities that are complete for all of those dates.
_first = next(iter(CITIES))
SNAPSHOTS = [d for d in SNAPSHOTS if _have(d, _first)]
if len(SNAPSHOTS) < 2:
    sys.exit("Need at least two cached snapshots. Run pipeline/fetch.py first.")
CITIES = {cid: c for cid, c in CITIES.items() if all(_have(d, cid) for d in SNAPSHOTS)}
print(f"Snapshots: {SNAPSHOTS}  Cities: {list(CITIES)}")
OUT = Path(__file__).parent.parent / "web" / "data"
OUT.mkdir(parents=True, exist_ok=True)

GROUP_IDX = {g["id"]: i for i, g in enumerate(GROUPS)}
ANCHOR_IDX = {a["id"]: i for i, a in enumerate(ANCHORS)}
S = len(SNAPSHOTS)
REMAP_METERS = 35
REMAP_NAME_METERS = 120


def load(name, optional=False):
    path = CACHE / f"{name}.json"
    if optional and not path.exists():
        print(f"  (no {name} cache yet; skipping)")
        return []
    return json.loads(path.read_text(encoding="utf-8"))


def lonlat(el):
    if "lat" in el:
        return el["lon"], el["lat"]
    c = el.get("center")
    return (c["lon"], c["lat"]) if c else (None, None)


def city_of(lon, lat):
    for cid, c in CITIES.items():
        s, w, n, e = c["bbox"]
        if s <= lat <= n and w <= lon <= e:
            return cid
    return None


def norm_name(n):
    return re.sub(r"[^a-z0-9]", "", (n or "").lower())


def meters(a, b):
    dx = (a[0] - b[0]) * 111_320 * math.cos(math.radians(a[1]))
    dy = (a[1] - b[1]) * 110_540
    return math.hypot(dx, dy)


def snapshot(date):
    out = {}
    if (CACHE / f"business_{date}.json").exists():
        elements = load(f"business_{date}")
    else:
        elements = [e for cid in CITIES for e in load(f"part_business_{date}_{cid}")]
    for el in elements:
        tags = el.get("tags", {})
        g = classify(tags)
        if g is None:
            continue
        lon, lat = lonlat(el)
        if lon is None:
            continue
        out[f"{el['type'][0]}{el['id']}"] = (lon, lat, g, tags.get("name", ""), tags.get("shop") or tags.get("amenity") or tags.get("tourism") or tags.get("leisure"))
    return out


def match_remaps(dead: dict, born: dict) -> dict:
    """Return {born_key: dead_key} for POIs that were only re-drawn, not closed/opened."""
    grid = defaultdict(list)
    for k, v in dead.items():
        grid[(round(v[0], 3), round(v[1], 3))].append(k)
    pairs, used = {}, set()
    for bk, bv in born.items():
        best, best_d = None, 1e9
        gx, gy = round(bv[0], 3), round(bv[1], 3)
        for dx in (-0.001, 0, 0.001):
            for dy in (-0.001, 0, 0.001):
                for dk in grid.get((round(gx + dx, 3), round(gy + dy, 3)), []):
                    if dk in used:
                        continue
                    dv = dead[dk]
                    d = meters(bv, dv)
                    same_name = norm_name(bv[3]) and norm_name(bv[3]) == norm_name(dv[3])
                    if (same_name and d <= REMAP_NAME_METERS) or (dv[2] == bv[2] and d <= REMAP_METERS):
                        if d < best_d:
                            best, best_d = dk, d
        if best:
            pairs[bk] = best
            used.add(best)
    return pairs


def main():
    snaps = [snapshot(d) for d in SNAPSHOTS]
    print("POIs per snapshot:", [len(s) for s in snaps])

    # Lineages: one per real-world business, surviving id changes/re-draws.
    lineages = []  # dict(first,last,lon,lat,g,name,kind)
    key2lin = {}
    # events[(city, cell, g)] -> {"b": [S-1], "x": [S-1]}
    births = defaultdict(lambda: [0] * (S - 1))
    deaths = defaultdict(lambda: [0] * (S - 1))
    remapped = 0

    def cell(lon, lat):
        return h3.latlng_to_cell(lat, lon, H3_RES)

    for k, v in snaps[0].items():
        key2lin[k] = len(lineages)
        lineages.append(dict(first=0, last=0, lon=v[0], lat=v[1], g=v[2], name=v[3], kind=v[4]))

    for i in range(1, S):
        prev, cur = snaps[i - 1], snaps[i]
        dead = {k: prev[k] for k in prev.keys() - cur.keys()}
        born = {k: cur[k] for k in cur.keys() - prev.keys()}
        pairs = match_remaps(dead, born)
        remapped += len(pairs)
        new_key2lin = {}
        for k, v in cur.items():
            if k in prev:
                lid = key2lin[k]
            elif k in pairs:
                lid = key2lin[pairs[k]]
            else:
                lid = len(lineages)
                lineages.append(dict(first=i, last=i, lon=v[0], lat=v[1], g=v[2], name=v[3], kind=v[4]))
                births[(cell(v[0], v[1]), v[2])][i - 1] += 1
                new_key2lin[k] = lid
                continue
            L = lineages[lid]
            if L["g"] != v[2]:  # category shift, e.g. bar -> pharmacy
                deaths[(cell(L["lon"], L["lat"]), L["g"])][i - 1] += 1
                births[(cell(v[0], v[1]), v[2])][i - 1] += 1
            L.update(last=i, lon=v[0], lat=v[1], g=v[2], name=v[3] or L["name"], kind=v[4])
            new_key2lin[k] = lid
        matched_dead = set(pairs.values())
        for k, v in dead.items():
            if k not in matched_dead:
                deaths[(cell(v[0], v[1]), v[2])][i - 1] += 1
        key2lin = new_key2lin
    print(f"lineages={len(lineages):,} remapped(not counted as churn)={remapped:,}")

    active = defaultdict(lambda: [0] * S)
    for i, snap in enumerate(snaps):
        for v in snap.values():
            active[(cell(v[0], v[1]), v[2])][i] += 1

    anchors = defaultdict(lambda: [0] * len(ANCHORS))
    for el in load("anchors", optional=True):
        a = classify_anchor(el.get("tags", {}))
        lon, lat = lonlat(el)
        if a and lon is not None:
            anchors[cell(lon, lat)][ANCHOR_IDX[a]] += 1
    demand = defaultdict(int)
    for el in [e for f in sorted(CACHE.glob("demand_*.json")) for e in load(f.stem)]:
        lon, lat = lonlat(el)
        if lon is not None:
            demand[cell(lon, lat)] += 1

    places = []
    if (CACHE / "places.json").exists():
        rank = {"neighbourhood": 0, "quarter": 0, "suburb": 1, "village": 2, "town": 3}
        places = [(el["lon"], el["lat"], el["tags"]["name"], rank.get(el["tags"].get("place"), 3)) for el in load("places")]

    def place_name(lon, lat):
        best, best_score = "", 1e9
        for plon, plat, name, r in places:
            d = meters((lon, lat), (plon, plat))
            if d < 3000:
                score = d + r * 400  # prefer fine-grained neighbourhood names
                if score < best_score:
                    best, best_score = name, score
        return best

    all_cells = {c for c, _ in active} | {c for c, _ in births} | {c for c, _ in deaths} | set(anchors) | set(demand)

    for cid, cfg in CITIES.items():
        cells = sorted(c for c in all_cells if city_of(*reversed(h3.cell_to_latlng(c))) == cid)
        idx = {c: i for i, c in enumerate(cells)}
        out_cells = []
        for c in cells:
            lat, lon = h3.cell_to_latlng(c)
            ring = [idx[n] for n in h3.grid_ring(c, 1) if n in idx]
            g = {}
            for gid in GROUP_IDX:
                a, b, x = active.get((c, gid)), births.get((c, gid)), deaths.get((c, gid))
                if a or b or x:
                    g[gid] = {"a": a or [0] * S, "b": b or [0] * (S - 1), "x": x or [0] * (S - 1)}
            poly = [[round(p[1], 5), round(p[0], 5)] for p in h3.cell_to_boundary(c)]
            poly.append(poly[0])
            out_cells.append({
                "h": c, "nm": place_name(lon, lat), "c": [round(lon, 5), round(lat, 5)], "p": poly, "n": ring,
                "a": anchors.get(c, [0] * len(ANCHORS)), "d": demand.get(c, 0), "g": g,
            })
        pois = []
        for L in lineages:
            if city_of(L["lon"], L["lat"]) == cid:
                ci = idx.get(cell(L["lon"], L["lat"]), -1)
                pois.append([round(L["lon"], 5), round(L["lat"], 5), GROUP_IDX[L["g"]], L["first"], L["last"], L["name"], L["kind"], ci])
        s, w, n, e = cfg["bbox"]
        data = {
            "id": cid, "name": cfg["name"], "bounds": [w, s, e, n],
            "snapshots": SNAPSHOTS, "groups": GROUPS, "anchors": ANCHORS,
            "cells": out_cells, "pois": pois,
        }
        path = OUT / f"{cid}.json"
        path.write_text(json.dumps(data, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
        print(f"{cfg['name']}: {len(out_cells):,} cells, {len(pois):,} POIs -> {path.name} ({path.stat().st_size / 1e6:.1f} MB)")

    index = [{"id": cid, "name": c["name"]} for cid, c in CITIES.items()]
    (OUT / "cities.json").write_text(json.dumps({"cities": index, "snapshots": SNAPSHOTS}), encoding="utf-8")


if __name__ == "__main__":
    main()
