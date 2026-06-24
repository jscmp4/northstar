// Calendar pull module: fetch ICS feeds -> parse (recurrence expansion / time zones / exceptions) -> normalize events
// Feed sources are configured in ../calendar-feeds.json (outside the served directory, not reachable via localhost static access).
// Note: Google Calendar goes through the Claude connector and is written separately to calendar-google.json; it is not handled here.
const fs = require("fs");
const path = require("path");
// node-ical is required lazily inside fetchFeed() so `npm start` needs zero deps
// until you actually configure a live ICS feed in calendar-feeds.json.

const ROOT = __dirname;
const FEEDS_FILE = path.join(ROOT, "..", "calendar-feeds.json");
const ASSIGN_FILE = path.join(ROOT, "..", "calendar-assign.json");   // { meetingUid: projectId } — assignments after AI suggestion + your confirmation

function readFeeds() {
  try { return JSON.parse(fs.readFileSync(FEEDS_FILE, "utf8")); }
  catch (e) { return { feeds: [], windowDaysBack: 7, windowDaysFwd: 90 }; }
}

const pad = n => String(n).padStart(2, "0");
const dayISO = d => d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
const localISO = d => dayISO(d) + "T" + pad(d.getHours()) + ":" + pad(d.getMinutes()); // local wall-clock time; UI renders in local time

function isAllDay(ev) { return ev.datetype === "date" || !!(ev.start && ev.start.dateOnly); }

function cadenceLabel(r) {
  try {
    const o = (r && (r.options || r.origOptions)) || {};
    const unit = { YEARLY: "yr", MONTHLY: "mo", WEEKLY: "wk", DAILY: "day", 0: "yr", 1: "mo", 2: "wk", 3: "day" }[o.freq];
    const word = { YEARLY: "yearly", MONTHLY: "monthly", WEEKLY: "weekly", DAILY: "daily", 0: "yearly", 1: "monthly", 2: "weekly", 3: "daily" }[o.freq];
    if (unit == null) return "recurring";
    return (o.interval && o.interval > 1) ? ("every " + o.interval + " " + unit + "s") : word;
  } catch (e) { return "recurring"; }
}

function norm(ev, start, end, feed) {
  const allDay = isAllDay(ev);
  return {
    id: (ev.uid || "") + "@" + (+start),
    uid: ev.uid || "",
    title: ev.summary || "(untitled)",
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

    if (!ev.rrule) {                                   // single event: keep only if it falls within the window
      if (ev.start >= winStart && ev.start <= winEnd) out.push(norm(ev, ev.start, ev.end, feed));
      continue;
    }
    // recurring event: collapse into one "series" (spanning the first and last occurrences within the window) instead of expanding into individual points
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
  all.forEach(e => { e.projectId = assign[e.uid] || null; });   // tag with assignment (null = stays in the calendar swimlane)
  all.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
  return { events: all, report, fetchedAt: now.toISOString() };
}

module.exports = { pullAll };
