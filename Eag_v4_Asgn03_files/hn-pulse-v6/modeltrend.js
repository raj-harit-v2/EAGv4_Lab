// Model watch data: for each model family, heat per time bucket straight from HN search (no AI needed),
// so the trend sparkline always follows the period chosen in the drop-down (7 days, 10 slices of a month, ...).
export const FAMS = [
  ["Qwen", "qwen", /qwen|qwq/i], ["Kimi", "kimi", /kimi|moonshot/i], ["DeepSeek", "deepseek", /deepseek/i], ["Llama", "llama", /llama/i],
  ["Gemini", "gemini", /gemini|gemma/i], ["Claude", "claude", /claude/i], ["GPT", "gpt", /gpt|openai/i], ["Mistral", "mistral", /mistral|mixtral/i],
  ["Grok", "grok", /grok/i], ["GLM", "glm", /\bglm\b|zhipu/i], ["MiniMax", "minimax", /minimax/i],
];
// Buckets per period: n points on the sparkline over `days` days.
export const MODEL_BUCKETS = { w1: { n: 7, days: 7 }, m1: { n: 10, days: 30 }, m3: { n: 12, days: 90 }, m6: { n: 12, days: 180 }, m12: { n: 12, days: 365 } };

const label = (sec, daily) => { const d = new Date(sec * 1000); return daily ? d.toLocaleDateString("en-US", { weekday: "short" }) + " " + d.getDate() : d.toLocaleDateString("en-US", { month: "short", day: "numeric" }); };

async function pool(items, k, fn) {
  const out = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(k, items.length) }, async () => { while (i < items.length) { const j = i++; out[j] = await fn(items[j]); } }));
  return out;
}

export async function fetchModelSeries({ days, n, minPoints = 20, now = Math.floor(Date.now() / 1000), fetchFn = (...a) => fetch(...a), fams = FAMS, concurrency = 6 }) {
  const span = days * 86400, len = span / n, t0 = now - span;
  const edges = Array.from({ length: n }, (_, i) => [Math.floor(t0 + i * len), Math.floor(t0 + (i + 1) * len)]);
  const labels = edges.map(([a]) => label(a, days <= 7));
  const jobs = fams.flatMap(([name, kw], f) => edges.map(([a, b], i) => ({ f, i, kw, a, b })));
  let failed = 0;
  const res = await pool(jobs, concurrency, async (j) => {
    const u = "https://hn.algolia.com/api/v1/search?tags=story&hitsPerPage=100&query=" + encodeURIComponent(j.kw) +
      "&attributesToRetrieve=objectID,title,url,points,num_comments&numericFilters=" + encodeURIComponent(`created_at_i>=${j.a},created_at_i<${j.b},points>=${minPoints}`);
    try {
      const r = await fetchFn(u); if (!r.ok) throw new Error("HTTP " + r.status);
      const d = await r.json(), hits = d.hits || [];
      return { count: d.nbHits ?? hits.length, heat: hits.reduce((s, h) => s + (h.points || 0) + 0.5 * (h.num_comments || 0), 0), top: hits.slice().sort((x, y) => (y.points || 0) - (x.points || 0))[0] };
    } catch { failed++; return null; }
  });
  if (failed > jobs.length / 2) throw new Error(`Hacker News did not answer (${failed} of ${jobs.length} requests failed). Try Refresh in a minute.`);
  const out = fams.map(([name]) => ({ name, series: new Array(n).fill(0), counts: new Array(n).fill(0), heat: 0, stories: 0, top: null }));
  jobs.forEach((j, k) => {
    const r = res[k]; if (!r) return; const o = out[j.f];
    o.series[j.i] = Math.round(r.heat); o.counts[j.i] = r.count; o.heat += r.heat; o.stories += r.count;
    if (r.top && (!o.top || (r.top.points || 0) > o.top.points)) o.top = { id: +r.top.objectID, title: r.top.title || "(untitled)", url: r.top.url || "https://news.ycombinator.com/item?id=" + r.top.objectID, points: r.top.points || 0, comments: r.top.num_comments || 0 };
  });
  out.forEach((o) => { o.heat = Math.round(o.heat); });
  return { labels, minPoints, failed, fams: out };
}
