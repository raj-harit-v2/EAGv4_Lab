// Tool: hf_model_stats — Hugging Face Hub model listing (no key).
import { ToolError } from "./validate.js";
import { request, cleanText } from "./net.js";

export async function hfModels(args, ctx = {}) {
  const sort = args.sort || "downloads";
  const q = new URLSearchParams({ search: args.search, sort, direction: "-1", limit: String(args.limit ?? 5) });
  const res = await request(`https://huggingface.co/api/models?${q}`, { service: "Hugging Face", fetchImpl: ctx.fetchImpl, signal: ctx.signal });
  if (res.status === 429) throw new ToolError("Hugging Face is rate limiting requests (HTTP 429).", "Continue without it and say so.");
  if (!res.ok) throw new ToolError(`Hugging Face returned HTTP ${res.status}.`, "Retry once with a simpler search.");
  let data;
  try { data = await res.json(); } catch { throw new ToolError("Hugging Face returned a reply that is not JSON.", "Retry once."); }
  if (!Array.isArray(data)) throw new ToolError("Hugging Face returned an unexpected reply.", "Retry once.");
  const results = data.filter((m) => m && (m.id || m.modelId)).map((m) => {
    const id = m.id || m.modelId;
    return {
      ref: `HF:${id}`, model: cleanText(id, 120),
      downloads_30d: m.downloads ?? null, likes: m.likes ?? null,
      task: m.pipeline_tag || null, created: m.createdAt ? String(m.createdAt).slice(0, 10) : null,
      url: `https://huggingface.co/${id}`,
    };
  });
  const out = { search: args.search, sort, results };
  if (!results.length) out.note = "No models matched. Try a shorter name such as 'qwen' or 'kimi'.";
  return out;
}

export const hfTool = {
  name: "hf_model_stats",
  description: "Look up open-weight models on the Hugging Face Hub by name. Returns downloads (last 30 days), likes, task and creation date, with refs like HF:Qwen/Qwen3-8B. Use it for adoption numbers of open models (Qwen, Kimi, Llama, DeepSeek...).",
  parameters: {
    type: "object",
    properties: {
      search: { type: "string", description: "Model name fragment, e.g. 'qwen' or 'kimi'.", maxLength: 80 },
      sort: { type: "string", description: "downloads (default), likes or createdAt (newest).", enum: ["downloads", "likes", "createdAt"] },
      limit: { type: "integer", description: "Number of models (1-10). Default 5.", minimum: 1, maximum: 10 },
    },
    required: ["search"],
  },
  run: hfModels,
};
