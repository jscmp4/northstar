# AGENTS.md — how to run this project board

You are an AI assistant (Claude Code, Codex, Cursor, …) working inside this repo. This file is your
contract for reading and editing the user's project tracker. Claude Code loads it via `CLAUDE.md`;
most other agents load `AGENTS.md` automatically. **No plugin or MCP server is required** — the whole
"interface" is this file plus one JSON file you edit directly.

## The single source of truth

`projects.json` (repo root) is a JSON **array** of project objects. It is the only data store — there is
no database. The web UI (`npm start`) just renders this file; your edits show up there within ~3s.

When the user says things like *"add a deadline for the landing page next Friday"*, *"mark the thesis
chapter done"*, *"what should I work on?"* — you read and/or edit `projects.json` accordingly.

## Project schema

```jsonc
{
  "id": "kebab-case-id",          // unique; derive from the name, e.g. "Landing page" -> "landing-page"
  "name": "Landing page",          // human title
  "status": "idea | active | paused | done",
  "start": "2026-06-01",           // ISO date, or null
  "end":   "2026-07-15",           // ISO date, or null
  "endType": "hard | soft | none", // see below
  "importance": 0.7,               // 0–1, YOU set this (see rubric); omit/observe importanceLocked
  "importanceReason": "one line on why this score",
  "importanceLocked": false,       // if true, DO NOT change importance (user pinned it)
  "color": "#5b8def",              // hex; pick a pleasant distinct color
  "tags": ["web", "client"],
  "link": "https://… or local path or ''",
  "note": "free-text markdown — the sticky-note body",
  "reminders": { "deadlineBefore": [7, 1], "staleAfter": 21 },
  "refs": [                         // optional related links; type drives the icon
    { "type": "repo",   "title": "github.com/you/x", "url": "https://github.com/you/x", "date": "2026-06-01" },
    { "type": "chat",   "title": "design chat",       "url": "https://claude.ai/chat/…",  "date": "2026-06-02" },
    { "type": "vscode", "title": "code: x",           "path": "C:\\dev\\x" },
    { "type": "link",   "title": "Figma specs",       "url": "https://…",               "date": "2026-06-03" }
  ],
  "createdAt": "2026-06-01T10:00:00.000Z",
  "updatedAt": "2026-06-22T20:00:00.000Z"
}
```

### `endType` (how the timeline draws it)
- `hard` — a real fixed deadline (jam, CFP, invoice). Solid bar ending at `end`.
- `soft` — a rough target you might move. Bar fades out near `end`.
- `none` — ongoing, no deadline. Bar runs to today, then fades into the future.

### Urgency is COMPUTED — never store it
The UI derives urgency live from dates (deadline proximity / staleness). **Do not** put an "urgency" or
"priority" field in the JSON. You only ever set **`importance`**.

## How to set `importance` (0–1) — value only, never time

Judge worth/stakes, never urgency or dates:
1. **Goal alignment** — does it move the user's top goals forward? Higher = more aligned.
2. **Stakes** — career-critical, money, a promise to someone (advisor, client, deadline owner) = high;
   reversible, pure exploration, just-for-fun = low.
3. **Dependencies** — do other important things depend on it? That raises it.
4. **Wording signals** in the note — "required by…", "career-critical", "paid" → up; "paused", "just an
   idea", "spec stage", "don't list" → down.

Anchors: `0.9–1.0` core goal / career-critical · `0.6–0.75` important support / portfolio centerpiece ·
`0.4–0.55` useful tool / admin-mandatory / personal · `0.2–0.35` interest or paused · `<0.2` fringe idea.

Always write a one-line `importanceReason`. **If `importanceLocked` is true, never change that project's
`importance`** unless the user explicitly unlocks it.

## Editing rules (keep the data safe)

- The file MUST stay a **valid JSON array** after every edit. Preserve all existing fields you aren't changing.
- New project → generate a kebab `id` from the name; set `createdAt` and `updatedAt` (ISO, UTC).
- Any edit → bump `updatedAt`.
- Completing → set `status: "done"` (don't delete it; the timeline shows a "Done" group).
- Deleting → remove the object only when the user clearly wants it gone.
- Don't invent deadlines. If the user gives no date, leave `end: null` and pick `endType` accordingly.
- `git` history is the backup. If unsure about a destructive change, say so before doing it.

## Calendar (optional)

If a meeting needs filing under a project, you can also help with the calendar files in the repo root
(`calendar-assign.json` = confirmed `{ eventUid: projectId }`, `calendar-suggest.json` = your suggestions
`{ eventUid: { projectId, reason } }`). The UI shows suggestions with accept/dismiss buttons. Live ICS
feeds go in `calendar-feeds.json` (gitignored). This is optional — most use is just editing `projects.json`.

## Viewing the board

`npm start` → open `http://localhost:5599` → toggle **Cards** / **Timeline**. The timeline auto-scrolls to
today, groups by Eisenhower quadrant, and shows a calendar swimlane. (The UI never needs you running — it
just reads the file you edit.)
