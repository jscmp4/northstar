// 会议→项目 归类建议（纯文本推理，不需要任何日历连接器）。
// 干净接缝：后端可换 —— cli = 调本机 `claude -p`（个人版，用 Max 额度，零额外设置）
//                       api = Claude API（产品化时换 runApi：自己的 key、服务端、计费）
// 切换：环境变量 DPP_CLASSIFY_BACKEND=cli|api（默认 cli）。
const { spawn } = require("child_process");

const BACKEND = process.env.DPP_CLASSIFY_BACKEND || "cli";

function runCli(prompt) {
  return new Promise((resolve, reject) => {
    const p = spawn("claude -p", { shell: true });   // 命令整串走 shell，避免 args+shell 的弃用告警；prompt 走 stdin
    let out = "", err = "";
    p.stdout.on("data", d => out += d);
    p.stderr.on("data", d => err += d);
    p.on("error", reject);
    p.on("close", code => code === 0 ? resolve(out) : reject(new Error("claude exited " + code + ": " + err.slice(0, 300))));
    p.stdin.write(prompt); p.stdin.end();
  });
}

// 产品化时实现：用 Anthropic SDK + 自己的 API key。逻辑（prompt/解析）完全复用，只换这个取数函数。
async function runApi(/* prompt */) {
  throw new Error("api 后端未实现：填充 runApi()（Anthropic SDK + 自己的 key）后用 DPP_CLASSIFY_BACKEND=api 切换");
}

function buildPrompt(meetings, projects) {
  const proj = projects.map(p =>
    `- ${p.id} | ${p.name} | [${(p.tags || []).join(",")}] | ${String(p.note || "").replace(/\s+/g, " ").slice(0, 140)}`
  ).join("\n");
  const mtg = meetings.map(m =>
    `- uid=${m.uid} | "${m.title}" | ${m.start}${m.recurring ? (" 循环" + (m.cadence || "")) : ""}${m.location ? (" @" + m.location) : ""}`
  ).join("\n");
  return [
    "你是日历归类助手。把每个会议归到「语义上最相关的项目」，不确定 / 不属于任何项目就给 null。",
    "判断依据：会议名/主题/人名/地点 与项目名、标签、note 的相关性。宁可 null 也别硬塞。",
    "",
    "【项目】(id | 名称 | 标签 | note 摘要)",
    proj,
    "",
    "【待归类会议】",
    mtg,
    "",
    '只输出一个 JSON 数组，不要 markdown 代码块、不要任何解释。',
    '格式：[{"uid":"…","projectId":"上面某个 id 或 null","reason":"≤15字中文理由"}]'
  ].join("\n");
}

function parseArray(text) {
  let t = String(text).trim();
  const a = t.indexOf("["), b = t.lastIndexOf("]");
  if (a >= 0 && b > a) t = t.slice(a, b + 1);
  return JSON.parse(t);
}

// meetings: [{uid,title,start,location,recurring,cadence}], projects: projects.json 数组
// 返回: [{uid, projectId|null, reason}]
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
