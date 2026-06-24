# NorthStar Task Tracker · MCP server (optional)

Lets an AI (Claude Desktop, Claude Code, etc.) read and write your project board over
[MCP](https://modelcontextprotocol.io). It operates on the **same `projects.json`** the UI uses — the
single source of truth.

> You don't need this to use NorthStar. The primary flow is just a coding agent editing `projects.json`
> directly, guided by [`../AGENTS.md`](../AGENTS.md). This MCP server is for driving the board from an MCP
> client (e.g. Claude Desktop chat) instead.

## Tools

- `list_projects` — list projects (filter by status / tag)
- `get_nudges` — what needs attention (due soon / overdue / stale)
- `add_project` — create
- `update_project` — edit fields (match by id or fuzzy name)
- `complete_project` — mark done
- `delete_project` — delete

## Install / self-test

```bash
cd mcp
npm install
npm test        # runs test-client.js against a temp data file
```

## Register with Claude Code

Add an `.mcp.json` at the repo root (or use `claude mcp add-json`) pointing at this server:

```json
{
  "mcpServers": {
    "northstar": {
      "command": "node",
      "args": ["mcp/index.js"]
    }
  }
}
```

Restart Claude Code; it will ask you to trust the server on first use.

## Register with Claude Desktop

Edit `%APPDATA%\Claude\claude_desktop_config.json` (Windows) /
`~/Library/Application Support/Claude/claude_desktop_config.json` (macOS):

```json
{
  "mcpServers": {
    "northstar": {
      "command": "node",
      "args": ["ABSOLUTE/PATH/TO/northstar/mcp/index.js"]
    }
  }
}
```

Restart Claude Desktop, then just say things like:
> "Add 'revise paper' due next Wednesday." · "Mark the dashboard done." · "What needs attention right now?"

## Data file location

Defaults to `../projects.json` (the repo root, same file the UI reads). Override with the `DPP_DATA`
environment variable to point at a JSON file elsewhere.
