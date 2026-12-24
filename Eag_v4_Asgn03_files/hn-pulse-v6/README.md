# HN Pulse Agent

> A Chrome extension (Manifest V3, no build step) that turns Hacker News into a briefing dashboard **and** a tool-using research agent. The agent runs an LLM in a loop, shows every reasoning step and tool call, and verifies its answer against the tool results.

![manifest](https://img.shields.io/badge/manifest-v3-blue) ![tests](https://img.shields.io/badge/tests-87%20unit%20%2B%2017%20UI-brightgreen) ![build](https://img.shields.io/badge/build-6.1.0-orange) ![deps](https://img.shields.io/badge/runtime%20deps-none-lightgrey)

| | |
|---|---|
| **Primary model** | Gemini 3.1 Flash-Lite (`gemini-3.1-flash-lite`), optional Claude Haiku |
| **Agent** | Native function calling, full history on every call, 7 custom tools, citation verifier |
| **Dashboard** | Full-width charts, topic × time heatmap, model-watch cards with trend sparklines |
| **Automation** | Background watches and a weekly Telegram digest (slider) |
| **Safety** | Human approval before any external send, untrusted tool output, keys only in `chrome.storage.local` |

---

## Contents
1. [Architecture](#architecture) · 2. [Agent loop](#agent-loop) · 3. [Tools](#tools) · 4. [Examples and tool usage](#examples-and-tool-usage) · 5. [Dashboard](#dashboard) · 6. [Search and focus recipes](#search-and-focus-recipes) · 7. [Telegram: weekly digest and watches](#telegram-weekly-digest-and-watches) · 8. [Security model](#security-model) · 9. [Install](#install-macos) · 10. [Logs](#logs-for-the-submission) · 11. [Testing](#testing) · 12. [Repository layout](#repository-layout) · 13. [Limitations](#limitations)

---

## Architecture

```
 Task ──► Agent page ──► loop.js ──► Gemini / Claude (function calling)
              ▲              │  ▲
   reasoning chain           ▼  │ results (untrusted data)
   + approval card     ┌─ tools.js ─────────────────────────────────┐
                       │ hn_search  hn_trends  arxiv_search  calc   │
                       │ hf_model_stats │ notify* │ watch_create*   │
                       └────────────────────────────────────────────┘
                                         * needs your Approve click
 background.js (alarms) ──► watches + weekly digest ──► Telegram / Chrome notification
```

## Agent page layout
Every tool call in the chain has a **Full result** that opens as a readable list with clickable links (story and discussion links, arXiv papers, Hugging Face models, trend tables); the raw JSON is one more click away under **Raw JSON**. Links open only for http(s) addresses.

Controls (task, examples, saved runs, digest, watches) are on the left. The **results panel** is on the right and stays in view while you scroll: the verified answer, a **calculation breakdown** (each operation of every `calc` call, the formula behind `pct`, `pctchange` and `mean`, and the arithmetic behind each `hn_trends` percentage), then the full reasoning chain. Everything stays on the same page.

## Agent loop
Implemented in `agent/loop.js`.

1. `history = [task]`. Call the model with the full history and all tool schemas.
2. If the model requests tools, run them: read-only tools in parallel, tools that reach outside one at a time after your **Approve** click. Append each call and result to the history and call the model again.
3. Stop when the model answers without tools, or at 8 LLM steps / 14 tool calls (tools are then switched off and the model must answer).
4. **Verify**: every `[HN:id]`, `[TREND:period]`, `[ARXIV:id]`, `[HF:model]`, `[CALC:n]` and `[WATCH:id]` citation must match a reference a tool actually returned. A mismatch gives the model one repair round. The page shows a verified or warning badge. Numbers in the answer that no tool returned raise a soft warning.

**Guards**

| Guard | Behaviour |
|---|---|
| Tool errors | Returned to the model as results with a hint, so it can fix its arguments |
| Incomplete drafts | If the task asks for the top N stories and a `notify` draft lists fewer than N, it is sent back to the model **before** you are asked to approve (once per run), so you only see complete messages |
| Digest without trend | A digest message with no percentages is sent back (before approval) with instructions to call `hn_trends` for the same number of days and end with a trend footer: story volume change and AI share |
| Duplicate calls | Identical repeat calls are refused (the `why` field is ignored) |
| Result size | Trimmed to 6000 characters |
| Bad model output | Malformed or empty replies retried; `max_tokens` retries double the budget |
| Prompt injection | External text is wrapped as `untrusted_external_data` and never followed as instructions |
| Gemini 3 | Thought signatures are resent exactly as received |

Every tool also accepts an optional one-sentence `why`, shown in the chain and logged, and stripped before the tool runs.

## Tools
Seven custom tools, each with a clear name, a described schema and error messages that tell the model how to recover.

| Tool | Purpose | Errors it returns (examples) |
|---|---|---|
| `hn_search` | HN stories via Algolia: `query`, `days_back` (1–4000), `offset_days`, `min_points`, `sort`, `limit`. Returns `total_matches` for share calculations | invalid argument with usage line, 429, network, empty result with advice |
| `hn_trends` | Weekly / monthly / yearly trend table, or any custom `days` window (compared with the same number of days before it), for a topic: count vs previous period, exact % change, share of all stories (percentage-point change), top story per window. Arithmetic is done in code | empty topic and no matches, 429 |
| `arxiv_search` | arXiv papers; one request per 3 s through a serial queue | bad query, 429 (not retried), 5xx, empty result |
| `calc` | Safe expression parser (no `eval`): `+ - * / % ^`, lists, `sum mean median stdev pct pctchange fib exp ln sqrt round …` | unknown name, division by zero, not finite, too long |
| `hf_model_stats` | Hugging Face downloads, likes, task, date | 429, unexpected reply, empty result |
| `notify` | Telegram message or Chrome notification. **Needs approval** | token missing, 401, 400 chat not found, 403 press Start, 429 |
| `watch_create` | Background watch (every 15–1440 min) that alerts only on new stories over a points threshold. **Needs approval**, max 5 | limit reached, storage missing |

**Why tools at all?** An LLM alone cannot read live Hacker News, does exact arithmetic reliably, or act in the outside world. The tools supply live data, exact numbers and actions, and the verifier ties each claim in the answer to a tool result.

## Examples and tool usage
Preset buttons on the Agent page. Fill the last column from your own logs after running them (see [Logs](#logs-for-the-submission)).

| # | Task | Expected tools | Tools used in my run |
|---|---|---|---|
| 1 | **Fibonacci math**: sum of e^x over the first 6 Fibonacci numbers, percent from the largest | `calc` (reference answer 3162.2823) | |
| 2 | **AI share on HN**: last 30 days vs previous 30 days | `hn_search` ×4, `calc` | |
| 3 | **Week / month / year trend**: AI activity vs the previous period | `hn_trends` | |
| 4 | **Top 5 to Telegram**: top stories of the last 7 days, digest with a trend footer, sent after approval | `hn_search`, `hn_trends` ×2, `notify` (approved) | |
| 5 | **Open-model research**: Qwen vs Kimi | `hf_model_stats`, `arxiv_search`, `hn_search`, `calc` | |
| 6 | **Watch Qwen**: alert at 200 points, hourly | `watch_create` (approved) | |
| 7 | **Error recovery**: top Rust story in the last 12 years | `hn_search` (first call exceeds 4000 days, gets an error, retries) | |

---

## Dashboard
Full-width layout (about 12 px side margins) with large charts. Every chart is clickable and filters the briefing.

### KPI strip
Six cards that follow the period, filters, search and focus. The first two carry a trend sparkline across the period and a ▲ / ▼ change (recent half vs earlier half).

| Card | Meaning | Click |
|---|---|---|
| Items shown | Stories after filters, with the heat trend of the period | – |
| Topic share | Share of attention (points). The label follows you: *AI & agents* by default, the category you select, or *focus* when a focus is set; the change is in percentage points | – |
| Top category | Largest category and its share of attention | Filter to it |
| Hottest | Highest heat story | Open details |
| Most contested | Highest comments per point | Open details |
| Focus matches | Matches for your focus text and their average score | – |

### Topic × time heatmap
Rows are topic areas (the categories assigned by the model), columns are periods, and each cell is the heat of that topic in that period.

- **Heat** = points + 0.5 × comments, summed over the stories in the cell.
- **Colour**: green (coolest) → yellow → red (hottest). Grey means no stories.
- **Dynamic columns** follow the period selector: 1 week → days, 1 month → weeks, 3–12 months → months.
- **Scale toggle**: *per topic* (each row uses its own scale, so a small topic is not washed out) or *all topics* (one shared scale).
- **Click** a cell to filter by topic and period, a row label for the topic only, a column header for the period only. Click again to clear.
- Without an API key there are no categories, so the grid falls back to one heat tile per period.

### Model watch
Each model family (Qwen, Kimi, DeepSeek, Llama, Gemini, Claude, GPT, Mistral, Grok, GLM, MiniMax) is queried directly from Hacker News search for **every time slice of the selected period**, so the graph always follows the drop-down and works without an AI key. One request per family and slice (about 80 to 130 requests, 6 at a time), cached with the period:

| Drop-down | Points on each graph |
|---|---|
| 1 week | 7 (one per day) |
| 1 month | 10 (3-day slices) |
| 3 months | 12 (about weekly) |
| 6 months | 12 (every 15 days) |
| 12 months | 12 (monthly) |

Only stories above a small points floor count (a quarter of the period's threshold, at least 20), and a keyword can match loosely related stories, so treat it as an attention signal. Cards:

| Element | Meaning |
|---|---|
| Heat number and top border | Total heat of the family; colour is relative to the other families |
| **Hot / Warm / Cool** chip | Heat rank among the families shown (needs 3 or more families) |
| **▲ / ▼ / ● trend** | Recent half of the period vs the earlier half (mean heat per period). ▲ warming, ▼ cooling, ● steady (within ±25%), ★ new. Shown only for families with 3 or more stories (more than 3 in the period) |
| Graph | Heat per time slice with first and last dates; hover a dot for the slice, its heat and story count; coloured by trend |
| Comparison bar | Heat relative to the hottest family |
| Footer | Stories, points, comments, "contested" when comments are above 0.6 per point, and the top story link |

Click a family name to filter the briefing and the table below the cards (heat chips use the same colour scale). Specs and benchmarks are not in HN titles, so verify each linked source.

Other views: attention share by category (donut), points vs comments (scatter, right = contested), heat ranking (top 8), KPI strip, focus ranking, audio summary, and the Eval page with the gold `$` panel (two-model comparison).

---

<!-- KEEP: this section is a standing part of the README. Do not remove it in later versions. -->
## Search and focus recipes
**Search titles** matches one contiguous piece of text in the title, domain or summary, so use a single term (`ebola`, not `ebola sars`). It filters the stories already loaded, so choose a longer period first for rare topics. **My focus** re-ranks the briefing: separate topics with commas. With a Gemini or Claude key it scores by meaning; without a key it matches any of the words. Both work on titles and domains only, and only on stories above the period's points threshold.

**Example: immunology and outbreaks (ebola, SARS, H1N1)**
- Search: `ebola`, then `sars`, then `h1n1` (also `flu`, `virus`, `vaccine`)
- Focus: `ebola, SARS, H1N1, influenza, outbreak, pandemic, vaccine, antibody, mRNA, immunology`
- Period: 12 months
- Agent, for exact counts (one virus per search, because all words in a query must match): "Compare Hacker News story counts for ebola, SARS and H1N1 over the last 12 months, with change vs the previous 12 months and the top story each." It uses `hn_trends` with `days: 365`.

**Other industries (Search / Focus)**

| Industry | Search | Focus |
|---|---|---|
| Security | `cve` | `zero-day, ransomware, breach, vulnerability, CVE` |
| Biotech and health | `crispr` | `CRISPR, gene therapy, FDA, clinical trial, mRNA` |
| Energy and climate | `battery` | `solar, battery, grid, nuclear, fusion, emissions` |
| Chips and hardware | `nvidia` | `GPU, TSMC, RISC-V, semiconductor, export controls` |
| Fintech and crypto | `stripe` | `payments, bank, stablecoin, fraud, regulation` |
| Policy and legal | `gdpr` | `privacy, antitrust, copyright, lawsuit, regulation` |
| Space and robotics | `spacex` | `launch, satellite, robot, humanoid, autonomy` |
| AI models | `qwen` | `open weights, benchmark, agents, fine-tuning, inference` |

## Telegram: weekly digest and watches

### Weekly digest (slider)
Agent page → **Weekly Telegram digest**. Switch it on, choose day and hour (default Monday 09:00 local time) and a topic.

- Sends the top 5 stories, the change in story volume and the topic's share, for example `AI share: 15% (+1.2 pp)`.
- Built from data only: no model call and no cost.
- Refuses to turn on until the Telegram token and chat id are saved. **Send now** tests it.
- Scheduled with a one-shot Chrome alarm that is re-armed after each run (no daylight-saving drift). Works only while Chrome is open; a missed digest is sent once when Chrome next starts.
- Because you enable it explicitly, it is the one send that does not ask for a click each time.

### Background watches
`watch_create` (after you approve) saves a rule such as "every 60 minutes, search HN for Qwen, alert when a **new** story reaches 200 points" and registers an alarm `hnwatch:<id>`.

- **Baseline**: stories already over the threshold at creation are marked seen, so only new crossings alert.
- **Result**: each interval `background.js` re-checks HN. A new qualifying story sends an alert (Telegram or Chrome notification); nothing new means no message. Alert text is built from data, not by the model.
- **Manage**: Agent page → **Background watches** → **Check now** / **Delete**.
- **Limits**: only while Chrome is open; interval 15–1440 min; at most 5 watches.

---

## Security model
- **Keys and tokens** live only in `chrome.storage.local`. They are never in code, the repo, screenshots or logs. Logs redact keys, bot tokens and chat ids.
- **Approval**: `notify` and `watch_create` show an approval card (fixed at the bottom of the window). Deny sends nothing and the agent reports it.
- **Untrusted data**: titles and other tool output are treated as data, never as instructions. Page rendering uses text nodes (no `innerHTML` with external text) and links are restricted to safe URLs.
- **Calculator**: a recursive-descent parser, no `eval`.
- Rotate or delete your keys after recording the demo video.

## Install (macOS)
1. Unzip, then Chrome → `chrome://extensions` → turn on **Developer mode** → **Load unpacked** → select the `hn-pulse-v6` folder.
2. Right-click the extension icon → **Options**. Add the Gemini key (https://aistudio.google.com/apikey) and model ID `gemini-3.1-flash-lite`. Optional: Claude key and model, Telegram bot token and chat id (use **Send test message**), prices per 1M tokens for the cost badge.
3. Click the icon, then **Agent**. Pick an example and **Run agent**.
4. After editing any file, press reload on the extension card.

## Logs for the submission
Each run is saved (last 15). On the Agent page use **Download log (JSON or Markdown)** after a run, or **Download all run logs**. A log holds the task, every LLM call (tokens, time), the conversation sent to the model, every tool call with arguments, every result, approvals and the verification result. Secrets are redacted. Put the files in a `logs/` folder of the repository and see `LOGS.md` for the checklist. Do not submit simulated logs as real ones.

## Testing
```bash
npm install        # only for the UI tests (jsdom, esbuild)
npm test           # 87 unit and integration tests, Node 20+, no dependencies
npm run test:ui    # 17 UI tests: agent page and dashboard in jsdom
```
Covered: calculator (including injection attempts), argument validation, each tool's parsing and errors, arXiv spacing, Telegram secret redaction, Gemini and Claude request and stream handling (thought signatures, parallel calls, malformed calls, retries), the loop (recovery, duplicates, approval gate, limits, citation repair), digest scheduling and catch-up (also under four time zones), logs, the agent page (approval cards, safe rendering, stop button, watches, digest slider) and the dashboard (topic × time grid, filters, model cards).

> **Not covered: live calls** to Gemini, Claude, arXiv, Hugging Face, HN or Telegram. All network behaviour is tested with simulated responses. The first real run is the real test; report any API error text you see.

## Repository layout
```
manifest.json  background.js  options.html/js
dashboard.html/js/css  heat.js  eval.html/js  usd.js  history.js
agent.html  agent.css  agent.js
modeltrend.js (Model watch series)
agent/      loop providers tools prompt verify precheck log store net validate
            calc hn trends arxiv hf notify watch digest
providers/  sse.js  gemini.js  claude.js
pipeline.js schema.js
tests/      run-tests.mjs  ui-test.mjs  helpers.mjs
LOGS.md  RESULTS.md  README.md
```
Earlier assignments still work: the dashboard (v1–v4) and schema-validated JSON with retry plus the two-model Eval (v5, `RESULTS.md`).

## Limitations
- HN Algolia returns up to 100 stories per query; counts come from `total_matches`, rankings from those 100.
- Keyword counts can include loosely related stories, so small trend changes are noise. Trends describe the past and make no predictions.
- Heat and trends in Model watch cover only stories above the period's points threshold.
- arXiv allows one request per 3 s, so research tasks are slow by design.
- Gemini 3.1 Flash-Lite is a small model. If it picks the wrong tool, the error messages and the visible chain make that easy to see. Try a larger model in Settings for harder tasks.
- Watches and the weekly digest run only while Chrome is open.

## Eval results
<img width="1496" height="967" alt="HN_V6" src="https://github.com/user-attachments/assets/184df26e-6d37-4d63-ab65-d813e03f1d64" />

## Full Screenshot
<img width="2056" height="8462" alt="HN_v6_Agent" src="https://github.com/user-attachments/assets/7501f397-c015-4522-94d5-9c42bb38276b" />


