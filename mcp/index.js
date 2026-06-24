#!/usr/bin/env node
// 桌面项目伙伴 — MCP server
// 让 AI（Claude Desktop / Claude Code 等）通过 MCP 增/删/改/读你的项目。
// 读写的就是 UI 那同一个 projects.json —— 单一数据源。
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
function read() { return store.readProjects(DATA); }   // 损坏即抛错（SDK 会转成 isError 返回），绝不静默空数组
function write(arr) { store.writeProjects(DATA, arr); }
const nowISO = () => new Date().toISOString();

/* ---------- 日期 / 催办逻辑（与 UI 保持一致） ---------- */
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
  if (matches.length > 1) throw new Error(`「${key}」匹配到多个项目（${matches.map(m => m.name).join("、")}），请用更精确的名字或 id。`);
  return null;
}

function nudgeOf(p) {
  if (p.status === "done") return null;
  const t = today();
  if ((p.endType === "hard" || p.endType === "soft") && p.end) {
    const dd = daysBetween(t, parseDate(p.end));
    const arr = (p.reminders && p.reminders.deadlineBefore && p.reminders.deadlineBefore.length) ? p.reminders.deadlineBefore : [3];
    const before = Math.max(...arr);
    if (dd < 0) return { kind: "overdue", reason: `已超期 ${-dd} 天` };
    if (dd <= before) return { kind: "due_soon", reason: dd === 0 ? "今天截止" : `${dd} 天后截止` };
  }
  const staleAfter = (p.reminders && p.reminders.staleAfter) || 14;
  const ds = daysBetween(dateOf(p.updatedAt), t);
  if (ds >= staleAfter) return { kind: "stale", reason: `${ds} 天没更新` };
  return null;
}

const text = (s) => ({ content: [{ type: "text", text: s }] });

/* ---------- MCP server ---------- */
const INSTRUCTIONS = `这是用户的个人项目看板（桌面项目伙伴）。数据是磁盘上的 projects.json，UI 每 3 秒自动同步你的改动。

四象限优先级：每个项目有 (重要度 importance, 紧急度) 两个轴。
- 紧急度由系统按「距截止日 / 停滞天数」自动算，你不用管，也别塞进 note。
- 重要度 importance ∈ 0–1，由你（AI）判断写入，并配一句 importanceReason。

给 importance 打分的规则（只看价值/利害，绝不看时间）：
1) 目标对齐：是否推进用户顶层目标（博士毕业 / 找工作 / 主线研究 Moltbook），越对齐越高。
2) 利害：career-critical、资金、对别人有承诺（导师、会议截稿）=高；可逆、纯探索、好玩=低。
3) 依赖：别的重要事是否靠它（如 Moltbook 喂 CI talk + 博士 Study1）=抬高。
4) note 措辞即信号："导师要求""career-critical"↑；"已降级自用""已暂缓""求职别列""想法/spec 阶段"↓。
锚点：0.9–1.0 核心目标/career-critical ｜ 0.6–0.75 重要支撑/作品集主力/重要会议 ｜ 0.4–0.55 有用工具/行政硬性/个人 ｜ 0.2–0.35 兴趣或已暂停 ｜ <0.2 边缘想法。

重要：若项目 importanceLocked=true，是用户手动钉住的，不要改它的 importance（除非用户明确要解锁）。`;

const server = new McpServer({ name: "desktop-pet", version: "0.1.0" }, { instructions: INSTRUCTIONS });

server.registerTool("list_projects", {
  title: "列出项目",
  description: "列出所有项目（可按状态 idea/active/paused/done 或标签过滤），返回完整 JSON。",
  inputSchema: { status: z.enum(["idea", "active", "paused", "done"]).optional(), tag: z.string().optional() }
}, async ({ status, tag }) => {
  let arr = read();
  if (status) arr = arr.filter(p => p.status === status);
  if (tag) arr = arr.filter(p => (p.tags || []).includes(tag));
  return text(JSON.stringify(arr, null, 2));
});

server.registerTool("get_nudges", {
  title: "查看该催办的项目",
  description: "返回需要催办的项目：快到期 / 已超期 / 太久没更新。",
  inputSchema: {}
}, async () => {
  const items = read().map(p => { const n = nudgeOf(p); return n ? { id: p.id, name: p.name, ...n } : null; }).filter(Boolean);
  return text(JSON.stringify(items, null, 2));
});

server.registerTool("add_project", {
  title: "新增项目",
  description: "新增项目。日期 YYYY-MM-DD。endType: hard=固定截止 / soft=大概目标 / none=持续进行(无截止)。不传 endType 时：有 end 则 hard，否则 none。",
  inputSchema: {
    name: z.string().describe("项目名"),
    status: z.enum(["idea", "active", "paused", "done"]).optional(),
    start: z.string().optional().describe("开始日 YYYY-MM-DD，默认今天"),
    end: z.string().optional().describe("截止/目标日 YYYY-MM-DD"),
    endType: z.enum(["hard", "soft", "none"]).optional(),
    tags: z.array(z.string()).optional(),
    note: z.string().optional(),
    color: z.string().optional().describe("十六进制色值，如 #5b8def"),
    importance: z.number().min(0).max(1).optional().describe("重要度 0–1，按 server 说明里的打分规则（只看目标对齐/利害/依赖，不看时间）"),
    importanceReason: z.string().optional().describe("给这个重要度的一句理由")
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
  return text("已新增：\n" + JSON.stringify(p, null, 2));
});

server.registerTool("update_project", {
  title: "修改项目",
  description: "按 id 或名字（模糊匹配）修改项目，只传想改的字段。",
  inputSchema: {
    project: z.string().describe("项目 id 或名字"),
    name: z.string().optional(),
    status: z.enum(["idea", "active", "paused", "done"]).optional(),
    start: z.string().optional(),
    end: z.string().optional(),
    endType: z.enum(["hard", "soft", "none"]).optional(),
    tags: z.array(z.string()).optional(),
    note: z.string().optional(),
    color: z.string().optional(),
    importance: z.number().min(0).max(1).optional().describe("重要度 0–1，按打分规则；若该项目 importanceLocked=true 就别改"),
    importanceReason: z.string().optional(),
    importanceLocked: z.boolean().optional()
  }
}, async (a) => {
  const arr = read();
  let p;
  try { p = findProject(arr, a.project); } catch (e) { return { ...text(e.message), isError: true }; }
  if (!p) return { ...text(`没找到项目「${a.project}」。`), isError: true };
  // 尊重锁定：被钉住的项目，AI 不要改 importance（除非同时传 importanceLocked:false 解锁）
  let lockNote = "";
  if (p.importanceLocked && (a.importance !== undefined || a.importanceReason !== undefined) && a.importanceLocked !== false) {
    delete a.importance; delete a.importanceReason;
    lockNote = "\n⚠️ 该项目 importanceLocked=true，本次对 importance/importanceReason 的修改已被忽略。";
  }
  for (const k of ["name", "status", "start", "end", "endType", "tags", "note", "color", "importance", "importanceReason", "importanceLocked"]) if (a[k] !== undefined) p[k] = a[k];
  if (a.end !== undefined && a.endType === undefined && p.endType === "none") p.endType = "hard";   // 与 add_project 一致：给了截止日就当 hard，防 end 被下行静默置空
  if (p.endType === "none") p.end = null;
  p.updatedAt = nowISO();
  write(arr);
  return text("已更新：\n" + JSON.stringify(p, null, 2) + lockNote);
});

server.registerTool("complete_project", {
  title: "标记完成",
  description: "把项目标记为完成（status=done）。按 id 或名字匹配。",
  inputSchema: { project: z.string().describe("项目 id 或名字") }
}, async (a) => {
  const arr = read();
  let p;
  try { p = findProject(arr, a.project); } catch (e) { return { ...text(e.message), isError: true }; }
  if (!p) return { ...text(`没找到项目「${a.project}」。`), isError: true };
  p.status = "done"; p.updatedAt = nowISO(); write(arr);
  return text(`✅ 「${p.name}」已标记完成。`);
});

server.registerTool("delete_project", {
  title: "删除项目",
  description: "删除一个项目（按 id 或名字匹配）。",
  inputSchema: { project: z.string().describe("项目 id 或名字") }
}, async (a) => {
  const arr = read();
  let p;
  try { p = findProject(arr, a.project); } catch (e) { return { ...text(e.message), isError: true }; }
  if (!p) return { ...text(`没找到项目「${a.project}」。`), isError: true };
  write(arr.filter(x => x.id !== p.id));
  return text(`🗑️ 已删除「${p.name}」。`);
});

const transport = new StdioServerTransport();
await server.connect(transport);
console.error("desktop-pet MCP server running. data = " + DATA);
