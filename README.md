# Agent Wrapped

Your year with AI coding agents, as a story you can share.

![Agent Wrapped: story slides of a year with coding agents](docs/cover.png)

Website: [agentwrapped.app](https://agentwrapped.app)

Agent Wrapped reads the local history of your coding agents, adds up the year, and opens a page with animated story slides: tokens burned, the bill at API prices, the year as a heatmap, your hottest day, your hours, your crew, models and projects, what your agents did, how many ran at once, and your agent rank. Every slide saves as a 1080 × 1920 image for stories. The summary card also saves as a 1080 × 1080 square and a 1920 × 1080 wide image.

## Run

```sh
npx try-agent-wrapped
```

It needs Node 22.15 or later. A heavy year (25 GB of logs) takes about 25 seconds.

| Option | What it does |
| --- | --- |
| `--year 2025` | Wrap another year. The default is this year. |
| `--out file.html` | Save the page somewhere else. The default is a temp folder. |
| `--no-open` | Do not open the browser. |
| `--json` | Print the totals as JSON. |

## What it reads

| Agent | Files |
| --- | --- |
| Claude Code | `~/.claude/projects/**/*.jsonl`, `~/.claude/history.jsonl`, `~/.claude/stats-cache.json` |
| Codex | `~/.codex/sessions/**` (`.jsonl` and `.jsonl.zst`), `~/.codex/history.jsonl` |
| Grok Build | `~/.grok/sessions/**/usage.json`, `summary.json`, `updates.jsonl` |
| Antigravity | `~/.gemini/antigravity-cli/brain/**/transcript.jsonl`, `conversation_summaries.db` |
| pi | `~/.pi/agent/sessions/**/*.jsonl` |
| OpenCode | `~/.local/share/opencode/opencode.db` |

## Privacy

Everything runs on your computer. The page is one HTML file that holds totals only: counts, dates, and model and project names. Prompts and code never go into it. Images are drawn in your browser, and nothing is uploaded. Before you save an image, "Hide project names" replaces the names.

## How the numbers are counted

- Tokens are all tokens the models processed: input, output, cache writes and cache reads. Claude Code's `/stats` counts the same way.
- Cost uses API list prices from `cli/pricing.js`, not what your plan charges. Grok Build records its own cost in `usage.json`, and that recorded cost is used instead. Antigravity records tokens but no cost.
- Grok Build and Antigravity record every input, including dispatched tasks. Inputs over 2,000 characters are treated as pasted or dispatched and don't count as prompts.
- Claude Code deletes transcripts after 30 days by default. For older days, the tool uses Claude Code's `/stats` cache: daily totals where the cache has them, and before that the all-time totals spread over active days by message count. Run `/stats` in Claude Code first to bring the cache up to date. To keep a full year next time, set `"cleanupPeriodDays": 365` in `~/.claude/settings.json`.
- The rank is XP on a ladder from Iron to Challenger. XP is 100 for every 10× tokens above a million, plus 1 per active day, 1 per day of your longest streak, and 25 per agent at once beyond the first (up to 13). The tiers start at 0, 150, 250, 350, 450, 550, 650, 800, 950 and 1100 XP. Tiers below Master have four divisions, IV to I. The numbers are in `cli/rank.js`.

## Develop

```sh
npm install
npm run sample      # writes web/dev/sample.json from your own data
npm run dev         # the page with live reload
npm test
npm run build && node cli/index.js
```

Add `?at=4` to the page URL to open on the fifth slide, and `?still` to see finished slides without motion.

## Fonts and art

The page uses [Allo](https://allo.joshpuckett.me) by Josh Puckett and [JetBrains Mono](https://github.com/JetBrains/JetBrainsMono). Both are under the SIL Open Font License 1.1. The rank badges are the Shield set from [Vector Ranks](https://rhosgfx.itch.io/vector-ranks) by RhosGFX, under CC0. The Emerald badge is the Sapphire badge recolored. The licenses are in `licenses/`.
