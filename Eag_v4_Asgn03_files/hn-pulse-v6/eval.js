import { runStructured, costOf, extraFor, maxTokensFor } from "./pipeline.js";
import { buildInput } from "./schema.js";
import { addRun, loadHistory, historyFile } from "./history.js";

const $ = (id) => document.getElementById(id);
const el = (t, c, x) => { const n = document.createElement(t); if (c) n.className = c; if (x != null) n.textContent = x; return n; };
const sget = (k) => new Promise((r) => chrome.storage.local.get(k, r));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DEFAULT_G = "gemini-3.8-flash", DEFAULT_C = "claude-haiku-5-5";
let cfg = {}, results = [], stop = false, md = "";

const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const p95 = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return s[Math.max(0, Math.ceil(0.95 * s.length) - 1)]; };
const sec = (ms) => (ms == null ? "n/a" : (ms / 1000).toFixed(2) + "s");
const pct = (n, d) => (d ? Math.round((n / d) * 100) + "%" : "n/a");
const usd = (v) => (v == null ? "set prices" : "$" + v.toFixed(4));

function configs() {
  const gm = cfg.geminiModel || DEFAULT_G, cm = cfg.claudeModel || DEFAULT_C, out = [];
  const mk = (provider, model, mode, extra) => ({ provider, model, mode, ...extra });
  const stress = $("c-s").checked;
  if ($("c-g").checked) { out.push(mk("gemini", gm, "prompt+validator")); if (stress) out.push(mk("gemini", gm, "forced retry", { forceBad: true })); }
  if ($("c-c").checked) { out.push(mk("claude", cm, "prompt+validator")); if (stress) out.push(mk("claude", cm, "forced retry", { forceBad: true })); }
  if ($("c-gn").checked) out.push(mk("gemini", gm, "native schema", { native: true }));
  return out;
}
const keyFor = (p) => (p === "gemini" ? cfg.geminiKey : cfg.claudeKey);
const priceFor = (p) => (p === "gemini" ? [parseFloat(cfg.gpi), parseFloat(cfg.gpo)] : [parseFloat(cfg.cpi), parseFloat(cfg.cpo)]);

async function callWithBackoff(fn) {
  const waits = [5000, 15000, 30000];
  for (let i = 0; ; i++) {
    try { return await fn(); }
    catch (e) {
      const retryable = e.status === 429 || e.status >= 500 || /network|fetch/i.test(e.message || "");
      if (!retryable || i >= waits.length) throw e;
      $("status").textContent = `Rate limited or transient error (${e.message}). Waiting ${waits[i] / 1000}s…`;
      await sleep(waits[i]);
    }
  }
}

function summarize(rows) {
  const n = rows.length, ok = rows.filter((r) => r.ok), api = rows.filter((r) => r.apiError);
  const done = rows.filter((r) => !r.apiError);
  const cost = done.reduce((a, r) => a + (r.cost ?? 0), 0), hasCost = done.some((r) => r.cost != null);
  return {
    n, success: pct(ok.length, n), first: pct(done.filter((r) => r.validFirstTry).length, n), retry: pct(done.filter((r) => r.usedRetry).length, n),
    medLat: sec(median(done.map((r) => r.totalMs))), p95Lat: sec(p95(done.map((r) => r.totalMs))), ttft: sec(median(done.map((r) => r.ttftMs))),
    inTok: done.reduce((a, r) => a + r.inTok, 0), outTok: done.reduce((a, r) => a + r.outTok, 0),
    cost: hasCost ? usd(cost) : "set prices", perRun: hasCost && done.length ? usd(cost / done.length) : "set prices", api: api.length,
  };
}

function render() {
  const groups = new Map();
  results.forEach((r) => { const k = r.model + "|" + r.mode; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); });
  const head = ["Model", "Mode", "Runs", "Success", "Valid 1st try", "Retry used", "Median latency", "p95 latency", "Median TTFT", "Tokens in/out", "Total cost", "Cost/run", "API errors"];
  const lines = [head, ...[...groups.entries()].map(([k, rows]) => { const s = summarize(rows), [model, mode] = k.split("|");
    return [model, mode, s.n, s.success, s.first, s.retry, s.medLat, s.p95Lat, s.ttft, `${s.inTok}/${s.outTok}`, s.cost, s.perRun, s.api]; })];
  const t = $("res"); t.replaceChildren();
  lines.forEach((l, i) => { const tr = el("tr"); l.forEach((c) => tr.appendChild(el(i ? "td" : "th", "", String(c)))); t.appendChild(tr); });

  const cfgNames = [...groups.keys()], d = $("det"); d.replaceChildren();
  const hr = el("tr"); ["Fixture", "Stories", ...cfgNames.map((k) => k.replace("|", " · "))].forEach((h) => hr.appendChild(el("th", "", h))); d.appendChild(hr);
  const fx = [...new Set(results.map((r) => r.fixture))];
  fx.forEach((f) => {
    const tr = el("tr"); tr.appendChild(el("td", "", f)); tr.appendChild(el("td", "", String(results.find((r) => r.fixture === f).count)));
    cfgNames.forEach((k) => { const r = results.find((x) => x.fixture === f && x.model + "|" + x.mode === k);
      tr.appendChild(el("td", "", !r ? "" : r.apiError ? "API error" : (r.ok ? (r.validFirstTry ? "✔ " : "↻ ") : "✖ ") + sec(r.totalMs))); });
    d.appendChild(tr);
  });

  const gm = cfg.geminiModel || DEFAULT_G, cm = cfg.claudeModel || DEFAULT_C;
  const mdTable = lines.map((l, i) => "| " + l.join(" | ") + " |" + (i === 0 ? "\n|" + l.map(() => "---").join("|") + "|" : "")).join("\n");
  md = `# Results: HN Pulse v5 structured-output evaluation

Run date: ${new Date().toISOString().slice(0, 10)}

## Setup
- Task: classify and summarize batches of Hacker News stories into schema-validated JSON (categories, tiers, themes, summary, top pick).
- Task set: ${[...new Set(results.map((r) => r.fixture))].length} frozen fixtures (8 real HN batches from one snapshot, up to 6 synthetic hard cases: tiny batch, very long title, non-English, duplicates, special characters, no-signal titles).
- Models: Gemini \`${gm}\`, Claude \`${cm}\`.
- Settings: temperature 0 for Gemini (Claude omits it: newer Claude models deprecate the parameter), max output tokens ${maxTokensFor(cfg)} per call (doubled once if a reply is cut off), streaming on, one retry that includes the validation errors. The model sees ids 1..N, mapped back to HN ids in code.
- Gemini extra generationConfig: \`${cfg.geminiExtra || "none (model default thinking)"}\`
- Claude extra request fields: \`${cfg.claudeExtra || '{"thinking":{"type":"disabled"}} (default)'}\`
- Prices (USD per 1M tokens, as of ${cfg.priceDate || "date not recorded"}): Gemini in ${cfg.gpi || "n/a"} / out ${cfg.gpo || "n/a"}; Claude in ${cfg.cpi || "n/a"} / out ${cfg.cpo || "n/a"}.

## Definitions
- **Success**: final reply parses and passes the schema plus semantic checks (ids exist, no duplicates, none missing, enums and length limits).
- **Valid 1st try**: valid before any retry. **Retry used**: a second call was needed.
- **Latency**: total time across all attempts. **TTFT**: time to first streamed token of the first attempt.
- **Cost**: input and output tokens (including any retry) times the prices above.
- "forced retry" rows deliberately ask for an invalid first reply to test the retry path.

## Table
${mdTable}

## Notes
- Fill in: what failed, which validation errors were most common, and which model you would choose for this extension and why.
`;
  $("md").textContent = md;
  ["dl", "cp"].forEach((id) => ($(id).disabled = !results.length));
}

async function run() {
  cfg = await sget(["geminiKey", "geminiModel", "geminiExtra", "claudeKey", "claudeModel", "claudeExtra", "maxTokens", "gpi", "gpo", "cpi", "cpo", "priceDate"]);
  const cs = configs(); stop = false; results = [];
  if (!cs.length) { $("status").hidden = false; $("status").textContent = "Select at least one configuration."; return; }
  const missing = cs.find((c) => !keyFor(c.provider));
  if (missing) { $("status").hidden = false; $("status").className = "status err"; $("status").textContent = "Missing " + missing.provider + " API key. Open Settings."; return; }
  const fixtures = (await (await fetch("fixtures.json")).json()).slice(0, Math.max(1, +$("nfix").value || 14));
  const total = fixtures.length * cs.length; let done = 0;
  $("run").disabled = true; $("stop").disabled = false; $("status").hidden = false; $("status").className = "status";
  for (const f of fixtures) {
    for (const c of cs) {
      if (stop) break;
      $("status").textContent = `Running ${done + 1}/${total}: ${f.name} on ${c.model} (${c.mode})…`;
      const input = buildInput(f.period, f.stories);
      const base = { fixture: f.name, count: f.stories.length, model: c.model, mode: c.mode, provider: c.provider };
      try {
        const r = await callWithBackoff(() => runStructured({ provider: c.provider, key: keyFor(c.provider), model: c.model, input, forceBad: !!c.forceBad, native: !!c.native, extra: extraFor(c.provider, cfg), maxTokens: maxTokensFor(cfg) }));
        const [pi, po] = priceFor(c.provider);
        results.push({ ...base, ok: r.ok, validFirstTry: r.validFirstTry, usedRetry: r.usedRetry, ttftMs: r.ttftMs, totalMs: r.totalMs, inTok: r.inTok, outTok: r.outTok, cost: costOf(r.inTok, r.outTok, pi, po), errors: r.errors, firstErrors: r.attempts[0].errors });
      } catch (e) { results.push({ ...base, ok: false, apiError: true, error: e.message, validFirstTry: false, usedRetry: false, ttftMs: 0, totalMs: 0, inTok: 0, outTok: 0, cost: null }); }
      done++; render();
      await sleep(+$("delay").value || 0);
    }
  }
  if (results.length) {
    const date = new Date().toISOString();
    await addRun({ id: "run-" + date, date, setup: { geminiModel: cfg.geminiModel || DEFAULT_G, claudeModel: cfg.claudeModel || DEFAULT_C, geminiExtra: cfg.geminiExtra || "", claudeExtra: cfg.claudeExtra || "",
      maxTokens: maxTokensFor(cfg), prices: { gemini: [cfg.gpi, cfg.gpo], claude: [cfg.cpi, cfg.cpo] }, priceDate: cfg.priceDate || "", partial: stop }, rows: results });
  }
  $("status").textContent = stop ? "Stopped. Partial results saved to history." : "Done. Saved to history (open the $ panel on the dashboard).";
  $("run").disabled = false; $("stop").disabled = true;
}

function download(name, text, type) { const a = el("a"); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); }
$("run").onclick = run;
$("stop").onclick = () => { stop = true; };
$("dl").onclick = () => download("RESULTS.md", md, "text/markdown");
$("dj").onclick = async () => download("results-raw.json", JSON.stringify(historyFile(await loadHistory()), null, 2), "application/json");
$("cp").onclick = async () => { await navigator.clipboard.writeText(md); $("cp").textContent = "Copied"; setTimeout(() => ($("cp").textContent = "Copy markdown"), 1500); };
$("cfg").onclick = () => chrome.runtime.openOptionsPage();
loadHistory().then((h) => { if (h.length) $("dj").disabled = false; });
sget(["geminiModel", "claudeModel"]).then((s) => { $("info").textContent = `Models: Gemini ${s.geminiModel || DEFAULT_G}, Claude ${s.claudeModel || DEFAULT_C}. Estimated calls: 14 fixtures x selected configurations.`; });
