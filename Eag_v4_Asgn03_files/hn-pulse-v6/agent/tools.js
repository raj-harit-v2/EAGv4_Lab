// Tool registry. Every tool: name, description, JSON-schema parameters, run(args, ctx). Errors become model-readable results.
import { ToolError, validateArgs, usageLine } from "./validate.js";
import { hnTool } from "./hn.js";
import { arxivTool } from "./arxiv.js";
import { hfTool } from "./hf.js";
import { notifyTool } from "./notify.js";
import { watchTool } from "./watch.js";
import { calcTool } from "./calc.js";
import { trendsTool } from "./trends.js";

export const calcToolDef = {
  name: "calc",
  description: "Exact calculator. Use it for ALL arithmetic, percentages, growth, averages and sequences; never compute numbers yourself. Supports + - * / % ^, parentheses, [lists], pi, e, and functions: sum, mean, median, stdev, min, max, prod, count, abs, sqrt, exp, ln, log10, log2, log(x, base), pow, round(x, digits), pct(part, whole), pctchange(old, new), fib(n) (1,1,2,3,...), fib0(n) (0,1,1,2,...), range(a, b, step). Functions work element-wise on lists, so sum(exp(fib(6))) is valid.",
  parameters: {
    type: "object",
    properties: { expression: { type: "string", description: "e.g. 'sum(exp(fib(10)))' or 'pctchange(120, 150)'.", maxLength: 600 } },
    required: ["expression"],
  },
  run: (args, ctx) => calcTool(args.expression, ctx),
};

// Every tool accepts an optional one-sentence "why". It is shown in the reasoning chain and logged, but never passed to the tool.
const WHY = { type: "string", description: "One short sentence: why this call is needed for the user's task.", maxLength: 200 };
const withWhy = (t) => ({ ...t, parameters: { ...t.parameters, properties: { ...t.parameters.properties, why: WHY } } });
export const ALL_TOOLS = [hnTool, trendsTool, arxivTool, calcToolDef, hfTool, notifyTool, watchTool].map(withWhy);
export const getTool = (name) => ALL_TOOLS.find((t) => t.name === name);

export function enabledTools(names) {
  const set = names ? new Set(names) : null;
  return ALL_TOOLS.filter((t) => !set || set.has(t.name));
}

// Validate, run, and always return { ok, result | error, hint, ms }. Never throws except on user abort.
export async function executeTool(name, rawArgs, ctx = {}, tools = ALL_TOOLS) {
  const t0 = Date.now();
  const tool = tools.find((t) => t.name === name);
  if (!tool) return { ok: false, error: `Unknown tool "${name}". Available tools: ${tools.map((t) => t.name).join(", ")}.`, ms: 0 };
  const v = validateArgs(tool.parameters, rawArgs, name);
  if (!v.ok) return { ok: false, error: `Invalid arguments for ${name}: ${v.errors.join(" ")}`, hint: usageLine(tool), ms: 0 };
  try {
    const { why, ...clean } = v.value; void why;
    const result = await tool.run(clean, ctx);
    return { ok: true, result, ms: Date.now() - t0 };
  } catch (e) {
    if (ctx.signal?.aborted) throw e;
    if (e instanceof ToolError) return { ok: false, error: e.message, hint: e.hint, ms: Date.now() - t0 };
    return { ok: false, error: `${name} failed unexpectedly: ${String(e && e.message).slice(0, 160)}`, hint: "Try a different approach or tell the user.", ms: Date.now() - t0 };
  }
}
