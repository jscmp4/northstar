// Safe read/write for projects.json -- the safety layer around the single source of truth.
// Shared by server.js (CJS) and mcp/index.js (ESM, via createRequire); both processes behave identically.
// Three hard rules:
//   1) Reading a corrupt file = throw, never silently treat it as an empty array (otherwise the next write would persist empty data);
//   2) Writing = validate the new data -> back up the good current state first -> temp+rename atomic replace (readers never see a half-written file);
//   3) Multi-generation backups: .bak (state before the last write) + backups/projects-DATE.json (snapshot on the first write each day, keeping KEEP_DAYS copies).
const fs = require("fs");
const path = require("path");

const KEEP_DAYS = 14;

function readRaw(file) {
  try { return fs.readFileSync(file, "utf8"); }
  catch (e) { if (e.code === "ENOENT") return null; throw e; }
}

// Read: file missing -> []; present but corrupt -> throw (the caller should surface the error rather than continue with empty data)
function readProjects(file) {
  const raw = readRaw(file);
  if (raw === null) return [];
  const arr = JSON.parse(raw);
  if (!Array.isArray(arr)) throw new Error("projects.json is not an array");
  return arr;
}

// Snapshot before the first write of each day: backups/projects-YYYY-MM-DD.json, rolling off copies beyond KEEP_DAYS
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

// Write: data may be an array or a JSON string
function writeProjects(file, data) {
  const str = typeof data === "string" ? data : JSON.stringify(data, null, 2);
  const next = JSON.parse(str);
  if (!Array.isArray(next)) throw new Error("write refused: data is not an array");

  const raw = readRaw(file);
  if (raw === null) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
  } else {
    let cur = null;
    try { cur = JSON.parse(raw); } catch (e) {
      // current file is corrupt: keep a forensic copy; leave .bak untouched (it may be the last good data)
      fs.writeFileSync(file + ".corrupt-" + Date.now(), raw);
    }
    if (Array.isArray(cur)) {
      if (cur.length > 0 && next.length === 0)
        throw new Error("write refused: this would overwrite " + cur.length + " existing projects with an empty list (delete projects.json by hand if you really mean to clear it)");
      try { snapshotDaily(file, raw); } catch (e) {}
      try { fs.copyFileSync(file, file + ".bak"); } catch (e) {}
    }
  }

  const tmp = file + ".tmp";
  fs.writeFileSync(tmp, str);
  fs.renameSync(tmp, file);   // same-directory rename = atomic replace
}

module.exports = { readProjects, writeProjects };
