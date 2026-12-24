// Tiny test harness + fake network helpers (no live API is touched by any test).
import assert from "node:assert/strict";

const results = [];
export async function test(name, fn) {
  try { await fn(); results.push([true, name]); console.log("  ok   " + name); }
  catch (e) { results.push([false, name, e]); console.log("  FAIL " + name + "\n       " + String(e && e.message).split("\n").join("\n       ")); }
}
export const summary = () => {
  const bad = results.filter((r) => !r[0]).length;
  console.log(`\n${results.length - bad}/${results.length} passed`);
  return bad;
};
export { assert };

export const sseBody = (events) => events.map((e) => `data: ${typeof e === "string" ? e : JSON.stringify(e)}\n\n`).join("");
export const sseResponse = (events, status = 200) => new Response(sseBody(events), { status, headers: { "content-type": "text/event-stream" } });
export const jsonResponse = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json" } });
export const textResponse = (t, status = 200) => new Response(t, { status });

// Router fake fetch: routes = [[regex, handler(url, init, callIndex)]]; records every request.
export function fakeFetch(routes) {
  const calls = [];
  const f = async (url, init = {}) => {
    const rec = { url: String(url), init, body: init.body ? safeJson(init.body) : null };
    calls.push(rec);
    for (const [re, h] of routes) if (re.test(rec.url)) return h(rec, calls.filter((c) => re.test(c.url)).length - 1);
    return new Response("no route: " + rec.url, { status: 599 });
  };
  f.calls = calls;
  return f;
}
const safeJson = (s) => { try { return JSON.parse(s); } catch { return s; } };

// A Gemini streaming reply: each element of `chunks` is an array of parts (or a full chunk object).
export const gem = (parts, { finish = "STOP", usage = { promptTokenCount: 100, candidatesTokenCount: 20, thoughtsTokenCount: 5 } } = {}) =>
  sseResponse([{ candidates: [{ content: { role: "model", parts }, finishReason: finish }], usageMetadata: usage }]);

export const memStorage = () => {
  const m = new Map();
  return { get: async (k) => (m.has(k) ? structuredClone(m.get(k)) : undefined), set: async (k, v) => void m.set(k, structuredClone(v)), _m: m };
};

export const hnPayload = (hits, nbHits) => ({ hits, nbHits: nbHits ?? hits.length });
export const hit = (id, title, points, comments = 10, url = "https://example.com/x", created = "2026-12-10T10:00:00.000Z") => ({ objectID: String(id), title, points, num_comments: comments, url, created_at: created });

export const atomEntry = (id, title, summary = "An abstract.", cat = "cs.CL") => `<entry><id>http://arxiv.org/abs/${id}v2</id><updated>2026-12-01T00:00:00Z</updated><published>2026-11-30T12:00:00Z</published><title>${title}</title><summary>${summary}</summary><author><name>Ada Lovelace</name></author><author><name>Alan Turing</name></author><arxiv:primary_category xmlns:arxiv="http://arxiv.org/schemas/atom" term="${cat}" scheme="http://arxiv.org/schemas/atom"/></entry>`;
export const atomFeed = (entries, total) => `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom" xmlns:opensearch="http://a9.com/-/spec/opensearch/1.1/"><opensearch:totalResults>${total ?? entries.length}</opensearch:totalResults>${entries.join("")}</feed>`;
