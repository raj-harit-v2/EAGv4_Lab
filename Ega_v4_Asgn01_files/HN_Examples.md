The two boxes do different jobs:

| Box | What it does | Matches against |
|---|---|---|
| **Search** | **Hides** everything that doesn't contain your text, instantly as you type | Title, domain, short name |
| **My focus** | **Re-ranks**. Nothing is hidden; matching items get a purple "match" tag and move to the top | Title, so-what line, category, domain, themes |

Use search to find something specific. Use focus to say what you care about, so the briefing sorts itself for you. You can use both together: search narrows the list, focus orders what's left.

**How focus parses your text:** it splits on commas and spaces, ignores words shorter than 3 letters, and treats a trailing "s" as optional ("agents" matches "agent"). It matches words, not meaning, so a topic word has to appear in the item's text. The real extension would use Claude to understand your meaning.

## 15 examples (all tuned to this week's snapshot)

**Search box**
| # | Type | You'd find |
|---|---|---|
| 1 | `openssh` | The OpenSSH post-quantum item |
| 2 | `github` | Items hosted on github.com or gist.github.com |
| 3 | `microsoft` | The MAI Transcribe item |
| 4 | `model` | Stories with "model" in the title (math models, local models) |
| 5 | `mobile` | The third-mobile-OS essay |

**My focus box**
| # | Type | Pushes to the top |
|---|---|---|
| 6 | `post-quantum, crypto, signing` | OpenSSH, ECDLP, Minisign |
| 7 | `agents, memory` | Agent memory, Gemini mid-chat, Opsh |
| 8 | `local, on-device, LLM` | Local models, Mirage, UI smells |
| 9 | `speech, audio` | MAI Transcribe |
| 10 | `math, research` | HyMath and other research items |
| 11 | `security, CPU, servers` | Intel flaw, Opsh, security items |
| 12 | `design, UI` | UI smells, OpenBridge |
| 13 | `galaxy, star, dataset` | Gaia star map |
| 14 | `business, opinion` | OpenAI ad rate, third OS, Mt. Gox |
| 15 | `OpenAI, revenue, claims` | OpenAI ad-rate item |

**Tips:** if you type a topic that isn't in this week's stories, nothing gets tagged, because focus only reorders what's there. Press Reset to clear both boxes.