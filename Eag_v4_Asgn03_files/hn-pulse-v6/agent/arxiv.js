// Tool: arxiv_search — arXiv Atom API. Requests are serialised and spaced >= 3 s apart (arXiv terms of use).
import { ToolError } from "./validate.js";
import { request, sleepMs, cleanText } from "./net.js";

let chain = Promise.resolve();
let lastAt = 0;
export const _resetArxivQueue = () => { chain = Promise.resolve(); lastAt = 0; };

function throttled(fn, ctx) {
  const gap = ctx.gapMs ?? 3000, clock = ctx.nowMs || Date.now, sleep = ctx.sleep || sleepMs;
  const run = chain.then(async () => {
    const wait = lastAt + gap - clock();
    if (wait > 0) await sleep(wait);
    try { return await fn(); } finally { lastAt = clock(); }
  });
  chain = run.catch(() => {});
  return run;
}

const unescapeXml = (s) => String(s).replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&amp;/g, "&");
const tag = (xml, name) => { const m = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`).exec(xml); return m ? unescapeXml(m[1]).replace(/\s+/g, " ").trim() : ""; };

export function parseAtom(xml) {
  const entries = [...String(xml).matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map((m) => m[1]);
  const total = Number((/<opensearch:totalResults[^>]*>(\d+)</.exec(xml) || [])[1] ?? entries.length);
  const out = [];
  for (const e of entries) {
    const idUrl = tag(e, "id"), title = tag(e, "title");
    if (/api\/errors/.test(idUrl) || title === "Error") throw new ToolError(`arXiv rejected the query: ${tag(e, "summary").slice(0, 160) || "unknown error"}.`, "Simplify the query (plain keywords) and retry once.");
    const id = (/arxiv\.org\/abs\/(.+?)(?:v\d+)?$/.exec(idUrl) || [])[1];
    if (!id) continue;
    out.push({
      ref: `ARXIV:${id}`, title: cleanText(title, 200),
      authors: [...e.matchAll(/<author>[\s\S]*?<name>([\s\S]*?)<\/name>/g)].map((m) => cleanText(unescapeXml(m[1]), 60)).slice(0, 4),
      published: tag(e, "published").slice(0, 10),
      category: (/<arxiv:primary_category[^>]*term="([^"]+)"/.exec(e) || [])[1] || "",
      summary: cleanText(tag(e, "summary"), 400),
      url: `https://arxiv.org/abs/${id}`,
    });
  }
  return { total, entries: out };
}

export async function searchArxiv(args, ctx = {}) {
  const words = String(args.query).split(/\s+/).map((w) => w.replace(/["():]/g, "")).filter(Boolean).slice(0, 8);
  if (!words.length) throw new ToolError("The query has no searchable words.", "Pass a few plain keywords such as 'mixture of experts'.");
  let sq = words.map((w) => `all:${w}`).join(" AND ");
  if (args.category) sq = `cat:${args.category} AND ${sq}`;
  const q = new URLSearchParams({ search_query: sq, start: "0", max_results: String(args.max_results ?? 5), sortBy: args.sort === "relevance" ? "relevance" : "submittedDate", sortOrder: "descending" });
  const url = `https://export.arxiv.org/api/query?${q}`;
  const res = await throttled(() => request(url, { service: "arXiv", fetchImpl: ctx.fetchImpl, signal: ctx.signal, timeoutMs: 20000 }), ctx);
  if (res.status === 429) throw new ToolError("arXiv is rate limiting requests (HTTP 429).", "Do not retry immediately; continue with other sources and tell the user arXiv was unavailable.");
  if (res.status >= 500) throw new ToolError(`arXiv is temporarily unavailable (HTTP ${res.status}).`, "Retry once later or continue without arXiv.");
  if (!res.ok) throw new ToolError(`arXiv returned HTTP ${res.status}.`, "Simplify the query and retry once.");
  const { total, entries } = parseAtom(await res.text());
  const out = { query: args.query, sort: args.sort || "date", total_matches: total, results: entries };
  if (!entries.length) out.note = "No papers matched. Use fewer or more general keywords, drop the category, or switch sort to relevance.";
  return out;
}

export const arxivTool = {
  name: "arxiv_search",
  description: "Search arXiv research papers. Returns title, authors, date, category, a short abstract and a ref like ARXIV:2401.01234. Use it to check whether a claim about a model or technique is backed by a paper. Slow by design (arXiv allows one request every 3 seconds), so call it sparingly.",
  parameters: {
    type: "object",
    properties: {
      query: { type: "string", description: "Plain keywords, e.g. 'speculative decoding'. No boolean syntax.", maxLength: 120 },
      max_results: { type: "integer", description: "Number of papers (1-10). Default 5.", minimum: 1, maximum: 10 },
      sort: { type: "string", description: "date (newest first, default) or relevance.", enum: ["date", "relevance"] },
      category: { type: "string", description: "Optional arXiv category such as cs.CL, cs.LG, cs.AI.", maxLength: 20 },
    },
    required: ["query"],
  },
  run: searchArxiv,
};
