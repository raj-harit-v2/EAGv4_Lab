// Shared helpers for server-sent-event streaming and API errors.
export async function* sse(res) {
  const rd = res.body.getReader(), dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await rd.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).replace(/\r$/, "");
      buf = buf.slice(i + 1);
      if (line.startsWith("data:")) { const d = line.slice(5).trim(); if (d && d !== "[DONE]") yield d; }
    }
  }
  const tail = buf.trim();
  if (tail.startsWith("data:")) yield tail.slice(5).trim();
}

export async function apiError(res, name) {
  let d = "";
  try { d = (await res.json()).error?.message || ""; } catch {}
  const e = new Error(`${name} API ${res.status}. ${d}`.trim());
  e.status = res.status;
  return e;
}
