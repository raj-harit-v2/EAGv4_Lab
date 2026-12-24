// Tool: notify — Telegram bot message or a Chrome notification. Always gated by user approval in the loop.
import { ToolError } from "./validate.js";
import { request, redact } from "./net.js";

// Turn [HN:123] style citations into real links (and drop CALC/WATCH tags) so phone messages are clickable.
export function expandRefs(text) {
  const s = String(text).replace(/\s?\[(HN|TREND|ARXIV|HF|CALC|WATCH):([^\]\s]+)\]/g, (_, k, id) =>
    k === "HN" && /^\d+$/.test(id) ? ` https://news.ycombinator.com/item?id=${id}`
    : k === "ARXIV" && /^[\w.\/-]+$/.test(id) ? ` https://arxiv.org/abs/${id}`
    : k === "HF" && /^[\w.-]+\/[\w.-]+$/.test(id) ? ` https://huggingface.co/${id}` : "");
  // a text-only HN story has the same address as its discussion: keep one copy per line
  return s.split("\n").map((line) => { const seen = new Set(); return line.replace(/\s?(https?:\/\/\S+)/g, (m, u) => (seen.has(u) ? "" : (seen.add(u), m))); }).join("\n");
}

// Plain/markdown-ish text -> Telegram HTML: escapes markup, "- " and "* " lines become bullets, **x** becomes bold.
export function tgHtml(text) {
  const esc = (t) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return String(text).split("\n").map((line) => {
    let l = esc(line).replace(/^\s*[-*•]\s+/, "• ").replace(/\*\*([^*\n]+)\*\*/g, "<b>$1</b>");
    return l;
  }).join("\n");
}

export async function sendTelegram(text, ctx = {}) {
  const s = ctx.settings || {};
  // forgive common paste slips: quotes, spaces, a leading "bot" copied from the URL
  const token = String(s.tgToken || "").replace(/["'\s]/g, "").replace(/^bot(?=\d)/i, ""), chat = String(s.tgChat || "").replace(/["'\s]/g, "");
  if (!token || !chat) throw new ToolError("Telegram is not configured: bot token or chat id missing.", "Tell the user to open Settings, add the Telegram bot token and chat id, or use channel \"browser\" instead.");
  const secrets = [token, chat];
  const post = (payload) => request(`https://api.telegram.org/bot${token}/sendMessage`, {
    service: "Telegram", method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id: chat, disable_web_page_preview: true, ...payload }),
    fetchImpl: ctx.fetchImpl, signal: ctx.signal, secrets,
  });
  let res = await post({ text: tgHtml(String(text).slice(0, 3500)), parse_mode: "HTML" });
  let body = {};
  try { body = await res.json(); } catch { /* keep {} */ }
  if (res.status === 400 && /parse entities|can't parse/i.test(body.description || "")) { // formatting rejected: resend as plain text
    res = await post({ text: String(text).slice(0, 3500) });
    body = {}; try { body = await res.json(); } catch { /* keep {} */ }
  }
  if (res.ok && body.ok !== false) return { sent: true, channel: "telegram" };
  const desc = redact(body.description || "", secrets).slice(0, 120);
  if (res.status === 401) throw new ToolError("Telegram rejected the bot token (401 Unauthorized).", "The token in Settings is wrong or revoked. Do not retry; tell the user.");
  if (res.status === 403) throw new ToolError(`Telegram refused to send (403): ${desc || "bot blocked or not a member of the chat"}.`, "The user must press Start on the bot first. Do not retry.");
  if (res.status === 400) throw new ToolError(`Telegram rejected the message (400): ${desc || "bad request"}.`, "The chat id is probably wrong. Do not retry; tell the user.");
  if (res.status === 429) throw new ToolError("Telegram rate limit reached (429).", "Do not retry now; tell the user.");
  throw new ToolError(`Telegram failed with HTTP ${res.status}${desc ? `: ${desc}` : ""}.`, "Retry once; otherwise tell the user.");
}

export async function browserNotify(text, ctx = {}) {
  const api = ctx.chromeApi || (typeof chrome !== "undefined" ? chrome : null);
  if (!api?.notifications?.create) throw new ToolError("Chrome notifications are not available in this context.", "Use channel \"telegram\" or just answer in the reply.");
  await new Promise((resolve, reject) => {
    api.notifications.create({ type: "basic", iconUrl: "icons/icon128.png", title: "HN Pulse agent", message: String(text).slice(0, 300) }, (id) => {
      const err = api.runtime?.lastError;
      err ? reject(new ToolError(`Chrome notification failed: ${err.message}`, "Tell the user.")) : resolve(id);
    });
  });
  return { sent: true, channel: "browser" };
}

export async function notifyRun(args, ctx = {}) {
  // keep line breaks (bullets need them); drop other control characters
  const text = expandRefs(args.message).replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, " ").replace(/[ \t]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n{3,}/g, "\n\n").trim().slice(0, 1500);
  if (!text) throw new ToolError("The message is empty.", "Provide the text to send.");
  return args.channel === "browser" ? browserNotify(text, ctx) : sendTelegram(text, ctx);
}

export const notifyTool = {
  name: "notify",
  description: "Send a short message to the user's phone (Telegram) or as a Chrome notification. This reaches outside the app, so the user must approve every call, and you may use it ONLY when the user explicitly asked to be notified or sent something. Compose the message from data you have already retrieved, formatted for a phone: a bold title line like **Top 5 HN stories**, then one bullet per item starting with a dash and a space, containing the title, points and the URL. Keep it under 1500 characters.",
  parameters: {
    type: "object",
    properties: {
      message: { type: "string", description: "The text to send. Plain text, no secrets.", maxLength: 1500 },
      channel: { type: "string", description: "telegram (default) or browser.", enum: ["telegram", "browser"] },
    },
    required: ["message"],
  },
  confirm: true,
  run: notifyRun,
};
