// Dated history of Eval runs, shared by the Eval page and the $ panel.
const KEY = "evalHistory", MAX_RUNS = 50;
const get = (k) => new Promise((r) => chrome.storage.local.get(k, r));
const set = (o) => new Promise((r) => chrome.storage.local.set(o, r));

export const loadHistory = async () => { const s = await get(KEY); return Array.isArray(s[KEY]) ? s[KEY] : []; };
export const saveHistory = (h) => set({ [KEY]: h.slice(-MAX_RUNS) });
export function mergeRuns(a, b) {
  const m = new Map(); [...a, ...b].forEach((r) => m.set(r.id, r));
  return [...m.values()].sort((x, y) => String(x.date).localeCompare(String(y.date)));
}
export async function addRun(run) { await saveHistory(mergeRuns(await loadHistory(), [run])); }
export const historyFile = (runs) => ({ format: "hn-pulse-eval-history", version: 1, exported: new Date().toISOString(), runs });

// Accepts the history format, a single run, or a legacy plain array of result rows.
export function normalizeImport(o) {
  const stamp = new Date().toISOString();
  let runs = [];
  if (Array.isArray(o)) runs = [{ id: "imported-" + stamp, date: stamp, setup: { note: "Imported legacy rows; original date unknown" }, rows: o }];
  else if (o && Array.isArray(o.runs)) runs = o.runs;
  else if (o && Array.isArray(o.rows)) runs = [o];
  runs = runs.filter((r) => r && Array.isArray(r.rows)).map((r, i) => ({ ...r, id: r.id || "imported-" + stamp + "-" + i, date: r.date || stamp }));
  if (!runs.length) throw new Error("No runs found in this JSON file.");
  return runs;
}

export const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
export const p95 = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return s[Math.max(0, Math.ceil(0.95 * s.length) - 1)]; };
const providerOf = (r) => r.provider || (/^claude/i.test(r.model) ? "claude" : "gemini");
export const cfgKey = (r) => `${providerOf(r)}|${r.model}|${r.mode}`;

// Numeric summary of one configuration's rows (percentages 0-100, seconds, dollars).
export function summarize(rows) {
  const n = rows.length, done = rows.filter((r) => !r.apiError), pc = (c) => (n ? (c / n) * 100 : 0);
  const sec = (v) => (v == null ? null : v / 1000);
  const costs = done.map((r) => r.cost).filter((c) => c != null), total = costs.reduce((a, b) => a + b, 0);
  return {
    n, success: pc(rows.filter((r) => r.ok).length), first: pc(done.filter((r) => r.validFirstTry).length), retry: pc(done.filter((r) => r.usedRetry).length),
    medLat: sec(median(done.map((r) => r.totalMs))), p95Lat: sec(p95(done.map((r) => r.totalMs))), ttft: sec(median(done.map((r) => r.ttftMs))),
    inTok: done.reduce((a, r) => a + r.inTok, 0), outTok: done.reduce((a, r) => a + r.outTok, 0),
    tokPerRun: done.length ? done.reduce((a, r) => a + r.inTok + r.outTok, 0) / done.length : 0,
    cost: costs.length ? total : null, perRun: costs.length && done.length ? total / done.length : null, api: n - done.length,
  };
}
export function groupRows(rows) {
  const g = new Map();
  rows.forEach((r) => { const k = cfgKey(r); if (!g.has(k)) g.set(k, { key: k, provider: providerOf(r), model: r.model, mode: r.mode, rows: [] }); g.get(k).rows.push(r); });
  return [...g.values()].map((x) => ({ ...x, s: summarize(x.rows) }));
}
