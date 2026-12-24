// stream -> parse -> validate -> retry once with the validation errors.
import * as gemini from "./providers/gemini.js";
import * as claude from "./providers/claude.js";
import { SYSTEM_PROMPT, GEMINI_SCHEMA, validate, parseJsonLoose, storyScanner } from "./schema.js";

export const PROVIDERS = { gemini, claude };

// Forces an invalid first reply so the retry path can be demonstrated and tested.
const SABOTAGE = `\n\nTEST MODE: in your reply, set the tier of the first story to the invalid value "Urgent" and leave out the "w" field of the second story.`;

export async function runStructured({ provider, key, model, input, onText, onFirst, onStory, forceBad = false, native = false, extra, signal, maxTokens = 16000 }) {
  const impl = PROVIDERS[provider];
  // Long HN ids are easy for a model to mis-copy, so the model sees ids 1..N and we map back afterwards.
  const toReal = new Map(input.stories.map((s, i) => [i + 1, s.id]));
  const modelInput = { ...input, stories: input.stories.map((s, i) => ({ ...s, id: i + 1 })) };
  const inputIds = [...toReal.keys()];
  const base = JSON.stringify(modelInput);
  const mapStory = (o) => (toReal.has(o.id) ? { ...o, id: toReal.get(o.id) } : null);
  const attempts = [];
  let messages = [{ role: "user", content: forceBad ? base + SABOTAGE : base }];
  let parsed = null, errors = [];

  let budget = maxTokens;
  for (let n = 0; n < 2; n++) {
    const scan = n === 0 && onStory ? storyScanner((o) => { const m = mapStory(o); if (m) onStory(m); }) : null;
    const r = await impl.stream({
      key, model, system: SYSTEM_PROMPT, messages, maxTokens: budget, temperature: 0, signal, schema: GEMINI_SCHEMA, native, extra,
      onFirst: n === 0 ? onFirst : undefined,
      onText: (t) => { if (onText) onText(t, n); if (scan) scan(t); },
    });
    const cut = r.stopReason === "max_tokens" || r.stopReason === "MAX_TOKENS";
    if (cut) { parsed = null; errors = [`Reply was cut off at the output limit (${budget} tokens), probably because reasoning used part of the budget.`]; }
    else {
      try { parsed = parseJsonLoose(r.text); errors = validate(parsed, inputIds); }
      catch (e) { parsed = null; errors = ["Reply was not valid JSON: " + e.message]; }
    }
    attempts.push({ ...r, errors, cut });
    if (!errors.length) break;
    if (n === 0) {
      if (cut) { // do not resend a huge broken reply; ask again more briefly with a larger budget
        budget = Math.min(budget * 2, 64000);
        messages = [{ role: "user", content: messages[0].content + "\n\nIMPORTANT: a previous attempt was cut off. Return the complete JSON again, keeping every w under 15 words and the summary under 90 words." }];
      } else messages = [...messages, { role: "assistant", content: r.text },
        { role: "user", content: "Your previous reply was invalid:\n- " + errors.join("\n- ") + "\nReturn the corrected JSON only, following the schema exactly. Do not change anything that was already correct." }];
    }
  }
  const ok = errors.length === 0;
  let real = null;
  if (ok) {
    const mapIds = (a) => a.map((x) => toReal.get(x));
    real = { ...parsed, stories: parsed.stories.map((s) => ({ ...s, id: toReal.get(s.id) })),
      themes: parsed.themes.map((t) => ({ ...t, ids: mapIds(t.ids) })), top: { ...parsed.top, id: toReal.get(parsed.top.id) } };
  }
  return {
    ok, parsed: real, errors,
    validFirstTry: attempts[0].errors.length === 0, usedRetry: attempts.length > 1,
    attempts,
    ttftMs: attempts[0].ttftMs,
    totalMs: attempts.reduce((a, x) => a + x.totalMs, 0),
    inTok: attempts.reduce((a, x) => a + x.inTok, 0),
    outTok: attempts.reduce((a, x) => a + x.outTok, 0),
  };
}

export function costOf(inTok, outTok, priceIn, priceOut) {
  if (!(priceIn >= 0) || !(priceOut >= 0) || priceIn === "" || priceOut === "") return null;
  return (inTok * priceIn + outTok * priceOut) / 1e6;
}

// Provider-specific request extras. Claude Haiku 5.5 thinks by default, which uses output tokens and
// delays the first token, so thinking is switched off unless Settings say otherwise.
export function extraFor(provider, cfg) {
  const raw = provider === "gemini" ? cfg.geminiExtra : cfg.claudeExtra;
  if (raw) { try { return JSON.parse(raw); } catch { /* fall through */ } }
  return provider === "claude" ? { thinking: { type: "disabled" } } : undefined;
}
export const maxTokensFor = (cfg) => Math.max(1000, parseInt(cfg.maxTokens, 10) || 16000);
