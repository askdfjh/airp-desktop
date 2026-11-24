# 第 1 批：可用性（联网搜索 / 工具调用 / 多服务商兼容）

> 来源：`docs/CODE_REVIEW_FIXES.md`（2026-11-24 审查）。本文件可以单独交给执行 AI，不需要阅读其他文件。
> **前置条件**：无（第一批）。
> **完成后效果**：对接严格校验参数的服务商（OpenAI 官方等）和不支持工具的模型时能正常对话；联网搜索参数完整；MCP 多服务器可用。

## 执行须知（每批通用）

1. **先读项目根目录的 `AGENTS.md`。** 本项目同时打包 Windows 与 Android：
   - 改前端后，Android 端必须重新编译 `.so`（`generate_context!` 在编译期嵌入 `dist`）；
   - 改 `tauri.conf.json` 或 `capabilities/*.json` 后必须重新编译 Rust 才生效。
2. **只做本批列出的任务。** 不要顺手重构无关代码，也不要提前做后续批次的内容。发现本文件没写到的问题，记录在回报里，不要直接改。
3. **一个任务一个提交**，提交信息带任务编号，例如 `fix(P0-1): 工具调用兜底移出读流循环`。合并实现的任务可以共用一个提交，信息里列出全部编号。
4. **每个任务完成后都要通过：**
   ```powershell
   npm run build                 # tsc + vite
   cd src-tauri; cargo check     # Rust 编译检查（仅改前端时可跳过）
   ```
5. **行号是审查当时的位置，仅作参考。** 前面的批次可能已经改动过代码，请以函数名或代码片段定位。
6. **不修改数据库已有列的语义。** 新增列走迁移，并保持旧数据可读。
7. 某个修复方案和现有代码对不上（例如函数已改名）时，**按问题的根因自行调整实现**，并在回报中说明。

## 本批任务清单

- [ ] P0-1
- [ ] P0-2
- [ ] P0-9
- [ ] P0-10

**涉及文件**：`src/providers/openai.ts`、`src/hooks/useChat.ts`（只改 `executeTool`）、`src/stores/mcpStore.ts`、`src/lib/mcpClient.ts`、`src/components/Layout/AppShell.tsx`、`src/components/Settings/ProviderConfig.tsx`、`src/components/Settings/McpPanel.tsx`、`src/types/index.ts`

**建议顺序**：P0-1 → P0-2 和 P0-9 合并做 → P0-10

## 本批协调说明（重要）

- **P0-2 和 P0-9 都要改 `chatStream` 里的 `makeBody` 和 `DEGRADE_STEPS`，请一次实现。** 最终的降级顺序：
  1. 错误信息提到 `tool`、`function` 时，**先**执行 `omitTools = true`；
  2. 删除 `top_k`、`min_p`；
  3. `omitThinking = true`；
  4. 删除 `max_tokens`。

  每步都通过闭包修改 `current`、`omitThinking`、`omitTools`，`makeBody` 读取这些标志。降级成功后写回 provider 配置（`thinkingParam`、`toolsUnsupportedModels`），两个字段都加到 `src/types/index.ts` 的 `ProviderConfig` 中，并设为可选。
- **P0-9 第 4 步（删除 `setToolsEnabled` 和 `_toolsEnabled`）本批不做**，留给第 3 批的 P0-5。本批只改首次启动的默认值（`web_search_enabled` 默认 `0`）。
- **P0-1 和 P0-10 都要改 `executeTool`**：先按 P0-10 用映射表找到工具，再按 P0-1 用 `safeParseArgs` 解析参数，最后加上 try/catch。工具执行出错时一律返回错误文本，不抛异常。
- P0-1 提到"界面卡在工具运行中"。这个现象还有一部分原因是 `setToolRunning` 没有在 finally 中重置，那部分在第 3 批 P0-5 中处理。本批只要保证参数解析失败时不抛异常就行。

---

## 任务详情

### P0-1　工具调用参数被截断，导致联网搜索随机失败
- **文件**：`src/providers/openai.ts` 中的 `readStream()`，约第 290–306 行
- **现象**：开启联网搜索后，工具调用经常报错，或者界面卡在"工具运行中"。
- **根因**："没有 `finish_reason` 时兜底返回工具调用"的那段 `if (toolCallsMap.size > 0) { ... yield ...; return; }` 写在 `while (true)` 读流循环**里面**。于是收到第一个包含 `tool_calls` 的分块后就立即返回，此时 `arguments` 只有一部分。
- **修复**：
  1. 把这段兜底代码移到 `while` 循环**之后**，也就是流真正结束（`done`）之后再执行。
  2. 循环结束后，`buffer` 里可能还有最后一行没处理（没有换行结尾）。要先处理这行，再执行兜底。
  3. 抽一个 `collectToolCalls()` 辅助函数，供 `finish_reason === "tool_calls"` 分支和兜底分支共用，消除重复代码。
- **同时修复** `src/hooks/useChat.ts` 中的 `executeTool()`（约第 115–136 行）：
  ```ts
  function safeParseArgs(raw: string): { ok: true; value: Record<string, unknown> } | { ok: false; error: string } {
    try { return { ok: true, value: raw?.trim() ? JSON.parse(raw) : {} }; }
    catch (e) { return { ok: false, error: `工具参数不是合法 JSON：${(e as Error).message}；原始参数：${String(raw).slice(0, 200)}` }; }
  }
  ```
  `web_search` 分支和 MCP 分支都改用 `safeParseArgs`。解析失败时，把 `error` 作为工具结果**返回给模型**，不要抛出异常。`web_search` 分支也要包 try/catch。
- **验收**：
  - 开启联网，提问"今天的新闻"。工具参数完整，能正常返回搜索结果。
  - 人为构造坏参数时，界面不会卡在"运行中"。

### P0-2　`thinking` 参数导致严格接口 400，降级重试也无效
- **文件**：`src/providers/openai.ts` 中的 `chatStream()`，约第 112–160 行
- **根因**：
  1. `makeBody()` 无条件写入 `b.thinking`（`enabled` 或 `disabled`）。OpenAI 官方等严格校验参数的接口会返回 400。
  2. 降级第 2 步 `delete b.thinking` 作用在 `current`（参数对象）上，而 `thinking` 是在 `makeBody` 内部添加的，所以**这一步不生效**。结果是 4 次请求全部失败。
  3. `is400` 的正则 `/400|.../` 会误判错误信息里的任意数字，例如 `4000 tokens`。
- **修复**：
  1. 引入局部变量 `let omitThinking = false;`。`makeBody` 只在 `!omitThinking` 时才写入 `thinking`。降级第 2 步改为 `() => { omitThinking = true; }`。
  2. 把 `DEGRADE_STEPS` 的类型改为 `(() => void)[]`，各步通过闭包修改 `current` 或 `omitThinking`。
  3. 400 判断：Rust 返回的错误格式是 `API error 400 Bad Request: ...`，改为：
     ```ts
     const is400 = /\bAPI error 400\b/.test(msg) ||
       /(invalid argument|not supported|unsupported|unknown parameter|unknown argument|Unrecognized request argument)/i.test(msg);
     ```
  4. （建议）在 `ProviderConfig` 中新增可选字段 `thinkingParam?: "auto" | "send" | "omit"`，默认 `auto`：
     - 模型名命中 `isThinkingModel` 时才发送 `thinking`；
     - `omit` 永不发送；
     - 降级成功后，把 `omit` 写回该服务商的配置，下次不再试错。
     需要在 `ProviderConfig.tsx` 中加一个下拉框。
- **验收**：
  - 对接 OpenAI 官方 `gpt-4o-mini` 一次成功（不触发降级）。
  - deepseek-v4 中转仍能关闭思考。

### P0-9　默认开启联网搜索，遇到不支持工具的模型直接 400，降级也不移除 tools，聊天完全不可用
- **文件**：`AppShell.tsx` 约第 110–117 行（首次启动默认写入 `web_search_enabled=1`）；`openai.ts` 中的 `DEGRADE_STEPS`
- **根因**：
  - 每次请求都带上 `tools` 和 `tool_choice`。很多中转站和本地模型不支持函数调用，会返回 400。
  - 降级的 3 个步骤都不会移除 `tools`，所以 4 次请求全部失败。
  - 在角色扮演会话中，模型还会在剧情里随机调用 `web_search`，打断叙事。
- **修复**：
  1. 在 `DEGRADE_STEPS` 最前面加一步：`() => { omitTools = true; }`，`makeBody` 中 `omitTools` 为真时不写 `tools` 和 `tool_choice`。当错误信息包含 `tool`、`function` 等字样时，优先执行这一步。
  2. 降级成功后，在 provider 配置中记录 `toolsUnsupportedModels: string[]`，下次对这些模型不再发送 tools，并通过 `notify` 提示一次"该模型不支持联网工具"。
  3. **首次启动默认关闭联网**（`web_search_enabled` 默认 `0`）；或者只在 `blank` 会话中默认开启，冒险会话默认关闭。
  4. 删除 `setToolsEnabled` 全局变量（见 P0-5）。
- **验收**：
  - 对接不支持工具的模型，开启联网后能降级成功并正常回复，第二次请求不再发送 tools。
  - 新安装的应用首次对话不发送 tools。

> ⚠️ **本批注意**：第 4 步本批不做，见上方协调说明。

### P0-10　MCP 工具基本不可用：多个服务器的工具互相覆盖，工具名不符合 OpenAI 规范，列表请求被 CORS 拦截
- **文件**：`src/stores/mcpStore.ts`、`src/lib/mcpClient.ts`、`useChat.ts` 中的 `executeTool`
- **根因**：
  1. `fetchToolsFromServer` 使用浏览器的 `fetch`，会受 WebView 的 CORS 限制和 CSP 拦截，失败时**静默返回空数组**。而 `mcpClient.listTools` 走的是 Rust 的 `http_fetch`，两处实现不一致。
  2. `fetchTools` 中 `existing` 的过滤逻辑会删除**所有活跃服务器**的工具，而不只是当前服务器的。结果是有 2 个以上服务器时，只有最后一个拉取的服务器有工具。另外 `startsWith(s.id)` 没有带 `:`，id 前缀相同的服务器会误匹配。
  3. 工具名 `${server.id}:${t.name}`：OpenAI 要求函数名匹配 `^[a-zA-Z0-9_-]{1,64}$`，**冒号不合法**，而且 UUID 加工具名很容易超过 64 个字符，严格接口会直接返回 400。
- **修复**：
  1. `fetchToolsFromServer` 改为调用 `mcpClient.listTools(url)`。失败时把服务器状态设为 `error`，并把错误原因显示在 `McpPanel` 中。
  2. 过滤逻辑改为只删除当前服务器的工具：`st.tools.filter(t => !t.name.startsWith(server.id + ":"))`。
  3. 引入工具名映射表：对外的名字是 `mcp_<服务器短 id，取 6 位>__<工具名去掉非法字符>`，超长时截断并加 4 位哈希，内部维护 `Map<exposedName, { serverId, toolName }>`。`executeTool` 通过映射表查找真实的服务器和工具名，不再按冒号拆分。
  4. 说明：当前实现是自定义的 REST 接口（`GET /tools`、`POST /tools/{name}`），**不是标准 MCP 协议**（JSON-RPC 的 `tools/list`、`tools/call`，传输方式是 streamable HTTP 或 SSE），标准 MCP 服务器无法接入。这个问题另开任务（见 P2-8）。界面上的名称建议改成"HTTP 工具服务器"，避免误导用户。
- **验收**：同时开启 2 个工具服务器，两者的工具都能被模型调用；对接 OpenAI 官方接口时不出现 400。

> ⚠️ **本批注意**：第 4 点（标准 MCP 协议）本批不做，在第 5 批 P2-8 中处理；本批只需要把界面文案改成“HTTP 工具服务器”。

---

## 回归清单

- [ ] 新安装（或清空 `airp-providers` 和数据库）后首次对话：请求体里没有 `tools` 字段
- [ ] 对接 OpenAI 官方（或任意严格接口）的 `gpt-4o-mini`：一次成功，日志里没有降级
- [ ] 对接 deepseek 中转：关闭思考的开关仍然有效
- [ ] 对接不支持工具的模型并开启联网：降级后正常回复；第二次请求不再发送 tools，并且有一次提示
- [ ] 开启联网提问"今天的新闻"：工具参数完整，搜索结果被模型引用
- [ ] 同时开启 2 个工具服务器：两边的工具都出现在请求中；工具名符合 `^[a-zA-Z0-9_-]{1,64}$`
- [ ] 冒险会话正常连续对话 5 轮，没有退化

## 完成后的回报格式

请按以下格式输出（直接贴给审查方用于验收）：

```text
批次：第 N 批
分支 / 提交：<分支名>，<提交哈希列表>
| 编号 | 状态（完成/部分/跳过） | 改动文件 | 验收结果 | 备注 |
|---|---|---|---|---|
| P0-x | 完成 | src/... | 通过：<怎么验证的> | |
构建：npm run build ✅/❌；cargo check ✅/❌
回归清单：逐项 ✅/❌
未解决或新发现的问题：...
```
