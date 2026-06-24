// 日历拉取模块：抓 ICS 订阅源 -> 解析(含循环展开 / 时区 / 例外) -> 归一化事件
// 数据源配置在 ../calendar-feeds.json（在服务目录之外，不会被 localhost 静态访问到）。
// 注意：Google 日历走 Claude 连接器、单独写入 calendar-google.json，不在这里处理。
const fs = require("fs");
const path = require("path");
// node-ical is required lazily inside fetchFeed() so `npm start` needs zero deps
// until you actually configure a live ICS feed in calendar-feeds.json.

const ROOT = __dirname;
const FEEDS_FILE = path.join(ROOT, "..", "calendar-feeds.json");
const ASSIGN_FILE = path.join(ROOT, "..", "calendar-assign.json");   // { 会议uid: 项目id }，AI建议+你确认后的归属

function readFeeds() {
  try { return JSON.parse(fs.readFileSync(FEEDS_FILE, "utf8")); }
  catch (e) { return { feeds: [], windowDaysBack: 7, windowDaysFwd: 90 }; }
}

const pad = n => String(n).padStart(2, "0");
const dayISO = d => d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
const localISO = d => dayISO(d) + "T" + pad(d.getHours()) + ":" + pad(d.getMinutes()); // 本地墙钟，UI 按本地时间画

function isAllDay(ev) { return ev.datetype === "date" || !!(ev.start && ev.start.dateOnly); }

function cadenceLabel(r) {
  try {
    const o = (r && (r.options || r.origOptions)) || {};
    const unit = { YEARLY: "年", MONTHLY: "月", WEEKLY: "周", DAILY: "天", 0: "年", 1: "月", 2: "周", 3: "天" }[o.freq];
    if (unit == null) return "循环";
    return (o.interval && o.interval > 1) ? ("每" + o.interval + unit) : ("每" + unit);
  } catch (e) { return "循环"; }
}

function norm(ev, start, end, feed) {
  const allDay = isAllDay(ev);
  return {
    id: (ev.uid || "") + "@" + (+start),
    uid: ev.uid || "",
    title: ev.summary || "(无标题)",
    start: allDay ? dayISO(start) : localISO(start),
    end: end ? (allDay ? dayISO(end) : localISO(end)) : null,
    allDay,
    location: ev.location || "",
    source: feed.source,
    calendar: feed.calendar || feed.source,
    color: feed.color || "#0078d4",
    status: String(ev.status || "").toLowerCase()
  };
}

async function fetchFeed(feed, winStart, winEnd) {
  const ical = require("node-ical");
  const res = await fetch(feed.url, { redirect: "follow" });
  if (!res.ok) throw new Error("HTTP " + res.status);
  const data = ical.parseICS(await res.text());
  const out = [];
  for (const k in data) {
    const ev = data[k];
    if (!ev || ev.type !== "VEVENT" || !ev.start) continue;
    if (String(ev.status).toUpperCase() === "CANCELLED") continue;

    if (!ev.rrule) {                                   // 单次事件：落在窗口内才要
      if (ev.start >= winStart && ev.start <= winEnd) out.push(norm(ev, ev.start, ev.end, feed));
      continue;
    }
    // 循环事件：收成一条「系列」（横跨窗口内首末次出现），不再逐个展开成点
    const dur = (ev.end && ev.start) ? (ev.end - ev.start) : 0;
    const exdates = ev.exdate || {};
    const occ = ev.rrule.between(winStart, winEnd, true)
      .filter(d => !(exdates[dayISO(d)] || exdates[d.toISOString().slice(0, 10)]));
    if (!occ.length) continue;
    const first = occ[0], last = occ[occ.length - 1];
    const item = norm(ev, first, dur ? new Date(+last + dur) : last, feed);
    item.recurring = true;
    item.count = occ.length;
    item.cadence = cadenceLabel(ev.rrule);
    item.seriesStart = dayISO(first);
    item.seriesEnd = dayISO(last);
    out.push(item);
  }
  return out;
}

async function pullAll() {
  const cfg = readFeeds();
  const now = new Date();
  const winStart = new Date(+now - (cfg.windowDaysBack || 7) * 864e5);
  const winEnd = new Date(+now + (cfg.windowDaysFwd || 90) * 864e5);
  const all = [], report = [];
  for (const feed of (cfg.feeds || [])) {
    try {
      const evs = await fetchFeed(feed, winStart, winEnd);
      all.push(...evs);
      report.push({ feed: feed.calendar || feed.source, ok: true, count: evs.length });
    } catch (e) {
      report.push({ feed: feed.calendar || feed.source, ok: false, error: e.message });
    }
  }
  let assign = {};
  try { assign = JSON.parse(fs.readFileSync(ASSIGN_FILE, "utf8")); } catch (e) {}
  all.forEach(e => { e.projectId = assign[e.uid] || null; });   // 打上归属（无则 null = 留日历泳道）
  all.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
  return { events: all, report, fetchedAt: now.toISOString() };
}

module.exports = { pullAll };
