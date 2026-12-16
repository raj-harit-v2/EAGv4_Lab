# HN Pulse v5

Hacker News briefing dashboard (Chrome extension, Manifest V3, no build step) with **streaming**, **schema-validated JSON with one retry**, and a **two-model evaluation page**.

## What is new in v5 (Assignment 2)
| Requirement | Where |
|---|---|
| Connect to Gemini Flash / Claude Haiku | `providers/gemini.js`, `providers/claude.js`; model picker on the dashboard; IDs set in Settings |
| Streaming | Both providers stream (SSE). Story cards appear one by one as each JSON object completes (`storyScanner` in `schema.js`) |
| JSON that follows a schema + validation | `schema.js`: prompt contract, `validate()` with semantic checks (ids exist, no duplicates, none missing, enums, length limits). Optional Gemini native schema mode |
| Retry once with the error message | `pipeline.js`: on failure, sends the bad reply plus the exact error list back, once |
| Baseline on two models | `eval.html` + `fixtures.json` (14 frozen batches). Produces the results table and `RESULTS.md` |

Still included from v4: 1 week to 12 months history (HN Algolia), clickable charts, detail drawer, "My focus" ranking, 1.25x audio summary, model watch.

## Gold $ panel and results history
- The gold **$** button (top right of the dashboard) opens charts built from your saved Eval runs: bars per model for success, first-try valid, retry used, median and p95 latency, time to first token, cost per run and tokens per run. Click a bar for per-fixture results and error messages.
- Every Eval run is saved with its date, models, settings and prices (kept in `chrome.storage.local`, last 50 runs). Choose **Trend across all runs** to see lines over time; click a point to open that run.
- **Download history JSON** writes `results-raw.json` (all runs, dated). **Load JSON (merge)** merges a saved file back in, so history survives a browser reset. Put `results-raw.json` in your repository next to `RESULTS.md`.

## Install (MacBook)
1. Unzip `hn-pulse-v5.zip` somewhere permanent (e.g. `~/Documents/hn-pulse-v5`).
2. Chrome -> `chrome://extensions` -> **Developer mode** on -> **Load unpacked** -> pick the `hn-pulse-v5` folder.
3. Right-click the extension icon -> **Options**. Enter:
   - Gemini key (https://aistudio.google.com/apikey) and Gemini model ID (default `gemini-3.8-flash`)
   - Claude key (https://console.anthropic.com) and Claude model ID (default `claude-haiku-5-5`)
   - Prices per 1M tokens for both models and the date you copied them (needed for the cost column)
4. Click the icon to open the dashboard. After editing any file, press reload on the extension card.

Never commit or screenshot keys. They live only in `chrome.storage.local`.

## Try it
- **Streaming + validation:** pick a model, press **Refresh**. Cards fill in while the reply streams; the badge shows "Valid on first try", first-token time, total time, tokens and cost.
- **Retry demo:** tick **Test retry**, press Refresh. The first reply is deliberately invalid; the badge shows "Fixed on retry" and the first-try errors.
- **Evaluation:** click **Eval**, choose configurations, **Run evaluation**, then **Download RESULTS.md**.

## Evaluation design
- Same 14 fixtures for every model (8 real HN batches from one snapshot, 6 synthetic hard cases), temperature 0 for Gemini (omitted for Claude, which deprecates it on newer models), max 6000 output tokens, calls interleaved by fixture, 1.5 s delay, backoff on 429/5xx.
- Metrics: success (valid after at most one retry), valid on first try, retry used, median and p95 total latency, median time to first token, tokens, cost.
- "Forced retry" rows ask for an invalid first reply to prove the retry path works.
- Optional: Gemini native schema mode (needs `responseSchema` support for your model; if the API rejects it, leave it unchecked and note that in your results).

## Notes and limits
- Tested here against simulated Gemini and Claude streams (valid, invalid, retry, 429, special characters, partial chunks). **Not yet run against the live APIs**; the first real run is the real test.
- **Claude Haiku 5.5 thinks by default** (adaptive thinking). That delays the first token and spends output tokens, so v5 sends `{"thinking":{"type":"disabled"}}` unless you override it in Settings. To allow it, use `{"thinking":{"type":"adaptive"},"output_config":{"effort":"low"}}`. Claude requests never send `temperature` (deprecated on newer Claude models).
- **Truncation:** if a reply stops at the output limit (`max_tokens` / `MAX_TOKENS`) it is reported as "cut off", not as a JSON error. The single retry then asks for a shorter reply with double the token budget. The default limit is 16000 tokens (Settings -> Max output tokens).
- Gemini "thinking" can add output tokens and latency. To keep runs comparable, paste a thinking setting into Settings -> extra generationConfig (check Google's docs for your model's parameter) and record it in RESULTS.md.
- Claude sees titles, domains, points and comment counts only, not article text.
- Fill in the Notes section of `RESULTS.md` yourself: failures, most common validation errors, and which model you would pick.

## Repository layout
```
manifest.json  background.js  options.html/js
dashboard.html/js/css          # UI, streaming render, validation badge, model picker
providers/  gemini.js claude.js sse.js
schema.js   pipeline.js        # schema, validator, scanner, retry
eval.html/js  fixtures.json    # evaluation
history.js  usd.js             # dated run history + gold $ results panel
RESULTS.md                     # replace with the generated file
```
