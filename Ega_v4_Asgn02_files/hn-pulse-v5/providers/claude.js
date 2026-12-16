import { sse, apiError } from "./sse.js";

// stream({key, model, system, messages, maxTokens, temperature, onText, onFirst, signal})
// -> {text, inTok, outTok, ttftMs, totalMs}
export async function stream({ key, model, system, messages, maxTokens = 16000, onText, onFirst, signal, extra }) {
  const t0 = performance.now();
  const body = { ...(extra || {}), model, max_tokens: maxTokens, system, messages, stream: true };
  // temperature is intentionally not sent: newer Claude models reject it as deprecated.
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST", signal,
    headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01",
      "anthropic-dangerous-direct-browser-access": "true" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw await apiError(res, "Claude");
  let text = "", ttft = null, inTok = 0, outTok = 0, stopReason = null;
  for await (const d of sse(res)) {
    let j; try { j = JSON.parse(d); } catch { continue; }
    if (j.type === "content_block_delta" && j.delta?.type === "text_delta") {
      if (ttft === null) { ttft = performance.now() - t0; if (onFirst) onFirst(ttft); }
      text += j.delta.text; if (onText) onText(text);
    } else if (j.type === "message_start") inTok = j.message?.usage?.input_tokens || 0;
    else if (j.type === "message_delta") { outTok = j.usage?.output_tokens ?? outTok; stopReason = j.delta?.stop_reason || stopReason; }
    else if (j.type === "error") throw new Error("Claude stream error: " + (j.error?.message || "unknown"));
  }
  const total = performance.now() - t0;
  return { text, inTok, outTok, ttftMs: ttft ?? total, totalMs: total, stopReason };
}
