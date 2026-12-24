// Small JSON-schema-subset validator, model-readable errors, and schema converters for the two providers.
export class ToolError extends Error {
  constructor(message, hint = "") {
    super(message);
    this.name = "ToolError";
    this.hint = hint;
  }
}

const typeName = (v) => (Array.isArray(v) ? "array" : v === null ? "null" : typeof v);
const clip = (s, n = 60) => { s = String(s); return s.length > n ? s.slice(0, n) + "…" : s; };

export function describeParam(def) {
  let s = def.type;
  if (def.enum) s += `, one of ${def.enum.join(" | ")}`;
  if (def.minimum !== undefined || def.maximum !== undefined) s += `, ${def.minimum ?? "-inf"} to ${def.maximum ?? "inf"}`;
  return s;
}

export function usageLine(tool) {
  const p = tool.parameters.properties || {}, req = tool.parameters.required || [];
  const parts = Object.entries(p).map(([k, d]) => `${k}${req.includes(k) ? "" : "?"}: ${describeParam(d)}`);
  return `Usage: ${tool.name}(${parts.join(", ")})`;
}

// Returns { ok, errors, value }. Coerces obvious slips (numbers sent as strings, enum case) and
// reports everything else with a message the model can act on.
export function validateArgs(schema, args, toolName = "tool") {
  const errors = [], value = {};
  if (args === undefined || args === null) args = {};
  if (typeof args !== "object" || Array.isArray(args)) {
    return { ok: false, errors: [`Arguments for ${toolName} must be a JSON object, got ${typeName(args)}.`], value };
  }
  const props = schema.properties || {}, required = schema.required || [];
  for (const k of Object.keys(args)) {
    if (!Object.hasOwn(props, k)) errors.push(`Unknown argument "${k}". Allowed arguments: ${Object.keys(props).join(", ") || "(none)"}.`);
  }
  for (const [k, def] of Object.entries(props)) {
    let v = args[k];
    const empty = v === undefined || v === null || (typeof v === "string" && v.trim() === "" && !def.allowEmpty);
    if (empty) {
      if (required.includes(k)) errors.push(`Missing required argument "${k}" (${describeParam(def)}).`);
      else if (def.default !== undefined) value[k] = def.default;
      continue;
    }
    if ((def.type === "integer" || def.type === "number") && typeof v === "string" && !Number.isNaN(Number(v))) v = Number(v);
    if (def.type === "boolean" && typeof v === "string") { const l = v.toLowerCase(); if (l === "true") v = true; else if (l === "false") v = false; }
    if (def.type === "string" && typeof v === "number") v = String(v);
    const range = () => {
      if (def.minimum !== undefined && v < def.minimum) errors.push(`"${k}" must be at least ${def.minimum} (got ${v}).`);
      else if (def.maximum !== undefined && v > def.maximum) errors.push(`"${k}" must be at most ${def.maximum} (got ${v}).`);
      else return true;
      return false;
    };
    if (def.type === "string") {
      if (typeof v !== "string") { errors.push(`"${k}" must be a string, got ${typeName(v)}.`); continue; }
      v = v.trim();
      if (def.enum) {
        const hit = def.enum.find((e) => String(e).toLowerCase() === v.toLowerCase());
        if (hit === undefined) { errors.push(`"${k}" must be one of: ${def.enum.join(", ")} (got "${clip(v)}").`); continue; }
        v = hit;
      }
      if (def.maxLength && v.length > def.maxLength) { errors.push(`"${k}" is too long (${v.length} characters; maximum ${def.maxLength}). Shorten it.`); continue; }
    } else if (def.type === "integer") {
      if (typeof v !== "number" || !Number.isInteger(v)) { errors.push(`"${k}" must be an integer, got ${clip(JSON.stringify(v))}.`); continue; }
      if (!range()) continue;
    } else if (def.type === "number") {
      if (typeof v !== "number" || !Number.isFinite(v)) { errors.push(`"${k}" must be a number, got ${clip(JSON.stringify(v))}.`); continue; }
      if (!range()) continue;
    } else if (def.type === "boolean") {
      if (typeof v !== "boolean") { errors.push(`"${k}" must be true or false, got ${clip(JSON.stringify(v))}.`); continue; }
    } else if (def.type === "array") {
      if (!Array.isArray(v)) { errors.push(`"${k}" must be an array, got ${typeName(v)}.`); continue; }
    }
    value[k] = v;
  }
  return { ok: errors.length === 0, errors, value };
}

// Ranges live in the descriptions; the wire schemas stay minimal so neither API rejects unknown keywords.
export function toGeminiSchema(s) {
  const out = {};
  if (s.type) out.type = String(s.type).toUpperCase();
  if (s.description) out.description = s.description;
  if (s.enum) out.enum = s.enum.map(String);
  if (s.properties) out.properties = Object.fromEntries(Object.entries(s.properties).map(([k, v]) => [k, toGeminiSchema(v)]));
  if (s.required && s.required.length) out.required = s.required;
  if (s.items) out.items = toGeminiSchema(s.items);
  return out;
}

export function toClaudeSchema(s) {
  const out = {};
  if (s.type) out.type = s.type;
  if (s.description) out.description = s.description;
  if (s.enum) out.enum = s.enum;
  if (s.properties) out.properties = Object.fromEntries(Object.entries(s.properties).map(([k, v]) => [k, toClaudeSchema(v)]));
  if (s.required && s.required.length) out.required = s.required;
  if (s.items) out.items = toClaudeSchema(s.items);
  return out;
}
