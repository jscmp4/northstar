// NorthStar Task Tracker — local-first project tracker. Zero-dependency Node server (built-ins only).
// What it does: 1) serves the board UI (app/)  2) reads/writes the single source of truth, projects.json.
// projects.json + the calendar files live in the repo ROOT (one level up), i.e. OUTSIDE the web-served
// dir (app/), so localhost static serving can never hand them out.
const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = process.env.PORT || 5599;
const WEB = __dirname;                       // app/ — the only web-served directory
const DATA_DIR = path.join(WEB, "..");       // repo root — data + calendar live here

const DATA = path.join(DATA_DIR, "projects.json");
const CAL_OUTLOOK = path.join(DATA_DIR, "calendar-outlook.json"); // ICS pull cache (gitignored)
const CAL_GOOGLE = path.join(DATA_DIR, "calendar-google.json");   // optional Google snapshot / demo
const CAL_ASSIGN = path.join(DATA_DIR, "calendar-assign.json");   // { eventUid: projectId } confirmed
const CAL_SUGGEST = path.join(DATA_DIR, "calendar-suggest.json"); // { eventUid: {projectId,reason} } AI

const calendar = require("./calendar");
const classify = require("./classify");
const store = require("./store"); // atomic write + multi-gen backup + corruption-refuse

const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".map": "application/json; charset=utf-8",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
  ".webp": "image/webp", ".gif": "image/gif", ".svg": "image/svg+xml", ".ico": "image/x-icon"
};

function send(res, code, body, type) { res.writeHead(code, { "Content-Type": type || "text/plain; charset=utf-8" }); res.end(body); }
function readData() { try { return fs.readFileSync(DATA, "utf8"); } catch (e) { return "[]"; } }
function writeData(str) { store.writeProjects(DATA, str); }
function readJSON(fp, fallback) { try { return JSON.parse(fs.readFileSync(fp, "utf8")); } catch (e) { return fallback; } }

async function refreshCalendar() {
  try {
    const r = await calendar.pullAll();
    fs.writeFileSync(CAL_OUTLOOK, JSON.stringify(r, null, 2));
    console.log("[calendar] ICS feeds refreshed: " + (r.report.map(x => x.feed + (x.ok ? "=" + x.count : "(failed)")).join(", ") || "no feeds"));
    classifyNew(r.events);
  } catch (e) { console.error("[calendar] refresh failed: " + e.message); }
}
// For new, unassigned, not-yet-suggested meetings, ask the AI which project they belong to.
// Writes suggestions to calendar-suggest.json (awaiting your confirm/ignore — never auto-assigns).
async function classifyNew(events) {
  try {
    const assign = readJSON(CAL_ASSIGN, {});
    const suggest = readJSON(CAL_SUGGEST, {});
    const projects = readJSON(DATA, []);
    const cand = (events || []).filter(e => e.uid && !assign[e.uid] && suggest[e.uid] === undefined);
    if (!cand.length) return;
    console.log("[calendar] classifying " + cand.length + " new meeting(s) (backend=" + classify.BACKEND + ")");
    const sugs = await classify.suggestAssignments(cand, projects);
    for (const s of sugs) suggest[s.uid] = { projectId: s.projectId || null, reason: s.reason || "" };
    fs.writeFileSync(CAL_SUGGEST, JSON.stringify(suggest, null, 2));
    console.log("[calendar] done: " + sugs.filter(s => s.projectId).length + "/" + sugs.length + " got a suggestion");
  } catch (e) { console.error("[calendar] classify failed: " + e.message); }
}

const server = http.createServer((req, res) => {
  const url = req.url.split("?")[0];

  // ---- data API ----
  if (url === "/api/projects") {
    if (req.method === "GET") return send(res, 200, readData(), MIME[".json"]);
    if (req.method === "PUT" || req.method === "POST") {
      let body = "";
      req.on("data", c => { body += c; if (body.length > 20e6) req.destroy(); });
      req.on("end", () => {
        try { JSON.parse(body); writeData(body); send(res, 200, '{"ok":true}', MIME[".json"]); }
        catch (e) { send(res, 400, JSON.stringify({ ok: false, error: e.message }), MIME[".json"]); }
      });
      return;
    }
    return send(res, 405, "method not allowed");
  }

  // ---- calendar: confirm an assignment (drag a meeting onto a project) ----
  if (url === "/api/calendar/assign" && (req.method === "POST" || req.method === "PUT")) {
    let body = "";
    req.on("data", c => { body += c; if (body.length > 1e5) req.destroy(); });
    req.on("end", () => {
      try {
        const { uid, projectId } = JSON.parse(body);
        if (!uid) throw new Error("missing uid");
        const a = readJSON(CAL_ASSIGN, {});
        if (projectId) a[uid] = projectId; else delete a[uid];
        fs.writeFileSync(CAL_ASSIGN, JSON.stringify(a, null, 2));
        send(res, 200, '{"ok":true}', MIME[".json"]);
      } catch (e) { send(res, 400, JSON.stringify({ ok: false, error: e.message }), MIME[".json"]); }
    });
    return;
  }

  // ---- calendar: dismiss one AI suggestion ----
  if (url === "/api/calendar/suggest" && (req.method === "POST" || req.method === "PUT")) {
    let body = "";
    req.on("data", c => { body += c; if (body.length > 1e5) req.destroy(); });
    req.on("end", () => {
      try {
        const { uid } = JSON.parse(body);
        if (!uid) throw new Error("missing uid");
        const s = readJSON(CAL_SUGGEST, {});
        s[uid] = { projectId: null, reason: "dismissed" };
        fs.writeFileSync(CAL_SUGGEST, JSON.stringify(s, null, 2));
        send(res, 200, '{"ok":true}', MIME[".json"]);
      } catch (e) { send(res, 400, JSON.stringify({ ok: false, error: e.message }), MIME[".json"]); }
    });
    return;
  }

  // ---- calendar API (read-only: ICS cache + Google snapshot, with assignments + AI suggestions applied) ----
  if (url === "/api/calendar") {
    const out = readJSON(CAL_OUTLOOK, { events: [] });
    const goo = readJSON(CAL_GOOGLE, { events: [] });
    const assign = readJSON(CAL_ASSIGN, {});
    const suggest = readJSON(CAL_SUGGEST, {});
    const events = [].concat(out.events || [], goo.events || [])
      .map(e => {
        const pid = assign[e.uid] || null;
        const sug = (!pid && suggest[e.uid] && suggest[e.uid].projectId) ? suggest[e.uid] : null;
        return Object.assign({}, e, { projectId: pid, suggestion: sug });
      })
      .sort((a, b) => a.start < b.start ? -1 : a.start > b.start ? 1 : 0);
    return send(res, 200, JSON.stringify({ events, sources: { outlook: out.report || [], google: goo.report || null }, fetchedAt: out.fetchedAt || null }), MIME[".json"]);
  }

  // ---- static files (served only from app/) ----
  let rel = url === "/" ? "/index.html" : url;
  try { rel = decodeURIComponent(rel); } catch (e) {}
  rel = rel.replace(/\\/g, "/").replace(/\.\.+/g, ""); // basic traversal guard
  const fp = path.join(WEB, rel);
  fs.stat(fp, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, "not found");
    const type = MIME[path.extname(fp).toLowerCase()] || "application/octet-stream";
    res.writeHead(200, { "Content-Type": type, "Content-Length": st.size });
    fs.createReadStream(fp).on("error", () => { try { res.destroy(); } catch (e) {} }).pipe(res);
  });
});

server.listen(PORT, () => {
  console.log("NorthStar Task Tracker running:  http://localhost:" + PORT);
  console.log("data file:          " + DATA);
  console.log("(close this window to stop)");
  refreshCalendar();
  setInterval(refreshCalendar, 30 * 60 * 1000);
});
