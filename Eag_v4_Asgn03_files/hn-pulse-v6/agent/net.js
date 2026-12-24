// One place for HTTP: timeouts, friendly network errors, secret redaction.
import { ToolError } from "./validate.js";

export const redact = (text, secrets = []) => {
  let s = String(text ?? "");
  for (const x of secrets) if (x && String(x).length >= 5) s = s.split(String(x)).join("[REDACTED]");
  return s;
};

export async function request(url, { service, method = "GET", headers, body, timeoutMs = 15000, fetchImpl, signal, secrets = [] } = {}) {
  const f = fetchImpl || globalThis.fetch;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  const onAbort = () => ctl.abort();
  if (signal) signal.addEventListener("abort", onAbort, { once: true });
  try {
    return await f(url, { method, headers, body, signal: ctl.signal });
  } catch (e) {
    if (signal?.aborted) throw e; // the user pressed Stop: not a tool failure
    if (e && e.name === "AbortError") {
      throw new ToolError(`${service} did not answer within ${Math.round(timeoutMs / 1000)} seconds.`, "Retry once; if it fails again, continue without this source and say so.");
    }
    throw new ToolError(`Could not reach ${service} (network error: ${redact(e && e.message, secrets).slice(0, 80)}).`, "Retry once; if it fails again, continue without this source and say so.");
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener("abort", onAbort);
  }
}

export const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));
export const cleanText = (s, n = 200) => String(s ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, n);
export const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return "news.ycombinator.com"; } };
