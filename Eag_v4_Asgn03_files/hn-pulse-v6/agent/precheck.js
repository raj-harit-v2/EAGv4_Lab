// Checks that run BEFORE the user is asked to approve an outside action, so a wrong draft never reaches them.
// Example: the task asks for the top 5 stories but the drafted message lists only 1.

// How many list items the task asks for ("top 5", "the 5 highest-scoring", "best 10"). 0 = not a list request.
export function wantedCount(task) {
  const t = String(task ?? "");
  const m = /\b(?:top|best|highest(?:[- ]scoring)?|most (?:popular|upvoted|discussed)|first)\s+(\d{1,2})\b/i.exec(t) || /\b(\d{1,2})\s+(?:highest|top|best|most|hottest|biggest)\b/i.exec(t);
  const n = m ? Number(m[1]) : 0;
  return n >= 2 && n <= 25 ? n : 0;
}

// How many distinct stories a drafted message lists: unique HN ids (as [HN:id] or item links), else bullet lines (only when no ids are present).
export function listedItems(message) {
  const s = String(message ?? "");
  const ids = new Set([...s.matchAll(/\[HN:(\d+)\]/g)].map((m) => m[1]).concat([...s.matchAll(/news\.ycombinator\.com\/item\?id=(\d+)/g)].map((m) => m[1])));
  const bullets = (s.match(/^\s*(?:[-•*]|\d+[.)])\s+\S/gm) || []).length;
  return ids.size || bullets;
}

// Returns an error {error, hint} to hand back to the model, or null if the call may go to the user for approval.
export function precheck(name, args, task) {
  if (name !== "notify") return null;
  const want = wantedCount(task), got = listedItems(args?.message);
  if (want && got < want) return {
    error: `The task asked for ${want} stories but this message lists ${got}. It was NOT sent and the user was not asked.`,
    hint: `Rewrite the message with all ${want} stories, one bullet each: "- Title (points pts, N comments): [HN:id]". If you have fewer results, call hn_search again with sort "points", limit ${want} and NO min_points, then call notify again.`,
  };
  // A digest ends with the trend footer (percentages from hn_trends).
  if (/\bdigest\b/i.test(String(task ?? "")) && !/\d\s?%/.test(String(args?.message ?? ""))) return {
    error: "A digest must end with the trend footer, but this message has no percentages. It was NOT sent and the user was not asked.",
    hint: 'Call hn_trends twice with the same number of days as the stories (days: N): once with query "" for overall story volume and once with query "AI" for the AI share. Then add a last line such as "Trend vs previous N days: stories 4,210 (+6.2%), AI share 17.4% (+1.1 pp) [TREND:7d]" and call notify again.',
  };
  return null;
}
