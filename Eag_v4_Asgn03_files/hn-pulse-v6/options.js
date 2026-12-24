const $ = (id) => document.getElementById(id);
const F = { gk: "geminiKey", gm: "geminiModel", gx: "geminiExtra", ck: "claudeKey", cm: "claudeModel", cx: "claudeExtra", mt: "maxTokens", gpi: "gpi", gpo: "gpo", cpi: "cpi", cpo: "cpo", pd: "priceDate", tt: "tgToken", tc: "tgChat" };
chrome.storage.local.get(Object.values(F), (s) => { for (const [id, k] of Object.entries(F)) $(id).value = s[k] ?? ""; });
$("save").addEventListener("click", () => {
  for (const [id, label] of [["gx", "Gemini extra generationConfig"], ["cx", "Claude extra request fields"]]) {
    const v = $(id).value.trim();
    if (v) { try { JSON.parse(v); } catch { $("msg").textContent = label + " is not valid JSON."; return; } }
  }
  const o = { cache: {} };
  for (const [id, k] of Object.entries(F)) o[k] = $(id).value.trim();
  for (const k of ["geminiModel", "claudeModel"]) o[k] = o[k].replace(/["',\s]/g, "").replace(/^models\//, "");
  chrome.storage.local.set(o, () => { $("msg").textContent = "Saved. Cached results were cleared."; setTimeout(() => ($("msg").textContent = ""), 2500); });
});

// Telegram test: uses the values currently typed in the form (saved or not).
import { sendTelegram } from "./agent/notify.js";
$("tgtest").addEventListener("click", async () => {
  const m = $("tgmsg"); m.textContent = "Sending…";
  try { await sendTelegram("HN Pulse test message", { settings: { tgToken: $("tt").value.trim(), tgChat: $("tc").value.trim() } }); m.textContent = "Sent. Check Telegram."; }
  catch (e) { m.textContent = e.message + (e.hint ? " " + e.hint : ""); }
});
