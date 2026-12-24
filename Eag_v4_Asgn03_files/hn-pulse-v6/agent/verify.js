// Deterministic answer checker: every [KIND:id] citation must match a ref that a tool actually returned.
const CITE = /\[(HN|TREND|ARXIV|HF|CALC|WATCH):([^\]\s]+)\]/g;

export function collectRefs(trace) {
  const refs = new Set(), numbers = new Set();
  const walk = (v) => {
    if (Array.isArray(v)) return v.forEach(walk);
    if (v && typeof v === "object") {
      if (typeof v.ref === "string") refs.add(v.ref);
      for (const x of Object.values(v)) walk(x);
    } else if (typeof v === "number" && Number.isFinite(v)) numbers.add(String(v));
    else if (typeof v === "string") for (const m of v.matchAll(/\d[\d,.]*/g)) numbers.add(m[0].replace(/,/g, ""));
  };
  for (const t of trace) if (t.type === "tool_result" && t.ok) walk(t.result);
  return { refs, numbers };
}

// A rounded figure in the prose (38.38 for 38.3795...) counts as traced if rounding a tool number to the same decimals gives it.
function roundedMatch(raw, numbers) {
  const x = Number(raw), d = (raw.split(".")[1] || "").length;
  if (!Number.isFinite(x)) return false;
  for (const n of numbers) { const v = Number(n); if (Number.isFinite(v) && Math.abs(v) >= 1 && Number(v.toFixed(d)) === x) return true; }
  return false;
}

export function verifyAnswer(text, trace) {
  const { refs, numbers } = collectRefs(trace);
  const cited = [...String(text).matchAll(CITE)].map((m) => `${m[1]}:${m[2]}`);
  const unique = [...new Set(cited)];
  const unknown = unique.filter((c) => !refs.has(c));
  // Soft check: larger numbers in the prose that appear in no tool result (rounded or derived values are normal, so this only warns).
  const stripped = String(text).replace(CITE, " ");
  const untraced = [];
  for (const m of stripped.matchAll(/\b\d[\d,]*(?:\.\d+)?%?/g)) {
    const raw = m[0].replace(/,/g, "").replace(/%$/, "");
    if (raw.replace(".", "").length < 3) continue;
    if (/^(19|20)\d\d$/.test(raw)) continue;
    if (!numbers.has(raw) && !numbers.has(String(Number(raw))) && !roundedMatch(raw, numbers)) untraced.push(m[0]);
  }
  // Guard against "I sent it" when no notify call actually succeeded.
  const sentOk = trace.some((t) => t.type === "tool_result" && t.ok && t.name === "notify");
  const claimsSent = !sentOk && /\b(i(?:'ve| have)?\s+sent|has been sent|was sent|message sent|sent (?:it |you |the )|notified you|notification (?:was )?sent|delivered)\b/i.test(stripped) && !/\b(not sent|wasn'?t sent|was not sent|didn'?t send|did not send|denied|not been sent|could not send|couldn'?t send|failed)\b/i.test(stripped);
  const toolRan = trace.some((t) => t.type === "tool_result");
  return {
    ok: unknown.length === 0,
    cited: unique.length, unknown, untraced: [...new Set(untraced)].slice(0, 8),
    uncited: toolRan && unique.length === 0, claimsSent,
  };
}
