# Results: HN Pulse v5 structured-output evaluation

Run date: 2026-12-16

## Setup
- Task: classify and summarize batches of Hacker News stories into schema-validated JSON (categories, tiers, themes, summary, top pick).
- Task set: 2 frozen fixtures (8 real HN batches from one snapshot, up to 6 synthetic hard cases: tiny batch, very long title, non-English, duplicates, special characters, no-signal titles).
- Models: Gemini `gemini-3.1-flash-lite`, Claude `claude-haiku-5-5`.
- Settings: temperature 0 for Gemini (Claude omits it: newer Claude models deprecate the parameter), max output tokens 16000 per call (doubled once if a reply is cut off), streaming on, one retry that includes the validation errors. The model sees ids 1..N, mapped back to HN ids in code.
- Gemini extra generationConfig: `none (model default thinking)`
- Claude extra request fields: `{"thinking":{"type":"disabled"}} (default)`
- Prices (USD per 1M tokens, as of 2026-12-16): Gemini in 0.25 / out 1.50; Claude in 0.10 / out 0.50.

## Definitions
- **Success**: final reply parses and passes the schema plus semantic checks (ids exist, no duplicates, none missing, enums and length limits).
- **Valid 1st try**: valid before any retry. **Retry used**: a second call was needed.
- **Latency**: total time across all attempts. **TTFT**: time to first streamed token of the first attempt.
- **Cost**: input and output tokens (including any retry) times the prices above.
- "forced retry" rows deliberately ask for an invalid first reply to test the retry path.

## Table
| Model | Mode | Runs | Success | Valid 1st try | Retry used | Median latency | p95 latency | Median TTFT | Tokens in/out | Total cost | Cost/run | API errors |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| gemini-3.1-flash-lite | prompt+validator | 2 | 100% | 100% | 0% | 2.99s | 3.07s | 0.98s | 1655/1571 | $0.0028 | $0.0014 | 0 |
| claude-haiku-5-5 | prompt+validator | 1 | 100% | 100% | 0% | 6.11s | 6.11s | 0.69s | 1220/1253 | $0.0007 | $0.0007 | 0 |

## Notes
- Fill in: what failed, which validation errors were most common, and which model you would choose for this extension and why.
