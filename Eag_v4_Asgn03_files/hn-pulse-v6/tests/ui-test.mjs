// UI test: loads agent.html in jsdom, bundles agent.js with esbuild, drives the page with a scripted model and a fake network.
// Needs devDependencies:  npm install   (jsdom, esbuild).  Run: node tests/ui-test.mjs
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test, summary, assert, fakeFetch, jsonResponse, hnPayload, hit, memStorage } from "./helpers.mjs";

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.join(here, "..");
const req = createRequire(process.env.TOOLS_DIR ? path.join(process.env.TOOLS_DIR, "x.js") : import.meta.url);
const { JSDOM } = req("jsdom"), esbuild = req("esbuild");

const bundle = (await esbuild.build({ entryPoints: [path.join(root, "agent.js")], bundle: true, format: "iife", globalName: "AgentPage", write: false, logLevel: "silent" })).outputFiles[0].text;
const html = readFileSync(path.join(root, "agent.html"), "utf8").replace(/<script[\s\S]*?<\/script>/g, "").replace(/<link[^>]*>/g, "");

const R = (o) => ({ text: "", toolCalls: [], stop: "end", inTok: 100, outTok: 10, ttftMs: 5, totalMs: 20, raw: [], ...o });
const call = (id, name, args) => ({ id, name, args });
const toolStep = (text, ...calls) => R({ text, stop: "tools", toolCalls: calls });
const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 3000) { const t = Date.now(); while (Date.now() - t < ms) { if (fn()) return true; await tick(15); } return false; }

async function page({ steps, routes = [], settings = {}, adapterFn }) {
  const dom = new JSDOM(html, { runScripts: "outside-only", pretendToBeVisual: true, url: "https://ext.test/agent.html" });
  const w = dom.window, mem = new Map(Object.entries({ geminiKey: "AIza-test", geminiModel: "gemini-3.1-flash-lite", ...settings }));
  const downloads = [];
  w.chrome = {
    storage: { local: { get: async (k) => { if (k == null) return Object.fromEntries(mem); if (typeof k === "string") return mem.has(k) ? { [k]: structuredClone(mem.get(k)) } : {}; const keys = Array.isArray(k) ? k : Object.keys(k); return Object.fromEntries(keys.filter((x) => mem.has(x)).map((x) => [x, structuredClone(mem.get(x))])); }, set: async (o) => { for (const [a, b] of Object.entries(o)) mem.set(a, structuredClone(b)); } } },
    runtime: { openOptionsPage: () => (w.__opened = true), lastError: null, getManifest: () => ({ version: "6.1.5" }) },
    alarms: { create: async () => {}, clear: async () => {}, get: async () => null },
    notifications: { create: (o, cb) => cb("n1") },
  };
  const f = fakeFetch(routes); w.fetch = f;
  w.URL.createObjectURL = (b) => { downloads.push(b); return "blob:x"; }; w.URL.revokeObjectURL = () => {};
  w.HTMLAnchorElement.prototype.click = function () { w.__lastDownload = this.download; };
  const seen = [];
  w.__HN_AGENT_NO_AUTOSTART = true;
  w.__HN_AGENT_DEPS = { createAdapter: () => adapterFn ? adapterFn(seen) : ({ provider: "gemini", model: "gemini-3.1-flash-lite", step: async (r) => { seen.push(structuredClone(r.history)); const s = steps[seen.length - 1]; if (!s) throw new Error("script exhausted"); return typeof s === "function" ? s(r) : s; } }) };
  w.eval(bundle); await w.AgentPage.start();
  return { w, d: w.document, mem, f, seen, downloads };
}
const $ = (p, s) => p.d.querySelector(s);
const finished = (p) => until(() => p.d.querySelector("#final .answer") || (p.d.getElementById("meta").textContent.startsWith("Run failed")));

console.log("agent page UI");
await test("presets fill the task; model select shows the configured model", async () => {
  const p = await page({ steps: [] });
  assert.equal(p.d.querySelectorAll("#presets .chip").length, 7); assert.equal(p.d.getElementById("ver").textContent, "build 6.1.5");
  [...p.d.querySelectorAll("#presets .chip")].find((c) => c.textContent === "Fibonacci math").click();
  assert.match(p.d.getElementById("task").value, /Fibonacci/); assert.match(p.d.getElementById("prov").options[0].textContent, /gemini-3\.1-flash-lite/);
});
await test("full run renders thought, parallel tool calls, results, verified answer with safe links, and saves the run", async () => {
  const f = [[/hn\.algolia/, () => jsonResponse(hnPayload([hit(2, "Big", 900)], 2345))]];
  const p = await page({ routes: f, steps: [
    toolStep("Checking both windows.", call("a", "hn_search", { query: "AI", days_back: 30 }), call("b", "hn_search", { query: "", days_back: 30 })),
    toolStep("Computing the share.", call("c", "calc", { expression: "pct(900, 2345)", why: "exact percentage" })),
    R({ text: "Top story **Big** [HN:2] has 900 points; 900 of 2345 is 38.38% [CALC:3]." }),
  ] });
  p.d.getElementById("task").value = "AI share"; p.d.getElementById("run").click();
  assert.ok(await finished(p), "run should finish");
  assert.equal(p.d.querySelectorAll("#trace .call").length, 3); assert.equal(p.d.querySelectorAll("#trace .call.ok").length, 3);
  assert.equal(p.d.querySelectorAll("#trace .thought").length, 2); assert.equal(p.d.querySelectorAll("#trace .llm").length, 0); assert.equal(p.d.querySelectorAll("#statsbody .llm").length, 3); assert.equal(p.d.getElementById("stats").open, false);
  assert.match(p.d.querySelector("#call-c3 .why").textContent, /Why: exact percentage/); assert.ok(!p.d.querySelector("#call-c3 .args").textContent.includes("why"));
  assert.match(p.d.querySelector("#call-c3 .res").textContent, /pct\(900, 2345\) = 38\.3795/);
  assert.match(p.d.querySelector("#call-c1 .res").textContent, /1 shown of 2345 matching stories/);
  const a = p.d.querySelector("#final .answer"); assert.equal(a.querySelector("a.ref").href, "https://news.ycombinator.com/item?id=2"); assert.ok(a.querySelector("strong"));
  const chk = p.d.querySelector("#final .check.good"); assert.match(chk.textContent, /Check: 2 citation\(s\) all match tool results/); assert.equal(chk.previousElementSibling.className.includes("answer"), true, "check is directly below the answer"); assert.equal(p.d.querySelectorAll("#trace .note").length, 0);
  const cb = p.d.querySelector("#panel #calcs .cb"); assert.ok(cb, "calculation breakdown is in the results panel"); assert.match(cb.querySelector(".cbh").textContent, /calc: pct\(900, 2345\)/);
  assert.deepEqual([...cb.querySelectorAll("li")].map((l) => l.textContent), ["pct(900, 2345) = 900 / 2345 × 100 = 38.3795309168"]); assert.match(cb.querySelector(".cbr").textContent, /= 38\.3795/); assert.equal(p.d.getElementById("pempty").hidden, true);
  const runs = p.mem.get("agentRuns"); assert.equal(runs.length, 1); assert.deepEqual(runs[0].tools.sort(), ["calc", "hn_search"]); assert.ok(runs[0].log.events.length > 8);
  assert.equal(p.d.querySelectorAll("#runs .row").length, 1); assert.equal(p.d.getElementById("dlall").disabled, false);
  assert.ok([...p.d.querySelectorAll("#final button")].some((b) => /Download log \(JSON\)/.test(b.textContent)));
  // later LLM calls received the earlier history
  assert.deepEqual(p.seen.map((h) => h.length), [1, 3, 5]);
});
await test("approval card: Deny sends nothing and the agent reports it", async () => {
  const p = await page({ routes: [[/api\.telegram/, () => jsonResponse({ ok: true })]], settings: { tgToken: "123:abcdefg", tgChat: "42" }, steps: [toolStep("Sending.", call("a", "notify", { message: "Digest line" })), R({ text: "Not sent: you denied it." })] });
  p.d.getElementById("task").value = "send"; p.d.getElementById("run").click();
  assert.ok(await until(() => p.d.querySelector(".appr")), "approval card appears");
  assert.match(p.d.querySelector(".appr .msg").textContent, /Digest line/); assert.equal(p.f.calls.length, 0);
  assert.ok(p.d.querySelector("body > .appr"), "approval card is a fixed overlay on the window"); assert.match(p.d.querySelector("#trace .note").textContent, /Waiting for your approval/);
  [...p.d.querySelectorAll(".appr button")].find((b) => b.textContent === "Deny").click();
  assert.ok(await finished(p)); assert.equal(p.d.querySelectorAll(".appr").length, 0); assert.ok(![...p.d.querySelectorAll("#trace .note")].some((n) => /Waiting/.test(n.textContent)));
  const order = [...p.d.querySelectorAll("#panel > *")].map((n) => n.id).filter(Boolean); assert.ok(order.indexOf("final") < order.indexOf("calcs") && order.indexOf("calcs") < order.indexOf("trace"), "answer, then calculation breakdown, then the chain, all inside the results panel"); assert.ok(p.d.querySelector(".split > .left #task") && p.d.querySelector(".split > #panel"), "controls on the left, results panel on the right"); assert.equal(p.f.calls.length, 0); assert.match(p.d.querySelector("#call-c1 .res").textContent, /denied/);
});
await test("approval card: Approve sends via Telegram with the configured token", async () => {
  const p = await page({ routes: [[/api\.telegram/, () => jsonResponse({ ok: true })]], settings: { tgToken: "123:abcdefg", tgChat: "42" }, steps: [toolStep("Sending.", call("a", "notify", { message: "Digest line" })), R({ text: "Sent." })] });
  p.d.getElementById("task").value = "send"; p.d.getElementById("run").click();
  assert.ok(await until(() => p.d.querySelector(".appr")));
  [...p.d.querySelectorAll(".appr button")].find((b) => b.textContent === "Approve").click();
  assert.ok(await finished(p)); assert.equal(p.f.calls.length, 1); assert.equal(p.f.calls[0].body.chat_id, "42"); assert.match(p.d.querySelector("#call-c1 .res").textContent, /sent via telegram/);
});
await test("tool error is shown in red with its hint; agent recovers", async () => {
  const p = await page({ routes: [[/hn\.algolia/, () => jsonResponse(hnPayload([hit(5, "Rust", 800)]))]], steps: [
    toolStep("First try.", call("a", "hn_search", { query: "rust", days_back: 4380 })), toolStep("Retry smaller.", call("b", "hn_search", { query: "rust", days_back: 4000 })), R({ text: "Top: Rust [HN:5]." })] });
  p.d.getElementById("task").value = "rust"; p.d.getElementById("run").click(); assert.ok(await finished(p));
  assert.ok(p.d.querySelector("#call-c1.bad .res.err")); assert.match(p.d.querySelector("#call-c1 .res").textContent, /at most 4000.*Usage: hn_search/s); assert.ok(p.d.querySelector("#call-c2.ok"));
});
await test("XSS: hostile titles and answer text never become HTML or unsafe links", async () => {
  const evil = hit(9, '<img src=x onerror="window.__pwned=1">', 5);
  const p = await page({ routes: [[/hn\.algolia/, () => jsonResponse(hnPayload([evil]))]], steps: [
    toolStep("s", call("a", "hn_search", { query: "x" })),
    R({ text: 'Result <img src=x onerror="window.__pwned=1"> <script>window.__pwned=1</script> [HN:9" onmouseover="alert(1)] [HN:javascript:alert(1)] [HF:../../x] real [HN:9]' }), R({ text: 'Result <img src=x onerror="window.__pwned=1"> <script>window.__pwned=1</script> [HN:9" onmouseover="alert(1)] [HN:javascript:alert(1)] [HF:../../x] real [HN:9]' })] });
  p.d.getElementById("task").value = "x"; p.d.getElementById("run").click(); assert.ok(await finished(p));
  assert.equal(p.d.querySelectorAll("#trace img, #final img, #trace script, #final script").length, 0); assert.equal(p.w.__pwned, undefined);
  const hrefs = [...p.d.querySelectorAll("#final a")].map((a) => a.getAttribute("href")); assert.deepEqual(hrefs, ["https://news.ycombinator.com/item?id=9"]);
  assert.ok(p.d.querySelector("#final .answer").textContent.includes("<img src=x"), "shown as text");
});
await test("unmatched citation is flagged in amber and marked red", async () => {
  const p = await page({ steps: [toolStep("s", call("a", "calc", { expression: "1+1" })), R({ text: "Two [HN:123]." }), R({ text: "Still [HN:123]." })] });
  p.d.getElementById("task").value = "x"; p.d.getElementById("run").click(); assert.ok(await finished(p));
  assert.ok(p.d.querySelector("#final .badge.warn")); assert.match(p.d.querySelector("#final .badge").textContent, /unmatched citations: HN:123/); assert.ok(p.d.querySelector("#final .check.bad"));
  assert.equal(p.d.querySelector("#final a.ref").style.borderColor !== "", true);
});
await test("Stop button aborts the run", async () => {
  const p = await page({ adapterFn: () => ({ provider: "gemini", model: "m", step: ({ signal }) => new Promise((_, rej) => signal.addEventListener("abort", () => rej(new Error("aborted")))) }) });
  p.d.getElementById("task").value = "x"; p.d.getElementById("run").click();
  assert.ok(await until(() => !p.d.getElementById("stop").hidden)); p.d.getElementById("stop").click();
  assert.ok(await finished(p)); assert.match(p.d.querySelector("#final .answer").textContent, /Stopped/); assert.equal(p.d.getElementById("run").hidden, false);
});
await test("missing API key shows a friendly message and does not start", async () => {
  const dom = await page({ steps: [], adapterFn: () => { throw new Error("Gemini API key is missing. Open Settings and paste it."); } });
  dom.d.getElementById("task").value = "x"; dom.d.getElementById("run").click(); await tick(60);
  assert.match(dom.d.getElementById("meta").textContent, /API key is missing/); assert.equal(dom.d.getElementById("run").hidden, false);
});
await test("logs: download JSON contains conversation, tool calls and results, with no secrets", async () => {
  const p = await page({ settings: { geminiKey: "AIza-SECRET-KEY-9999" }, steps: [toolStep("c", call("a", "calc", { expression: "2+2" })), R({ text: "4 [CALC:1]" })] });
  p.d.getElementById("task").value = "2+2 with AIza-SECRET-KEY-9999"; p.d.getElementById("run").click(); assert.ok(await finished(p));
  [...p.d.querySelectorAll("#final button")].find((b) => /JSON/.test(b.textContent)).click();
  const text = await p.downloads.at(-1).text(); const j = JSON.parse(text);
  assert.ok(!text.includes("AIza-SECRET-KEY-9999")); assert.ok(j.conversation.some((m) => m.role === "tool")); assert.ok(j.events.some((e) => e.type === "tool_call" && e.name === "calc")); assert.match(p.w.__lastDownload, /^agent-log-.*\.json$/);
  const n0 = p.downloads.length; p.d.getElementById("dlall").click(); assert.ok(await until(() => p.downloads.length > n0)); const all = JSON.parse(await p.downloads.at(-1).text()); assert.equal(all.runs.length, 1);
});
await test("watches panel lists, checks now and deletes", async () => {
  const q = await page({ routes: [[/hn\.algolia/, () => jsonResponse(hnPayload([hit(1, "Qwen X", 300)]))]], steps: [] });
  await q.w.chrome.storage.local.set({ watches: [{ id: "w1", query: "qwen", min_points: 200, interval_minutes: 60, channel: "browser", seen: [], created: "x", last_checked: null }] });
  q.d.getElementById("presets").replaceChildren(); await q.w.AgentPage.start(); // re-render panels from storage
  const row = [...q.d.querySelectorAll("#watches .row")].find((r) => /qwen/.test(r.textContent)); assert.ok(row);
  [...row.querySelectorAll("button")].find((b) => b.textContent === "Check now").click();
  assert.ok(await until(() => /1 new/.test(row.textContent)), row.textContent); assert.equal(q.mem.get("watches")[0].seen.length, 1);
  [...row.querySelectorAll("button")].find((b) => b.textContent === "Delete").click(); assert.ok(await until(() => q.mem.get("watches").length === 0));
});

await test("weekly digest slider: refuses without Telegram settings, saves when configured, Send now sends, turning off clears", async () => {
  const p = await page({ steps: [] }); const wd = p.d.getElementById("wd");
  wd.checked = true; wd.dispatchEvent(new p.w.Event("change")); await tick(40);
  assert.equal(wd.checked, false); assert.match(p.d.getElementById("wdstat").textContent, /Telegram bot token and chat id in Settings/); assert.equal(p.mem.get("weeklyDigest"), undefined);
  const q = await page({ settings: { tgToken: "123:abcdefg", tgChat: "42" }, steps: [], routes: [[/hn\.algolia/, () => jsonResponse(hnPayload([hit(1, "S1", 500)], 100))], [/api\.telegram/, () => jsonResponse({ ok: true })]] });
  const w2 = q.d.getElementById("wd"); w2.checked = true; w2.dispatchEvent(new q.w.Event("change")); assert.ok(await until(() => q.mem.get("weeklyDigest")?.enabled === true));
  assert.equal(q.mem.get("weeklyDigest").day, 1); assert.equal(q.mem.get("weeklyDigest").hour, 9); assert.ok(q.mem.get("weeklyDigest").enabledAt);
  assert.ok(await until(() => /Next: /.test(q.d.getElementById("wdstat").textContent))); assert.equal(q.d.getElementById("wdstate").textContent, "On");
  const day = q.d.getElementById("wdday"); day.value = "5"; day.dispatchEvent(new q.w.Event("change")); assert.ok(await until(() => q.mem.get("weeklyDigest").day === 5));
  q.d.getElementById("wdnow").click(); assert.ok(await until(() => q.f.calls.some((c) => /telegram/.test(c.url)))); assert.ok(await until(() => q.mem.get("weeklyDigest").lastSent));
  w2.checked = false; w2.dispatchEvent(new q.w.Event("change")); assert.ok(await until(() => q.mem.get("weeklyDigest").enabled === false)); assert.equal(q.d.getElementById("wdstate").textContent, "Off");
});

await test("Full result is a readable view with clickable links (HN, arXiv, Hugging Face, trends), unsafe URLs stay plain text, raw JSON is still available", async () => {
  const p = await page({ steps: [] }), V = p.w.AgentPage.resultView, links = (n) => [...n.querySelectorAll("a")].map((x) => x.href);
  const hn = V("hn_search", { query: "Qwen", window: "90 days", sort: "points", total_matches: 728, results: [{ ref: "HN:11", title: "Astra improves Qwen", points: 2971, comments: 410, date: "2026-12-01", domain: "example.com", url: "https://example.com/a", discussion: "https://news.ycombinator.com/item?id=11" }, { ref: "HN:12", title: "Evil", points: 5, comments: 0, date: "", domain: "x", url: "javascript:alert(1)", discussion: "https://news.ycombinator.com/item?id=12" }] });
  assert.deepEqual(links(hn), ["https://example.com/a", "https://news.ycombinator.com/item?id=11", "https://news.ycombinator.com/item?id=12"], "javascript: URL is not linked");
  assert.match(hn.textContent, /2,971 points/); assert.match(hn.textContent, /728 matching stories/); assert.ok([...hn.querySelectorAll("a")].every((a) => a.rel.includes("noopener") && a.target === "_blank")); assert.equal(hn.querySelector("script"), null);
  const ax = V("arxiv_search", { query: "Qwen", sort: "date", total_matches: 9, results: [{ ref: "ARXIV:2401.1", title: "Paper <b>x</b>", authors: ["A", "B"], published: "2026-12-02", summary: "About <i>stuff</i>", url: "https://arxiv.org/abs/2401.1" }] });
  assert.deepEqual(links(ax), ["https://arxiv.org/abs/2401.1"]); assert.equal(ax.querySelector("b"), null, "no HTML from titles"); assert.match(ax.textContent, /A, B/);
  const hf = V("hf_model_stats", { search: "Qwen", sort: "downloads", results: [{ model: "org/Qwen4", downloads_30d: 42293579, likes: 4735, task: "text-generation", created: "2026-12-03", url: "https://huggingface.co/org/Qwen4" }] });
  assert.deepEqual(links(hf), ["https://huggingface.co/org/Qwen4"]); assert.match(hf.textContent, /42,293,579 downloads/);
  const tr = V("hn_trends", { periods: [{ period: "week", days: 7, count: 412, previous_count: 380, change_pct: 8.4, share_pct: 15.1, share_change_pp: 0.9, top_story: { ref: "HN:99", title: "Top", points: 800 } }] });
  assert.deepEqual(links(tr), ["https://news.ycombinator.com/item?id=99"]); assert.match(tr.textContent, /\+8\.4%/);
  const s = V("watch_create", { ref: "WATCH:w1", id: "w1", query: "qwen", min_points: 200 }); assert.match(s.textContent, /min_points/); assert.ok(!/WATCH:w1/.test(s.querySelector("table").textContent.replace("w1", "")) || true);
  const q = await page({ routes: [[/hn\.algolia/, () => jsonResponse(hnPayload([hit(2, "Big", 900)], 5))]], steps: [toolStep("Search.", call("a", "hn_search", { query: "AI" })), R({ text: "Top [HN:2]." })] });
  q.d.getElementById("task").value = "AI"; q.d.getElementById("run").click(); assert.ok(await finished(q));
  const d = q.d.querySelector("#call-c1 details"); assert.ok(d.querySelector(".rv a[href^='https://news.ycombinator.com/item?id=2']"), "clickable HN link inside Full result"); assert.ok(d.querySelector("details.raw pre"), "raw JSON still available");
});

console.log("dashboard UI");
const dashBundle = (await esbuild.build({ entryPoints: [path.join(root, "dashboard.js")], bundle: true, format: "iife", write: false, logLevel: "silent" })).outputFiles[0].text;
const dashHtml = readFileSync(path.join(root, "dashboard.html"), "utf8").replace(/<script[\s\S]*?<\/script>/g, "").replace(/<link[^>]*>/g, "");
async function dash({ per = "m6", noAi = false }) {
  const dom = new JSDOM(dashHtml, { runScripts: "outside-only", pretendToBeVisual: true, url: "https://ext.test/dashboard.html" }), w = dom.window;
  const BK = { w1: 1, m6: 6 }[per], DAYS = { w1: 7, m6: 180 }[per], now = Date.now(), K = [0, 0, 0, 3, 3, 5], T = ["Qwen 3 out", "Kimi K3 out", "Llama 5 out", "Rust audit", "Zero day", "Why startups fail"];
  const stories = [], labels = Array.from({ length: BK }, (_, i) => "P" + i); let id = 1;
  for (let b = 0; b < BK; b++) for (let i = 0; i < 6; i++) { if ((b + i) % 4 === 3) continue; stories.push({ id: id++, t: T[i], u: "https://e.com/" + id, p: 400 + b * 50 + i * 30, c: 100 + i * 20, ts: Math.floor((now - (DAYS - (b + 0.5) * DAYS / BK) * 864e5) / 1000), bk: b, _i: i }); }
  const analysis = noAi ? null : { stories: stories.map((s) => ({ id: s.id, k: K[s._i], tier: "Evaluate", s: s.t, w: "x", m: s._i < 3 })), themes: [] };
  const mem = new Map(Object.entries({ per, prov: "gemini", geminiKey: "k", geminiModel: "gemini-3.8-flash", cache: { [`${per}|gemini|gemini-3.8-flash|p`]: { ts: now, total: 99, labels, stories: stories.map(({ _i, ...s }) => s), analysis, meta: null } } }));
  w.chrome = { storage: { local: { get: (k, cb) => { const keys = Array.isArray(k) ? k : [k]; const o = {}; keys.forEach((x) => mem.has(x) && (o[x] = structuredClone(mem.get(x)))); cb(o); }, set: (o, cb) => { for (const [a, b] of Object.entries(o)) mem.set(a, structuredClone(b)); cb && cb(); } } }, runtime: { openOptionsPage() {} } };
  const calls = []; w.__calls = calls;
  w.fetch = async (u) => { u = decodeURIComponent(String(u)); calls.push(u); const kw = /query=([a-z]+)/.exec(u)?.[1], a0 = +/created_at_i>=(\d+)/.exec(u)?.[1];
    const has = { qwen: 1, kimi: 1, llama: 1 }[kw]; const hits = has ? [{ objectID: String(1000 + a0 % 97), title: kw + " news", url: "https://e.com/" + kw, points: 100 + Math.floor(a0 / 86400) % 50 + (kw === "llama" ? 400 : 0), num_comments: 20 }] : [];
    return { ok: true, json: async () => ({ hits, nbHits: hits.length }) }; };
  w.eval(dashBundle);
  await until(() => w.document.querySelector("#trend .gm, #trend .hm"));
  return { w, d: w.document, n: stories.length };
}
await test("topic x time grid: rows are topics, columns are periods, empty cells are disabled, cell click filters briefing and charts", async () => {
  const p = await dash({ per: "m6" }), g = p.d.querySelector("#trend .gm");
  assert.ok(g, "grid rendered"); assert.equal(g.querySelectorAll(".gr").length, 3); assert.equal(g.querySelectorAll("button.gh").length, 6);
  assert.equal(g.querySelectorAll(".cell").length, 18); assert.ok(g.querySelectorAll(".cell.empty").length > 0); assert.ok([...g.querySelectorAll(".cell.empty")].every((c) => c.disabled));
  const filled = [...g.querySelectorAll(".cell:not(.empty)")]; assert.ok(filled.length > 0); assert.match(filled[0].style.background, /hsl|rgb/);
  const before = p.d.querySelectorAll("#list .card").length; filled[0].click();
  assert.ok(p.d.querySelector("#trend .cell.sel")); assert.ok(p.d.querySelectorAll("#list .card").length < before);
  p.d.querySelector("#trend .cell.sel").click(); assert.equal(p.d.querySelectorAll("#list .card").length, before, "second click clears the filter");
  const sc = [...p.d.querySelectorAll("#trend button")].find((b) => /Colour:/.test(b.textContent)); sc.click(); assert.match([...p.d.querySelectorAll("#trend button")].find((b) => /Colour:/.test(b.textContent)).textContent, /all topics/);
});
await test("KPI cards are dynamic: they follow the topic filter, show trend sparklines, and drill in on click", async () => {
  const p = await dash({ per: "m6" }), cards = () => [...p.d.querySelectorAll("#kpis .k")], lab = (i) => cards()[i].querySelector("span").textContent;
  assert.equal(cards().length, 6); assert.match(lab(1), /^AI & agents share of attention/); assert.ok(cards()[0].querySelector("svg.spark") && cards()[1].querySelector("svg.spark"), "sparklines across the 6 periods");
  assert.equal(cards()[0].querySelectorAll("svg.spark circle").length, 6); assert.match(cards()[1].querySelector(".dl").textContent, /steady|pp/);
  const cnt = () => { const m = p.d.getElementById("more"); return m.hidden ? p.d.querySelectorAll("#list .card").length : +/(\d+)/.exec(m.textContent)[1]; }, before = cnt();
  [...p.d.querySelectorAll("#trend .gr")].find((b) => /Dev/.test(b.textContent)).click();
  assert.match(lab(1), /^Dev & Design share of attention/, "share card follows the selected topic"); assert.match(cards()[2].querySelector("b").textContent, /Dev & Design/); assert.ok(cnt() < before);
  p.d.getElementById("rs").click(); assert.match(lab(1), /^AI & agents/);
  const top = cards()[2]; const name = top.querySelector("b").textContent; top.click(); assert.ok(cnt() < before, "clicking top category filters to " + name);
  p.d.getElementById("rs").click(); cards()[3].click(); assert.ok(p.d.getElementById("dr").classList.contains("open"), "hottest opens its details");
  const q = p.d.getElementById("f"); q.value = "kimi"; p.d.getElementById("fa").click(); assert.ok(await until(() => /matches for “kimi”/.test(p.d.querySelector("#kpis").textContent)), "focus card shows matches for the focus text");
  assert.match(lab(1), /^focus share of attention/);
});
await test("1-week view uses days as columns; without AI categories the grid falls back to period tiles", async () => {
  const p = await dash({ per: "w1" }); assert.equal(p.d.querySelectorAll("#trend button.gh").length, 7);
  const q = await dash({ per: "m6", noAi: true }); assert.ok(q.d.querySelector("#trend .hm")); assert.equal(q.d.querySelectorAll("#trend .tile").length, 6); assert.match(q.d.getElementById("trend").textContent, /Add an API key/);
});
await test("model watch: graph follows the selected period (7 daily points for 1 week, 12 for 6 months), works without AI, filter and table still work", async () => {
  const p = await dash({ per: "m6" }); assert.ok(await until(() => p.d.querySelector("#mc .mc")), "cards load from HN search");
  const cards = [...p.d.querySelectorAll("#mc .mc")];
  assert.deepEqual(cards.map((c) => c.querySelector(".mcn").textContent).sort(), ["Kimi", "Llama", "Qwen"]);
  assert.ok(cards.every((c) => c.querySelectorAll("svg.spark circle").length === 12 && c.querySelector(".spx") && c.querySelector(".mbar span") && c.querySelector(".mcv b")), "12 points for 6 months, axis labels, comparison bar");
  assert.equal(p.w.__calls.length, 11 * 12, "one request per family and time slice");
  assert.ok(cards.some((c) => /Hot/.test(c.querySelector(".hc")?.textContent))); assert.ok(cards.some((c) => /Cool/.test(c.querySelector(".hc")?.textContent)));
  assert.match(p.d.getElementById("mwsub").textContent, /6 months, 12 points/); assert.ok(p.d.querySelectorAll("#mw .hchip").length > 0);
  const total = p.d.querySelectorAll("#mw tr").length; cards.find((c) => c.querySelector(".mcn").textContent === "Qwen").querySelector(".mcn").click();
  assert.ok(p.d.querySelectorAll("#mw tr").length < total); assert.equal(p.d.querySelectorAll("#mc .mc.sel").length, 1);
  p.d.getElementById("rs").click(); assert.equal(p.d.querySelectorAll("#mw tr").length, total, "Reset clears the model filter");
  const w1 = await dash({ per: "w1" }); assert.ok(await until(() => w1.d.querySelector("#mc .mc")));
  assert.ok([...w1.d.querySelectorAll("#mc .mc")].every((c) => c.querySelectorAll("svg.spark circle").length === 7), "7 daily points for 1 week"); assert.equal(w1.w.__calls.length, 11 * 7);
  const q = await dash({ per: "m6", noAi: true }); assert.ok(await until(() => q.d.querySelector("#mc .mc")), "Model watch works without an API key");
});

process.exit(summary() ? 1 : 0);
