/* business analytics: static front-end. Data comes from web/data/<city>.json (built by pipeline/build.py). */

const $ = (s, r = document) => r.querySelector(s);
const fmt = new Intl.NumberFormat("en-KE");
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const sum = (arr) => arr.reduce((s, v) => s + v, 0);
const pctStr = (v) => `${v >= 0 ? "+" : "−"}${Math.abs(Math.round(v * 100))}%`;
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const snapLabel = (d) => `${MONTHS[+d.slice(5, 7) - 1]} ${d.slice(0, 4)}`;
const humanKind = (k) => (k ? k.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase()) : "Business");

const K_PRIOR = 4; // shrinkage for small-count hexes
const SITE_FACTORS = [
  { id: "momentum", label: "Area momentum", hint: "growth vs city, last 3 yrs", w: 3 },
  { id: "buzz", label: "Commercial buzz", hint: "businesses nearby", w: 2 },
  { id: "anchors", label: "Footfall anchors", hint: "markets, schools, hospitals", w: 2 },
  { id: "transit", label: "Transit access", hint: "matatu & bus stops", w: 2 },
  { id: "demand", label: "Residential demand", hint: "residential streets", w: 2 },
  { id: "competition", label: "Low competition", hint: "few of the same kind", w: 3 },
];
const ANCHOR_W = { transit: 0, school: 1, edu: 2, health: 2, market: 3, worship: 0.5 };

const RAMPS = {
  div: ["#b8410f", "#e8743b", "#f6c6a7", "#f1efe9", "#a6d8cf", "#3aa394", "#0b5e57"],
  closures: ["#fdf0e9", "#f9c9ad", "#f08f5f", "#d9480f", "#8f2d07"],
  density: ["#eef3fb", "#c4d6f0", "#7fa5dc", "#3a6fbf", "#1d3f7a"],
  score: ["#f3f8f6", "#bfe3da", "#6fbfae", "#23907f", "#0b5e57", "#05302d"],
};

const state = {
  city: "nairobi", mode: "momentum", cat: "all", metric: "rel",
  from: 0, to: null, siteCat: "food", weights: {}, selected: null,
};
SITE_FACTORS.forEach((f) => (state.weights[f.id] = f.w));

let D = null; // current city dataset
let map;
let memo = {};
let cellFeatures = [];
let lastValues = null; // per-cell values for tooltip

/* ---------------- responsive layout ---------------- */
const MQ = {
  sheet: matchMedia("(max-width: 760px) and (min-height: 521px)"),
  spanning: matchMedia("(horizontal-viewport-segments: 2), (vertical-viewport-segments: 2)"),
  hover: matchMedia("(hover: hover) and (pointer: fine)"),
  reduce: matchMedia("(prefers-reduced-motion: reduce)"),
};
const isSheet = () => MQ.sheet.matches && !MQ.spanning.matches;
state.sheet = "half"; // peek | half | full (phones only)

function sheetPx(which) {
  const panel = $("#panel"), H = innerHeight;
  const peek = panel.querySelector(".tabs").getBoundingClientRect().bottom - panel.getBoundingClientRect().top + 6;
  const full = H - 44;
  const px = { peek, half: Math.max(peek, H * 0.5), full }[which];
  return Math.round(clamp(px, peek, full));
}

function setSheet(which, { refit = false } = {}) {
  const root = document.documentElement;
  if (!isSheet()) { root.style.removeProperty("--sheet-h"); return; }
  state.sheet = which;
  root.style.setProperty("--sheet-h", `${sheetPx(which)}px`);
  $("#grabber").setAttribute("aria-expanded", which !== "peek");
  if (refit && D) fitCity();
}

function wireSheet() {
  const panel = $("#panel");
  let drag = null, suppressClick = false;
  // Listeners go on window (no pointer capture) so a tap on the logo link still reaches the link.
  const move = (e) => {
    if (!drag) return;
    const dy = drag.y - e.clientY;
    drag.moved = Math.max(drag.moved, Math.abs(dy));
    if (drag.moved >= 6) document.body.classList.add("dragging");
    document.documentElement.style.setProperty("--sheet-h", `${clamp(drag.h + dy, sheetPx("peek"), sheetPx("full"))}px`);
  };
  const end = () => {
    removeEventListener("pointermove", move);
    if (!drag) return;
    document.body.classList.remove("dragging");
    const h = panel.getBoundingClientRect().height, { moved, el } = drag;
    drag = null;
    if (moved < 6) { // a tap on the handle toggles collapsed <-> half-open
      setSheet(el.id === "grabber" ? (state.sheet === "peek" ? "half" : "peek") : state.sheet);
      return;
    }
    suppressClick = true; // a drag that started on the logo must not also navigate home
    setTimeout(() => (suppressClick = false), 350);
    const opts = ["peek", "half", "full"];
    setSheet(opts.reduce((a, b) => (Math.abs(sheetPx(b) - h) < Math.abs(sheetPx(a) - h) ? b : a)));
  };
  const start = (e) => {
    if (!isSheet() || e.target.closest("button") || (e.pointerType === "mouse" && e.button !== 0)) return;
    drag = { y: e.clientY, h: panel.getBoundingClientRect().height, moved: 0, el: e.currentTarget };
    addEventListener("pointermove", move);
    addEventListener("pointerup", end, { once: true });
    addEventListener("pointercancel", end, { once: true });
  };
  for (const el of [$("#grabber"), $("#brand")]) el.addEventListener("pointerdown", start);
  $("#brand").addEventListener("click", (e) => {
    if (suppressClick) { e.preventDefault(); e.stopImmediatePropagation(); suppressClick = false; }
  }, true);
  $("#grabber").addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      setSheet(state.sheet === "peek" ? "half" : state.sheet === "half" ? "full" : "peek");
    }
  });
  // Tapping a tab on a collapsed sheet opens it so the user sees what they picked.
  panel.querySelector(".tabs").addEventListener("click", () => { if (isSheet() && state.sheet === "peek") setSheet("half"); });
  const relayout = () => setSheet(state.sheet);
  addEventListener("resize", relayout);
  MQ.sheet.addEventListener?.("change", relayout);
  MQ.spanning.addEventListener?.("change", relayout);
}

/* ---------------- colour helpers ---------------- */
function hex2rgb(h) { const n = parseInt(h.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; }
function ramp(stops, t) {
  t = clamp(t, 0, 1);
  const x = t * (stops.length - 1), i = Math.min(Math.floor(x), stops.length - 2), f = x - i;
  const a = hex2rgb(stops[i]), b = hex2rgb(stops[i + 1]);
  return `rgb(${a.map((v, k) => Math.round(v + (b[k] - v) * f)).join(",")})`;
}
const gradient = (stops) => `linear-gradient(90deg, ${stops.join(",")})`;
function quantile(values, q) {
  const v = values.filter((x) => x > 0).sort((a, b) => a - b);
  return v.length ? v[Math.floor((v.length - 1) * q)] : 1;
}

/* ---------------- data math ---------------- */
const S = () => D.snapshots.length;
const groupIds = (cat) => (cat === "all" ? D.groups.map((g) => g.id) : [cat]);
const groupOf = (id) => D.groups.find((g) => g.id === id);
const catLabel = (cat) => (cat === "all" ? "all businesses" : groupOf(cat).label.toLowerCase());
const disk = (i) => [i, ...D.cells[i].n];

function catSeries(cat) {
  const key = `s|${cat}`;
  if (memo[key]) return memo[key];
  const gids = groupIds(cat), n = S();
  const out = D.cells.map((c) => {
    const a = new Array(n).fill(0), b = new Array(n - 1).fill(0), x = new Array(n - 1).fill(0);
    for (const g of gids) {
      const s = c.g[g];
      if (!s) continue;
      for (let t = 0; t < n; t++) a[t] += s.a[t];
      for (let t = 0; t < n - 1; t++) { b[t] += s.b[t]; x[t] += s.x[t]; }
    }
    return { a, b, x };
  });
  return (memo[key] = out);
}

function momentum(cat, A, B) {
  const key = `m|${cat}|${A}|${B}`;
  if (memo[key]) return memo[key];
  const ser = catSeries(cat);
  const cityA = sum(ser.map((s) => s.a[A])), cityB = sum(ser.map((s) => s.a[B]));
  const r = (cityB + 5) / (cityA + 5);
  const res = D.cells.map((_, i) => {
    let A0 = 0, B0 = 0;
    for (const j of disk(i)) { A0 += ser[j].a[A]; B0 += ser[j].a[B]; }
    const s = ser[i];
    const births = sum(s.b.slice(A, B)), closures = sum(s.x.slice(A, B));
    return { A0, B0, aA: s.a[A], aB: s.a[B], births, closures, rel: (B0 + K_PRIOR) / (A0 * r + K_PRIOR) - 1 };
  });
  const out = {
    cells: res, cityA, cityB, r,
    births: sum(res.map((c) => c.births)), closures: sum(res.map((c) => c.closures)),
  };
  return (memo[key] = out);
}

function percentiles(vals, mask) {
  const idx = vals.map((v, i) => i).filter((i) => mask[i]).sort((a, b) => vals[a] - vals[b]);
  const p = new Array(vals.length).fill(0);
  let k = 0;
  while (k < idx.length) {
    let j = k;
    while (j + 1 < idx.length && vals[idx[j + 1]] === vals[idx[k]]) j++;
    const rank = idx.length > 1 ? (k + j) / 2 / (idx.length - 1) : 1;
    for (let m = k; m <= j; m++) p[idx[m]] = rank;
    k = j + 1;
  }
  return p;
}

function siteFeatures(cat) {
  const key = `f|${cat}`;
  if (memo[key]) return memo[key];
  const n = S(), B = n - 1, A = Math.max(0, n - 4);
  const all = catSeries("all"), own = catSeries(cat), mom = momentum("all", A, B);
  const ai = Object.fromEntries(D.anchors.map((a, i) => [a.id, i]));
  const raw = { momentum: [], buzz: [], anchors: [], transit: [], demand: [], competition: [] };
  const mask = [];
  D.cells.forEach((c, i) => {
    let buzz = 0, anch = 0, transit = 0, demand = 0, comp = own[i].a[B];
    for (const j of disk(i)) {
      const cj = D.cells[j];
      buzz += all[j].a[B];
      demand += cj.d;
      transit += cj.a[ai.transit];
      for (const a of D.anchors) anch += (ANCHOR_W[a.id] || 0) * cj.a[ai[a.id]];
      if (j !== i) comp += 0.5 * own[j].a[B];
    }
    raw.momentum.push(mom.cells[i].rel);
    raw.buzz.push(buzz); raw.anchors.push(anch); raw.transit.push(transit); raw.demand.push(demand);
    raw.competition.push(-comp);
    mask.push(demand + buzz + anch + transit > 0);
  });
  const pct = {};
  for (const f of SITE_FACTORS) pct[f.id] = percentiles(raw[f.id], mask);
  // momentum is meaningless where nothing exists yet: neutralise
  D.cells.forEach((_, i) => { if (mom.cells[i].A0 + mom.cells[i].B0 < 3) pct.momentum[i] = 0.5; });
  const out = { pct, mask, comp: raw.competition.map((v) => -v) };
  return (memo[key] = out);
}

function siteScores() {
  const f = siteFeatures(state.siteCat);
  const W = sum(SITE_FACTORS.map((x) => state.weights[x.id])) || 1;
  return D.cells.map((_, i) =>
    f.mask[i] ? (100 * sum(SITE_FACTORS.map((x) => state.weights[x.id] * f.pct[x.id][i]))) / W : null,
  );
}

function pickSpread(order, n) {
  const picked = [], blocked = new Set(), names = new Map();
  for (const i of order) {
    if (blocked.has(i)) continue;
    const nm = D.cells[i].nm;
    if (nm && (names.get(nm) || 0) >= 1) continue;
    picked.push(i);
    blocked.add(i); D.cells[i].n.forEach((j) => blocked.add(j));
    if (nm) names.set(nm, (names.get(nm) || 0) + 1);
    if (picked.length === n) break;
  }
  return picked;
}

/* ---------------- map ---------------- */
function initMap() {
  map = new maplibregl.Map({
    container: "map",
    style: "https://tiles.openfreemap.org/styles/positron",
    center: [36.82, -1.29], zoom: 11, attributionControl: { compact: true },
  });
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-left");
  // MapLibre opens the compact credit on wide screens, where it runs under the legend.
  // Start it collapsed to its (i) button; tapping the button toggles it.
  const collapseAttribution = () => {
    const a = document.querySelector(".maplibregl-ctrl-attrib.maplibregl-compact");
    if (a) { a.classList.remove("maplibregl-compact-show"); a.removeAttribute("open"); }
  };
  map.once("load", collapseAttribution);
  map.once("idle", collapseAttribution);
  // "style.load" fires before every basemap tile has arrived, so data shows sooner on slow mobile networks.
  return new Promise((res) => map.once("style.load", () => {
    const firstSymbol = map.getStyle().layers.find((l) => l.type === "symbol")?.id;
    map.addSource("cells", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    map.addSource("pois", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    map.addLayer({
      id: "cells-fill", type: "fill", source: "cells",
      paint: {
        "fill-color": ["get", "col"],
        "fill-opacity": ["interpolate", ["linear"], ["zoom"], 10, 0.8, 14, 0.6, 16.5, 0.25],
      },
    }, firstSymbol);
    map.addLayer({
      id: "cells-line", type: "line", source: "cells",
      paint: { "line-color": "#fff", "line-width": ["interpolate", ["linear"], ["zoom"], 10, 0.3, 14, 1], "line-opacity": 0.7 },
    }, firstSymbol);
    map.addLayer({
      id: "cells-sel", type: "line", source: "cells", filter: ["==", ["get", "i"], -1],
      paint: { "line-color": "#14181f", "line-width": 2.5 },
    });
    map.addLayer({
      id: "pois", type: "circle", source: "pois", minzoom: 13.5,
      paint: {
        "circle-radius": ["interpolate", ["linear"], ["zoom"], 13.5, 2.5, 17, 6.5],
        "circle-color": ["match", ["get", "st"], "open", "#0f766e", "closed", "#d9480f", "#5b6472"],
        "circle-stroke-color": "#fff", "circle-stroke-width": ["interpolate", ["linear"], ["zoom"], 13.5, 0.5, 17, 1.5],
        "circle-opacity": ["match", ["get", "st"], "existing", 0.75, 1],
      },
    });
    wireMapEvents();
    res();
  }));
}

function wireMapEvents() {
  const tip = $("#tooltip");
  const showTip = (e, html) => {
    tip.innerHTML = html; tip.hidden = false;
    const x = Math.min(e.originalEvent.clientX, innerWidth - 250);
    const y = Math.max(8, e.originalEvent.clientY - (MQ.hover.matches ? 0 : 70));
    tip.style.left = `${x}px`; tip.style.top = `${y}px`;
  };
  const poiTip = (e, p) => {
    const s = p.properties;
    const st = s.st === "open" ? `<span>New by ${esc(s.fl)}</span>` : s.st === "closed" ? `<span>Gone by ${esc(s.ll)}</span>` : "<span>Active</span>";
    showTip(e, `<b>${esc(s.name || humanKind(s.kind))}</b><br>${esc(humanKind(s.kind))} · ${st}`);
  };
  let tipTimer;
  map.on("mousemove", (e) => {
    if (!MQ.hover.matches) return;
    const p = map.queryRenderedFeatures(e.point, { layers: ["pois"] })[0];
    if (p) {
      const s = p.properties;
      const st = s.st === "open" ? `<span>New by ${esc(s.fl)}</span>` : s.st === "closed" ? `<span>Gone by ${esc(s.ll)}</span>` : "<span>Active</span>";
      map.getCanvas().style.cursor = "pointer";
      return showTip(e, `<b>${esc(s.name || humanKind(s.kind))}</b><br>${esc(humanKind(s.kind))} · ${st}`);
    }
    const c = map.queryRenderedFeatures(e.point, { layers: ["cells-fill"] })[0];
    if (c && lastValues) {
      const i = c.properties.i, v = lastValues[i];
      map.getCanvas().style.cursor = "pointer";
      return showTip(e, `<b>${esc(D.cells[i].nm || "Unnamed area")}</b><br><span>${v ?? "No data"}</span>`);
    }
    map.getCanvas().style.cursor = ""; tip.hidden = true;
  });
  map.on("mouseout", () => (tip.hidden = true));
  map.on("click", (e) => {
    if (!MQ.hover.matches) { // touch: tapping a business shows its name briefly
      const box = [[e.point.x - 10, e.point.y - 10], [e.point.x + 10, e.point.y + 10]];
      const p = map.queryRenderedFeatures(box, { layers: ["pois"] })[0];
      clearTimeout(tipTimer);
      if (p) { poiTip(e, p); tipTimer = setTimeout(() => (tip.hidden = true), 2600); } else tip.hidden = true;
    }
    const c = map.queryRenderedFeatures(e.point, { layers: ["cells-fill"] })[0];
    if (c) select(c.properties.i); else select(null);
  });
}

function buildCellFeatures() {
  cellFeatures = D.cells.map((c, i) => ({
    type: "Feature", properties: { i, col: "rgba(0,0,0,0)" },
    geometry: { type: "Polygon", coordinates: [c.p] },
  }));
}

function period() {
  return state.mode === "site" ? [Math.max(0, S() - 4), S() - 1] : [state.from, state.to];
}

function renderPois() {
  const [A, B] = period();
  const gids = new Set(groupIds(state.mode === "site" ? state.siteCat : state.cat).map((g) => D.groups.findIndex((x) => x.id === g)));
  const feats = [];
  for (const p of D.pois) {
    const [lon, lat, g, first, last, name, kind] = p;
    if (!gids.has(g) || first > B || last < A) continue;
    const st = last < B ? "closed" : first > A ? "open" : "existing";
    feats.push({
      type: "Feature", geometry: { type: "Point", coordinates: [lon, lat] },
      properties: { st, name, kind, fl: snapLabel(D.snapshots[first]), ll: snapLabel(D.snapshots[Math.min(last + 1, S() - 1)]) },
    });
  }
  map.getSource("pois").setData({ type: "FeatureCollection", features: feats });
}

/* ---------------- rendering ---------------- */
function render() {
  if (!D) return;
  writeHash();
  if (state.mode === "momentum") renderMomentum(); else renderSite();
  renderPois();
  if (state.selected != null) renderDetail(state.selected);
}

function renderMomentum() {
  const { cat, metric, from: A, to: B } = state;
  const m = momentum(cat, A, B);
  const cells = m.cells;
  let colors, values, legend;
  if (metric === "rel") {
    const dom = Math.log(2);
    colors = cells.map((c) => (c.A0 + c.B0 >= 3 ? ramp(RAMPS.div, (clamp(Math.log1p(c.rel), -dom, dom) + dom) / (2 * dom)) : null));
    values = cells.map((c) => (c.A0 + c.B0 >= 3 ? `${pctStr(c.rel)} vs city trend · ${c.A0}→${c.B0} nearby` : null));
    legend = { title: `Growth vs city trend: ${catLabel(cat)}`, stops: RAMPS.div, ticks: ["−50%", "In line", "+100%"] };
  } else if (metric === "net") {
    const max = Math.max(3, quantile(cells.map((c) => Math.abs(c.aB - c.aA)), 0.95));
    colors = cells.map((c) => (c.aA || c.aB || c.closures ? ramp(RAMPS.div, (clamp((c.aB - c.aA) / max, -1, 1) + 1) / 2) : null));
    values = cells.map((c) => (c.aA || c.aB || c.closures ? `${c.aB - c.aA >= 0 ? "+" : ""}${c.aB - c.aA} businesses (${c.aA}→${c.aB})` : null));
    legend = { title: `Net change: ${catLabel(cat)}`, stops: RAMPS.div, ticks: [`−${max}`, "0", `+${max}`] };
  } else if (metric === "closures") {
    const max = Math.max(2, quantile(cells.map((c) => c.closures), 0.97));
    colors = cells.map((c) => (c.closures ? ramp(RAMPS.closures, 0.15 + 0.85 * Math.sqrt(c.closures / max)) : null));
    values = cells.map((c) => (c.closures ? `${c.closures} closed · ${c.aA ? Math.round((100 * c.closures) / (c.aA + c.births)) : "–"}% of businesses` : null));
    legend = { title: `Closures: ${catLabel(cat)}`, stops: RAMPS.closures, ticks: ["1", "", `${max}+`] };
  } else {
    const max = Math.max(3, quantile(cells.map((c) => c.aB), 0.97));
    colors = cells.map((c) => (c.aB ? ramp(RAMPS.density, 0.12 + 0.88 * Math.sqrt(c.aB / max)) : null));
    values = cells.map((c) => (c.aB ? `${c.aB} active businesses` : null));
    legend = { title: `Active ${catLabel(cat)} (${snapLabel(D.snapshots[B])})`, stops: RAMPS.density, ticks: ["1", "", `${max}+`] };
  }
  paintCells(colors, values);
  renderLegend(legend, true);

  // KPIs
  const delta = m.cityB - m.cityA, rate = m.closures / Math.max(1, m.cityA + m.births);
  const hot = cells.filter((c) => c.B0 >= 6 && c.rel > 0.25).length;
  $("#kpis").innerHTML = `
    <div class="kpi"><div class="k">Active businesses</div><div class="v">${fmt.format(m.cityB)}</div>
      <div class="s ${delta >= 0 ? "pos" : "neg"}">${delta >= 0 ? "+" : ""}${fmt.format(delta)} since ${snapLabel(D.snapshots[A])}</div></div>
    <div class="kpi"><div class="k">Appeared on map</div><div class="v">${fmt.format(m.births)}</div><div class="s">new or newly mapped</div></div>
    <div class="kpi"><div class="k">Closures</div><div class="v neg">${fmt.format(m.closures)}</div><div class="s">${(rate * 100).toFixed(1)}% of businesses</div></div>
    <div class="kpi"><div class="k">Hot spots</div><div class="v pos">${hot}</div><div class="s">areas outgrowing city 25%+</div></div>`;
  $("#trend-note").textContent =
    `City-wide, ${catLabel(cat)} on the map changed ${pctStr(m.r - 1)} over this period. Much of that is new mapping rather than new shops, so colours compare each area with this trend.`;

  const rising = pickSpread(cells.map((_, i) => i).filter((i) => cells[i].B0 >= 6 && cells[i].rel > 0).sort((a, b) => cells[b].rel - cells[a].rel), 5);
  const cooling = pickSpread(cells.map((_, i) => i).filter((i) => cells[i].A0 >= 6 && cells[i].rel < 0).sort((a, b) => cells[a].rel - cells[b].rel), 5);
  const li = (i, cls) => `<li data-i="${i}" class="${state.selected === i ? "sel" : ""}"><span class="nm">${esc(D.cells[i].nm || "Unnamed area")}
      <span class="sub">${cells[i].A0} → ${cells[i].B0} nearby${cells[i].closures ? ` · ${cells[i].closures} closed` : ""}</span></span>
      <span class="pill ${cls}">${pctStr(cells[i].rel)}</span></li>`;
  $("#rising").innerHTML = rising.map((i) => li(i, "up")).join("") || `<li class="empty">Not enough data for this selection.</li>`;
  $("#cooling").innerHTML = cooling.map((i) => li(i, "down")).join("") || `<li class="empty">No areas lagging the city trend.</li>`;
}

function renderSite() {
  const scores = siteScores();
  const f = siteFeatures(state.siteCat);
  const vals = scores.filter((s) => s != null).sort((a, b) => a - b);
  const lo = vals[Math.floor(vals.length * 0.05)] ?? 0, hi = vals[Math.floor(vals.length * 0.995)] ?? 100;
  const colors = scores.map((s) => (s == null ? null : ramp(RAMPS.score, (s - lo) / Math.max(1, hi - lo))));
  const values = scores.map((s, i) => (s == null ? null : `Site score ${Math.round(s)} · ${Math.round(f.comp[i])} competitors nearby`));
  paintCells(colors, values);
  renderLegend({ title: `Site score: ${groupOf(state.siteCat).label}`, stops: RAMPS.score, ticks: ["Weaker", "", "Stronger"] }, true);
  const order = scores.map((_, i) => i).filter((i) => scores[i] != null).sort((a, b) => scores[b] - scores[a]);
  const top = pickSpread(order, 10);
  $("#ranked").innerHTML = top.map((i) => {
    const best = SITE_FACTORS.filter((x) => state.weights[x.id] > 0).sort((a, b) => f.pct[b.id][i] - f.pct[a.id][i]).slice(0, 2).map((x) => x.label.toLowerCase());
    return `<li data-i="${i}" class="${state.selected === i ? "sel" : ""}"><span class="nm">${esc(D.cells[i].nm || "Unnamed area")}
      <span class="sub">Strong on ${best.join(" & ")}</span></span><span class="pill score">${Math.round(scores[i])}</span></li>`;
  }).join("");
}

function paintCells(colors, values) {
  lastValues = values;
  cellFeatures.forEach((ft, i) => (ft.properties.col = colors[i] || "rgba(0,0,0,0)"));
  map.getSource("cells").setData({ type: "FeatureCollection", features: cellFeatures });
}

function renderLegend(l, withPoints) {
  $("#legend").innerHTML = `<div class="t">${esc(l.title)}</div>
    <div class="ramp" style="background:${gradient(l.stops)}"></div>
    <div class="ticks">${l.ticks.map((t) => `<span>${t}</span>`).join("")}</div>
    ${withPoints ? `<div class="pts"><span><i style="background:#0f766e"></i>New</span><span><i style="background:#d9480f"></i>Closed</span><span><i style="background:#5b6472"></i>Existing</span></div>
    <div class="hint">${map.getZoom() < 13.5 ? "Zoom in to see individual businesses" : "Dots: businesses in this period"}</div>` : ""}`;
}

/* ---------------- detail drawer ---------------- */
function select(i) {
  state.selected = i;
  map.setFilter("cells-sel", ["==", ["get", "i"], i ?? -1]);
  document.querySelectorAll(".rank li").forEach((el) => el.classList.toggle("sel", +el.dataset.i === i));
  if (i == null) { $("#detail").hidden = true; return; }
  renderDetail(i);
  $("#detail").hidden = false;
  $("#detail").scrollTop = 0;
  if (isSheet()) setSheet("peek");
}

function chartSvg(a, b, x, A, B) {
  const W = 324, H = 150, padL = 26, top = 8, areaH = 70, barMid = 118, barH = 22, n = a.length;
  const xs = (t) => padL + (t * (W - padL - 6)) / (n - 1);
  const maxA = Math.max(4, ...a), maxBX = Math.max(2, ...b, ...x);
  const y = (v) => top + areaH - (v / maxA) * areaH;
  const line = a.map((v, t) => `${t ? "L" : "M"}${xs(t).toFixed(1)},${y(v).toFixed(1)}`).join("");
  const area = `${line}L${xs(n - 1)},${top + areaH}L${xs(0)},${top + areaH}Z`;
  const bw = Math.min(14, (W - padL) / n / 2.4);
  let bars = "";
  for (let t = 0; t < n - 1; t++) {
    const cx = (xs(t) + xs(t + 1)) / 2;
    const hb = (b[t] / maxBX) * barH, hx = (x[t] / maxBX) * barH;
    if (b[t]) bars += `<rect x="${cx - bw - 0.5}" y="${barMid - hb}" width="${bw}" height="${hb}" rx="1.5" fill="#0f766e"><title>${b[t]} appeared</title></rect>`;
    if (x[t]) bars += `<rect x="${cx + 0.5}" y="${barMid}" width="${bw}" height="${hx}" rx="1.5" fill="#d9480f"><title>${x[t]} closed</title></rect>`;
  }
  const band = A != null ? `<rect x="${xs(A)}" y="${top - 4}" width="${xs(B) - xs(A)}" height="${H - top}" fill="#14181f" opacity=".04" rx="4"/>` : "";
  const labels = D.snapshots.map((d, t) => (t % 2 === 0 || t === n - 1 ? `<text x="${xs(t)}" y="${H - 2}" text-anchor="middle">${t === n - 1 ? "Now" : "'" + d.slice(2, 4)}</text>` : "")).join("");
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Businesses over time">
    ${band}
    <line x1="${padL}" x2="${W - 6}" y1="${top + areaH}" y2="${top + areaH}" stroke="#e7e9ee"/>
    <text x="${padL - 6}" y="${y(maxA) + 3}" text-anchor="end">${maxA}</text>
    <text x="${padL - 6}" y="${top + areaH + 3}" text-anchor="end">0</text>
    <path d="${area}" fill="#0f766e" opacity=".12"/><path d="${line}" fill="none" stroke="#0f766e" stroke-width="2"/>
    ${a.map((v, t) => `<circle cx="${xs(t)}" cy="${y(v)}" r="2.4" fill="#fff" stroke="#0f766e" stroke-width="1.5"><title>${snapLabel(D.snapshots[t])}: ${v}</title></circle>`).join("")}
    <line x1="${padL}" x2="${W - 6}" y1="${barMid}" y2="${barMid}" stroke="#e7e9ee"/>
    <text x="${padL - 6}" y="${barMid - 8}" text-anchor="end" fill="#0f766e">+</text>
    <text x="${padL - 6}" y="${barMid + 14}" text-anchor="end" fill="#d9480f">−</text>
    ${bars}${labels}</svg>`;
}

function renderDetail(i) {
  const c = D.cells[i], n = S();
  const site = state.mode === "site";
  const cat = site ? state.siteCat : state.cat;
  const [A, B] = period();
  const s = catSeries(cat)[i];
  const gset = new Set(groupIds(cat).map((g) => D.groups.findIndex((x) => x.id === g)));
  const here = D.pois.filter((p) => p[7] === i);
  const opened = sum(s.b.slice(A, B)), closed = sum(s.x.slice(A, B));
  const since = snapLabel(D.snapshots[A]);
  const catName = cat === "all" ? "All businesses" : groupOf(cat).label;
  const card = (title, meta, body, cls = "") =>
    `<section class="d-card ${cls}"><header class="d-card-h"><h4>${title}</h4>${meta ? `<span class="d-meta">${meta}</span>` : ""}</header>${body}</section>`;

  let html = `<header class="d-head">
      <div class="d-eyebrow"><i class="${site ? "site" : "mom"}"></i>${site ? "Candidate location" : "Neighbourhood"}</div>
      <h3 class="d-title">${esc(c.nm || "Unnamed area")}</h3>
      <div class="d-sub">${esc(D.name)} · ~0.7 km² hexagon</div>
      <button class="icon-btn close" data-close-detail aria-label="Close details">×</button>
    </header><div class="d-body">`;

  if (site) {
    const f = siteFeatures(state.siteCat), sc = siteScores()[i];
    html += card("Site score", esc(groupOf(state.siteCat).label), `
      <div class="score-big"><b>${sc == null ? "–" : Math.round(sc)}</b><span>out of 100</span></div>
      <div class="bars">${SITE_FACTORS.map((x) => {
        const v = Math.round(100 * f.pct[x.id][i]);
        return `<div class="bar ${state.weights[x.id] ? "" : "off"}"><span>${x.label}</span>
          <div class="track"><div class="fill" style="width:${v}%"></div></div><b>${v}</b></div>`;
      }).join("")}</div>
      <p class="d-foot">Percentiles within ${esc(D.name)}; 100 is best. Faded bars have zero weight.</p>`, "score");
  }

  const tile = (label, value, cls, caption) =>
    `<div class="stat ${cls}"><span class="stat-l">${label}</span><b>${value}</b>${caption ? `<span class="stat-c">${caption}</span>` : ""}</div>`;
  html += card(`${esc(catName)} over time`, `<span class="key up"></span>Appeared <span class="key down"></span>Closed`, `
    ${chartSvg(s.a, s.b, s.x, site ? null : A, site ? null : B)}
    <div class="stats">
      ${tile("Active now", s.a[n - 1], "", snapLabel(D.snapshots[n - 1]))}
      ${tile("Appeared", opened ? `+${opened}` : "0", opened ? "pos" : "", `since ${since}`)}
      ${tile("Closed", closed ? `−${closed}` : "0", closed ? "neg" : "", `since ${since}`)}
    </div>`);

  const kinds = {};
  const activeHere = here.filter((p) => p[4] === n - 1);
  activeHere.forEach((p) => (kinds[p[6]] = (kinds[p[6]] || 0) + 1));
  const topKinds = Object.entries(kinds).sort((a, b) => b[1] - a[1]).slice(0, 12);
  if (topKinds.length) {
    html += card("What's here now", `${activeHere.length} ${activeHere.length === 1 ? "business" : "businesses"}`,
      `<div class="tags">${topKinds.map(([k, v]) => `<span class="tag">${esc(humanKind(k))}<b>${v}</b></span>`).join("")}</div>`);
  }

  const closures = here.filter((p) => gset.has(p[2]) && p[4] < n - 1).sort((a, b) => b[4] - a[4]).slice(0, 6);
  const openings = here.filter((p) => gset.has(p[2]) && p[3] > 0 && p[4] === n - 1).sort((a, b) => b[3] - a[3]).slice(0, 6);
  const plist = (arr, kind, dateFn) => `<ul class="plist">${arr.map((p) => {
    const name = p[5] || humanKind(p[6]);
    const sub = p[5] ? humanKind(p[6]) : "Unnamed";
    return `<li><span class="pdot ${kind}"></span><span class="pname">${esc(name)}<small>${esc(sub)}</small></span><span class="pdate">${dateFn(p)}</span></li>`;
  }).join("")}</ul>`;
  if (openings.length) html += card("Newest on the map", "first seen", plist(openings, "up", (p) => snapLabel(D.snapshots[p[3]])));
  if (closures.length) html += card("Recently closed", "gone by", plist(closures, "down", (p) => snapLabel(D.snapshots[p[4] + 1])));

  const anc = D.anchors.map((a, k) => [a.label, sum(disk(i).map((j) => D.cells[j].a[k]))]);
  anc.push(["Residential streets", sum(disk(i).map((j) => D.cells[j].d))]);
  html += card("Within ~1 km", "this hex + neighbours",
    `<div class="near">${anc.map(([l, v]) => `<div class="${v ? "" : "zero"}"><b>${fmt.format(v)}</b><span>${esc(l)}</span></div>`).join("")}</div>`);

  html += `<a class="osm-link" target="_blank" rel="noopener" href="https://www.openstreetmap.org/#map=17/${c.c[1]}/${c.c[0]}">Open this area in OpenStreetMap <span aria-hidden="true">↗</span></a></div>`;
  $("#detail-body").innerHTML = html;
}

/* ---------------- controls ---------------- */
function chipHtml(id, label, color, on) {
  return `<button class="chip ${on ? "on" : ""}" data-v="${id}" style="--c:${color}"><i></i>${esc(label)}</button>`;
}

function buildControls() {
  $("#cat-chips").innerHTML = chipHtml("all", "All", "#14181f", state.cat === "all") +
    D.groups.map((g) => chipHtml(g.id, g.label, g.color, state.cat === g.id)).join("");
  $("#site-chips").innerHTML = D.groups.map((g) => chipHtml(g.id, g.label, g.color, state.siteCat === g.id)).join("");
  const opts = D.snapshots.map((d, i) => `<option value="${i}">${snapLabel(d)}</option>`).join("");
  $("#from").innerHTML = opts; $("#to").innerHTML = opts;
  $("#from").value = state.from; $("#to").value = state.to;
  [...$("#from").options].forEach((o) => (o.disabled = +o.value >= state.to));
  [...$("#to").options].forEach((o) => (o.disabled = +o.value <= state.from));
  // In horizontally-scrolling chip rows (phones), keep the active chip visible.
  for (const row of [$("#cat-chips"), $("#site-chips"), $("#cities")]) {
    const on = row.querySelector(".on");
    if (on && row.scrollWidth > row.clientWidth) row.scrollLeft = Math.max(0, on.offsetLeft - row.offsetLeft - 16);
  }
  $("#snap-range").textContent =`${snapLabel(D.snapshots[0])} – ${snapLabel(D.snapshots[S() - 1])}`;
}

function buildSliders() {
  $("#sliders").innerHTML = SITE_FACTORS.map((f) => `<div class="slider">
      <label for="w-${f.id}">${f.label} <small>${f.hint}</small></label>
      <input type="range" id="w-${f.id}" min="0" max="5" step="1" value="${state.weights[f.id]}" data-f="${f.id}">
      <output>${state.weights[f.id]}</output></div>`).join("");
}

function wireControls() {
  $("#cities").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) loadCity(b.dataset.v); });
  document.querySelectorAll(".tab").forEach((t) => t.addEventListener("click", () => setMode(t.dataset.mode)));
  $("#cat-chips").addEventListener("click", (e) => {
    const b = e.target.closest(".chip"); if (!b) return;
    state.cat = b.dataset.v; buildControls(); render();
  });
  $("#site-chips").addEventListener("click", (e) => {
    const b = e.target.closest(".chip"); if (!b) return;
    state.siteCat = b.dataset.v; buildControls(); render();
  });
  $("#metric").addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    state.metric = b.dataset.v;
    $("#metric").querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
    render();
  });
  $("#from").addEventListener("change", (e) => { state.from = +e.target.value; buildControls(); render(); });
  $("#to").addEventListener("change", (e) => { state.to = +e.target.value; buildControls(); render(); });
  $("#sliders").addEventListener("input", (e) => {
    const f = e.target.dataset.f; if (!f) return;
    state.weights[f] = +e.target.value; e.target.nextElementSibling.textContent = e.target.value;
    render();
  });
  $("#reset-w").addEventListener("click", () => { SITE_FACTORS.forEach((f) => (state.weights[f.id] = f.w)); buildSliders(); render(); });
  const rankClick = (e) => {
    const li = e.target.closest("li[data-i]"); if (!li) return;
    const i = +li.dataset.i, c = D.cells[i];
    select(i);
    map.flyTo({ center: c.c, zoom: Math.max(map.getZoom(), 14), padding: fitPadding(), duration: MQ.reduce.matches ? 0 : 900 });
  };
  ["#rising", "#cooling", "#ranked"].forEach((s) => $(s).addEventListener("click", rankClick));
  $("#detail").addEventListener("click", (e) => { if (e.target.closest("[data-close-detail]")) select(null); });
  $("#about-btn").addEventListener("click", () => ($("#about").hidden = false));
  $("#home").addEventListener("click", goHome);
  $("#about").addEventListener("click", (e) => { if (e.target.id === "about" || e.target.closest("[data-close]")) $("#about").hidden = true; });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") { $("#about").hidden = true; select(null); } });
  map.on("zoomend", () => { const h = $("#legend .hint"); if (h) h.textContent = map.getZoom() < 13.5 ? "Zoom in to see individual businesses" : "Dots: businesses in this period"; });
}

function setMode(mode) {
  state.mode = mode;
  document.querySelectorAll(".tab").forEach((t) => { const on = t.dataset.mode === mode; t.classList.toggle("active", on); t.setAttribute("aria-selected", on); });
  $("#pane-momentum").hidden = mode !== "momentum";
  $("#pane-site").hidden = mode !== "site";
  render();
}

// Padding that keeps the map's focus clear of whatever covers it in the current layout
// (side panel, bottom sheet, detail drawer, or the other half of a foldable).
function fitPadding() {
  const W = innerWidth, H = innerHeight, pad = { top: 24, right: 24, bottom: 24, left: 24 };
  const occlude = (r) => {
    if (!r || !r.width) return;
    if (r.width > W * 0.6) pad.bottom = Math.max(pad.bottom, H - r.top + 12);
    else if (r.left < W / 2) pad.left = Math.max(pad.left, r.right + 16);
    else pad.right = Math.max(pad.right, W - r.left + 16);
  };
  occlude(isSheet() ? { left: 0, right: W, width: W, top: H - sheetPx(state.sheet) } : $("#panel").getBoundingClientRect());
  if (!$("#detail").hidden) occlude($("#detail").getBoundingClientRect());
  if (H - pad.top - pad.bottom < 140) pad.bottom = Math.max(24, H - pad.top - 140);
  if (W - pad.left - pad.right < 140) { pad.left = 24; pad.right = 24; }
  return pad;
}

function fitCity() {
  // flyTo({padding}) leaves that padding on the map; clear it or fitBounds stacks the two and refuses to move.
  map.setPadding({ top: 0, right: 0, bottom: 0, left: 0 });
  map.fitBounds([[D.bounds[0], D.bounds[1]], [D.bounds[2], D.bounds[3]]], { padding: fitPadding(), duration: 0 });
}

async function loadCity(id) {
  $("#loading").classList.remove("done");
  const res = await fetch(`data/${id}.json`);
  D = await res.json();
  memo = {};
  state.city = id;
  if (state.to == null || state.to >= D.snapshots.length) state.to = D.snapshots.length - 1;
  state.from = Math.min(state.from, state.to - 1);
  state.selected = null; $("#detail").hidden = true;
  if (!D.groups.some((g) => g.id === state.siteCat)) state.siteCat = D.groups[0].id;
  if (state.cat !== "all" && !D.groups.some((g) => g.id === state.cat)) state.cat = "all";
  document.querySelectorAll("#cities button").forEach((b) => b.classList.toggle("on", b.dataset.v === id));
  buildControls();
  buildCellFeatures();
  map.setFilter("cells-sel", ["==", ["get", "i"], -1]);
  fitCity();
  render();
  $("#loading").classList.add("done");
}

function writeHash() {
  const p = new URLSearchParams({ city: state.city, mode: state.mode, cat: state.cat, metric: state.metric, site: state.siteCat, from: state.from, to: state.to });
  history.replaceState(null, "", `#${p}`);
}

function readHash() {
  const p = new URLSearchParams(location.hash.slice(1));
  if (p.get("city")) state.city = p.get("city");
  if (p.get("mode")) state.mode = p.get("mode") === "site" ? "site" : "momentum";
  if (p.get("cat")) state.cat = p.get("cat");
  if (p.get("metric")) state.metric = p.get("metric");
  if (p.get("site")) state.siteCat = p.get("site");
  if (p.get("from")) state.from = +p.get("from");
  if (p.get("to")) state.to = +p.get("to");
}

const DEFAULTS = { mode: "momentum", cat: "all", metric: "rel", from: 0, siteCat: "food" };
let homeCity = "nairobi";

// The logo returns to the default view (first city, Momentum, all businesses, full period).
async function goHome(e) {
  // Ctrl/Cmd/Shift/middle click: let the browser open a fresh copy in a new tab/window.
  if (e && (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button > 0)) return;
  e?.preventDefault();
  Object.assign(state, DEFAULTS, { to: null, selected: null });
  SITE_FACTORS.forEach((f) => (state.weights[f.id] = f.w));
  buildSliders();
  $("#metric").querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.v === state.metric));
  $("#about").hidden = true;
  $("#tooltip").hidden = true;
  $("#panel .scroll").scrollTop = 0;
  setSheet("half");
  await loadCity(homeCity);
  setMode("momentum");
  history.replaceState(null, "", location.pathname + location.search);
}

async function main() {
  readHash();
  const [{ cities }] = await Promise.all([fetch("data/cities.json").then((r) => r.json()), initMap()]);
  homeCity = cities[0].id;
  if (!cities.some((c) => c.id === state.city)) state.city = homeCity;
  $("#cities").innerHTML = cities.map((c) => `<button data-v="${c.id}">${esc(c.name)}</button>`).join("");
  $("#metric").querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.v === state.metric));
  buildSliders();
  wireControls();
  wireSheet();
  setSheet(state.sheet);
  await loadCity(state.city);
  if (state.mode === "site") setMode("site");
}

main().catch((err) => {
  console.error(err);
  $("#loading").innerHTML = `<div class="spinner" style="animation:none;border-top-color:#d9480f"></div>
    <span><b>Map data isn't available right now.</b></span>
    <span style="font-size:12px;color:#8a93a1">Please refresh in a few minutes.</span>`;
});
