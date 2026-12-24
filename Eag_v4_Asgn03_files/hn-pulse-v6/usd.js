// Gold "$" panel: charts from the saved Eval history (bars for one run, lines across runs).
import { loadHistory, saveHistory, mergeRuns, normalizeImport, historyFile, groupRows } from "./history.js";

const $ = (id) => document.getElementById(id);
const el = (t, c, x) => { const n = document.createElement(t); if (c) n.className = c; if (x != null) n.textContent = x; return n; };
const NS = "http://www.w3.org/2000/svg";
const sv = (t, a) => { const n = document.createElementNS(NS, t); for (const k in a) n.setAttribute(k, a[k]); return n; };
const COL = { gemini: "var(--c3)", claude: "var(--c0)" };
const fmt = { pct: (v) => (v == null ? "n/a" : Math.round(v) + "%"), sec: (v) => (v == null ? "n/a" : v.toFixed(2) + "s"), usd: (v) => (v == null ? "set prices" : "$" + v.toFixed(4)), tok: (v) => Math.round(v).toLocaleString() };
const METRICS = [
  ["Success rate", "success", "pct"], ["Valid on first try", "first", "pct"], ["Retry used", "retry", "pct"],
  ["Median latency", "medLat", "sec"], ["p95 latency", "p95Lat", "sec"], ["Median time to first token", "ttft", "sec"],
  ["Cost per run", "perRun", "usd"], ["Tokens per run (in + out)", "tokPerRun", "tok"],
];
let H = [], sel = "latest", pick = null;

export function initUsd() { $("usd").addEventListener("click", open); }
async function open() { H = await loadHistory(); $("ev").hidden = false; draw(); document.addEventListener("keydown", esc); }
function close() { $("ev").hidden = true; document.removeEventListener("keydown", esc); }
const esc = (e) => { if (e.key === "Escape") close(); };
const when = (r) => new Date(r.date).toLocaleString();
const runLabel = (r) => when(r) + " · " + [...new Set(r.rows.map((x) => x.model))].join(" vs ");
const current = () => (sel === "latest" ? H[H.length - 1] : H.find((r) => r.id === sel));

function download(name, text) { const a = el("a"); a.href = URL.createObjectURL(new Blob([text], { type: "application/json" })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); }

function draw() {
  const root = $("ev"); root.replaceChildren();
  const wrap = el("div", "evin"); root.appendChild(wrap);
  const head = el("div", "evhead"); head.appendChild(el("h2", "evt", "Eval results"));
  const x = el("button", "btn g", "Close"); x.onclick = close; head.appendChild(x); wrap.appendChild(head);

  const bar = el("div", "bar");
  const s = el("select"); s.setAttribute("aria-label", "Run");
  const opts = [["latest", "Latest run"], ...[...H].reverse().map((r) => [r.id, runLabel(r)]), ["trend", "Trend across all runs"]];
  opts.forEach(([v, t]) => { const o = el("option", "", t); o.value = v; s.appendChild(o); }); s.value = sel;
  s.onchange = () => { sel = s.value; pick = null; draw(); }; bar.appendChild(s);
  const imp = el("input"); imp.type = "file"; imp.accept = ".json,application/json"; imp.hidden = true; imp.id = "evimp";
  imp.onchange = async () => {
    try { const runs = normalizeImport(JSON.parse(await imp.files[0].text())); H = mergeRuns(H, runs); await saveHistory(H); draw(); $("ev").querySelector(".evin").prepend(el("div", "banner", `Imported ${runs.length} run(s).`)); }
    catch (e) { wrap.prepend(el("div", "status err", "Import failed: " + e.message)); }
  };
  const lb = el("label", "btn g", "Load JSON (merge)"); lb.htmlFor = "evimp"; bar.append(lb, imp);
  const dl = el("button", "btn g", "Download history JSON"); dl.onclick = () => download("results-raw.json", JSON.stringify(historyFile(H), null, 2)); dl.disabled = !H.length; bar.appendChild(dl);
  const ev = el("a", "btn g", "Open Eval page"); ev.href = "eval.html"; ev.target = "_blank"; ev.rel = "noopener"; bar.appendChild(ev);
  wrap.appendChild(bar);

  if (!H.length) { wrap.appendChild(el("div", "box", "No saved runs yet. Open the Eval page, run an evaluation, and it will appear here. You can also load a results-raw.json file.")); return; }
  if (sel === "trend") trend(wrap); else single(wrap);
}

function barChart(title, items, kind) {
  const box = el("div", "box"); box.appendChild(el("h3", "", title));
  const vals = items.map((i) => i.v).filter((v) => v != null), mx = Math.max(...vals, 1e-9);
  items.forEach((i) => {
    const r = el("button", "bw"); const l = el("span", "", i.label); l.style.cssText = "width:150px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"; l.title = i.label;
    const b = el("span", "b"); b.style.cssText = `background:${COL[i.provider]};width:${i.v == null ? 0 : (i.v / mx) * 55}%;min-width:${i.v ? 3 : 0}px;opacity:${i.mode === "prompt+validator" ? 1 : 0.6}`;
    r.append(l, b, el("span", "mu", fmt[kind](i.v))); r.onclick = () => { pick = i.key; draw(); };
    if (pick === i.key) r.style.fontWeight = "700";
    box.appendChild(r);
  });
  return box;
}

function single(wrap) {
  const run = current(); if (!run) return;
  const su = run.setup || {};
  wrap.appendChild(el("div", "mu", `${when(run)} · ${run.rows.length} calls` + (su.maxTokens ? ` · max tokens ${su.maxTokens}` : "") + (su.priceDate ? ` · prices as of ${su.priceDate}` : "") + " · colour = provider; faded bars = forced-retry or native-schema modes. Click a bar for per-fixture detail."));
  const groups = groupRows(run.rows), grid = el("div", "grid"); grid.style.marginTop = "10px";
  METRICS.forEach(([t, k, f]) => grid.appendChild(barChart(t, groups.map((g) => ({ key: g.key, provider: g.provider, mode: g.mode, label: g.model + " · " + g.mode, v: g.s[k] })), f)));
  wrap.appendChild(grid);
  const g = groups.find((x) => x.key === pick); if (!g) { wrap.appendChild(el("div", "mu", "Click a bar to see each fixture’s result and errors.")); return; }
  const box = el("div", "box sw"); box.appendChild(el("h3", "", `${g.model} · ${g.mode}: per-fixture detail`));
  const t = el("table"), hr = el("tr"); ["Fixture", "Result", "Latency", "First token", "Tokens in/out", "Cost", "Errors"].forEach((h) => hr.appendChild(el("th", "", h))); t.appendChild(hr);
  g.rows.forEach((r) => {
    const tr = el("tr"), errs = [...(r.firstErrors || []).map((e) => "1st: " + e), ...(r.ok ? [] : (r.errors || []).map((e) => "final: " + e)), ...(r.error ? [r.error] : [])].join(" | ");
    [r.fixture, r.apiError ? "API error" : r.ok ? (r.validFirstTry ? "✔ valid first try" : "↻ fixed on retry") : "✖ failed", (r.totalMs / 1000).toFixed(2) + "s", (r.ttftMs / 1000).toFixed(2) + "s", `${r.inTok}/${r.outTok}`, r.cost == null ? "n/a" : "$" + r.cost.toFixed(4), errs.slice(0, 220)]
      .forEach((c) => { const td = el("td", "", String(c)); if (c === errs.slice(0, 220)) { td.style.whiteSpace = "normal"; td.style.minWidth = "260px"; } tr.appendChild(td); });
    t.appendChild(tr);
  });
  box.appendChild(t); wrap.appendChild(box);
}

function trend(wrap) {
  if (H.length < 2) { wrap.appendChild(el("div", "box", "Trends need at least two saved runs. Run Eval again later, or load another results-raw.json.")); return; }
  const series = new Map();
  H.forEach((run, i) => groupRows(run.rows).forEach((g) => { if (!series.has(g.key)) series.set(g.key, { ...g, pts: [] }); series.get(g.key).pts.push({ i, run, s: g.s }); }));
  const grid = el("div", "grid");
  [["Success rate over time", "success", "pct"], ["Median latency over time", "medLat", "sec"], ["Cost per run over time", "perRun", "usd"]].forEach(([title, k, f]) => {
    const box = el("div", "box"); box.appendChild(el("h3", "", title));
    const W = 360, Ht = 170, m = 34, vals = [...series.values()].flatMap((s) => s.pts.map((p) => p.s[k])).filter((v) => v != null), mx = Math.max(...vals, 1e-9) * 1.1;
    const X = (i) => m + (H.length === 1 ? 0 : (i / (H.length - 1)) * (W - m - 10)), Y = (v) => Ht - 24 - (v / mx) * (Ht - 40);
    const svg = sv("svg", { viewBox: `0 0 ${W} ${Ht}`, role: "img", "aria-label": title });
    svg.appendChild(sv("line", { x1: m, y1: Ht - 24, x2: W - 6, y2: Ht - 24, stroke: "var(--bd)" })); svg.appendChild(sv("line", { x1: m, y1: 8, x2: m, y2: Ht - 24, stroke: "var(--bd)" }));
    const top = sv("text", { x: 2, y: 14 }); top.textContent = fmt[f](mx / 1.1); svg.appendChild(top);
    const lo = sv("text", { x: 2, y: Ht - 26 }); lo.textContent = fmt[f](0); svg.appendChild(lo);
    [0, H.length - 1].forEach((i) => { const t = sv("text", { x: X(i), y: Ht - 8, "text-anchor": i ? "end" : "start" }); t.textContent = new Date(H[i].date).toLocaleDateString("en-US", { month: "short", day: "numeric" }); svg.appendChild(t); });
    series.forEach((se) => {
      const pts = se.pts.filter((p) => p.s[k] != null); if (!pts.length) return;
      const color = COL[se.provider], dash = se.mode === "prompt+validator" ? "" : "4 3";
      svg.appendChild(sv("polyline", { points: pts.map((p) => X(p.i) + "," + Y(p.s[k])).join(" "), fill: "none", stroke: color, "stroke-width": 2, "stroke-dasharray": dash }));
      pts.forEach((p) => { const c = sv("circle", { cx: X(p.i), cy: Y(p.s[k]), r: 4, fill: color, tabindex: 0, role: "button", class: "cl" }); const tt = sv("title", {}); tt.textContent = `${se.model} · ${se.mode}\n${when(p.run)}\n${fmt[f](p.s[k])}`; c.appendChild(tt);
        const go = () => { sel = p.run.id; pick = se.key; draw(); }; c.addEventListener("click", go); c.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); }); svg.appendChild(c); });
    });
    box.appendChild(svg); grid.appendChild(box);
  });
  wrap.appendChild(el("div", "mu", "Each point is one run. Click a point to open that run. Dashed lines = forced-retry or native-schema modes."));
  const lg = el("div", "lg"); lg.style.cssText = "flex-direction:row;gap:14px;margin:8px 0"; series.forEach((se) => { const r = el("span"), i = el("i"); i.style.background = COL[se.provider]; r.append(i, se.model + " · " + se.mode); lg.appendChild(r); });
  wrap.appendChild(lg); wrap.appendChild(grid);
}
