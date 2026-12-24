# Results: HN Pulse v6 structured-output evaluation

Run date: 2026-12-24

## Setup
- Task: classify and summarize batches of Hacker News stories into schema-validated JSON (categories, tiers, themes, summary, top pick).
- Task set: 14 frozen fixtures (8 real HN batches from one snapshot, up to 6 synthetic hard cases: tiny batch, very long title, non-English, duplicates, special characters, no-signal titles).
- Models: Gemini `gemini-3.1-flash-lite`, Claude `claude-haiku-5-5`.
- Settings: temperature 0 for Gemini (Claude omits it: newer Claude models deprecate the parameter), max output tokens 16000 per call (doubled once if a reply is cut off), streaming on, one retry that includes the validation errors. The model sees ids 1..N, mapped back to HN ids in code.
- Gemini extra generationConfig: `none (model default thinking)`
- Claude extra request fields: `{"thinking":{"type":"disabled"}} (default)`
- Prices (USD per 1M tokens, as of 2026-12-16): Gemini in 0.25 / out 1.50; Claude in .10 / out .50.

## Definitions
- **Success**: final reply parses and passes the schema plus semantic checks (ids exist, no duplicates, none missing, enums and length limits).
- **Valid 1st try**: valid before any retry. **Retry used**: a second call was needed.
- **Latency**: total time across all attempts. **TTFT**: time to first streamed token of the first attempt.
- **Cost**: input and output tokens (including any retry) times the prices above.
- "forced retry" rows deliberately ask for an invalid first reply to test the retry path.

## Table
| Model | Mode | Runs | Success | Valid 1st try | Retry used | Median latency | p95 latency | Median TTFT | Tokens in/out | Total cost | Cost/run | API errors |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| gemini-3.1-flash-lite | prompt+validator | 14 | 100% | 100% | 0% | 3.34s | 5.50s | 1.34s | 10878/10861 | $0.0190 | $0.0014 | 0 |
| gemini-3.1-flash-lite | forced retry | 14 | 100% | 0% | 100% | 6.74s | 8.69s | 1.30s | 36039/24937 | $0.0464 | $0.0033 | 0 |
| claude-haiku-5-5 | prompt+validator | 14 | 100% | 93% | 7% | 5.32s | 12.43s | 0.82s | 18860/17353 | $0.0106 | $0.0008 | 0 |
| claude-haiku-5-5 | forced retry | 14 | 100% | 100% | 0% | 5.29s | 9.67s | 0.76s | 16607/15985 | $0.0097 | $0.0007 | 0 |

## Notes
- Fill in: what failed, which validation errors were most common, and which model you would choose for this extension and why.
