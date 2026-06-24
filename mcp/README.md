# 桌面项目伙伴 · MCP server

让 AI（Claude Desktop / Claude Code 等）通过 MCP 读写你的项目看板。
读写的就是 UI 那同一个 `../prototype/projects.json` —— **单一数据源**。

## 工具
- `list_projects` — 列项目（可按 status / tag 过滤）
- `get_nudges` — 该催办的（快到期 / 已超期 / 太久没动）
- `add_project` — 新增
- `update_project` — 改字段（按 id 或名字模糊匹配）
- `complete_project` — 标完成
- `delete_project` — 删除

## 安装 / 自测
依赖已装好。要重装或自测：
```
npm install --prefix "H:\SIDE PROJ\desktop pet\mcp"
node "H:\SIDE PROJ\desktop pet\mcp\test-client.js"
```

## 注册到 Claude Code（本项目已配好）
项目根目录的 `.mcp.json` 已登记此 server。**重启 Claude Code** 后，在本项目里就能让我直接用上面的工具管项目（首次会让你确认信任）。

## 注册到 Claude Desktop（全局可用，推荐）
编辑 `%APPDATA%\Claude\claude_desktop_config.json`：
```json
{
  "mcpServers": {
    "desktop-pet": {
      "command": "node",
      "args": ["H:/SIDE PROJ/desktop pet/mcp/index.js"]
    }
  }
}
```
重启 Claude Desktop。之后可直接说：
> 「帮我加个下周三截止的『改论文』」「把 POE 那个标成完成」「现在有哪些该催的？」

## 数据文件位置
默认 `../prototype/projects.json`；可用环境变量 `DPP_DATA` 覆盖（指向别处的 JSON）。
