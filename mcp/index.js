#!/usr/bin/env node
// Desktop Project Companion — MCP server
// Lets an AI (Claude Desktop / Claude Code, etc.) create/delete/update/read your projects over MCP.
// It reads and writes the very same projects.json the UI uses — a single source of truth.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Data file: defaults to the repo-root projects.json (same one the UI uses). Override with DPP_DATA.
const DATA = process.env.DPP_DATA || path.join(__dirname, "..", "projects.json");

/* ---------- read/write: shares app/store.js with the UI server (atomic write + backups + corruption-refuse) ---------- */
const store = createRequire(import.meta.url)(path.join(__dirname, "..", "app", "store.js"));
function read() { return store.readProjects(DATA); }   // throws on corruption (the SDK turns this into an isError response); never silently returns an empty array
function write(arr) { store.writeProjects(DATA, arr); }
const nowISO = () => new Date().toISOString();

/* ---------- date / nudge logic (kept consistent with the UI) ---------- */
function today() { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }
function parseDate(s) { if (!s) return null; const [y, m, d] = String(s).split("-").map(Number); return new Date(y, m - 1, d); }
function daysBetween(a, b) { return Math.round((b - a) / 86400000); }
function dateOf(iso) { return parseDate(String(iso || "").slice(0, 10)); }
function pad(n) { return String(n).padStart(2, "0"); }
function isoDate(d) { return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }

function findProject(arr, key) {
  if (!key) return null;
  const byId = arr.find(x => x.id === key);
  if (byId) return byId;
  const k = String(key).toLowerCase();
  const matches = arr.filter(x => (x.name || "").toLowerCase().includes(k));
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) throw new Error(`"${key}" matched multiple projects (${matches.map(m => m.name).join(", ")}); please use a more precise name or id.`);
  return null;
}

function nudgeOf(p) {
  if (p.status === "done") return null;
  const t = today();
  if ((p.endType === "hard" || p.endType === "soft") && p.end) {
    const dd = daysBetween(t, parseDate(p.end));
    const arr = (p.reminders && p.reminders.deadlineBefore && p.reminders.deadlineBefore.length) ? p.reminders.deadlineBefore : [3];
    const before = Math.max(...arr);
    if (dd < 0) return { kind: "overdue", reason: `${-dd} day(s) overdue` };
    if (dd <= before) return { kind: "due_soon", reason: dd === 0 ? "due today" : `due in ${dd} day(s)` };
  }
  const staleAfter = (p.reminders && p.reminders.staleAfter) || 14;
  const ds = daysBetween(dateOf(p.updatedAt), t);
  if (ds >= staleAfter) return { kind: "stale", reason: `no update for ${ds} day(s)` };
  return null;
}

const text = (s) => ({ content: [{ type: "text", text: s }] });

/* ---------- MCP server ---------- */
const INSTRUCTIONS = `This is the user's personal project board (Desktop Project Companion). The data lives in projects.json on disk, and the UI auto-syncs your changes every 3 seconds.

Eisenhower four-quadrant priority: every project has two axes — (importance, urgency).
- Urgency is computed automatically by the system from "days until deadline / days stale". You do not set it, and do not put it in the note.
- Importance ∈ 0–1 is judged and written by you (the AI), together with a one-line importanceReason.

How to score importance (look only at value/stakes, never at timing):
1) Goal alignment: does it advance the user's top-level goals (finishing the PhD / job hunting / the main-line research, Moltbook)? The more aligned, the higher.
2) Stakes: career-critical, money on the line, or a commitment to others (advisor, conference deadline) = high; reversible, pure exploration, or just-for-fun = low.
3) Dependencies: do other important things depend on it (e.g. Moltbook feeds the CI talk + the PhD's Study 1)? That raises it.
4) Note wording is a signal: "advisor requires", "career-critical" push it up; "downgraded to personal use", "on hold", "leave off the job search", "idea/spec stage" pull it down.
Anchor scale: 0.9–1.0 core goal / career-critical | 0.6–0.75 important support / portfolio centerpiece / important conference | 0.4–0.55 useful tool / administratively mandatory / personal | 0.2–0.35 interest or paused | <0.2 fringe idea.

Important: if a project has importanceLocked=true, the user pinned it manually — do not change its importance (unless the user explicitly unlocks it).`;

const server = new McpServer({ name: "desktop-pet", version: "0.1.0" }, { instructions: INSTRUCTIONS });

server.registerTool("list_projects", {
  title: "List projects",
  description: "List all projects (optionally filtered by status idea/active/paused/done or by tag), returning the full JSON.",
  inputSchema: { status: z.enum(["idea", "active", "paused", "done"]).optional(), tag: z.string().optional() }
}, async ({ status, tag }) => {
  let arr = read();
  if (status) arr = arr.filter(p => p.status === status);
  if (tag) arr = arr.filter(p => (p.tags || []).includes(tag));
  return text(JSON.stringify(arr, null, 2));
});

server.registerTool("get_nudges", {
  title: "Show projects that need a nudge",
  description: "Return projects that need a nudge: due soon / overdue / not updated in too long.",
  inputSchema: {}
}, async () => {
  const items = read().map(p => { const n = nudgeOf(p); return n ? { id: p.id, name: p.name, ...n } : null; }).filter(Boolean);
  return text(JSON.stringify(items, null, 2));
});

server.registerTool("add_project", {
  title: "Add project",
  description: "Add a project. Dates are YYYY-MM-DD. endType: hard=fixed deadline / soft=rough target / none=ongoing (no deadline). If endType is omitted: hard when an end is given, otherwise none.",
  inputSchema: {
    name: z.string().describe("Project name"),
    status: z.enum(["idea", "active", "paused", "done"]).optional(),
    start: z.string().optional().describe("Start date YYYY-MM-DD, defaults to today"),
    end: z.string().optional().describe("Deadline/target date YYYY-MM-DD"),
    endType: z.enum(["hard", "soft", "none"]).optional(),
    tags: z.array(z.string()).optional(),
    note: z.string().optional(),
    color: z.string().optional().describe("Hex color value, e.g. #5b8def"),
    importance: z.number().min(0).max(1).optional().describe("Importance 0–1, per the scoring rubric in the server instructions (look only at goal alignment/stakes/dependencies, not timing)"),
    importanceReason: z.string().optional().describe("A one-line reason for this importance score")
  }
}, async (a) => {
  const arr = read();
  const endType = a.endType || (a.end ? "hard" : "none");
  const p = {
    id: randomUUID(),
    name: a.name,
    status: a.status || "active",
    start: a.start || isoDate(today()),
    end: endType === "none" ? null : (a.end || null),
    endType,
    color: a.color || "#5b8def",
    importance: (typeof a.importance === "number") ? a.importance : 0.3,
    importanceReason: a.importanceReason || "",
    importanceLocked: false,
    tags: a.tags || [],
    link: "",
    note: a.note || "",
    reminders: { deadlineBefore: [3, 1], staleAfter: 14 },
    createdAt: nowISO(), updatedAt: nowISO()
  };
  arr.push(p);
  write(arr);
  return text("Added:\n" + JSON.stringify(p, null, 2));
});

server.registerTool("update_project", {
  title: "Update project",
  description: "Update a project by id or name (fuzzy match); pass only the fields you want to change.",
  inputSchema: {
    project: z.string().describe("Project id or name"),
    name: z.string().optional(),
    status: z.enum(["idea", "active", "paused", "done"]).optional(),
    start: z.string().optional(),
    end: z.string().optional(),
    endType: z.enum(["hard", "soft", "none"]).optional(),
    tags: z.array(z.string()).optional(),
    note: z.string().optional(),
    color: z.string().optional(),
    importance: z.number().min(0).max(1).optional().describe("Importance 0–1, per the scoring rubric; do not change it if the project has importanceLocked=true"),
    importanceReason: z.string().optional(),
    importanceLocked: z.boolean().optional()
  }
}, async (a) => {
  const arr = read();
  let p;
  try { p = findProject(arr, a.project); } catch (e) { return { ...text(e.message), isError: true }; }
  if (!p) return { ...text(`Project "${a.project}" not found.`), isError: true };
  // Respect the lock: for a pinned project, the AI must not change importance (unless it also passes importanceLocked:false to unlock)
  let lockNote = "";
  if (p.importanceLocked && (a.importance !== undefined || a.importanceReason !== undefined) && a.importanceLocked !== false) {
    delete a.importance; delete a.importanceReason;
    lockNote = "\n⚠️ This project has importanceLocked=true; the requested change to importance/importanceReason was ignored.";
  }
  for (const k of ["name", "status", "start", "end", "endType", "tags", "note", "color", "importance", "importanceReason", "importanceLocked"]) if (a[k] !== undefined) p[k] = a[k];
  if (a.end !== undefined && a.endType === undefined && p.endType === "none") p.endType = "hard";   // consistent with add_project: a given deadline counts as hard, preventing end from being silently nulled by the line below
  if (p.endType === "none") p.end = null;
  p.updatedAt = nowISO();
  write(arr);
  return text("Updated:\n" + JSON.stringify(p, null, 2) + lockNote);
});

server.registerTool("complete_project", {
  title: "Mark complete",
  description: "Mark a project as complete (status=done). Matched by id or name.",
  inputSchema: { project: z.string().describe("Project id or name") }
}, async (a) => {
  const arr = read();
  let p;
  try { p = findProject(arr, a.project); } catch (e) { return { ...text(e.message), isError: true }; }
  if (!p) return { ...text(`Project "${a.project}" not found.`), isError: true };
  p.status = "done"; p.updatedAt = nowISO(); write(arr);
  return text(`✅ "${p.name}" marked complete.`);
});

server.registerTool("delete_project", {
  title: "Delete project",
  description: "Delete a project (matched by id or name).",
  inputSchema: { project: z.string().describe("Project id or name") }
}, async (a) => {
  const arr = read();
  let p;
  try { p = findProject(arr, a.project); } catch (e) { return { ...text(e.message), isError: true }; }
  if (!p) return { ...text(`Project "${a.project}" not found.`), isError: true };
  write(arr.filter(x => x.id !== p.id));
  return text(`🗑️ Deleted "${p.name}".`);
});

const transport = new StdioServerTransport();
await server.connect(transport);
console.error("desktop-pet MCP server running. data = " + DATA);
