// Agent page: runs the loop and renders the reasoning chain (every LLM call, tool call, tool result, approval and the checked answer).
import { runAgent } from "./agent/loop.js";
import { createAdapter } from "./agent/providers.js";
import { enabledTools } from "./agent/tools.js";
import { expandRefs } from "./agent/notify.js";
import { loadWatches, deleteWatch, runWatch } from "./agent/watch.js";
import { DIGEST_KEY, DEFAULT_DIGEST, DAY_NAMES, nextRun, sendDigest } from "./agent/digest.js";
import { chromeStorage, chromeAlarms, loadSettings, secretsOf, costOf } from "./agent/store.js";

const $ = (id) => document.getElementById(id);
const el = (t, c, x) => { const n = document.createElement(t); if (c) n.className = c; if (x != null) n.textContent = x; return n; };
const deps = globalThis.__HN_AGENT_DEPS || {};
const store = chromeStorage();
const RUNS_KEY = "agentRuns", MAX_RUNS = 15, MAX_BYTES = 6_000_000;

export const PRESETS = [
  ["Fibonacci math", "Compute the sum of e^x over the first 6 Fibonacci numbers (1, 1, 2, 3, 5, 8), then say what percent of that sum comes from the largest term."],
  ["AI share on HN", "What share of Hacker News stories in the last 30 days mention AI, compared with the previous 30 days? Use total match counts, give the change in percentage points, and name the top AI story."],
  ["Week/month/year trend", "How has Hacker News activity about AI changed over the last week, month and year compared with the previous period? Include the AI share of all stories and the top story of each window."],
  ["Top 5 to Telegram", "Find the 5 highest-scoring Hacker News stories of the last 7 days and send me a short digest on Telegram, ending with the trend versus the previous 7 days (story volume change and AI share)."],
  ["Open-model research", "Compare Qwen and Kimi: Hugging Face download and like counts, one recent arXiv paper about each, and what Hacker News discussed about them in the last 90 days."],
  ["Watch Qwen", "Alert me on Telegram when a new Hacker News story about Qwen reaches 200 points. Check every hour."],
  ["Error recovery", "Find the highest-scoring Hacker News story about Rust in the last 12 years."],
];

const REF = /(\*\*[^*\n]+\*\*|\[(?:HN|TREND|ARXIV|HF|CALC|WATCH):[^\]\s]+\])/g;
function refLink(kind, id) {
  if (kind === "HN" && /^\d+$/.test(id)) return `https://news.ycombinator.com/item?id=${id}`;
  if (kind === "ARXIV" && /^[\w.\/-]+$/.test(id)) return `https://arxiv.org/abs/${id}`;
  if (kind === "HF" && /^[\w.-]+\/[\w.-]+$/.test(id)) return `https://huggingface.co/${id}`;
  return null;
}
// Text becomes DOM nodes only (never innerHTML): refs turn into links, **bold** into <strong>.
export function renderRich(text, unknown = []) {
  const frag = document.createDocumentFragment();
  for (const part of String(text).split(REF)) {
    if (!part) continue;
    const m = /^\[(HN|TREND|ARXIV|HF|CALC|WATCH):([^\]\s]+)\]$/.exec(part);
    if (m) {
      const url = refLink(m[1], m[2]), key = `${m[1]}:${m[2]}`;
      const n = url ? el("a", "ref", key) : el("span", "ref", key);
      if (url) { n.href = url; n.target = "_blank"; n.rel = "noopener"; }
      if (unknown.includes(key)) { n.style.borderColor = "#dc2626"; n.title = "Not found in any tool result"; }
      frag.appendChild(n);
    } else if (/^\*\*[^*\n]+\*\*$/.test(part)) frag.appendChild(el("strong", "", part.slice(2, -2)));
    else frag.appendChild(document.createTextNode(part));
  }
  return frag;
}

// Human-readable breakdown lines for calculations: the calc tool's evaluation steps, and the arithmetic behind hn_trends.
export function breakdownOf(name, r) {
  if (name === "calc" && Array.isArray(r?.steps)) return { title: r.expression, lines: r.steps, result: r.formatted };
  if (name === "hn_trends" && Array.isArray(r?.periods)) {
    const n = (v) => Number(v).toLocaleString("en-US");
    const lines = r.periods.flatMap((x) => {
      const out = [`${x.period}: ${n(x.count)} stories now vs ${n(x.previous_count)} in the previous period` + (x.change_pct == null ? " (no previous stories, so no % change)" : ` → change = (${n(x.count)} − ${n(x.previous_count)}) / ${n(x.previous_count)} = ${x.change_pct > 0 ? "+" : ""}${x.change_pct}%`)];
      if (x.share_pct != null) out.push(`   share = ${n(x.count)} / ${n(x.all_stories)} all stories = ${x.share_pct}%` + (x.previous_share_pct != null ? `; previous ${x.previous_share_pct}% → ${x.share_change_pp > 0 ? "+" : ""}${x.share_change_pp} pp` : ""));
      return out;
    });
    return { title: `trend for “${r.query || "all stories"}”`, lines, result: "" };
  }
  return null;
}

// ---- readable "Full result": clickable links and tidy lists instead of raw JSON (built from text nodes only) ----
const safeUrl = (u) => { try { const x = new URL(String(u)); return x.protocol === "http:" || x.protocol === "https:" ? x.href : null; } catch { return null; } };
function ext(url, text, cls) {
  const u = safeUrl(url); if (!u) return el("span", cls || "", text);
  const a = el("a", cls || "", text); a.href = u; a.target = "_blank"; a.rel = "noopener noreferrer"; return a;
}
const hnLink = (id, text) => ext("https://news.ycombinator.com/item?id=" + id, text || "HN discussion ↗");
const num = (v) => (v == null ? "n/a" : Number(v).toLocaleString("en-US"));
const meta = (...parts) => el("div", "meta", parts.filter((p) => p !== "" && p != null).join(" · "));
function list(items, build) { const ol = el("ol", "rl"); items.forEach((x) => { const li = el("li"); build(li, x); ol.appendChild(li); }); return ol; }
function kv(obj) {
  const t = el("table", "kv");
  Object.entries(obj).forEach(([k, v]) => {
    const tr = el("tr"), td = el("td");
    if (typeof v === "string" && /^https?:\/\//.test(v)) td.appendChild(ext(v, v)); else td.textContent = v !== null && typeof v === "object" ? JSON.stringify(v) : String(v);
    tr.append(el("th", "", k), td); t.appendChild(tr);
  });
  return t;
}
export function resultView(name, r) {
  const box = el("div", "rv");
  if (!r || typeof r !== "object") { box.textContent = String(r ?? ""); return box; }
  if (name === "hn_search" && Array.isArray(r.results)) {
    box.appendChild(meta(r.query ? `“${r.query}”` : "all stories", r.window, `sorted by ${r.sort}`, `${num(r.total_matches)} matching stories`));
    box.appendChild(list(r.results, (li, s) => { li.appendChild(ext(s.url, s.title, "t")); li.append(" ", hnLink(String(s.ref || "").replace("HN:", "") || String(s.discussion || "").split("=")[1])); li.appendChild(meta(`${num(s.points)} points`, `${num(s.comments)} comments`, s.date, s.domain)); }));
    if (r.note) box.appendChild(el("div", "meta", r.note));
  } else if (name === "arxiv_search" && Array.isArray(r.results)) {
    box.appendChild(meta(`“${r.query}”`, `${num(r.total_matches)} matching papers`, `sorted by ${r.sort}`));
    box.appendChild(list(r.results, (li, p) => { li.appendChild(ext(p.url, p.title, "t")); li.appendChild(meta((p.authors || []).join(", "), p.published, p.category)); if (p.summary) li.appendChild(el("div", "sum", p.summary)); }));
  } else if (name === "hf_model_stats" && Array.isArray(r.results)) {
    box.appendChild(meta(`search “${r.search}”`, `sorted by ${r.sort}`));
    box.appendChild(list(r.results, (li, m) => { li.appendChild(ext(m.url, m.model, "t")); li.appendChild(meta(`${num(m.downloads_30d)} downloads (30 days)`, `${num(m.likes)} likes`, m.task, m.created ? "created " + m.created : "")); }));
  } else if (name === "hn_trends" && Array.isArray(r.periods)) {
    const t = el("table", "kv"), hd = el("tr");
    ["Period", "Stories", "Previous", "Change", "Share", "Share change", "Top story"].forEach((h) => hd.appendChild(el("th", "", h))); t.appendChild(hd);
    r.periods.forEach((x) => { const tr = el("tr"), top = el("td"); if (x.top_story) top.appendChild(hnLink(String(x.top_story.ref || "").replace("HN:", ""), `${x.top_story.title} (${num(x.top_story.points)} pts)`));
      tr.append(el("td", "", x.period + (x.days ? ` (${x.days}d)` : "")), el("td", "", num(x.count)), el("td", "", num(x.previous_count)), el("td", "", x.change_pct == null ? "n/a" : (x.change_pct > 0 ? "+" : "") + x.change_pct + "%"), el("td", "", x.share_pct == null ? "–" : x.share_pct + "%"), el("td", "", x.share_change_pp == null ? "–" : (x.share_change_pp > 0 ? "+" : "") + x.share_change_pp + " pp"), top); t.appendChild(tr); });
    box.appendChild(t); if (r.caveat) box.appendChild(el("div", "meta", r.caveat));
  } else if (name === "calc" && Array.isArray(r.steps)) {
    box.appendChild(el("div", "t", r.expression)); box.appendChild(list(r.steps, (li, s) => { li.textContent = s; })); box.appendChild(el("div", "t", "= " + r.formatted));
  } else {
    const { ref, ...rest } = r; void ref; box.appendChild(kv(rest));
  }
  return box;
}

export function summarizeResult(name, r) {
  if (!r) return "";
  if (name === "calc") return `${r.expression} = ${r.formatted}`;
  if (name === "hn_trends") return r.periods.map((x) => `${x.period}: ${x.count} (${x.change_pct == null ? "n/a" : (x.change_pct > 0 ? "+" : "") + x.change_pct + "%"})` + (x.share_pct != null ? `, share ${x.share_pct}%` : "")).join(" · ");
  if (name === "hn_search") return `${r.results.length} shown of ${r.total_matches} matching stories (${r.window})` + (r.results[0] ? `; top: “${r.results[0].title}” ${r.results[0].points} pts` : "");
  if (name === "arxiv_search") return `${r.results.length} papers of ${r.total_matches} matches` + (r.results[0] ? `; first: “${r.results[0].title}”` : "");
  if (name === "hf_model_stats") return `${r.results.length} models` + (r.results[0] ? `; top: ${r.results[0].model} (${r.results[0].downloads_30d == null ? "n/a" : Number(r.results[0].downloads_30d).toLocaleString("en-US")} downloads)` : "");
  if (name === "notify") return `sent via ${r.channel}`;
  if (name === "watch_create") return `watch ${r.id} created: “${r.query}” ≥ ${r.min_points} pts every ${r.every_minutes} min`;
  return JSON.stringify(r).slice(0, 120);
}

function download(name, text, type = "application/json") {
  const a = el("a"); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const fmtMs = (ms) => (ms >= 1000 ? (ms / 1000).toFixed(1) + "s" : Math.round(ms) + "ms");
const stamp = () => new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);

let controller = null, settings = {}, lastLogs = null;

async function refreshHeader() {
  settings = await loadSettings();
  const sel = $("prov"); sel.replaceChildren();
  const gm = (settings.geminiModel || "gemini-3.1-flash-lite").replace(/["',\s]/g, "").replace(/^models\//, "");
  const cm = (settings.claudeModel || "claude-haiku-5-5").replace(/["',\s]/g, "").replace(/^models\//, "");
  for (const [v, t] of [["gemini", `Gemini · ${gm}`], ["claude", `Claude · ${cm}`]]) { const o = el("option", "", t); o.value = v; sel.appendChild(o); }
  sel.value = settings.agentProvider === "claude" ? "claude" : "gemini";
  $("toolsline").textContent = "Tools: hn_search · hn_trends · arxiv_search · calc · hf_model_stats · notify (needs your approval) · watch_create (needs your approval)";
}

// Calculation breakdown block in the results panel: one card per calc / trend call, with each step on its own line.
function addBreakdown(e) {
  const b = breakdownOf(e.name, e.result); if (!b) return;
  const box = $("calcs");
  if (!box.firstChild) box.appendChild(el("h3", "", "Calculation breakdown"));
  const card = el("div", "cb"); card.appendChild(el("div", "cbh", `#${e.id} ${e.name}: ${b.title}`));
  const ol = el("ol"); b.lines.forEach((l) => ol.appendChild(el("li", "", l))); card.appendChild(ol);
  if (b.result) card.appendChild(el("div", "cbr", "= " + b.result)); box.appendChild(card);
}

function addEvent(root, e, ctxs) {
  if (e.type === "stream") { const live = $("live"); live.hidden = false; live.textContent = e.text; return; }
  $("live").hidden = true;
  if (e.type === "llm") {
    $("stats").hidden = false; $("statsbody").appendChild(el("div", "ev llm", `LLM call ${e.n} · ${e.inTok.toLocaleString()} in / ${e.outTok.toLocaleString()} out · ${fmtMs(e.ms)} · ${e.forcedFinal ? "tools off (final answer)" : "stop: " + e.stop}`));
  } else if (e.type === "thought") root.appendChild(el("div", "ev thought", e.text));
  else if (e.type === "tool_call") {
    const c = el("div", "ev call"); c.id = "call-" + e.id;
    const { why, ...shown } = e.args || {};
    const h = el("div", "h"); h.append(el("span", "mu", "#" + e.id), el("span", "name", e.name), el("code", "args", JSON.stringify(shown)));
    c.appendChild(h); if (why) c.appendChild(el("div", "why mu", "Why: " + why)); root.appendChild(c);
  } else if (e.type === "tool_result") {
    const c = root.querySelector("#call-" + e.id) || root.appendChild(el("div", "ev call"));
    c.classList.add(e.ok ? "ok" : "bad");
    const res = el("div", e.ok ? "res" : "res err");
    res.textContent = (e.ok ? "✔ " : "✖ ") + (e.ok ? summarizeResult(e.name, e.result) : `${e.error}${e.hint ? "  → " + e.hint : ""}`) + (e.ms ? `  (${fmtMs(e.ms)})` : "");
    c.appendChild(res);
    if (e.ok) addBreakdown(e);
    const d = el("details"); d.appendChild(el("summary", "mu", "Full result"));
    if (e.ok) d.appendChild(resultView(e.name, e.result));
    const raw = el("details", "raw"); raw.appendChild(el("summary", "mu", "Raw JSON")); raw.appendChild(el("pre", "", JSON.stringify(e.ok ? e.result : { error: e.error, hint: e.hint }, null, 1))); d.appendChild(raw); c.appendChild(d);
  } else if (e.type === "confirm") root.appendChild(el("div", "ev note", `Approval for ${e.name}: ${e.approved ? "approved" : "denied"}`));
  else if (e.type === "note") root.appendChild(el("div", "ev note", e.text));
  else if (e.type === "error") root.appendChild(el("div", "ev error", e.text));
  void ctxs;
}

function askApproval(root, call) {
  return new Promise((resolve) => {
    const box = el("div", "ev appr");
    box.appendChild(el("div", "name", `Approve ${call.name}?`));
    box.appendChild(el("div", "mu", "This reaches outside the app. Nothing is sent unless you approve."));
    const { why, ...shown } = call.args || {}; void why;
    const body = call.name === "notify" ? `Channel: ${shown.channel || "telegram"}\n\n${expandRefs(shown.message ?? "")}` : JSON.stringify(shown, null, 2);
    box.appendChild(el("div", "msg", body));
    const bar = el("div", "bar"), ok = el("button", "btn", "Approve"), no = el("button", "btn g", "Deny");
    const done = (v) => { document.title = "HN Pulse Agent"; box.dispatchEvent(new Event("remove-note")); box.remove(); resolve(v); };
    ok.onclick = () => done(true); no.onclick = () => done(false); bar.append(ok, no); box.appendChild(bar);
    // A fixed overlay on the window: visible whatever the scroll position or page layout.
    document.body.appendChild(box);
    const waiting = el("div", "ev note", `Waiting for your approval of ${call.name} (card at the bottom of the window)…`); root.appendChild(waiting);
    box.addEventListener("remove-note", () => waiting.remove());
    document.title = "Approval needed · HN Pulse Agent";
  });
}

function showFinal(out, provider) {
  const f = $("final"); f.replaceChildren();
  const v = out.verification, st = out.status;
  const badges = el("div");
  if (st !== "done") badges.appendChild(el("span", "badge " + (st === "unverified" ? "warn" : "err"), st === "unverified" ? `⚠ unmatched citations: ${v.unknown.join(", ")}` : st === "stopped" ? "stopped" : "⚠ " + st));
  if (v.claimsSent) badges.appendChild(el("span", "badge err", "⚠ the answer says a message was sent, but no notify call succeeded"));
  if (v.untraced?.length) badges.appendChild(el("span", "badge warn", `numbers not found in tool results: ${v.untraced.join(", ")}`));
  if (out.warning) badges.appendChild(el("span", "badge warn", out.warning));
  const u = out.usage, cost = costOf(provider, u.inTok, u.outTok, settings);
  badges.appendChild(el("span", "badge", `${u.llmCalls} LLM calls · ${u.toolCalls} tool calls · ${u.inTok.toLocaleString()} in / ${u.outTok.toLocaleString()} out · ${fmtMs(u.wallMs)}${cost != null ? " · ~$" + cost.toFixed(4) : ""}`));
  f.appendChild(badges);
  const a = el("div", "answer " + (st === "done" ? "" : st === "unverified" ? "unv" : "bad")); a.appendChild(renderRich(out.text, v.unknown)); f.appendChild(a);
  // the check result sits directly under the full answer, on the same page
  const chk = v.ok ? (v.cited ? `Check: ${v.cited} citation(s) all match tool results.` : (out.usage.toolCalls ? "Check: no citations to verify." : "Check: answered without tools.")) : `Check failed: ${v.unknown.join(", ")} not found in tool results.`;
  f.appendChild(el("div", "check " + (v.ok ? "good" : "bad"), (v.ok ? "✔ " : "⚠ ") + chk));
  const bar = el("div", "bar");
  const j = el("button", "btn g", "Download log (JSON)"), m = el("button", "btn g", "Download log (Markdown)"), c = el("button", "btn g", "Copy answer");
  j.onclick = () => download(`agent-log-${stamp()}.json`, JSON.stringify(lastLogs.json, null, 2));
  m.onclick = () => download(`agent-log-${stamp()}.md`, lastLogs.md, "text/markdown");
  c.onclick = async () => { try { await navigator.clipboard.writeText(out.text); c.textContent = "Copied"; } catch { c.textContent = "Copy failed"; } };
  bar.append(j, m, c); f.appendChild(bar);
}

async function saveRun(task, provider, model, out, logJson) {
  const prev = (await store.get(RUNS_KEY)) || [];
  const rec = { id: "r" + Date.now(), date: new Date().toISOString(), task, provider, model, status: out.status, answer: out.text, usage: out.usage, verified: out.verification.ok, tools: [...new Set(out.trace.filter((e) => e.type === "tool_call").map((e) => e.name))], log: logJson };
  let all = [...prev, rec].slice(-MAX_RUNS);
  while (all.length > 1 && JSON.stringify(all).length > MAX_BYTES) all = all.slice(1);
  await store.set(RUNS_KEY, all);
  await renderRuns();
}

async function renderRuns() {
  const all = (await store.get(RUNS_KEY)) || [], box = $("runs"); box.replaceChildren();
  $("dlall").disabled = $("clr").disabled = !all.length;
  [...all].reverse().forEach((r) => {
    const row = el("div", "row");
    row.appendChild(el("span", "t", `${new Date(r.date).toLocaleString()} · ${r.model} · ${r.status} · ${r.tools.join(", ") || "no tools"} · ${r.task}`));
    const b = el("button", "btn g", "Log"); b.onclick = () => download(`agent-log-${r.id}.json`, JSON.stringify(r.log, null, 2)); row.appendChild(b);
    box.appendChild(row);
  });
}

async function renderWatches() {
  const list = await loadWatches(store), box = $("watches"); box.replaceChildren();
  if (!list.length) { box.appendChild(el("div", "mu", "No watches yet. Try the “Watch Qwen” example.")); return; }
  for (const w of list) {
    const row = el("div", "row");
    row.appendChild(el("span", "t", `“${w.query}” ≥ ${w.min_points} pts · every ${w.interval_minutes} min · ${w.channel} · last check ${w.last_checked ? new Date(w.last_checked).toLocaleString() : "never"}`));
    const chk = el("button", "btn g", "Check now"), del = el("button", "btn g", "Delete");
    chk.onclick = async () => {
      chk.disabled = true; chk.textContent = "Checking…";
      try { const r = await runWatch(w.id, { storage: store, alarms: chromeAlarms(), settings: await loadSettings(), chromeApi: globalThis.chrome }); chk.textContent = r.new ? `${r.new} new${r.sent ? ", alert sent" : r.error ? ": " + r.error.slice(0, 40) : ""}` : "Nothing new"; }
      catch (e) { chk.textContent = "Failed: " + String(e.message).slice(0, 50); }
      setTimeout(renderWatches, 2500);
    };
    del.onclick = async () => { await deleteWatch(w.id, { storage: store, alarms: chromeAlarms() }); renderWatches(); };
    row.append(chk, del); box.appendChild(row);
  }
}

async function run() {
  const task = $("task").value.trim();
  if (!task) { $("meta").textContent = "Type a task or pick an example."; return; }
  settings = await loadSettings();
  const provider = $("prov").value;
  await chrome.storage.local.set({ agentProvider: provider });
  let adapter;
  try { adapter = (deps.createAdapter || createAdapter)(provider, settings, {}); }
  catch (e) { $("meta").textContent = e.message; return; }
  const root = $("trace"); root.replaceChildren(); $("statsbody").replaceChildren(); $("stats").hidden = true; $("stats").open = false; $("final").replaceChildren(); $("calcs").replaceChildren(); $("pempty").hidden = true; $("th").hidden = false;
  $("run").hidden = true; $("stop").hidden = false; $("meta").textContent = "Running…";
  controller = new AbortController();
  const alarms = chromeAlarms();
  try {
    const out = await runAgent({
      task, adapter, tools: enabledTools(), signal: controller.signal, secrets: secretsOf(settings),
      ctx: { settings, storage: store, alarms, chromeApi: globalThis.chrome },
      confirm: (call) => askApproval(root, call),
      onEvent: (e) => addEvent(root, e),
    });
    lastLogs = { json: out.log.json(), md: out.log.markdown() };
    $("live").hidden = true;
    showFinal(out, provider);
    await saveRun(task, provider, adapter.model, out, lastLogs.json);
    renderWatches();
    $("meta").textContent = "";
  } catch (e) {
    $("meta").textContent = "Run failed: " + e.message;
  } finally {
    $("run").hidden = false; $("stop").hidden = true; controller = null; $("live").hidden = true;
  }
}

async function initDigest() {
  const day = $("wdday"), hour = $("wdhour");
  day.replaceChildren(); hour.replaceChildren();
  DAY_NAMES.forEach((n, i) => { const o = el("option", "", n); o.value = i; day.appendChild(o); });
  for (let h = 0; h < 24; h++) { const o = el("option", "", String(h).padStart(2, "0") + ":00"); o.value = h; hour.appendChild(o); }
  const get = async () => ({ ...DEFAULT_DIGEST, ...((await store.get(DIGEST_KEY)) || {}) });
  const paint = async () => {
    const c = await get(); $("wd").checked = c.enabled; day.value = c.day; hour.value = c.hour; if (document.activeElement !== $("wdtopic")) $("wdtopic").value = c.topic ?? "";
    $("wdstate").textContent = c.enabled ? "On" : "Off";
    const parts = [];
    if (c.enabled) parts.push("Next: " + nextRun(new Date(), c.day, c.hour).toLocaleString([], { weekday: "long", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }));
    if (c.lastSent) parts.push("last sent " + new Date(c.lastSent).toLocaleString());
    if (c.lastError) parts.push("last error: " + c.lastError);
    $("wdstat").textContent = parts.join(" · ");
  };
  const save = async (patch) => { await store.set(DIGEST_KEY, { ...(await get()), ...patch }); await paint(); };
  $("wd").onchange = async () => {
    if ($("wd").checked) {
      const s = await loadSettings();
      if (!String(s.tgToken || "").trim() || !String(s.tgChat || "").trim()) { $("wd").checked = false; $("wdstat").textContent = "Add the Telegram bot token and chat id in Settings first."; return; }
      await save({ enabled: true, enabledAt: new Date().toISOString() });
    } else await save({ enabled: false });
  };
  day.onchange = () => save({ day: Number(day.value) }); hour.onchange = () => save({ hour: Number(hour.value) });
  $("wdtopic").onchange = () => save({ topic: $("wdtopic").value.trim().slice(0, 40) });
  $("wdnow").onclick = async () => {
    const b = $("wdnow"); b.disabled = true; b.textContent = "Sending…";
    const r = await sendDigest({ storage: store, settings: await loadSettings(), chromeApi: globalThis.chrome });
    b.disabled = false; b.textContent = r.sent ? "Sent" : "Send now"; await paint();
    if (!r.sent) $("wdstat").textContent = "Not sent: " + r.error; setTimeout(() => { b.textContent = "Send now"; }, 3000);
  };
  await paint();
}

export async function start() {
  await refreshHeader();
  try { $("ver").textContent = "build " + chrome.runtime.getManifest().version; } catch { /* ignore */ }
  const ch = $("presets");
  PRESETS.forEach(([label, text]) => { const b = el("button", "chip", label); b.onclick = () => { $("task").value = text; $("task").focus(); }; ch.appendChild(b); });
  $("run").onclick = run;
  $("stop").onclick = () => controller && controller.abort();
  $("task").addEventListener("keydown", (e) => { if ((e.metaKey || e.ctrlKey) && e.key === "Enter") run(); });
  $("cfg").onclick = () => { location.href = "options.html"; }; // same tab
  $("dlall").onclick = async () => { const all = (await store.get(RUNS_KEY)) || []; download("agent-logs-all.json", JSON.stringify({ format: "hn-pulse-agent-logs", exported: new Date().toISOString(), runs: all.map((r) => r.log) }, null, 2)); };
  $("clr").onclick = async () => { if (confirm("Delete all saved agent runs?")) { await store.set(RUNS_KEY, []); renderRuns(); } };
  await renderRuns(); await renderWatches(); await initDigest();
}
if (typeof document !== "undefined" && document.getElementById("run") && !globalThis.__HN_AGENT_NO_AUTOSTART) start();
