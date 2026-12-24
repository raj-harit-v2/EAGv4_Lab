// Tool-calling adapters. The loop talks to one interface; each adapter keeps the provider-native
// assistant turn in `raw` and resends it verbatim (this is what carries Gemini 3 thought signatures).
//
// Internal history items:
//   {role:"user", text}
//   {role:"assistant", text, toolCalls:[{id,name,args}], raw}
//   {role:"tool", results:[{id,name,ok,content}]}            content = JSON string sent to the model
//
// step() returns { text, toolCalls, stop, inTok, outTok, ttftMs, totalMs, raw, truncated }
//   stop: "end" | "tools" | "max_tokens" | "malformed" | "blocked"
import { sse, apiError } from "../providers/sse.js";
import { toGeminiSchema, toClaudeSchema } from "./validate.js";
import { sleepMs } from "./net.js";

const cleanModel = (m) => String(m || "").replace(/["',\s]/g, "").replace(/^models\//, "");
const parseExtra = (x) => {
  if (!x) return {};
  if (typeof x === "object") return x;
  try { const v = JSON.parse(x); return v && typeof v === "object" ? v : {}; } catch { return {}; }
};
const nowMs = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

async function postWithRetry(url, init, name, ctx) {
  const f = ctx.fetchImpl || globalThis.fetch, sleep = ctx.sleep || sleepMs;
  let last;
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await f(url, init);
    if (res.ok) return res;
    last = await apiError(res, name);
    if (![429, 500, 502, 503, 504].includes(res.status) || init.signal?.aborted) throw last;
    await sleep(1500 * (attempt + 1));
  }
  throw last;
}

// ---------------------------------------------------------------- Gemini
export function createGemini(settings, ctx = {}) {
  const model = cleanModel(settings.geminiModel || "gemini-3.1-flash-lite");
  const extra = parseExtra(settings.geminiExtra);
  const key = String(settings.geminiKey || "").trim();
  if (!key) throw new Error("Gemini API key is missing. Open Settings and paste it.");

  const toContents = (history) => history.map((m) => {
    if (m.role === "user") return { role: "user", parts: [{ text: m.text }] };
    if (m.role === "assistant") return { role: "model", parts: m.raw && m.raw.length ? m.raw : [{ text: m.text || "" }] };
    return {
      role: "user",
      parts: m.results.map((r) => {
        const fr = { name: r.name, response: r.ok ? { result: JSON.parse(r.content) } : { error: JSON.parse(r.content) } };
        if (r.id && !String(r.id).startsWith("local-")) fr.id = r.id; // only echo ids the API itself issued
        return { functionResponse: fr };
      }),
    };
  });

  async function step({ system, history, tools, noTools, maxTokens = 8192, signal, onText }) {
    const t0 = nowMs();
    const build = (withThinking) => {
      const generationConfig = { maxOutputTokens: maxTokens, ...extra };
      if (!withThinking) delete generationConfig.thinkingConfig;
      else if (!generationConfig.thinkingConfig) generationConfig.thinkingConfig = { thinkingLevel: "medium" };
      return {
        systemInstruction: { parts: [{ text: system }] },
        contents: toContents(history),
        tools: [{ functionDeclarations: tools.map((t) => ({ name: t.name, description: t.description, parameters: toGeminiSchema(t.parameters) })) }],
        toolConfig: { functionCallingConfig: { mode: noTools ? "NONE" : "AUTO" } },
        generationConfig,
      };
    };
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`;
    const send = (withThinking) => postWithRetry(url, { method: "POST", signal, headers: { "content-type": "application/json", "x-goog-api-key": key }, body: JSON.stringify(build(withThinking)) }, "Gemini", ctx);
    let res;
    try { res = await send(true); } catch (e) {
      // If this model rejects the thinking setting, retry once without it rather than failing the run.
      if (e.status === 400 && /thinking/i.test(e.message)) res = await send(false); else throw e;
    }
    const parts = [];
    let inTok = 0, outTok = 0, finish = null, ttft = null, block = null;
    for await (const d of sse(res)) {
      let j; try { j = JSON.parse(d); } catch { continue; }
      if (j.error) throw new Error(`Gemini stream error: ${j.error.message || JSON.stringify(j.error).slice(0, 120)}`);
      if (j.promptFeedback?.blockReason) block = j.promptFeedback.blockReason;
      const cand = j.candidates?.[0];
      if (cand?.finishReason) finish = cand.finishReason;
      for (const p of cand?.content?.parts || []) {
        if (p.thought === true) continue; // thought summaries are never resent
        const last = parts[parts.length - 1];
        if (typeof p.text === "string" && !p.functionCall) {
          if (p.text && ttft === null) ttft = nowMs() - t0;
          if (last && typeof last.text === "string" && !last.functionCall && !last.thoughtSignature) {
            last.text += p.text;
            if (p.thoughtSignature) last.thoughtSignature = p.thoughtSignature;
          } else parts.push({ ...p });
          if (onText) onText(parts.filter((x) => typeof x.text === "string").map((x) => x.text).join(""));
        } else parts.push({ ...p });
      }
      if (j.usageMetadata) {
        inTok = j.usageMetadata.promptTokenCount ?? inTok;
        outTok = (j.usageMetadata.candidatesTokenCount || 0) + (j.usageMetadata.thoughtsTokenCount || 0);
      }
    }
    const total = nowMs() - t0;
    const calls = parts.filter((p) => p.functionCall).map((p, i) => ({ id: p.functionCall.id || `local-${i}`, name: p.functionCall.name, args: p.functionCall.args || {} }));
    const text = parts.filter((p) => typeof p.text === "string").map((p) => p.text).join("");
    let stop = calls.length ? "tools" : "end";
    if (block || finish === "SAFETY" || finish === "PROHIBITED_CONTENT" || finish === "BLOCKLIST") stop = "blocked";
    else if (finish === "MALFORMED_FUNCTION_CALL" || finish === "UNEXPECTED_TOOL_CALL") stop = "malformed";
    else if (finish === "MAX_TOKENS") stop = "max_tokens";
    return { text, toolCalls: stop === "tools" ? calls : [], stop, finish, blockReason: block, inTok, outTok, ttftMs: ttft ?? total, totalMs: total, raw: parts };
  }
  return { provider: "gemini", model, step };
}

// ---------------------------------------------------------------- Claude
export function createClaude(settings, ctx = {}) {
  const model = cleanModel(settings.claudeModel || "claude-haiku-5-5");
  const extra = parseExtra(settings.claudeExtra);
  const key = String(settings.claudeKey || "").trim();
  if (!key) throw new Error("Claude API key is missing. Open Settings and paste it.");

  const toMessages = (history) => history.map((m) => {
    if (m.role === "user") return { role: "user", content: m.text };
    if (m.role === "assistant") return { role: "assistant", content: m.raw && m.raw.length ? m.raw : [{ type: "text", text: m.text || "…" }] };
    return { role: "user", content: m.results.map((r) => ({ type: "tool_result", tool_use_id: r.id, content: r.content, ...(r.ok ? {} : { is_error: true }) })) };
  });

  async function step({ system, history, tools, noTools, maxTokens = 8192, signal, onText }) {
    const t0 = nowMs();
    const body = {
      model, max_tokens: maxTokens, stream: true, system,
      thinking: { type: "disabled" },
      messages: toMessages(history),
      tools: tools.map((t) => ({ name: t.name, description: t.description, input_schema: toClaudeSchema(t.parameters) })),
      tool_choice: noTools ? { type: "none" } : { type: "auto" },
      ...extra,
    };
    const res = await postWithRetry("https://api.anthropic.com/v1/messages", {
      method: "POST", signal,
      headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true" },
      body: JSON.stringify(body),
    }, "Claude", ctx);
    const blocks = [];
    let inTok = 0, outTok = 0, stopReason = null, ttft = null;
    for await (const d of sse(res)) {
      let j; try { j = JSON.parse(d); } catch { continue; }
      if (j.type === "error") throw new Error(`Claude stream error: ${j.error?.message || "unknown"}`);
      if (j.type === "message_start") inTok = j.message?.usage?.input_tokens ?? 0;
      else if (j.type === "content_block_start") {
        const b = j.content_block || {};
        blocks[j.index] = b.type === "tool_use" ? { type: "tool_use", id: b.id, name: b.name, input: {}, _json: "" }
          : b.type === "thinking" ? { type: "thinking", thinking: "", signature: "" }
          : b.type === "text" ? { type: "text", text: b.text || "" } : { ...b };
      } else if (j.type === "content_block_delta") {
        const b = blocks[j.index], dl = j.delta || {};
        if (!b) continue;
        if (dl.type === "text_delta") { if (ttft === null) ttft = nowMs() - t0; b.text += dl.text; if (onText) onText(blocks.filter((x) => x && x.type === "text").map((x) => x.text).join("")); }
        else if (dl.type === "input_json_delta") b._json += dl.partial_json || "";
        else if (dl.type === "thinking_delta") b.thinking += dl.thinking || "";
        else if (dl.type === "signature_delta") b.signature += dl.signature || "";
      } else if (j.type === "message_delta") {
        if (j.delta?.stop_reason) stopReason = j.delta.stop_reason;
        if (j.usage?.output_tokens !== undefined) outTok = j.usage.output_tokens;
        if (j.usage?.input_tokens) inTok = j.usage.input_tokens;
      }
    }
    const total = nowMs() - t0;
    const raw = blocks.filter(Boolean).map((b) => {
      if (b.type !== "tool_use") return b;
      let input = {};
      try { input = b._json ? JSON.parse(b._json) : {}; } catch { b._bad = true; }
      return { type: "tool_use", id: b.id, name: b.name, input, _bad: b._bad };
    });
    const calls = raw.filter((b) => b.type === "tool_use").map((b) => ({ id: b.id, name: b.name, args: b.input, badJson: !!b._bad }));
    const cleanRaw = raw.map((b) => { const { _bad, ...r } = b; return r; });
    const text = cleanRaw.filter((b) => b.type === "text").map((b) => b.text).join("");
    let stop = calls.length ? "tools" : "end";
    if (stopReason === "max_tokens") stop = "max_tokens";
    else if (stopReason === "refusal") stop = "blocked";
    return { text, toolCalls: stop === "tools" ? calls : [], stop, finish: stopReason, inTok, outTok, ttftMs: ttft ?? total, totalMs: total, raw: cleanRaw };
  }
  return { provider: "claude", model, step };
}

export const createAdapter = (provider, settings, ctx) => (provider === "claude" ? createClaude(settings, ctx) : createGemini(settings, ctx));
