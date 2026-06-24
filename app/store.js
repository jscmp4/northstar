// projects.json 安全读写 —— 单一数据源的保命层。
// server.js(CJS) 与 mcp/index.js(ESM, 经 createRequire) 共用，两个进程行为一致。
// 三条底线：
//   1) 读到损坏文件 = 抛错，绝不静默当空数组（否则下一次写入会把空数据落盘）；
//   2) 写入 = 校验新数据 → 先备份好的现状 → temp+rename 原子替换（读端看不到半截文件）；
//   3) 备份多代：.bak（上一次写前）+ backups/projects-日期.json（每日首写快照，留 KEEP_DAYS 份）。
const fs = require("fs");
const path = require("path");

const KEEP_DAYS = 14;

function readRaw(file) {
  try { return fs.readFileSync(file, "utf8"); }
  catch (e) { if (e.code === "ENOENT") return null; throw e; }
}

// 读：文件不存在 → []；存在但坏 → 抛错（调用方应把错误亮出来，而不是带着空数据继续）
function readProjects(file) {
  const raw = readRaw(file);
  if (raw === null) return [];
  const arr = JSON.parse(raw);
  if (!Array.isArray(arr)) throw new Error("projects.json 内容不是数组");
  return arr;
}

// 每日首写前的快照：backups/projects-YYYY-MM-DD.json，超过 KEEP_DAYS 份滚动删除
function snapshotDaily(file, raw) {
  const dir = path.join(path.dirname(file), "backups");
  fs.mkdirSync(dir, { recursive: true });
  const d = new Date();
  const tag = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  const dest = path.join(dir, "projects-" + tag + ".json");
  if (!fs.existsSync(dest)) fs.writeFileSync(dest, raw);
  const old = fs.readdirSync(dir).filter(f => /^projects-\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();
  for (const f of old.slice(0, Math.max(0, old.length - KEEP_DAYS))) fs.unlinkSync(path.join(dir, f));
}

// 写：data 可以是数组或 JSON 字符串
function writeProjects(file, data) {
  const str = typeof data === "string" ? data : JSON.stringify(data, null, 2);
  const next = JSON.parse(str);
  if (!Array.isArray(next)) throw new Error("写入被拒绝：数据不是数组");

  const raw = readRaw(file);
  if (raw === null) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
  } else {
    let cur = null;
    try { cur = JSON.parse(raw); } catch (e) {
      // 现文件已损坏：留尸检副本；不动 .bak（那可能是最后一份好数据）
      fs.writeFileSync(file + ".corrupt-" + Date.now(), raw);
    }
    if (Array.isArray(cur)) {
      if (cur.length > 0 && next.length === 0)
        throw new Error("写入被拒绝：将用空列表覆盖现有 " + cur.length + " 个项目（确要清空请手动删除 projects.json）");
      try { snapshotDaily(file, raw); } catch (e) {}
      try { fs.copyFileSync(file, file + ".bak"); } catch (e) {}
    }
  }

  const tmp = file + ".tmp";
  fs.writeFileSync(tmp, str);
  fs.renameSync(tmp, file);   // 同目录 rename = 原子替换
}

module.exports = { readProjects, writeProjects };
