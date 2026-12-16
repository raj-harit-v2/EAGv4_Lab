import { PROVIDERS, runStructured, costOf, extraFor, maxTokensFor } from "./pipeline.js";
import { buildInput, parseJsonLoose } from "./schema.js";
import { initUsd } from "./usd.js";
(() => {
"use strict";
const CAT = ["AI & Models", "Agents & Tooling", "Security", "Dev & Design", "Science", "Business & Opinion", "Other"];
const TR = { Act: 0, Evaluate: 1, Know: 2, Skip: 3 };
const TIERS = ["All", "Act", "Evaluate", "Know", "Skip"];
// min = minimum HN points, per = stories kept per bucket, top = stories sent to Claude, ttl = cache hours
const PER = {
  w1:  { label: "1 week",    days: 7,   bk: 1,  min: 60,  per: 40, top: 30, ttl: 1 },
  m1:  { label: "1 month",   days: 30,  bk: 4,  min: 150, per: 20, top: 40, ttl: 6 },
  m3:  { label: "3 months",  days: 90,  bk: 3,  min: 250, per: 30, top: 40, ttl: 12 },
  m6:  { label: "6 months",  days: 180, bk: 6,  min: 300, per: 20, top: 40, ttl: 24 },
  m12: { label: "12 months", days: 365, bk: 12, min: 350, per: 15, top: 40, ttl: 24 },
};
const $ = (id) => document.getElementById(id);
const el = (t, c, x) => { const n = document.createElement(t); if (c) n.className = c; if (x != null) n.textContent = x; return n; };
const NS = "http://www.w3.org/2000/svg";
const sv = (t, a) => { const n = document.createElementNS(NS, t); for (const k in a) n.setAttribute(k, a[k]); return n; };
const sum = (a) => a.reduce((x, y) => x + y, 0);
const sget = (k) => new Promise((r) => chrome.storage.local.get(k, r));
const sset = (o) => new Promise((r) => chrome.storage.local.set(o, r));
const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return "news.ycombinator.com"; } };
const link = (u, t, c) => { const a = el("a", c, t); a.href = u; a.target = "_blank"; a.rel = "noopener noreferrer"; return a; };
const hnUrl = (s) => "https://news.ycombinator.com/item?id=" + s.id;
const press = (n, f) => {
  n.classList.add("cl"); n.setAttribute("tabindex", "0"); n.setAttribute("role", "button");
  n.addEventListener("click", f);
  n.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); f(); } });
};

const st = { per: "w1", cat: null, tier: "All", th: null, bk: null, q: "", all: false, open: null, fs: {}, fsum: "", focus: "", prov: "gemini", nat: false, force: false };
const DEFAULT_G = "gemini-3.8-flash", DEFAULT_C = "claude-haiku-5-5";
const KEYS = ["geminiKey", "geminiModel", "geminiExtra", "claudeKey", "claudeModel", "claudeExtra", "maxTokens", "gpi", "gpo", "cpi", "cpo", "priceDate", "cache", "focus", "per", "prov", "nat"];
let D = [], REC = null, cfg = {};

// ---------- status ----------
function status(msg, err) {
  const s = $("status");
  if (!msg) { s.hidden = true; return; }
  s.hidden = false; s.textContent = msg; s.className = "status" + (err ? " err" : "");
}
function banner(msg) { const b = $("banner"); b.hidden = !msg; b.textContent = msg || ""; }

// ---------- data ----------
async function fetchPeriod(P) {
  const now = Math.floor(Date.now() / 1000), span = P.days * 86400, len = span / P.bk, t0 = now - span;
  const jobs = [], labels = [];
  for (let i = 0; i < P.bk; i++) {
    const a = Math.floor(t0 + i * len), b = Math.floor(t0 + (i + 1) * len);
    labels.push(new Date(a * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric" }));
    const f = `created_at_i>=${a},created_at_i<${b},points>=${P.min}`;
    const u = "https://hn.algolia.com/api/v1/search?tags=story&hitsPerPage=100" +
      "&attributesToRetrieve=objectID,title,url,points,num_comments,created_at_i" +
      "&numericFilters=" + encodeURIComponent(f);
    jobs.push(fetch(u).then((r) => { if (!r.ok) throw new Error("HN search error " + r.status); return r.json(); })
      .then((j) => (j.hits || []).sort((x, y) => (y.points || 0) - (x.points || 0)).slice(0, P.per).map((h) => ({
        id: +h.objectID, t: h.title || "(untitled)", u: h.url || "https://news.ycombinator.com/item?id=" + h.objectID,
        p: h.points || 0, c: h.num_comments || 0, ts: h.created_at_i, bk: i }))));
  }
  const seen = new Set(), all = [];
  (await Promise.all(jobs)).flat().forEach((s) => { if (!seen.has(s.id)) { seen.add(s.id); all.push(s); } });
  all.sort((a, b) => (b.p + 0.5 * b.c) - (a.p + 0.5 * a.c));
  return { total: all.length, stories: all.slice(0, P.top), labels };
}

const fmtMs = (ms) => (ms / 1000).toFixed(1) + "s";
const keyOf = () => (st.prov === "gemini" ? cfg.geminiKey : cfg.claudeKey);
const hasKey = () => !!keyOf();
const modelOf = () => (st.prov === "gemini" ? cfg.geminiModel || DEFAULT_G : cfg.claudeModel || DEFAULT_C);
const extraOf = () => extraFor(st.prov, cfg);
// One-shot JSON call used by "My focus" (streamed under the hood, parsed at the end).
async function ask(system, payload, max) {
  const r = await PROVIDERS[st.prov].stream({ key: keyOf(), model: modelOf(), system, messages: [{ role: "user", content: JSON.stringify(payload) }], maxTokens: Math.max(max, 8000), temperature: 0, extra: extraOf() });
  return parseJsonLoose(r.text);
}
function syncModelPicker() {
  const o = $("mdl").options;
  o[0].textContent = "Gemini · " + (cfg.geminiModel || DEFAULT_G); o[1].textContent = "Claude · " + (cfg.claudeModel || DEFAULT_C);
  $("mdl").value = st.prov; $("nat").checked = st.nat; $("nat").disabled = st.prov !== "gemini";
}
function showBadge(m) {
  const b = $("vb");
  if (!m) { b.hidden = true; return; }
  b.hidden = false; b.className = "badge " + (m.ok ? (m.validFirstTry ? "ok" : "retry") : "bad"); b.replaceChildren();
  b.appendChild(el("b", "", m.ok ? (m.validFirstTry ? "✔ Valid on first try" : "↻ Fixed on retry") : "✖ Failed validation after one retry"));
  b.appendChild(el("small", "live", ` · ${m.model} · first token ${fmtMs(m.ttftMs)} · total ${fmtMs(m.totalMs)} · ${m.inTok} in / ${m.outTok} out` + (m.cost != null ? ` · ~$${m.cost.toFixed(4)}` : "")));
  if (m.usedRetry && m.firstErrors?.length) b.appendChild(el("div", "mu", "First-try errors: " + m.firstErrors.slice(0, 3).join(" | ")));
  if (!m.ok && m.errors?.length) b.appendChild(el("div", "mu", "Final errors: " + m.errors.slice(0, 3).join(" | ")));
}

function build(rec) {
  REC = rec;
  const ai = new Map((rec.analysis?.stories || []).map((x) => [Number(x.id), x]));
  const themes = rec.analysis?.themes || [];
  D = rec.stories.map((s) => {
    const a = ai.get(s.id) || {};
    const k = Number.isInteger(a.k) && a.k >= 0 && a.k <= 6 ? a.k : 6;
    return { ...s, d: host(s.u), k, tier: a.tier in TR ? a.tier : "Know",
      sh: a.s || s.t.split(/\s+/).slice(0, 3).join(" "), w: a.w || "", m: !!a.m, h: s.p + 0.5 * s.c,
      th: themes.filter((t) => (t.ids || []).map(Number).includes(s.id)).map((t) => t.name) };
  });
}

async function load(force) {
  const P = PER[st.per];
  $("rf").disabled = true;
  try {
    cfg = await sget(KEYS);
    syncModelPicker();
    const cache = cfg.cache || {}, ck = [st.per, st.prov, modelOf(), st.nat ? "n" : "p"].join("|"), hit = cache[ck];
    banner(""); showBadge(null);
    if (!force && !st.force && hit && Date.now() - hit.ts < P.ttl * 3600e3) { build(hit); showBadge(hit.meta); status(""); render(); return; }
    status("Fetching Hacker News history (" + P.label + ")…");
    const data = await fetchPeriod(P);
    if (!data.stories.length) throw new Error("No stories found for this period.");
    const rec = { ts: Date.now(), total: data.total, labels: data.labels, stories: data.stories, analysis: null, meta: null };
    if (hasKey()) {
      const partial = []; rec.analysis = { stories: partial }; build(rec); render();
      const input = buildInput(P.label, data.stories.map((s) => ({ id: s.id, title: s.t, domain: host(s.u), points: s.p, comments: s.c, when: data.labels[s.bk] })));
      let ttft = null;
      status("Waiting for " + modelOf() + "…");
      const res = await runStructured({ provider: st.prov, key: keyOf(), model: modelOf(), input, native: st.nat && st.prov === "gemini", extra: extraOf(), maxTokens: maxTokensFor(cfg), forceBad: st.force,
        onFirst: (ms) => { ttft = ms; },
        onStory: (x) => { if (!Number.isInteger(x.id) || !x.tier) return; partial.push(x); build(rec); render(); status(`Streaming… ${partial.length}/${data.stories.length} stories` + (ttft !== null ? ` · first token ${fmtMs(ttft)}` : "")); },
        onText: (t, n) => { if (n === 1) status("Retrying once with the validation errors…"); } });
      const pr = st.prov === "gemini" ? [parseFloat(cfg.gpi), parseFloat(cfg.gpo)] : [parseFloat(cfg.cpi), parseFloat(cfg.cpo)];
      rec.meta = { ok: res.ok, validFirstTry: res.validFirstTry, usedRetry: res.usedRetry, model: modelOf(), ttftMs: res.ttftMs, totalMs: res.totalMs,
        inTok: res.inTok, outTok: res.outTok, cost: costOf(res.inTok, res.outTok, pr[0], pr[1]), errors: res.errors, firstErrors: res.attempts[0].errors };
      rec.analysis = res.ok ? res.parsed : null;
      if (!res.ok) banner("Output failed validation after one retry: " + res.errors.slice(0, 3).join(" | ") + " Showing plain stories.");
      if (res.ok && !st.force) { cache[ck] = rec; await sset({ cache }); }
    } else banner("Add your " + (st.prov === "gemini" ? "Gemini" : "Anthropic") + " API key in Settings to get categories, tiers, summaries, themes and focus ranking.");
    build(rec); showBadge(rec.meta); status(""); render();
  } catch (e) { status("Error: " + e.message, true); }
  finally { $("rf").disabled = false; }
}

// ---------- filters / scoring ----------
const score = (s) => (st.fs[s.id] ? st.fs[s.id].s : 0);
const ok = (s, skipCat) => (skipCat || st.cat === null || s.k === st.cat) && (st.tier === "All" || s.tier === st.tier) &&
  (!st.th || s.th.includes(st.th)) && (st.bk === null || s.bk === st.bk) &&
  (!st.q || (s.t + " " + s.d + " " + s.sh).toLowerCase().includes(st.q));
const byRank = (a, b) => score(b) - score(a) || TR[a.tier] - TR[b.tier] || b.h - a.h;

async function applyFocus() {
  const text = $("f").value.trim();
  st.focus = text; st.fs = {}; st.fsum = "";
  await sset({ focus: text });
  if (!text || !D.length) { render(); return; }
  if (hasKey()) {
    status("Ranking for your focus…");
    try {
      const r = await ask(
        `Given a user's focus text and a list of stories, return ONLY JSON: {"scores":[{"id":number,"s":number,"why":string}],"summary":string}. s is relevance 0-100 (0 if unrelated, be strict). why is under 15 words and only for s>=40. summary is 2 to 3 plain sentences to be read aloud, naming the stories most relevant to the focus; if nothing is relevant, say so. No lists, symbols or markdown.`,
        { focus: text, stories: D.map((s) => ({ id: s.id, name: s.sh, title: s.t, note: s.w, category: CAT[s.k] })) }, 3000);
      (r.scores || []).forEach((x) => { if (x.s > 0) st.fs[Number(x.id)] = { s: Math.round(x.s), why: x.why || "" }; });
      st.fsum = r.summary || "";
    } catch (e) { banner("Focus ranking failed: " + e.message + " Using keyword matching instead."); keywordFocus(text); }
  } else keywordFocus(text);
  status(""); render();
}
function keywordFocus(text) {
  const kw = text.toLowerCase().split(/[\s,]+/).map((w) => w.replace(/s$/, "")).filter((w) => w.length > 2);
  D.forEach((s) => {
    const h = (s.t + " " + s.w + " " + s.sh + " " + CAT[s.k] + " " + s.d + " " + s.th.join(" ")).toLowerCase();
    const n = sum(kw.map((k) => (h.includes(k) ? 1 : 0)));
    if (n) st.fs[s.id] = { s: Math.min(100, Math.round((n / kw.length) * 100)), why: "Keyword match" };
  });
}

// ---------- drawer ----------
function openItem(id) { st.open = id; drawer(); }
function drawer() {
  const d = $("dr"), s = D.find((x) => x.id === st.open);
  d.replaceChildren();
  if (!s) { d.classList.remove("open"); d.setAttribute("aria-hidden", "true"); return; }
  const x = el("button", "x", "Close"); x.onclick = () => { st.open = null; drawer(); }; d.appendChild(x);
  d.appendChild(el("span", "tg " + s.tier, s.tier)); d.appendChild(el("span", "tg", CAT[s.k]));
  d.appendChild(el("h3", "", s.t));
  d.appendChild(el("div", "mu", s.d + " · " + s.p + " pts · " + s.c + " comments · " + (REC.labels[s.bk] || "")));
  if (s.w) { d.appendChild(el("h4", "", "So what")); d.appendChild(el("div", "", s.w)); }
  if (st.fs[s.id]) { d.appendChild(el("h4", "", "Match to your focus")); d.appendChild(el("div", "", st.fs[s.id].s + "/100" + (st.fs[s.id].why ? ": " + st.fs[s.id].why : ""))); }
  const rank = [...D].sort((a, b) => b.h - a.h).findIndex((z) => z.id === s.id) + 1;
  d.appendChild(el("h4", "", "Why it’s here"));
  d.appendChild(el("div", "", "Heat " + Math.round(s.h) + ", ranked #" + rank + " of " + D.length + "; " + Math.round((s.c / Math.max(s.p, 1)) * 100) + " comments per 100 points" + (s.c / Math.max(s.p, 1) > 0.6 ? " (contested)." : ".")));
  if (s.th.length) {
    d.appendChild(el("h4", "", "Themes")); const w = el("div", "chips");
    s.th.forEach((t) => { const b = el("button", "chip", t); b.onclick = () => { st.th = t; st.open = null; render(); drawer(); }; w.appendChild(b); });
    d.appendChild(w);
  }
  const rel = D.filter((z) => z.id !== s.id && (z.k === s.k || z.th.some((t) => s.th.includes(t)))).sort((a, b) => b.h - a.h).slice(0, 5);
  if (rel.length) {
    d.appendChild(el("h4", "", "Related")); const w = el("div", "chips");
    rel.forEach((z) => { const b = el("button", "chip", z.sh); b.title = z.t; b.onclick = () => openItem(z.id); w.appendChild(b); });
    d.appendChild(w);
  }
  d.appendChild(el("h4", "", "Open"));
  const l = el("div"); l.append(link(s.u, "Article ↗"), document.createTextNode("  ·  "), link(hnUrl(s), "HN discussion ↗")); d.appendChild(l);
  d.classList.add("open"); d.setAttribute("aria-hidden", "false"); x.focus();
}

// ---------- render ----------
function chips(box, items, cur, fn) {
  box.replaceChildren();
  items.forEach((i) => { const b = el("button", "chip" + (cur === i ? " on" : ""), i); b.onclick = () => fn(i); box.appendChild(b); });
}
function render() {
  if (!REC) return;
  const P = PER[st.per], F = D.filter((s) => ok(s)), A = D.filter((s) => ok(s, true)), tot = sum(A.map((s) => s.p)) || 1;
  $("sub").textContent = `${P.label} · ${REC.total} stories above ${P.min} points scanned, top ${D.length} analyzed · updated ${new Date(REC.ts).toLocaleString()}`;
  $("per").value = st.per;
  $("fm").textContent = st.focus ? `Focus: “${st.focus}”. Matches show a purple score ring and rank first.` : "Type a topic in “My focus” to re-rank the briefing for you.";
  chips($("themes"), (REC.analysis?.themes || []).map((t) => t.name), st.th, (t) => { st.th = st.th === t ? null : t; render(); });
  chips($("tiers"), TIERS, st.tier, (t) => { st.tier = t; render(); });

  // KPIs
  const k = $("kpis"); k.replaceChildren();
  if (F.length) {
    const byC = CAT.map((n, i) => ({ n, i, p: sum(F.filter((s) => s.k === i).map((s) => s.p)) })).sort((a, b) => b.p - a.p);
    const hot = [...F].sort((a, b) => b.h - a.h)[0], pool = F.filter((s) => s.p >= 100).length ? F.filter((s) => s.p >= 100) : F;
    const cont = [...pool].sort((a, b) => b.c / b.p - a.c / a.p)[0], tp = sum(F.map((s) => s.p));
    [[F.length + " / " + D.length, "items shown"], [Math.round((sum(F.filter((s) => s.k < 2).map((s) => s.p)) / tp) * 100) + "%", "AI & agents share"],
      [byC[0].n, "top category"], [hot.sh, "hottest"], [cont.sh, "most contested"],
      [st.focus ? F.filter((s) => score(s) > 0).length : "–", "focus matches"]].forEach((a) => { const d = el("div", "k"); d.append(el("b", "", a[0]), el("span", "", a[1])); k.appendChild(d); });
  }

  // donut
  const dn = $("donut"); dn.replaceChildren();
  const w = el("div"); w.style.cssText = "display:flex;gap:12px;align-items:center;flex-wrap:wrap";
  const s = sv("svg", { viewBox: "0 0 42 42", width: 170, height: 170, role: "img", "aria-label": "Attention share by category" });
  let off = 25; const cs = CAT.map((n, i) => ({ n, i, p: sum(A.filter((z) => z.k === i).map((z) => z.p)) })).filter((c) => c.p);
  const toggleCat = (i) => { st.cat = st.cat === i ? null : i; render(); };
  cs.forEach((c) => {
    const pc = (c.p / tot) * 100, sel = st.cat === c.i, dim = st.cat !== null && !sel;
    const e = sv("circle", { cx: 21, cy: 21, r: 15.9155, fill: "none", stroke: "var(--c" + c.i + ")", "stroke-width": sel ? 8 : 6,
      "stroke-dasharray": pc + " " + (100 - pc), "stroke-dashoffset": off, opacity: dim ? 0.3 : 1, "aria-label": c.n + " " + Math.round(pc) + "%" });
    const t = sv("title", {}); t.textContent = c.n + ": " + Math.round(pc) + "%"; e.appendChild(t);
    press(e, () => toggleCat(c.i)); s.appendChild(e); off -= pc;
  });
  w.appendChild(s);
  const lg = el("div", "lg");
  cs.sort((a, b) => b.p - a.p).forEach((c) => {
    const r = el("button", "bw"); r.style.width = "auto"; const i = el("i"); i.style.background = "var(--c" + c.i + ")";
    r.append(i, c.n + " " + Math.round((c.p / tot) * 100) + "%"); r.onclick = () => toggleCat(c.i); if (st.cat === c.i) r.style.fontWeight = "700"; lg.appendChild(r);
  });
  w.appendChild(lg); dn.appendChild(w);

  // scatter (axes scale to the data)
  const W = 360, H = 230, m = 30, mx = Math.max(...D.map((z) => z.c), 50) * 1.1, my = Math.max(...D.map((z) => z.p), 100) * 1.1;
  const X = (v) => m + (v / mx) * (W - m - 8), Y = (v) => H - m - (v / my) * (H - m - 8);
  const sc = sv("svg", { viewBox: "0 0 " + W + " " + H, role: "img", "aria-label": "Points versus comments" });
  sc.appendChild(sv("line", { x1: m, y1: H - m, x2: W - 8, y2: H - m, stroke: "var(--bd)" })); sc.appendChild(sv("line", { x1: m, y1: 8, x2: m, y2: H - m, stroke: "var(--bd)" }));
  const ax = (x, y, tx, rot) => { const t = sv("text", { x, y, "text-anchor": "middle" }); t.textContent = tx; if (rot) t.setAttribute("transform", "rotate(-90 " + x + " " + y + ")"); sc.appendChild(t); };
  ax(W / 2, H - 6, "comments →"); ax(10, H / 2, "points", 1);
  D.forEach((d) => {
    const on = ok(d), c = sv("circle", { cx: X(d.c), cy: Y(d.p), r: d.id === st.open ? 7 : score(d) > 0 ? 6 : 4.5, fill: "var(--c" + d.k + ")",
      "fill-opacity": on ? 0.9 : 0.15, stroke: d.id === st.open ? "var(--fg)" : "none", "aria-label": d.sh });
    const t = sv("title", {}); t.textContent = d.sh + ": " + d.p + " pts, " + d.c + " comments"; c.appendChild(t);
    press(c, () => openItem(d.id)); sc.appendChild(c);
  });
  [...F].sort((a, b) => b.h - a.h).slice(0, 4).forEach((d) => { const t = sv("text", { x: X(d.c) + 7, y: Y(d.p) + 3 }); t.textContent = d.sh; sc.appendChild(t); });
  $("scatter").replaceChildren(sc);

  // heat bars
  const bs = $("bars"); bs.replaceChildren(); const top = [...F].sort((a, b) => b.h - a.h).slice(0, 6);
  if (!top.length) bs.appendChild(el("div", "mu", "No items match the current filters."));
  top.forEach((d) => {
    const r = el("button", "bw"), l = el("span", "", d.sh); l.style.width = "110px";
    const b = el("span", "b"); b.style.cssText = "background:var(--c" + d.k + ");width:" + (d.h / top[0].h) * 60 + "%;min-width:4px";
    r.append(l, b, el("span", "mu", String(Math.round(d.h)))); r.onclick = () => openItem(d.id); bs.appendChild(r);
  });

  // trend over buckets
  $("trendbox").hidden = P.bk === 1;
  if (P.bk > 1) {
    const TW = 360, TH = 150, bw = (TW - 20) / P.bk, vals = REC.labels.map((_, i) => sum(A.filter((z) => z.bk === i).map((z) => z.h))), vm = Math.max(...vals, 1);
    const tg = sv("svg", { viewBox: "0 0 " + TW + " " + TH, role: "img", "aria-label": "Heat over time" });
    vals.forEach((v, i) => {
      const h = (v / vm) * (TH - 40), x0 = 10 + i * bw;
      const r = sv("rect", { x: x0 + 2, y: TH - 22 - h, width: Math.max(bw - 4, 2), height: Math.max(h, 1), rx: 3, fill: "var(--ac)", opacity: st.bk === null || st.bk === i ? 1 : 0.3 });
      const t = sv("title", {}); t.textContent = REC.labels[i] + ": heat " + Math.round(v); r.appendChild(t);
      press(r, () => { st.bk = st.bk === i ? null : i; render(); }); tg.appendChild(r);
      if (P.bk <= 6 || i % 2 === 0) { const lb = sv("text", { x: x0 + bw / 2, y: TH - 8, "text-anchor": "middle" }); lb.textContent = REC.labels[i]; tg.appendChild(lb); }
    });
    $("trend").replaceChildren(tg);
  }

  // briefing list
  const L = [...F].sort(byRank), ls = $("list"); ls.replaceChildren();
  $("lt").textContent = st.focus ? "Briefing, ranked for your focus" : "Briefing";
  if (!L.length) ls.appendChild(el("div", "mu", "No items match. Try Reset."));
  L.slice(0, st.all ? L.length : 8).forEach((d) => {
    const c = el("div", "card " + d.tier), left = el("div");
    left.appendChild(el("span", "tg " + d.tier, d.tier)); left.appendChild(el("span", "tg", CAT[d.k]));
    const b = el("button", "tt", d.t); b.onclick = (e) => { e.stopPropagation(); openItem(d.id); }; left.appendChild(b);
    left.appendChild(el("div", "mu", d.p + " pts · " + d.c + " comments · " + d.d + " · " + (REC.labels[d.bk] || "")));
    if (d.w) left.appendChild(el("div", "", d.w));
    c.appendChild(left);
    if (score(d) > 0) { const r = el("div", "ring"); r.style.setProperty("--p", score(d)); r.title = st.fs[d.id].why || "Focus match"; r.appendChild(el("span", "", String(score(d)))); c.appendChild(r); }
    c.onclick = () => openItem(d.id); ls.appendChild(c);
  });
  const mb = $("more"); mb.hidden = L.length <= 8; mb.textContent = st.all ? "Show top 8 only" : "Show all " + L.length;

  // model watch
  const M = F.filter((z) => z.m).sort((a, b) => b.h - a.h); $("mwbox").hidden = !M.length;
  const t = $("mw"); t.replaceChildren();
  if (M.length) {
    const hd = el("tr"); ["Item", "Domain", "When", "Points", "Comments", "Specs"].forEach((h) => hd.appendChild(el("th", "", h))); t.appendChild(hd);
    M.forEach((z) => { const tr = el("tr"), a = el("td"); a.appendChild(link(z.u, z.sh)); a.firstChild.title = z.t;
      tr.append(a, el("td", "", z.d), el("td", "", REC.labels[z.bk] || ""), el("td", "", String(z.p)), el("td", "", String(z.c)), el("td", "", "verify at source")); t.appendChild(tr); });
  }
  if (st.open) drawer();
}

// ---------- audio ----------
const synth = window.speechSynthesis; let talking = false;
function stopTalk() { if (synth) synth.cancel(); talking = false; $("au").textContent = "🔊 Summary · 1.25×"; }
function talk() {
  if (talking) { stopTalk(); return; }
  const txt = [st.fsum, REC?.analysis?.summary].filter(Boolean).join(" "), sm = $("sm");
  sm.hidden = false; sm.replaceChildren(el("h3", "", "Concise summary"));
  if (!txt) { sm.appendChild(el("div", "", "No AI summary yet. Add your API key in Settings and refresh.")); return; }
  sm.appendChild(el("div", "", txt));
  sm.appendChild(el("div", "mu", synth ? "Narrated at 1.25× with your browser’s voice. Written by Claude from titles and HN signals." : "Audio isn’t available in this browser, so the text is shown instead."));
  if (!synth) return;
  const parts = txt.split(/(?<=[.!?])\s+/).filter(Boolean); let i = 0; talking = true; $("au").textContent = "⏹ Stop";
  const next = () => {
    if (!talking || i >= parts.length) { stopTalk(); return; }
    const u = new SpeechSynthesisUtterance(parts[i++]); u.rate = 1.25; u.lang = "en-US"; u.onend = next; u.onerror = stopTalk; synth.speak(u);
  };
  next();
}

// ---------- wiring ----------
$("per").addEventListener("change", async (e) => {
  st.per = e.target.value; st.cat = null; st.th = null; st.bk = null; st.fs = {}; st.fsum = ""; stopTalk(); $("sm").hidden = true;
  await sset({ per: st.per }); await load(false); if (st.focus) applyFocus();
});
$("q").addEventListener("input", (e) => { st.q = e.target.value.trim().toLowerCase(); render(); });
$("fa").onclick = applyFocus;
$("f").addEventListener("keydown", (e) => { if (e.key === "Enter") applyFocus(); });
$("rs").onclick = () => { Object.assign(st, { cat: null, tier: "All", th: null, bk: null, q: "", all: false, open: null, fs: {}, fsum: "", focus: "" }); $("q").value = ""; $("f").value = ""; sset({ focus: "" }); render(); drawer(); };
$("rf").onclick = () => load(true);
$("cfg").onclick = () => chrome.runtime.openOptionsPage();
$("more").onclick = () => { st.all = !st.all; render(); };
$("au").onclick = talk;
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && st.open) { st.open = null; drawer(); } });
window.addEventListener("pagehide", () => { if (synth) synth.cancel(); });

initUsd();
$("mdl").addEventListener("change", async (e) => { st.prov = e.target.value; st.fs = {}; st.fsum = ""; stopTalk(); $("sm").hidden = true; await sset({ prov: st.prov }); await load(false); if (st.focus) applyFocus(); });
$("nat").addEventListener("change", async (e) => { st.nat = e.target.checked; await sset({ nat: st.nat }); await load(false); });
$("brk").addEventListener("change", (e) => { st.force = e.target.checked; });

(async () => {
  const s = await sget(["per", "focus", "prov", "nat"]);
  if (s.per && PER[s.per]) st.per = s.per;
  if (s.prov === "gemini" || s.prov === "claude") st.prov = s.prov;
  st.nat = !!s.nat;
  if (s.focus) $("f").value = s.focus;
  await load(false);
  if (s.focus) applyFocus();
})();
})();
