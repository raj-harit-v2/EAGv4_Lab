import { sse, apiError } from "./sse.js";

// Same interface as claude.js. Extra options:
//   schema (OpenAPI-style object) + native=true  -> Gemini native JSON schema mode
//   extra (object)                               -> merged into generationConfig (e.g. thinking settings)
export async function stream({ key, model, system, messages, maxTokens = 16000, temperature = 0, onText, onFirst, signal, schema, native, extra }) {
  const t0 = performance.now();
  model = String(model).replace(/["',\s]/g, "").replace(/^models\//, "");
  const generationConfig = { maxOutputTokens: maxTokens, ...(extra || {}) };
  if (temperature !== null && temperature !== undefined) generationConfig.temperature = temperature;
  if (native && schema) { generationConfig.responseMimeType = "application/json"; generationConfig.responseSchema = schema; }
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`;
  const res = await fetch(url, {
    method: "POST", signal,
    headers: { "content-type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: messages.map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] })),
      generationConfig,
    }),
  });
  if (!res.ok) throw await apiError(res, "Gemini");
  let text = "", ttft = null, inTok = 0, outTok = 0, stopReason = null;
  for await (const d of sse(res)) {
    let j; try { j = JSON.parse(d); } catch { continue; }
    if (j.promptFeedback?.blockReason) throw new Error("Gemini blocked the prompt: " + j.promptFeedback.blockReason);
    if (j.candidates?.[0]?.finishReason) stopReason = j.candidates[0].finishReason;
    const parts = j.candidates?.[0]?.content?.parts || [];
    const chunk = parts.filter((p) => !p.thought && typeof p.text === "string").map((p) => p.text).join("");
    if (chunk) {
      if (ttft === null) { ttft = performance.now() - t0; if (onFirst) onFirst(ttft); }
      text += chunk; if (onText) onText(text);
    }
    if (j.usageMetadata) {
      inTok = j.usageMetadata.promptTokenCount ?? inTok;
      outTok = (j.usageMetadata.candidatesTokenCount || 0) + (j.usageMetadata.thoughtsTokenCount || 0);
    }
  }
  const total = performance.now() - t0;
  return { text, inTok, outTok, ttftMs: ttft ?? total, totalMs: total, stopReason };
}
