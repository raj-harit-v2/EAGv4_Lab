# Agent run logs

Real logs go in `logs/`, produced by the Agent page (Download log JSON/Markdown, or Download all run logs).
Do not edit them. Do not submit simulated logs as real ones.

Checklist before you commit:
- [ ] One log per example in README (6 runs), file names such as `01-fibonacci.json`
- [ ] Open each log and search for your API key and Telegram token: neither should appear
- [ ] Each log shows: LLM calls (`llm` events), tool calls, tool results, final answer, `verify` event
- [ ] Fill the last column of the README table from the `tool_call` events

Format of one event (JSON log, `events` array):
```
{"t": 1840, "type": "tool_call", "id": "c1", "name": "hn_search", "args": {"query": "AI", "days_back": 30, "why": "..."}}
{"t": 2650, "type": "tool_result", "id": "c1", "name": "hn_search", "ok": true, "result": {"...": "..."}, "ms": 790}
```
