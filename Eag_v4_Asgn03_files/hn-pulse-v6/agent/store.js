// chrome.* wrappers shared by the agent page and the background worker.
export const chromeStorage = (c = globalThis.chrome) => ({
  get: async (k) => (await c.storage.local.get(k))[k],
  set: async (k, v) => { await c.storage.local.set({ [k]: v }); },
});

export const chromeAlarms = (c = globalThis.chrome) => ({
  create: async (name, info) => { await c.alarms.create(name, info); },
  clear: async (name) => { await c.alarms.clear(name); },
});

export const SETTING_KEYS = ["geminiKey", "geminiModel", "geminiExtra", "claudeKey", "claudeModel", "claudeExtra", "tgToken", "tgChat", "gpi", "gpo", "cpi", "cpo", "priceDate", "agentProvider"];
export const loadSettings = async (c = globalThis.chrome) => await c.storage.local.get(SETTING_KEYS);
export const secretsOf = (s) => [s.geminiKey, s.claudeKey, s.tgToken, s.tgChat].filter(Boolean);

// Dollar cost from token counts using the per-million prices saved in Settings. null when prices are not set.
export function costOf(provider, inTok, outTok, s) {
  const pi = Number(provider === "claude" ? s.cpi : s.gpi), po = Number(provider === "claude" ? s.cpo : s.gpo);
  if (!(pi > 0) || !(po > 0)) return null;
  return (inTok * pi + outTok * po) / 1e6;
}
