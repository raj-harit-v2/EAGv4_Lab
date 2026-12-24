// Run log: ordered events + the conversation sent to the model + tool calls and results. Secrets are redacted.
import { redact } from "./net.js";

export function createLog({ task, provider, model, secrets = [], now = () => new Date() }) {
  const events = [];
  const t0 = now().getTime();
  const clean = (v) => JSON.parse(redact(JSON.stringify(v ?? null), secrets));
  return {
    events,
    add(evt) { events.push({ t: now().getTime() - t0, ...clean(evt) }); },
    toJSON({ history = [], summary = {} } = {}) {
      const conversation = history.map((m) => (m.role === "user" ? { role: "user", text: m.text }
        : m.role === "assistant" ? { role: "assistant", text: m.text || "", tool_calls: (m.toolCalls || []).map((c) => ({ id: c.id, name: c.name, args: c.args })) }
        : { role: "tool", results: m.results.map((r) => ({ name: r.name, ok: r.ok, content: r.content })) }));
      return clean({ app: "HN Pulse agent v6", provider, model, started: new Date(t0).toISOString(), task, summary, events, conversation });
    },
    toMarkdown({ history = [], summary = {} } = {}) {
      const L = [`# Agent run log`, ``, `- Task: ${task}`, `- Model: ${provider} / ${model}`, `- Started: ${new Date(t0).toISOString()}`];
      for (const [k, v] of Object.entries(summary)) L.push(`- ${k}: ${typeof v === "object" ? JSON.stringify(v) : v}`);
      L.push(``, `## Reasoning chain`, ``);
      for (const e of events) {
        const ts = `+${(e.t / 1000).toFixed(1)}s`;
        if (e.type === "llm") L.push(`### LLM call ${e.n} (${ts}) — ${e.inTok} in / ${e.outTok} out, ${Math.round(e.ms)} ms, stop: ${e.stop}`);
        else if (e.type === "thought") L.push(`**Thought:** ${e.text}`);
        else if (e.type === "tool_call") L.push(`**Tool call** \`${e.name}\` ${"```json"}\n${JSON.stringify(e.args)}\n${"```"}`);
        else if (e.type === "tool_result") L.push(`**Tool result** (${e.ok ? "ok" : "error"}, ${e.ms} ms)\n${"```json"}\n${JSON.stringify(e.ok ? e.result : { error: e.error, hint: e.hint }, null, 1).slice(0, 3000)}\n${"```"}`);
        else if (e.type === "confirm") L.push(`**Approval:** ${e.name} → ${e.approved ? "approved" : "denied"}`);
        else if (e.type === "verify") L.push(`**Verification:** ${e.ok ? "all citations matched tool results" : "unmatched citations: " + e.unknown.join(", ")}${e.untraced?.length ? `; numbers not found in tool results: ${e.untraced.join(", ")}` : ""}`);
        else if (e.type === "note") L.push(`_${e.text}_`);
        else if (e.type === "final") L.push(``, `## Final answer`, ``, e.text);
        L.push(``);
      }
      return redact(L.join("\n"), secrets);
    },
  };
}
