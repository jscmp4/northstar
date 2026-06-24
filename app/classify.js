// Meeting -> project classification suggestions (pure text reasoning, no calendar connector required).
// Clean seam: the backend is swappable -- cli = calls local `claude -p` (personal edition, uses Max quota, zero extra setup)
//                                          api = Claude API (when productizing, swap in runApi: your own key, server, billing)
// Switch via the DPP_CLASSIFY_BACKEND=cli|api environment variable (defaults to cli).
const { spawn } = require("child_process");

const BACKEND = process.env.DPP_CLASSIFY_BACKEND || "cli";

function runCli(prompt) {
  return new Promise((resolve, reject) => {
    const p = spawn("claude -p", { shell: true });   // run the whole command through the shell to avoid the args+shell deprecation warning; the prompt is passed via stdin
    let out = "", err = "";
    p.stdout.on("data", d => out += d);
    p.stderr.on("data", d => err += d);
    p.on("error", reject);
    p.on("close", code => code === 0 ? resolve(out) : reject(new Error("claude exited " + code + ": " + err.slice(0, 300))));
    p.stdin.write(prompt); p.stdin.end();
  });
}

// Implement when productizing: use the Anthropic SDK + your own API key. The logic (prompt/parsing) is fully reused; only this fetch function changes.
async function runApi(/* prompt */) {
  throw new Error("api backend not implemented: fill in runApi() (Anthropic SDK + your own key), then switch with DPP_CLASSIFY_BACKEND=api");
}

function buildPrompt(meetings, projects) {
  const proj = projects.map(p =>
    `- ${p.id} | ${p.name} | [${(p.tags || []).join(",")}] | ${String(p.note || "").replace(/\s+/g, " ").slice(0, 140)}`
  ).join("\n");
  const mtg = meetings.map(m =>
    `- uid=${m.uid} | "${m.title}" | ${m.start}${m.recurring ? (" recurring " + (m.cadence || "")) : ""}${m.location ? (" @" + m.location) : ""}`
  ).join("\n");
  return [
    "You are a calendar classification assistant. Assign each meeting to the most semantically related project; give null if you are unsure or it belongs to no project.",
    "Base your judgment on the relevance of the meeting name/topic/people/location to the project name, tags, and note. Prefer null over forcing a fit.",
    "",
    "[Projects] (id | name | tags | note summary)",
    proj,
    "",
    "[Meetings to classify]",
    mtg,
    "",
    'Output ONLY a JSON array, with no markdown code block and no explanation.',
    'Format: [{"uid":"…","projectId":"<one of the ids above> or null","reason":"<=10 words"}]'
  ].join("\n");
}

function parseArray(text) {
  let t = String(text).trim();
  const a = t.indexOf("["), b = t.lastIndexOf("]");
  if (a >= 0 && b > a) t = t.slice(a, b + 1);
  return JSON.parse(t);
}

// meetings: [{uid,title,start,location,recurring,cadence}], projects: the projects.json array
// returns: [{uid, projectId|null, reason}]
async function suggestAssignments(meetings, projects) {
  if (!meetings || !meetings.length) return [];
  const raw = BACKEND === "api" ? await runApi(buildPrompt(meetings, projects)) : await runCli(buildPrompt(meetings, projects));
  const arr = parseArray(raw);
  const ids = new Set(projects.map(p => p.id));
  const byUid = {};
  for (const x of arr) if (x && x.uid) byUid[x.uid] = x;
  return meetings.map(m => {
    const x = byUid[m.uid] || {};
    return {
      uid: m.uid,
      projectId: (x.projectId && ids.has(x.projectId)) ? x.projectId : null,
      reason: String(x.reason || "").slice(0, 40)
    };
  });
}

module.exports = { suggestAssignments, BACKEND };
