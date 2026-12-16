# HN Pulse v4

Briefing dashboard for Hacker News in a full Chrome tab.

- Period dropdown: 1 week, 1 month, 3 months, 6 months, 12 months (real history from HN Algolia search)
- Claude classifies each top story (category, Act/Evaluate/Know/Skip tier, one-line so-what), finds themes, and writes a ~100-word summary
- Clickable donut, scatter, heat bars and time buckets; click for a detail drawer with related items and links
- "My focus": type a topic, Claude scores every story 0-100 and re-ranks the briefing (keyword fallback without a key)
- "Summary 1.25x" button narrates the summary with your browser's voice
- Model watch table for new model or benchmark stories (specs are left to verify at the source)

## Install on a MacBook
1. Unzip `hn-pulse-v4.zip` somewhere permanent (e.g. `~/Documents/hn-pulse-v4`).
2. Chrome -> `chrome://extensions` -> turn on **Developer mode**.
3. **Load unpacked** -> choose the `hn-pulse-v4` folder.
4. Right-click the icon -> **Options** -> paste your Anthropic API key -> Save.
5. Click the toolbar icon to open the dashboard.

Without a key you still get the live ranked stories; categories, summaries and focus scoring need the key.

## How history works
For each period the extension asks HN Algolia for the top stories per time bucket (1 week = 1 bucket, 1 month = 4 weekly, 3 months = 3 monthly, 6 months = 6 monthly, 12 months = 12 monthly) above a minimum points threshold, keeps the best by heat (points + 0.5 x comments), and sends the top 30-40 to Claude. Results are cached (1 hour for 1 week, up to 24 hours for longer periods); Refresh forces a new run.

## Limits and tuning
- Claude sees titles, domains, points and comment counts only, not article text.
- Thresholds, bucket sizes and counts are in the `PER` table at the top of `dashboard.js`.
- Not yet tested against the live Algolia and Claude endpoints (this was built where those hosts are blocked). If a period fails, open the dashboard tab, press F12, and read the console and the red status line.
- Privacy: the key is stored in chrome.storage.local and sent only to api.anthropic.com.
