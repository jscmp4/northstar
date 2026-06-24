# NorthStar Task Tracker

**A local-first project tracker your AI can drive.** One JSON file is the source of truth; an
itch.io-style timeline draws it; and because the whole "API" is a plain file plus an
[`AGENTS.md`](AGENTS.md) contract, your coding agent (Claude Code, Codex, Cursor…) can run your whole
board by chat — *"add a deadline for the landing page next Friday"* — with **zero install, no plugin,
no MCP setup.**

![Timeline view](screenshots/timeline.png)

---

## Why it's different

Most trackers are either a cloud SaaS or a database app. NorthStar is built on one idea: **your data is
the asset; the UI is a swappable skin.** Everything lives in a single, human-readable `projects.json` —
so it's yours forever, diff-able in git, and editable by *any* tool, including an LLM.

Three things no other tracker quite combines:

- **Your AI drives it, with nothing to install.** Drop the repo on disk, open it in Claude Code or Codex,
  and talk. The agent reads [`AGENTS.md`](AGENTS.md) (auto-loaded) and edits `projects.json` directly —
  add projects, set deadlines, mark things done, ask *"what should I focus on?"*.
- **An AI files your meetings under the right project.** Point it at a calendar (ICS) and each meeting is
  auto-classified onto the project it belongs to — accept or dismiss with one click.
- **An itch.io-jam-style timeline with Eisenhower quadrants.** Infinite horizontal scroll, Ctrl+wheel
  zoom, week/month/quarter/year granularity, a "today" line, and projects grouped by importance × urgency.

## A quick tour

**Timeline & Cards** — the same `projects.json`, two ways to see it.

| Timeline | Cards |
|---|---|
| ![timeline](screenshots/timeline.png) | ![cards](screenshots/cards.png) |

Hard deadlines draw a solid bar; soft targets fade out near the date; open-ended work runs to today then
fades into the future. A "nudge" bar flags what's due soon and what's gone stale.

**The project editor** — click any card (or timeline row), or just tell your AI. Each project carries an
AI-scored **importance** (0–1) you can override and *lock*, a hard / soft / open-ended deadline type,
tags, typed references (repo · chat · CLI session · VS Code · link), and its own nudge thresholds.
Urgency is never stored — it's computed live from the dates.

<p align="center"><img src="screenshots/editor.png" alt="The project editor" width="420"></p>

## Drive it with your AI

```text
# 1. get it
git clone https://github.com/<your-username>/northstar.git
cd northstar

# 2. open this folder in Claude Code (or run Codex / Cursor here) and just talk:
you ▸ add a project: ship the Acme dashboard, hard deadline July 3, it's paid client work
ai  ▸ (reads AGENTS.md, appends to projects.json with importance ~0.85, endType "hard", updatedAt set)

you ▸ what's urgent but not important right now?
ai  ▸ (reads projects.json, reasons over the quadrants, answers)

# 3. see it
npm start            # → http://localhost:5599   (Cards / Timeline)
```

That's the whole loop. The agent never needs a server running — it just edits the file; the UI reads it.

## Quick start (just the board)

```bash
git clone https://github.com/<your-username>/northstar.git
cd northstar
npm start            # no build, no dependencies → http://localhost:5599
```

The repo ships with example data in `projects.json` so it runs immediately. Replace the examples with your
own (by hand, or by asking your AI). **Your projects are yours** — if they're sensitive, keep your copy of
the repo private, or `git rm --cached projects.json` and add it to `.gitignore`.

## Calendar (optional)

NorthStar can ingest external calendars and let an LLM file each meeting under the right project.

- **Live feed:** put your ICS URL in `calendar-feeds.json` (gitignored — it's a secret read key), then
  `npm install` (pulls `node-ical`, only needed for live feeds) and restart.
- **Classification:** new, unfiled meetings are sent to a Claude backend for a project suggestion. Default
  backend is the local `claude` CLI (uses your existing subscription, no API key); set
  `DPP_CLASSIFY_BACKEND=api` to use the Anthropic API with your own key instead.
- The included `calendar-google.json` / `calendar-assign.json` / `calendar-suggest.json` are example data
  that power the demo screenshots.

## Bonus: also speaks MCP

`mcp/` is a small [Model Context Protocol](https://modelcontextprotocol.io) server exposing
`list_projects` / `add_project` / `update_project` / `complete_project` / `get_nudges` over the same
`projects.json`. Useful if you'd rather drive the board from an MCP client (e.g. Claude Desktop chat)
than from a coding agent in the repo. Optional — the `AGENTS.md` file-edit flow above needs none of it.

## How it's wired

```
northstar/
├─ projects.json          ← single source of truth (committed: example data)
├─ AGENTS.md / CLAUDE.md  ← the contract your AI reads (the "interface")
├─ app/
│  ├─ server.js           ← zero-dependency Node server (UI + read/write API)
│  ├─ store.js            ← atomic writes + multi-generation backups + corruption-refuse
│  ├─ index.html          ← the board UI (Cards + itch-style Timeline)
│  ├─ calendar.js         ← ICS feed ingestion (lazy node-ical)
│  └─ classify.js         ← LLM meeting→project classification (cli / api backends)
├─ mcp/                   ← optional MCP server over the same data
└─ calendar-*.json        ← optional calendar data / config
```

## Roadmap

- [ ] A tiny `pm` CLI so agents can edit via a safe wrapper instead of raw JSON
- [ ] Optional embedded chat window (drive the local `claude` CLI from inside the app)
- [ ] Tauri build for an always-on-top desktop window

## License

[MIT](LICENSE) © 2026 Shichao Jia
