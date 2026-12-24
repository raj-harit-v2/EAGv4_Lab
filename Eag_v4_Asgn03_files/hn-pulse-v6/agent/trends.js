// Tool: hn_trends — exact weekly / monthly / yearly comparisons computed in code from HN match counts.
import { ToolError } from "./validate.js";
import { searchHN } from "./hn.js";

const PERIODS = { week: 7, month: 30, year: 365 };
const r1 = (x) => Math.round(x * 10) / 10, r2 = (x) => Math.round(x * 100) / 100;
const pctChange = (cur, prev) => (prev > 0 ? r1(((cur - prev) / prev) * 100) : null);

export async function hnTrends(args, ctx = {}) {
  const query = args.query || "";
  // days = any custom window (compared with the same number of days before it); otherwise week / month / year.
  const wins = args.days ? [[`${args.days}d`, args.days]] : (args.window && args.window !== "all" ? [args.window] : Object.keys(PERIODS)).map((n) => [n, PERIODS[n]]);
  const withShare = query.trim() !== "";
  const one = (q, days, offset, limit) => searchHN({ query: q, days_back: days, offset_days: offset, sort: "points", limit }, ctx);
  const rows = await Promise.all(wins.map(async ([name, d]) => {
    const [cur, prev, allCur, allPrev] = await Promise.all([
      one(query, d, 0, 1), one(query, d, d, 1),
      withShare ? one("", d, 0, 1) : null, withShare ? one("", d, d, 1) : null,
    ]);
    const count = cur.total_matches, pc = prev.total_matches;
    const row = { ref: `TREND:${name}`, period: name, days: d, count, previous_count: pc, change_pct: pctChange(count, pc) };
    if (withShare) {
      const a = allCur.total_matches, ap = allPrev.total_matches;
      row.all_stories = a; row.previous_all_stories = ap;
      row.share_pct = a ? r2((count / a) * 100) : null;
      row.previous_share_pct = ap ? r2((pc / ap) * 100) : null;
      row.share_change_pp = row.share_pct != null && row.previous_share_pct != null ? r2(row.share_pct - row.previous_share_pct) : null;
    }
    const top = cur.results[0];
    if (top) row.top_story = { ref: top.ref, title: top.title, points: top.points, comments: top.comments };
    return row;
  }));
  if (rows.every((r) => r.count === 0 && r.previous_count === 0)) throw new ToolError(`No stories matched "${query}" in any window.`, "Try a broader keyword, or an empty query for overall activity.");
  return {
    query, periods: rows,
    method: "count = stories matching the query in the last N days; previous_count = the N days before that; share = count / all stories in the same window. All percentages are computed in code and exact: do not recompute them.",
    caveat: "Keyword matches can include loosely related stories, so treat small changes as noise.",
  };
}

export const trendsTool = {
  name: "hn_trends",
  description: "Weekly, monthly and yearly trend statistics for a topic on Hacker News: story count in the last 7 / 30 / 365 days versus the previous period, percent change, the topic's share of all stories (percentage-point change) and the top story of each window. Use it for questions about change over time, and for the trend footer of a digest. One call does all the arithmetic exactly.",
  parameters: {
    type: "object",
    properties: {
      query: { type: "string", allowEmpty: true, description: "Topic keywords, e.g. 'AI' or 'rust'. Empty string means overall HN activity (no share).", maxLength: 120 },
      window: { type: "string", description: "week, month, year or all (default all). Ignored when days is given.", enum: ["week", "month", "year", "all"] },
      days: { type: "integer", description: "Any custom window length in days (1-1000), compared with the same number of days before it. Use it to match the window of a digest, e.g. 14 for 'the last 14 days'. Ref is TREND:<days>d.", minimum: 1, maximum: 1000 },
    },
    required: ["query"],
  },
  run: hnTrends,
};
