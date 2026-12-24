// Tool: hn_search — Hacker News stories via the public Algolia API (no key).
import { ToolError } from "./validate.js";
import { request, cleanText, hostOf } from "./net.js";

const DAY = 86400;

export async function searchHN(args, ctx = {}) {
  const now = Math.floor((ctx.now ? ctx.now() : Date.now()) / 1000);
  const days = args.days_back ?? 30, offset = args.offset_days ?? 0;
  const to = now - offset * DAY, from = to - days * DAY;
  const filters = [`created_at_i>${from}`, `created_at_i<${to}`];
  if (args.min_points) filters.push(`points>=${args.min_points}`);
  const sort = args.sort || "points";
  const endpoint = sort === "date" ? "search_by_date" : "search";
  const q = new URLSearchParams({ query: args.query || "", tags: "story", numericFilters: filters.join(","), hitsPerPage: "100" });
  const res = await request(`https://hn.algolia.com/api/v1/${endpoint}?${q}`, { service: "Hacker News (Algolia)", fetchImpl: ctx.fetchImpl, signal: ctx.signal });
  if (res.status === 429) throw new ToolError("Hacker News search is rate limited (HTTP 429).", "Wait a little and retry once, or narrow the query.");
  if (!res.ok) throw new ToolError(`Hacker News search failed (HTTP ${res.status}).`, "Retry once with a simpler query.");
  let data;
  try { data = await res.json(); } catch { throw new ToolError("Hacker News returned a reply that is not JSON.", "Retry once."); }
  const hits = Array.isArray(data.hits) ? data.hits : [];
  const rows = hits.filter((h) => h && h.objectID && h.title).map((h) => ({
    ref: `HN:${h.objectID}`,
    title: cleanText(h.title, 160),
    points: h.points ?? 0,
    comments: h.num_comments ?? 0,
    date: h.created_at ? String(h.created_at).slice(0, 10) : "",
    domain: h.url ? hostOf(h.url) : "news.ycombinator.com",
    url: h.url || `https://news.ycombinator.com/item?id=${h.objectID}`,
    discussion: `https://news.ycombinator.com/item?id=${h.objectID}`,
  }));
  if (sort === "points") rows.sort((a, b) => b.points - a.points);
  else if (sort === "comments") rows.sort((a, b) => b.comments - a.comments);
  const limit = args.limit ?? 10;
  const out = {
    query: args.query || "", window: `${days} days${offset ? ` ending ${offset} days ago` : ""}`, sort,
    matched_in_page: rows.length, total_matches: data.nbHits ?? rows.length,
    results: rows.slice(0, limit),
    note: (data.nbHits ?? 0) > 100
      ? "total_matches counts every match, but only the 100 most relevant stories were fetched and ranked; use total_matches for volume and results for the ranking."
      : undefined,
  };
  if (args.min_points && rows.length < limit && rows.length) out.note = `${out.note ? out.note + " " : ""}Only ${rows.length} stories reached min_points ${args.min_points}, fewer than the ${limit} requested. Lower or drop min_points to get more.`;
  if (!rows.length) out.note = `No stories matched. Try fewer or broader keywords, a larger days_back (up to 4000), or a lower min_points.`;
  return out;
}

export const hnTool = {
  name: "hn_search",
  description: "Search Hacker News stories (Algolia). Returns title, points, comments, date, domain, url and a ref like HN:12345678. Also returns total_matches, the count of ALL matching stories in the window, which is the right number for 'how many / what share' questions. Use offset_days to look at an earlier window for trends.",
  parameters: {
    type: "object",
    properties: {
      query: { type: "string", allowEmpty: true, description: "Keywords, e.g. 'rust' or 'LLM agents'. Pass an empty string to match ALL stories (useful as the denominator for a share).", maxLength: 120 },
      days_back: { type: "integer", description: "Window length in days (1-4000). Default 30.", minimum: 1, maximum: 4000 },
      offset_days: { type: "integer", description: "Shift the window into the past by this many days (0-4000). Default 0. Use 30 with days_back 30 for the previous month.", minimum: 0, maximum: 4000 },
      min_points: { type: "integer", description: "Only stories with at least this many points.", minimum: 0, maximum: 5000 },
      sort: { type: "string", description: "points (default), comments or date.", enum: ["points", "comments", "date"] },
      limit: { type: "integer", description: "How many results to return (1-25). Default 10.", minimum: 1, maximum: 25 },
    },
    required: ["query"],
  },
  run: searchHN,
};
