// Tool: watch_create — background HN watcher driven by chrome.alarms. Alerts text is composed from data only.
import { ToolError } from "./validate.js";
import { searchHN } from "./hn.js";
import { notifyRun } from "./notify.js";

export const MAX_WATCHES = 5;
const KEY = "watches";

export const loadWatches = async (st) => (await st.get(KEY)) || [];
const save = (st, list) => st.set(KEY, list);

export async function createWatch(args, ctx) {
  const st = ctx.storage;
  if (!st) throw new ToolError("Storage is not available here.", "Tell the user watches need the extension context.");
  const list = await loadWatches(st);
  if (list.length >= MAX_WATCHES) throw new ToolError(`Watch limit reached (${MAX_WATCHES}).`, "Ask the user to delete one in the Watches panel first.");
  const id = `w${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
  const w = { id, query: args.query, min_points: args.min_points ?? 100, interval_minutes: args.interval_minutes ?? 60, channel: args.channel || "telegram", seen: [], created: new Date().toISOString(), last_checked: null };
  // Baseline: stories already over the bar are marked seen so only NEW crossings alert.
  const base = await searchHN({ query: w.query, days_back: 2, min_points: w.min_points, sort: "date", limit: 25 }, ctx);
  w.seen = base.results.map((r) => r.ref);
  list.push(w);
  await save(st, list);
  if (ctx.alarms?.create) await ctx.alarms.create(`hnwatch:${id}`, { periodInMinutes: w.interval_minutes });
  return { ref: `WATCH:${id}`, id, query: w.query, min_points: w.min_points, every_minutes: w.interval_minutes, channel: w.channel, already_over_threshold: w.seen.length, note: "Baseline stored; you will be alerted only for stories that cross the threshold from now on." };
}

export async function runWatch(id, ctx) {
  const st = ctx.storage;
  const list = await loadWatches(st);
  const w = list.find((x) => x.id === id);
  if (!w) return { checked: false, reason: "watch not found" };
  const r = await searchHN({ query: w.query, days_back: 2, min_points: w.min_points, sort: "date", limit: 25 }, ctx);
  const fresh = r.results.filter((x) => !w.seen.includes(x.ref));
  w.last_checked = new Date().toISOString();
  w.seen = [...new Set([...w.seen, ...fresh.map((x) => x.ref)])].slice(-300);
  await save(st, list);
  if (!fresh.length) return { checked: true, new: 0 };
  const lines = fresh.slice(0, 3).map((x) => `${x.title} (${x.points} pts) ${x.discussion}`);
  const text = `HN watch "${w.query}": ${fresh.length} new over ${w.min_points} pts\n${lines.join("\n")}`;
  let sent = false, error = "";
  try { await notifyRun({ message: text, channel: w.channel }, ctx); sent = true; } catch (e) { error = e.message; }
  return { checked: true, new: fresh.length, sent, error };
}

export async function deleteWatch(id, ctx) {
  const list = (await loadWatches(ctx.storage)).filter((w) => w.id !== id);
  await save(ctx.storage, list);
  if (ctx.alarms?.clear) await ctx.alarms.clear(`hnwatch:${id}`);
}

export const watchTool = {
  name: "watch_create",
  description: "Create a background watch: every N minutes the extension re-checks Hacker News for new stories matching a query that have reached a points threshold, and sends an alert through the chosen channel. Needs user approval. Use it only when the user asks to be alerted or to monitor something continuously.",
  parameters: {
    type: "object",
    properties: {
      query: { type: "string", description: "Keywords to monitor, e.g. 'qwen'.", maxLength: 80 },
      min_points: { type: "integer", description: "Alert when a new story has at least this many points. Default 100.", minimum: 1, maximum: 5000 },
      interval_minutes: { type: "integer", description: "How often to check, 15-1440 minutes. Default 60.", minimum: 15, maximum: 1440 },
      channel: { type: "string", description: "telegram (default) or browser.", enum: ["telegram", "browser"] },
    },
    required: ["query"],
  },
  confirm: true,
  run: createWatch,
};
