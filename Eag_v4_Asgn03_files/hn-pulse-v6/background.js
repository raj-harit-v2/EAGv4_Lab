// Service worker: opens the dashboard on icon click and runs background HN watches on chrome.alarms.
import { runWatch, loadWatches } from "./agent/watch.js";
import { chromeStorage, chromeAlarms, loadSettings } from "./agent/store.js";
import { DIGEST_KEY, DIGEST_ALARM, scheduleDigest, sendDigest, catchUpDigest } from "./agent/digest.js";

const digestCtx = async () => ({ storage: chromeStorage(), alarms: chromeAlarms(), settings: await loadSettings(), chromeApi: chrome });

chrome.action.onClicked.addListener(() => chrome.tabs.create({ url: chrome.runtime.getURL("dashboard.html") }));

// Alarms can be dropped when the browser restarts, so recreate any that are missing.
async function ensureAlarms() {
  const watches = await loadWatches(chromeStorage());
  for (const w of watches) {
    const name = `hnwatch:${w.id}`;
    if (!(await chrome.alarms.get(name))) await chrome.alarms.create(name, { periodInMinutes: Math.max(15, w.interval_minutes || 60) });
  }
}
async function startup() {
  await ensureAlarms();
  try { const c = await digestCtx(); await scheduleDigest(c); await catchUpDigest(c); } catch (e) { console.warn("digest startup failed:", e && e.message); }
}
chrome.runtime.onInstalled.addListener(startup);
chrome.runtime.onStartup.addListener(startup);
// Toggling the slider or changing day/time on the Agent page re-arms the alarm.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes[DIGEST_KEY]) digestCtx().then(scheduleDigest).catch((e) => console.warn("digest schedule failed:", e && e.message));
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === DIGEST_ALARM) {
    try { const c = await digestCtx(); await sendDigest(c); await scheduleDigest(c); } catch (e) { console.warn("weekly digest failed:", e && e.message); }
    return;
  }
  if (!alarm.name.startsWith("hnwatch:")) return;
  try {
    const settings = await loadSettings();
    await runWatch(alarm.name.slice(8), { storage: chromeStorage(), alarms: chromeAlarms(), settings, chromeApi: chrome });
  } catch (e) {
    // A failed check must not stop future checks; the next alarm tries again.
    console.warn("HN watch check failed:", e && e.message);
  }
});
