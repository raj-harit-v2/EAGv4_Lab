// Prompt, JSON schema, validator and incremental story scanner.
export const CAT = ["AI & Models", "Agents & Tooling", "Security", "Dev & Design", "Science", "Business & Opinion", "Other"];
export const TIERS = ["Act", "Evaluate", "Know", "Skip"];

export const SYSTEM_PROMPT = `You are a concise tech-news analyst writing for senior software engineers. You receive JSON: {"period": string, "stories": [{"id","title","domain","points","comments","when"}]}. Return ONLY valid JSON (no prose, no code fences) in exactly this shape:
{"stories":[{"id":number,"k":number,"tier":"Act|Evaluate|Know|Skip","s":string,"w":string,"m":boolean}],
 "themes":[{"name":string,"ids":number[]}],
 "summary":string,
 "top":{"id":number,"why":string}}
Rules:
- Return exactly one entry in "stories" for every input story id, in the same order, with no duplicates.
- k is the category index: 0 AI & Models, 1 Agents & Tooling, 2 Security, 3 Dev & Design, 4 Science, 5 Business & Opinion, 6 Other.
- tier: Act = affects a typical engineering stack or risk now; Evaluate = worth a spike; Know = useful context; Skip = curiosity.
- s is a 1-3 word short name (max 30 characters). w is one sentence of at most 25 words on what it is and why it matters. m is true only for a new model, model release or benchmark result.
- themes: 3 to 5 cross-story themes, each with the ids that belong to it.
- summary: 60 to 140 words, written to be read aloud: plain sentences, no lists, no symbols, no markdown, no URLs.
- top: the single most valuable story id and one sentence why.
- Base everything only on titles, domains, points and comments. Do not invent details, numbers or benchmark results.`;

export function buildInput(period, stories) {
  return { period, stories: stories.map((s) => ({ id: s.id, title: s.title, domain: s.domain, points: s.points, comments: s.comments, when: s.when })) };
}

// OpenAPI-style schema for Gemini native structured output (optional mode).
export const GEMINI_SCHEMA = {
  type: "OBJECT",
  properties: {
    stories: { type: "ARRAY", items: { type: "OBJECT", properties: {
      id: { type: "INTEGER" }, k: { type: "INTEGER" }, tier: { type: "STRING", enum: TIERS },
      s: { type: "STRING" }, w: { type: "STRING" }, m: { type: "BOOLEAN" } },
      required: ["id", "k", "tier", "s", "w", "m"] } },
    themes: { type: "ARRAY", items: { type: "OBJECT", properties: {
      name: { type: "STRING" }, ids: { type: "ARRAY", items: { type: "INTEGER" } } }, required: ["name", "ids"] } },
    summary: { type: "STRING" },
    top: { type: "OBJECT", properties: { id: { type: "INTEGER" }, why: { type: "STRING" } }, required: ["id", "why"] },
  },
  required: ["stories", "themes", "summary", "top"],
};

const words = (s) => s.trim().split(/\s+/).filter(Boolean).length;

// Returns a list of error strings (empty list = valid). inputIds = ids that were sent to the model.
export function validate(o, inputIds) {
  const e = [], ids = new Set(inputIds), push = (m) => { if (e.length < 12) e.push(m); };
  if (!o || typeof o !== "object" || Array.isArray(o)) return ["Top level must be a JSON object."];
  if (!Array.isArray(o.stories)) push('"stories" must be an array.');
  else {
    const seen = new Set();
    o.stories.forEach((s, i) => {
      const p = `stories[${i}]`;
      if (!s || typeof s !== "object") return push(`${p} must be an object.`);
      if (!Number.isInteger(s.id)) push(`${p}.id must be an integer.`);
      else if (!ids.has(s.id)) push(`${p}.id ${s.id} is not one of the input ids.`);
      else if (seen.has(s.id)) push(`${p}.id ${s.id} is duplicated.`);
      else seen.add(s.id);
      if (!Number.isInteger(s.k) || s.k < 0 || s.k > 6) push(`${p}.k must be an integer from 0 to 6.`);
      if (!TIERS.includes(s.tier)) push(`${p}.tier must be one of ${TIERS.join(", ")}.`);
      if (typeof s.s !== "string" || !s.s.trim() || s.s.length > 30) push(`${p}.s must be a non-empty string of at most 30 characters.`);
      if (typeof s.w !== "string" || !s.w.trim() || words(s.w) > 30) push(`${p}.w must be a non-empty sentence of at most 25 words.`);
      if (typeof s.m !== "boolean") push(`${p}.m must be a boolean.`);
    });
    const missing = inputIds.filter((id) => !seen.has(id));
    if (missing.length) push(`Missing stories for ids: ${missing.slice(0, 10).join(", ")}${missing.length > 10 ? "…" : ""}.`);
  }
  if (!Array.isArray(o.themes) || o.themes.length < 1 || o.themes.length > 6) push('"themes" must be an array of 1 to 6 items.');
  else o.themes.forEach((t, i) => {
    if (!t || typeof t.name !== "string" || !t.name.trim()) push(`themes[${i}].name must be a non-empty string.`);
    if (!Array.isArray(t?.ids) || !t.ids.length || t.ids.some((x) => !ids.has(x))) push(`themes[${i}].ids must be a non-empty array of input ids.`);
  });
  if (typeof o.summary !== "string" || words(o.summary) < 40 || words(o.summary) > 180) push('"summary" must be a string of about 60 to 140 words.');
  if (!o.top || !ids.has(o.top.id) || typeof o.top.why !== "string" || !o.top.why.trim()) push('"top" must be {id: an input id, why: non-empty string}.');
  return e;
}

// Pulls the first JSON object out of a model reply (tolerates code fences and stray text).
export function parseJsonLoose(text) {
  const t = text.replace(/```json|```/g, "");
  const a = t.indexOf("{"), b = t.lastIndexOf("}");
  if (a < 0 || b < a) throw new Error("No JSON object found in the reply.");
  const body = t.slice(a, b + 1);
  try { return JSON.parse(body); }
  catch (e) {
    const m = /position (\d+)/.exec(e.message), pos = m ? +m[1] : body.length;
    throw new Error(e.message + ` Text near the problem: «${body.slice(Math.max(0, pos - 60), pos + 30).replace(/\s+/g, " ")}»`);
  }
}

// Feed it the cumulative streamed text; it calls onStory(obj) once per completed story object.
export function storyScanner(onStory) {
  let i = -1, depth = 0, inStr = false, esc = false, start = -1, found = false, done = false;
  return (buf) => {
    if (done) return;
    if (!found) {
      const m = buf.indexOf('"stories"'); if (m < 0) return;
      const b = buf.indexOf("[", m); if (b < 0) return;
      found = true; i = b + 1;
    }
    for (; i < buf.length; i++) {
      const c = buf[i];
      if (inStr) { if (esc) esc = false; else if (c === "\\") esc = true; else if (c === '"') inStr = false; continue; }
      if (c === '"') { inStr = true; continue; }
      if (c === "{") { if (depth === 0) start = i; depth++; }
      else if (c === "}") { depth--; if (depth === 0 && start >= 0) { try { onStory(JSON.parse(buf.slice(start, i + 1))); } catch {} start = -1; } }
      else if (c === "]" && depth === 0) { done = true; return; }
    }
  };
}
