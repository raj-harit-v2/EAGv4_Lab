// Automatic weekly Telegram digest. Built from data only (no LLM, no cost); the slider on the Agent page is the user's consent.
import { searchHN } from "./hn.js";
import { sendTelegram } from "./notify.js";

export const DIGEST_KEY = "weeklyDigest";
export const DIGEST_ALARM = "hn-weekly-digest";
export const DEFAULT_DIGEST = { enabled: false, day: 1, hour: 9, topic: "AI" }; // Monday 09:00 local time
export const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

// Next occurrence of (day, hour:00) strictly after `now` (local time).
export function nextRun(now, day, hour) {
  const d = new Date(now); d.setHours(hour, 0, 0, 0);
  d.setDate(d.getDate() + ((day - d.getDay() + 7) % 7));
  if (d.getTime() <= now.getTime()) d.setDate(d.getDate() + 7);
  return d;
}
// Most recent occurrence at or before `now`.
export function prevRun(now, day, hour) {
  const n = nextRun(now, day, hour); n.setDate(n.getDate() - 7);
  return n;
}

const fmtN = (n) => Number(n).toLocaleString("en-US");
const sign = (x) => (x > 0 ? "+" : "");
const dayLabel = (d) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });

export async function buildDigest(topic, ctx = {}) {
  const now = new Date(ctx.now ? ctx.now() : Date.now());
  const t = String(topic || "").trim();
  const one = (q, offset, limit) => searchHN({ query: q, days_back: 7, offset_days: offset, sort: "points", limit }, ctx);
  const [all, allPrev, tc, tp] = await Promise.all([one("", 0, 5), one("", 7, 1), t ? one(t, 0, 1) : null, t ? one(t, 7, 1) : null]);
  const start = new Date(now.getTime() - 7 * 86400000);
  const lines = [`**HN weekly digest · ${dayLabel(start)} to ${dayLabel(now)}**`, "", "**Top 5 stories**"];
  all.results.forEach((r) => lines.push(`- ${r.title} (${fmtN(r.points)} pts, ${fmtN(r.comments)} comments) ${r.discussion}`));
  lines.push("", "**Trend vs previous week**");
  const chg = allPrev.total_matches ? Math.round(((all.total_matches - allPrev.total_matches) / allPrev.total_matches) * 1000) / 10 : null;
  lines.push(`- Stories: ${fmtN(all.total_matches)}${chg == null ? "" : ` (${sign(chg)}${chg}%)`}`);
  let share = null;
  if (t && all.total_matches && allPrev.total_matches) {
    const s = Math.round((tc.total_matches / all.total_matches) * 1000) / 10, sp = Math.round((tp.total_matches / allPrev.total_matches) * 1000) / 10, pp = Math.round((s - sp) * 10) / 10;
    share = { topic: t, share_pct: s, previous_share_pct: sp, change_pp: pp };
    lines.push(`- "${t}" share: ${s}% (${sign(pp)}${pp} pp), ${fmtN(tc.total_matches)} stories`);
  }
  return { text: lines.join("\n"), stats: { stories: all.total_matches, previous: allPrev.total_matches, change_pct: chg, share } };
}

// Build and send. Records the outcome in storage so the page can show "last sent" or the last error.
export async function sendDigest(ctx) {
  const st = ctx.storage, cfg = { ...DEFAULT_DIGEST, ...((await st.get(DIGEST_KEY)) || {}) };
  try {
    const { text, stats } = await buildDigest(cfg.topic, ctx);
    await sendTelegram(text, ctx);
    await st.set(DIGEST_KEY, { ...cfg, lastSent: new Date(ctx.now ? ctx.now() : Date.now()).toISOString(), lastError: "" });
    return { sent: true, stats };
  } catch (e) {
    await st.set(DIGEST_KEY, { ...cfg, lastError: String(e.message).slice(0, 200) });
    return { sent: false, error: e.message };
  }
}

// (Re)create or clear the alarm from saved settings. One-shot alarms re-armed after each run avoid DST drift.
export async function scheduleDigest(ctx) {
  const cfg = { ...DEFAULT_DIGEST, ...((await ctx.storage.get(DIGEST_KEY)) || {}) };
  await ctx.alarms.clear(DIGEST_ALARM);
  if (!cfg.enabled) return null;
  const when = nextRun(new Date(ctx.now ? ctx.now() : Date.now()), cfg.day, cfg.hour);
  await ctx.alarms.create(DIGEST_ALARM, { when: when.getTime() });
  return when;
}

// Browser was closed at the scheduled time: send once on the next start.
export async function catchUpDigest(ctx) {
  const cfg = { ...DEFAULT_DIGEST, ...((await ctx.storage.get(DIGEST_KEY)) || {}) };
  if (!cfg.enabled) return { skipped: "disabled" };
  const now = new Date(ctx.now ? ctx.now() : Date.now()), due = prevRun(now, cfg.day, cfg.hour).getTime();
  const last = Date.parse(cfg.lastSent || cfg.enabledAt || 0) || 0;
  if (last >= due) return { skipped: "up to date" };
  return sendDigest(ctx);
}
