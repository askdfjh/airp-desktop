# 灵叙 Narra（airp-desktop）代码审查修复任务书

> 审查日期：2026-11-24　|　审查范围：`src-tauri/src/lib.rs`、`src/providers/openai.ts`、`src/hooks/useChat.ts`、`src/lib/db.ts`、`src/lib/settingsBackup.ts`、`src/lib/webdavSync.ts`、`src/components/Chat/MarkdownRenderer.tsx`、`StreamingText.tsx`、`mcpClient.ts`、`providerStore.ts`、配置文件
> 剩余模块的审查结果见文末「第二部分」。共 **11 项 P0、35 项 P1、6 项安全问题**，以及若干 P2、P3 项。

---

## 0. 执行须知（给执行修复的 AI）

1. **先读 `AGENTS.md`。** 本项目同时打包 Windows 与 Android。任何修改都必须同时考虑两端：
   - 改前端后，Android 端必须重新编译 `.so`（`generate_context!` 在编译期嵌入 `dist`）。
   - 改 `tauri.conf.json`（CSP 等）后必须重新编译 Rust 才生效。
2. **一个任务一个提交**，提交信息带任务编号，例如 `fix(P0-1): 工具调用兜底移出读流循环`。不要顺手重构无关代码。
3. **每个任务完成后都要通过：**
   ```powershell
   npm run build                 # tsc + vite
   cd src-tauri; cargo check     # Rust 编译检查
   ```
4. **行号是审查当时的位置，仅作参考。** 以函数名或代码片段定位。
5. **不修改数据库已有列的语义。** 新增列走迁移，并保持旧数据可读。
6. 推荐执行顺序：**P0-1 → P0-2 → P0-6 → P0-7 → P0-3 → P0-4/5（合并做）→ P1 → P2 → P3**。

---

## P0：功能失效或数据丢失（必须修）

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

### P0-3　点"停止"可能无法中断请求，仍在消耗 token
- **文件**：`src-tauri/src/lib.rs` 中的 `chat_completions_stream` / `chat_stream_abort`；`src/providers/openai.ts` 中的 `readStream()`
- **根因**：
  1. 取消标志在 `send().await` **之后**才登记。在服务器返回响应头之前点停止（思考模型、中转站常见），`chat_stream_abort` 找不到这个 `request_id`，后台会一直读到流结束。
  2. 取消只在两个分块之间检查。上游卡住时无法退出。
  3. 每次请求都新建 `reqwest::Client`。`timeout(600s)` 是整个请求的**总时长**，超过 10 分钟的长文生成会被截断，与注释"120s 读超时"不一致。
  4. 前端如果在调用前 `signal` 已经 aborted，`addEventListener("abort")` 永远不会触发。
- **修复（Rust）**：
  - 在 `Cargo.toml` 中添加：`tokio = { version = "1", features = ["sync", "time", "macros"] }` 和 `tokio-util = "0.7"`。
  - 实现骨架：
  ```rust
  use tokio_util::sync::CancellationToken;

  static STREAM_CANCELS: OnceLock<Mutex<HashMap<String, CancellationToken>>> = OnceLock::new();
  static STREAM_CLIENT: OnceLock<reqwest::Client> = OnceLock::new();

  fn stream_client() -> &'static reqwest::Client {
      STREAM_CLIENT.get_or_init(|| reqwest::Client::builder()
          .connect_timeout(std::time::Duration::from_secs(15))
          .build().expect("stream client"))
  }
  fn token_for(id: &str) -> CancellationToken {
      get_stream_cancels().lock().unwrap().entry(id.to_string()).or_insert_with(CancellationToken::new).clone()
  }

  #[tauri::command]
  async fn chat_completions_stream(request_id: String, url: String, api_key: String, body: String,
      on_chunk: tauri::ipc::Channel<Vec<u8>>) -> Result<(), String> {
      let token = token_for(&request_id);           // 先登记（abort 可能早于本调用到达）
      let r = run_stream(&url, &api_key, body, &on_chunk, &token).await;
      get_stream_cancels().lock().unwrap().remove(&request_id);
      r
  }

  async fn run_stream(url: &str, key: &str, body: String, ch: &tauri::ipc::Channel<Vec<u8>>, token: &CancellationToken) -> Result<(), String> {
      if token.is_cancelled() { return Ok(()); }
      let send = stream_client().post(url).bearer_auth(key)
          .header(CONTENT_TYPE, "application/json").body(body).send();
      let mut resp = tokio::select! {
          _ = token.cancelled() => return Ok(()),
          r = send => r.map_err(|e| format!("请求失败: {}", e))?,
      };
      if !resp.status().is_success() { /* 与原逻辑相同：返回 API error {status}: {text} */ }
      loop {
          tokio::select! {
              _ = token.cancelled() => return Ok(()),
              r = tokio::time::timeout(std::time::Duration::from_secs(120), resp.chunk()) => match r {
                  Err(_) => return Err("读取超时（120 秒无数据）".into()),
                  Ok(Ok(Some(b))) => ch.send(b.to_vec()).map_err(|e| format!("通道发送失败: {}", e))?,
                  Ok(Ok(None)) => return Ok(()),
                  Ok(Err(e)) => return Err(format!("读取响应失败: {}", e)),
              }
          }
      }
  }

  #[tauri::command]
  fn chat_stream_abort(request_id: String) { token_for(&request_id).cancel(); }
  ```
  说明：abort 早于 stream 到达时，会留下一个已取消的 token，随后到达的 stream 读到它就直接返回。这个 token 只占极少内存，可以接受。如果不想留下，可以在 abort 中记录时间戳，定期清理。
- **修复（前端 `readStream`）**：
  - 函数开头加 `if (signal?.aborted) { yield { content: "", done: true }; return; }`。
  - 在 `finally` 中，如果流还没结束，也调用一次 `chat_stream_abort`（处理组件卸载、generator 被 `break` 的情况）。
- **验收**：
  - 请求发出后 1 秒内点停止，Rust 日志立即出现 `aborted`。
  - 15 分钟的长文生成不会被截断。

### P0-4　工具调用后，角色扮演上下文全部丢失
- **文件**：`src/hooks/useChat.ts`，在 `sendMessage`（约第 868–913 行）、`regenerate`、`editAndSend` 中各有一份相同的逻辑
- **根因**：工具调用后的下一轮请求是**手工重新拼装**的，只包含 `systemPrompt` 和纯文本的 user/assistant 消息。下面这些都丢了：
  - 世界书、角色卡、压缩摘要、提示词注入、图片；
  - 压缩机制失效，完整长对话原样发出，token 用量暴增；
  - 第 2 轮及以后，前几轮的 `tool_calls` 和工具结果也丢失。
- **修复**：与 P0-5 一起做，见下方 `runTurn` 方案。核心原则是：**下一轮请求 = 第一轮的 `apiMessages` + 本回合累积的 `[assistant(tool_calls), tool...]`**，不重新拼装。
  - 工具相关的系统提示（日期加"必须基于搜索结果回答"）**追加到第一条 system 消息的末尾**。不要插入新的 system 消息，部分中转站不接受中途出现的 system 消息。

### P0-5　工具执行期间"停止"无效，还能并发发送第二条消息；三份重复循环
- **文件**：`src/hooks/useChat.ts`
- **根因**：
  - `startStream` 的 `finally` 会把 `abortRef.current` 设为 null。工具执行期间调用 `stopStreaming()` 什么也做不了，循环会继续请求下一轮。
  - 这段时间 `streaming === false`，用户可以再发一条消息，两个回合会交错写入。
  - `sendMessage`、`regenerate`、`editAndSend` 各自复制了约 150 行几乎相同的工具调用循环。
  - `_toolsEnabled` 是模块级可变全局变量。
- **修复方案**：抽取统一的回合执行器：
  ```ts
  const turnAbortRef = useRef<AbortController | null>(null);
  const busyRef = useRef(false);                 // 回合级忙碌状态（覆盖流式 + 工具执行）
  const [busy, setBusy] = useState(false);

  async function runTurn(sessionId: string, firstApiMessages: ApiMessage[], opts: { toolsEnabled: boolean; userText: string }) {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true);
    const ac = new AbortController(); turnAbortRef.current = ac;
    try {
      const tools = opts.toolsEnabled ? await collectTools() : [];
      let transcript = [...firstApiMessages];
      let result = await startStream(sessionId, transcript, tools.length ? tools : undefined, ac.signal);
      // (可选) 实时类问题重试，见 P1-11
      for (let round = 0; result.toolCalls?.length; round++) {
        if (ac.signal.aborted) break;
        if (round >= MAX_TOOL_ROUNDS) { /* 插入上限提示消息 */ break; }
        // 1. 插入 asstMsg（toolStatus: running），并持久化
        // 2. 逐个 executeTool，并检查 ac.signal.aborted
        // 3. transcript.push({ role:"assistant", content:null, tool_calls }, ...toolResults)
        //    第一轮时，把工具系统提示追加到 transcript[0]（system）的 content 末尾
        result = await startStream(sessionId, transcript, tools, ac.signal);
      }
    } finally {
      setToolRunning(false);
      busyRef.current = false; setBusy(false);
      turnAbortRef.current = null;
    }
  }
  ```
  - `startStream` 增加 `signal` 参数，**不再自己创建 AbortController**。
  - `stopStreaming()` 改为 `turnAbortRef.current?.abort()`。
  - `sendMessage`、`regenerate`、`editAndSend` 只负责准备消息列表和数据库写入，然后调用 `runTurn`。
  - 入口的保护条件 `if (streaming) return;` 改为 `if (busyRef.current) return;`（用 ref，避免闭包拿到旧状态）。
  - 删除模块级的 `_toolsEnabled` 和 `setToolsEnabled`（先确认没有外部调用方；如有，改为读取 `useUIStore.getState().webSearchOn`）。
  - UI 中"发送"按钮的禁用条件改用 `busy`（导出 `busy`，同时保留 `streaming` 以兼容旧代码）。
- **验收**：
  - 工具执行期间点停止，不再发起下一轮请求，工具消息标记为 aborted。
  - 工具执行期间发送按钮不可用。
  - 三个入口的行为一致。

### P0-6　从回收站恢复规则书，词条全部丢失
- **文件**：`src/lib/db.ts` 中的 `deleteWorldBook()`（约第 1481 行）和 `restoreFromTrash()`（约第 1587 行）
- **根因**：删除时，词条单独存在 `data.entries` 中（`data.book` 的 entries 为空）。恢复时只调用了 `insertWorldBook(parsed.book)`，**`parsed.entries` 被忽略**。
- **修复**：
  ```ts
  if (parsed.book) {
    const entries = Array.isArray(parsed.entries) && parsed.entries.length ? parsed.entries : (parsed.book.entries ?? []);
    await insertWorldBook({ ...parsed.book, entries });
  }
  ```
  另外：
  - `deleteWorldBook` 中写入回收站改用 `INSERT OR REPLACE`，避免同一 id 第二次删除时因主键冲突而整体失败。
  - 修复后需要处理已经损坏的数据：在 `restoreFromTrash` 中同时兼容旧格式，以上代码已经覆盖。
- **验收**：删除一个有 20 条词条的规则书，从回收站恢复后，仍是 20 条词条。

### P0-7　导入备份没有事务保护；导入或导出会连带覆盖 WebDAV 账号和同步状态
- **文件**：`src/lib/db.ts` 中的 `restoreSettingsTables()`、`SETTINGS_TABLE_SELECTS`；`src/lib/settingsBackup.ts` 中的 `importAllData()`
- **根因**：
  1. 先 `DELETE` 整张表，再逐行插入。任何一行失败或中途崩溃，原数据就全部丢失。
  2. "工具设置"组对应**整张** `app_settings` 表，而 `sync_config`（WebDAV 账号和明文密码）与 `sync_state` 也存放在这张表里：
     - 导出时，WebDAV 密码会被一起导出；
     - 导入其他设备的备份时，本机 WebDAV 配置和同步时间戳会被清掉或覆盖。
- **修复**：
  1. 定义本机专属的键并排除：
     ```ts
     export const LOCAL_ONLY_SETTING_KEYS = ["sync_config", "sync_state"];
     // SELECT：
     appSettings: "SELECT * FROM app_settings WHERE key NOT IN ('sync_config','sync_state') ORDER BY key;",
     // restore：
     await db.execute("DELETE FROM app_settings WHERE key NOT IN ('sync_config','sync_state');");
     // 插入时跳过 LOCAL_ONLY_SETTING_KEYS 中的行
     ```
     如果以后还会新增本机专属键，可以统一加前缀 `local.`，再用 `key NOT LIKE 'local.%'` 过滤。
  2. **导入前自动快照，失败时回滚**。在 `importAllData` 中：
     ```ts
     const rollback = await exportAllData(groupsToImport);      // 内存快照
     try { /* 原导入逻辑 */ }
     catch (e) { await importAllDataUnsafe(rollback, groupsToImport); throw e; }
     ```
     同时把快照写一份到 `$APPDATA/backups/pre-import-<时间戳>.json`，保留最近 5 份。
  3. 删除前先做**预校验**：所有行必须是对象并且有 `id`（`app_settings` 用 `key`）。校验不通过时直接拒绝，不要删除任何数据。
  4. （长期）把整个恢复过程移到 Rust 端，用单一连接和事务执行。`plugin-sql` 底层是连接池，在前端分别执行 `BEGIN` 和 `COMMIT` **不可靠**，不要这样做。
- **验收**：
  - 构造一个第 50 行损坏的备份并导入：报错，原数据完好。
  - 导入后 WebDAV 配置不变。
  - 导出的 JSON 里不含 `sync_config`。

---

## P1：明显的 bug

| 编号 | 文件 / 位置 | 问题 | 修复 |
|---|---|---|---|
| P1-8 | `db.ts` 中的 `createBranchSession`，约第 1928 行 | `r.tools` 从数据库读出时已经是 JSON 字符串，又做了一次 `JSON.stringify`，造成双重编码；`sceneAnalysis` 和 `tokenUsage` 也没有复制 | 直接传 `r.tools`；INSERT 加上 `sceneAnalysis` 和 `tokenUsage` 两列。另外用 `PRAGMA table_info` 检查一下已有分支会话的 tools 字段，在 `rowToMessage` 中兼容双重编码（解析结果仍是字符串时再解析一次） |
| P1-9 | `db.ts` 中的 `purgeSession` 和 `hardDeleteSession` | `purgeSession` 没有删除 `session_characters`、`session_character_cards`、`character_arcs`（这几张表**没有**指向 sessions 的外键），会留下孤儿数据；`hardDeleteSession` 重复删除了 `session_character_cards` | 抽一个 `deleteSessionCascade(id)` 统一删除这 5 张表加 sessions，两个函数都调用它。启动时执行一次孤儿清理：`DELETE FROM session_characters WHERE sessionId NOT IN (SELECT id FROM sessions)`，其他表同理 |
| P1-10 | `db.ts` 中的 `searchMessages` | 没有过滤 `s.deleted = 0`，回收站里的会话出现在搜索结果中；用户输入的 `%`、`_` 没有转义 | `const esc = trimmed.replace(/[\\%_]/g, c => "\\" + c);`，SQL 写 `LIKE $1 ESCAPE '\\'`，两个查询都加 `deleted = 0` 条件 |
| P1-11 | `useChat.ts` 的实时类问题重试，约第 797–806 行 | 第一次回答已经显示并入库，重试又生成一条，出现**两条 AI 回复**；重试时漏传 `isPostCompress(sessionId)` | 让 `startStream` 返回 `messageId`；重试前删除第一条回复（UI 和数据库都删）；补上第 5 个参数。并入 `runTurn` |
| P1-12 | `useChat.ts` 中的 `regenerate` | 内存中截断到 user 消息为止，但数据库**只删除了 assistantId**。中间的工具调用消息、工具结果消息以及之后的消息都还在数据库里，**重新加载后会重新出现** | 与 `editAndSend` 保持一致：删除 `cutoffIdx` 之后的所有消息（数据库中逐条删除，或者用 `DELETE ... WHERE sessionId=$1 AND createdAt > $2`） |
| P1-13 | `MarkdownRenderer.tsx`，约第 75 行 | `components.text` **不会被 react-markdown 调用**（只对元素生效），搜索关键词高亮实际无效 | 改成 rehype 插件，见下方代码 A |
| P1-14 | `MarkdownRenderer.tsx`，约第 93–154 行 | 没有写语言的代码块没有 `language-*` 类名，会被当成行内代码渲染；`pre` 又被替换成 Fragment，多行代码挤成一行 | 用节点位置判断是否为块级代码：`const isBlock = /language-/.test(className ?? "") \|\| (node?.position && node.position.start.line !== node.position.end.line) \|\| String(children).includes("\n");` |
| P1-15 | `useChat.ts` 中的 `startStream` | 占位消息的 `insertMessage` 没有 await，后续的 update 和 delete 可能抢先执行，导致空消息或已删除的占位消息复活；流式期间不保存，闪退会丢失整段内容 | `await insertMessage(placeholder)`；流式期间每 2 秒节流保存一次 `updateMessageContent`；结束时再保存一次 |
| P1-16 | `lib.rs` 中共用的 `HTTP_CLIENT` | 没有任何超时设置。MCP 健康检查连续试 3 个地址，服务挂掉时每个都要等系统 TCP 超时（约 21 秒） | `.connect_timeout(10s).timeout(60s)` |
| P1-17 | `lib.rs` 中的 `http_clear_cookies` | 只让 5 个固定名字的 cookie 过期，其余 cookie 并没有清除 | 把 `COOKIE_JAR` 改成 `RwLock<Arc<Jar>>`，并让 client 按 jar 重建；或者换用 `reqwest_cookie_store::CookieStoreMutex`（支持 `clear()`） |

**代码 A（P1-13）**：
```ts
// 需要显式添加依赖：pnpm add unist-util-visit
import { visit, SKIP } from "unist-util-visit";
import type { Root, Element, Text } from "hast";

const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export function rehypeMarkText(term?: string) {
  return () => (tree: Root) => {
    if (!term) return;
    const re = new RegExp(`(${escRe(term)})`, "ig");
    const lower = term.toLowerCase();
    visit(tree, "text", (node: Text, index, parent) => {
      if (!parent || index === undefined) return;
      if ((parent as Element).tagName === "code") return;   // 不在代码内高亮
      const parts = node.value.split(re).filter(Boolean);
      if (parts.length <= 1 && parts[0]?.toLowerCase() !== lower) return;
      const kids = parts.map((p) => p.toLowerCase() === lower
        ? ({ type: "element", tagName: "mark", properties: { className: ["seed-hl"] }, children: [{ type: "text", value: p }] } as Element)
        : ({ type: "text", value: p } as Text));
      parent.children.splice(index, 1, ...kids);
      return [SKIP, index + kids.length];
    });
  };
}
// 插件顺序（与 S-18 配合）：
// rehypePlugins={[rehypeRaw, [rehypeSanitize, schema], rehypeHighlight, rehypeMarkText(highlight)]}
```
然后删除 `components.text`。

---

## S：安全

| 编号 | 问题 | 修复 |
|---|---|---|
| S-18 | `rehypeRaw` 没有清洗，角色卡或模型输出中的 `<style>` 可以篡改整个界面，远程 `<img>` 可以用来追踪用户 IP | 添加 `rehype-sanitize`。schema 以 `defaultSchema` 为基础，放开 `span`、`div`、`details`、`summary`、`ruby`、`rt`、`font`，以及 `className`、有限的 `style`（通过 `rehype-sanitize` 的 attributes 白名单）。**禁止 `style` 标签、`iframe`、事件属性**。按代码 A 的插件顺序排列，sanitize 必须在 highlight 之前 |
| S-19 | API Key 明文存在 localStorage（`airp-providers`）；WebDAV 密码明文存在 SQLite；备份 JSON 明文 | 桌面端：用 `keyring` crate 存入 Windows 凭据管理器，新增 Rust 命令 `secret_get`、`secret_set`、`secret_delete`；store 中只保存 `apiKeyRef`。Android 端：可以先保持现状，或者用 `tauri-plugin-stronghold`。备份导出时增加"使用密码加密"选项（WebCrypto AES-GCM 配合 PBKDF2） |
| S-20 | `http_fetch` 可以请求任意地址，前端一旦被 XSS 就能借它绕过 CSP，访问内网或任意地址 | 只允许 `http` 和 `https` 协议；对 `file:` 等协议直接报错；限制响应体大小（例如 20MB）；考虑按功能拆分命令（模型列表、MCP、搜索），各自做地址校验 |
| S-21 | `http_set_cookie` 会打印 cookie 值；前端有 47 处 `console.log`，其中包括请求体 | Rust 日志不打印 cookie 值；`vite.config.ts` 中加 `esbuild: { drop: process.env.NODE_ENV === "production" ? ["console", "debugger"] : [] }`（如果需要保留 `console.error`，改用 `pure: ["console.log"]`） |
| S-22 | `capabilities/default.json` 中 `fs:scope` 包含 `$HOME/**`，并且给了写文件权限 | 只保留 `$APPDATA/**`、`$APPLOCALDATA/**`。用户导入导出的文件通过 dialog 选择，Tauri 2 会自动把选中的路径加入访问范围。修改后要回归测试：导入角色卡、导出备份、附件选择（`AttachmentPicker.tsx`） |
| S-23 | `sql:allow-execute` 让前端可以执行任意 SQL | 短期：确认所有 SQL 都已参数化（审查结论：已参数化，动态部分只有白名单列名和表名，没问题）。长期：把写操作收进 Rust 命令 |

---

## P2：性能与健壮性

1. **流式传输改用 String**：`Channel<Vec<u8>>` 会把每个字节序列化成 JSON 数字（体积约 4 倍）。改为在 Rust 端按 UTF-8 边界切分后发送 `Channel<String>`：
   ```rust
   let mut carry: Vec<u8> = Vec::new();
   // 收到 bytes 后：
   carry.extend_from_slice(&b);
   let valid = match std::str::from_utf8(&carry) { Ok(_) => carry.len(), Err(e) => e.valid_up_to() };
   if valid > 0 { ch.send(String::from_utf8_lossy(&carry[..valid]).into_owned())?; carry.drain(..valid); }
   ```
   前端对应去掉 `TextDecoder`，`Channel<string>`。
2. **去掉 15 毫秒轮询**：`readStream` 中的 `waiter` 从来没有被赋值，实际靠 `setTimeout(15)` 轮询。改成真正的等待：`next()` 中队列为空时 `await new Promise(r => waiter = r)`；在 `invoke` 的 `.then` 和 `.catch` 中也要唤醒 `waiter`。
3. **SSE 解析容错**：
   - 同时接受 `data:` 和 `data: `；
   - 解析到 `{ error: {...} }` 时抛出可读的错误，不要静默跳过；
   - 兼容 `delta.reasoning`（OpenRouter）和 `delta.reasoning_content`；
   - 读取 `usage` 字段（`stream_options.include_usage`）。拿到真实 token 数时替换掉估算值。
4. **数据库迁移版本化**：用 `PRAGMA user_version` 记录版本号，把约 40 条 `ALTER ... .catch(()=>{})` 改成有序的迁移数组，只执行比当前版本新的迁移；失败时记录日志并提示用户。同时在 `initDb` 中执行 `PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;`。
5. **批量写入**：`restoreConversations`、`batchInsertWorldBookEntries`、`createBranchSession` 都是一行一次 IPC 调用。改为多行 `INSERT ... VALUES (...),(...)`，每批不超过 SQLite 变量上限 999 除以列数；或者交给 Rust 端处理。
6. **`loadSessions` 只查列表需要的列**，大字段（`contextSummary`、`archive`、`contextIndex`、`sessionEntries`）在打开会话时再加载。
7. **静默吞错**：全项目有 68 处 `.catch(() => {})`（其中 `db.ts` 32 处、`useChat.ts` 24 处）。新增工具函数 `bg(promise, tag)`，失败时调用 `logError(tag, ...)`；关键写入（消息、设置）失败时调用 `notify` 提示用户。

---

## P3：工程整理

- 版本号统一：`tauri.conf.json` 中写 `"version": "../package.json"`；`Cargo.toml` 与 `package.json` 保持一致（当前分别是 0.2.2 和 0.2.1）。
- 包管理器统一用 pnpm：删除 `package-lock.json`；`beforeBuildCommand` 和 `beforeDevCommand` 改为 `pnpm build` 和 `pnpm dev`。注意 AGENTS.md 提到本机只有 `npm.cmd`，需要先确认 pnpm 可用；如果不能统一，就删掉 pnpm 相关文件。
- 根目录临时文件 `err.txt`、`out.txt`、`read_db.py`、`ocr_screenshot.ps1`、`mcp-search-server.cjs`：确认是否还在用，不用的删除，还要用的移到 `scripts/`。
- 去掉 `autoprefixer`（Tailwind v4 不再需要）；考虑改用 `@tailwindcss/vite`。
- `tsconfig`：开启 `noUnusedLocals`、`noUnusedParameters`、`noFallthroughCasesInSwitch`，并修复由此出现的报错。
- 应用标识 `com.airp.app`：修改会导致 `$APPDATA` 路径变化，老用户数据"消失"。**除非同时编写数据迁移，否则不要改**。只记录为技术债。
- `chat_completions_stream` 等命令的错误统一返回结构化 JSON `{ code, status, message }`，前端不再用正则解析错误字符串。

---

## 第二部分：剩余模块审查结果

> 审查范围：
> - 完整审查：`contextCompress.ts`、`tools/search.ts`、`builtinTools.ts`、`mcpStore.ts`、`sessionStore.ts`、`webdavSync.ts`、`webdavClient.ts`、`worldBookEngine.ts`、`sceneAnalyzer.ts`、`appLog.ts`、`vision.ts`
>
> 编号接着第一部分往下排。**建议执行顺序：P0-8 → P0-9 → P0-10 → P0-11 → 其余 P1。**

### P0-8　保存记忆（压缩）在点停止或超时后仍然"成功"，原会话被锁定，档案为空
- **文件**：`src/providers/openai.ts` 中的 `readStream`；`src/lib/contextCompress.ts`；`src/lib/characterExtract.ts` 中的 `extractCharacters`
- **根因**：中止时，`readStream` 让 `next()` 返回 `done`，**不会抛出 AbortError**。于是出现下面的连锁反应：
  - `generateArchive` 收到不完整的输出，或者返回 `"（档案为空）"`；
  - `extractCharacters` 解析失败后改用场景字段兜底；
  - `compressSession` 认为一切正常，**创建续集会话并锁定原会话**；
  - 用户看到的提示是"整理超时，已中止（未保存任何变更）"，而实际上会话已经被改动。
- **修复（统一中止语义）**：
  1. `readStream`：在 `next()` 返回 done 之后、`finally` 之前，加一句 `if (signal?.aborted) throw new DOMException("Aborted", "AbortError");`。函数开头的检查（P0-3）也改为抛出这个异常。
  2. 检查所有调用方：
     - `useChat.startStream` 已经有 AbortError 分支，**确认会保存已生成的部分内容**；
     - `sceneAnalyzer` 的 catch 中已经判断 `signal?.aborted`，无需修改；
     - `characterExtract.extractCharacters` 的 catch 里，如果是中止，要先 `throw e`，再考虑兜底；
     - `contextCompress` 的 `isAbort` 已经匹配 DOMException，无需修改。
  3. `compressSession` 在第 4 步（创建续集）之前再检查一次 `signal?.aborted`，作为双保险。
- **验收**：整理过程中点停止，或者把超时改成 3 秒测试：不产生续集会话，原会话保持未锁定。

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

### P0-11　WebDAV 同步：冲突时选"上传"会覆盖并丢失另一台设备的数据；编辑和删除永远不会同步
- **文件**：`src/lib/webdavClient.ts` 中的 `runSync`；`src/lib/webdavSync.ts`；`db.ts` 中的 `merge*` 和 `restoreConversations`
- **根因**：
  - 冲突时选"上传"会直接用本地全量数据 PUT 覆盖云端，云端独有的数据（另一台设备新建的会话等）**永久丢失**。
  - 合并全部使用 `INSERT OR IGNORE`：已有 id 的行**不会更新**，所以在 A 设备修改词条或消息，B 设备永远看不到。
  - 没有删除标记（墓碑）：在 A 设备删除的内容，下次从云端合并时又会被插回来。
  - 消息没有 `updatedAt`，编辑消息不会让分组时间戳变化。
- **修复**：
  1. **短期（必须）**：冲突时的"上传"改为**先下载合并，再上传**（download → merge → 重新构建本地数据 → upload）。原来的"强制覆盖云端"作为二次确认的高级选项保留。
  2. **中期**：
     - 给 `messages` 增加 `updatedAt` 列（走迁移，旧数据用 `createdAt` 填充），所有 update 函数同步写入这一列；
     - 合并改为按行 upsert，规则是谁新用谁：`INSERT ... ON CONFLICT(id) DO UPDATE SET ... WHERE excluded.updatedAt > table.updatedAt`；
     - 新增 `sync_tombstones(id, tableName, deletedAt)` 表，记录删除操作；同步时一起上传，合并时按删除标记执行删除。
  3. `computeGroupUpdatedAt` 中的 `Math.max(0, ...array)`：数组超过约 10 万个元素时会抛出 `RangeError`（参数个数超限），消息多的用户会触发。改用 `reduce`。
  4. 同步地址是 `http://` 时，在界面上提示"密码将以明文传输"。
- **验收**：
  - A、B 两台设备各自新建会话后，触发冲突并选上传，云端同时包含两边的数据。
  - 在 A 设备修改一条词条并同步，B 设备能看到修改后的内容。

---

### P1（第二部分）

| 编号 | 文件 / 位置 | 问题 | 修复 |
|---|---|---|---|
| P1-18 | `contextCompress.ts` 中的 `maybePromptCompress` 和 `runCompression` | 弹窗确认时传入了 `sessionId`，但 `onConfirm` 调用 `runCompression()` 时没有传参，实际压缩的是 `ss.activeId`。用户在弹窗期间切换会话，就会压缩错会话 | `runCompression(sessionId?: string)`，优先使用传入的 id |
| P1-19 | `sessionStore.createContinuationSession` 和 `compressSession` 的回滚逻辑 | `insertSession` 没有 await；回滚时只调用 `hardDeleteSession` 删除数据库记录，**store 中的 `sessions` 和 `activeId` 仍指向已删除的会话**（幽灵会话）；`lockSession` 同样没有 await | `await insertSession(session)`；在 store 中新增 `removeLocal(id)`，回滚时调用并把 `activeId` 恢复为原会话；`lockSession` 改为 async 并 await |
| P1-20 | `sessionStore.branchFromMessage` | 新会话没有复制 `archive`、`contextIndex`、`parentId`、`chainId`、`chainIndex`、`formatEnabled`。**从续集会话分支时，剧情档案和上卷关联全部丢失** | 补上这些字段（`locked` 不复制）；同时复制会话角色卡绑定（`createBranchSession` 已复制 `session_character_cards`，无需改动） |
| P1-21 | `sessionStore.setSessionKind` 和 `updateSessionModel` | ① `kind` 不在 `db.ts` 的 `SESSION_FIELDS` 白名单里，`updateSession` 会**静默丢弃**，重启后会话类型恢复原样；② `updateSessionModel` 在 `thinkingSupported` 为 undefined 时仍然传入 `thinkingEnabled: undefined` 这个键，经过布尔字段转换后**被写成 0**，重启后思考模式被关闭 | ① 把 `kind` 加入 `SESSION_FIELDS`；② 只在有值时才放入这个键：`...(thinkingSupported !== undefined ? { thinkingEnabled: ... } : {})`；③ 去掉 5 处 `as any`，让类型检查能发现这类问题 |
| P1-22 | `contextCompress.buildSummaryWindowText`、`characterExtract.buildWindowText` | 生成摘要时，累计超过 20000 字符就 `break`，**只总结了窗口开头的部分**；角色提取只看窗口最后 40 条消息。90% 阈值下窗口通常有几百条消息，中间的剧情会被丢掉 | 改成分块摘要：每块约 15000 字符，分别总结后再合并（map-reduce）。块与块之间可以并发 2 个请求，各自设置超时；或者至少改为在整个窗口上均匀抽样。角色提取同样按块处理后合并去重 |
| P1-23 | `contextCompress.isPostCompress` | 用"压缩完成后 5 秒内"判断是否需要强制注入角色卡，用户 5 秒后才发送消息就不会注入 | 改成会话级的一次性标志：存进 store，或者在续集会话上加 `pendingForceInject` 字段，消费一次后清除 |
| P1-24 | `debugExport.ts` 第 234、252 行 | `estimateTokens(String(totalChars))` 把**数字转成字符串**再估算，例如 "12345" 只有 5 个字符，结果约 4 个 token。诊断导出和请求预览里的 token 数完全错误 | 直接用 `Math.ceil(totalChars / 1.6)`，或者对拼接后的全文调用 `estimateTokens` |
| P1-25 | `builtinTools.ts` 中 `web_search` 的 `execute` | ① 删除不在"今年 ±1 年"范围内的年份，**会破坏历史类查询**，例如"1949年"变成"年"；② 每个查询都追加当天日期 `2026-11-24`，严重降低 Serper、Bing 等引擎的搜索质量 | 删掉删年份的逻辑；不追加日期（日期已经写在 system 提示里）。如果需要时效性，Serper 用 `tbs=qdr:w`，Brave 用 `freshness=pw`，Tavily 用 `topic:"news"` 和 `days` |
| P1-26 | `useChat.executeTool` 和 `search.ts` | 工具结果没有长度上限，Tavily 正文或 MCP 返回的大段 JSON 会让上下文暴涨 | 工具结果统一截断到 6000 字符并标注"（已截断）"；去掉搜索结果片段里的 HTML 实体（`&amp;`、`&quot;`、`&#39;`） |
| P1-27 | `webdavClient.listCloudBackups` 和 `cleanupCloudBackups` | 为了显示摘要，**把每个备份文件完整下载一遍**（最多 30 个，每个可能包含全部会话）；清理时又调用一次 list，再全部下载一遍 | 列表只解析 PROPFIND 返回的文件名、大小和时间；摘要在用户点开某个备份时再加载，或者上传时额外写一个 `backup-xxx.meta.json`；清理时只用文件名排序 |
| P1-28 | `AttachmentPicker.tsx` | ① **先读完整个文件再检查大小**，选到大文件会导致内存暴涨或闪退；② 文本文件允许 10MB（与 `openai.ts` 中 `FILE_SIZE_LIMIT = 5MB` 不一致），会被原样拼进 prompt；③ 只用 UTF-8 解码，GBK 编码的文本会乱码；④ 图片以 base64 存进 `messages.images`，数据库、备份和同步文件都会膨胀；⑤ `MAX_IMAGES` 和 `MAX_FILES` 没有生效 | ① 先用 `@tauri-apps/plugin-fs` 的 `stat()` 检查大小再读取；② 统一使用 `openai.ts` 中的常量，文本超过约 200KB 时截断并提示；③ 先用 `new TextDecoder("utf-8", { fatal: true })`，失败后改用 `gb18030`；④ 发送前把图片缩放到长边 ≤1568px，并转成 JPEG 或 WebP（质量 0.85）；长期改为文件存到 `$APPDATA/attachments/`，数据库只存路径；⑤ 加上数量检查 |
| P1-29 | `MessageBubble.tsx` 约第 258–262 行 | 图片预览用 `window.open` 加 `document.write(\`<img src="${url}">\`)`，`url` 没有转义。如果 `images` 来自导入的备份或同步数据，就存在 HTML 注入风险 | 改成应用内的灯箱组件（React 渲染 `<img src={url}>`），不要使用 `document.write`；并且只接受以 `data:image/` 开头的地址 |
| P1-30 | `ProviderConfig.tsx` 第 55 行的 Google 预设 | `baseUrl` 是 `.../v1beta`，拼上 `/chat/completions` 后会返回 404。Google 的 OpenAI 兼容地址是 `.../v1beta/openai` | 改成 `https://generativelanguage.googleapis.com/v1beta/openai`。另外预设模型名（`gemini-2.0-flash-exp`、`claude-3-5-*` 等）可能已经下线，预设只作占位，以"获取模型列表"的结果为准；拉取失败时提示用户手动填写 |
| P1-31 | `sceneAnalyzer.analyzeSceneOnce`，约第 113 行 | 在 `content` 为空时把 `thinking` 拼进 `out`，推理模型的思考内容会混进 JSON 文本，导致解析失败（思考内容里常有 `{`） | 分别保存 `content` 和 `thinking` 两个缓冲；只有流结束后 `content` 仍为空时，才尝试从 `thinking` 中解析 |
| P1-32 | `DialogueNovel.tsx` | ① 章节号 `chapterNo` 只存在组件状态里（`useState(1)`），**重启或切换会话后恢复为第 1 章**；② 在 `setChapterName` 的更新函数里调用 `setChapterNo`，开发环境 StrictMode 会执行两次，章节号加 2；③ 第 103–109 行在每次流式刷新（约 50 次/秒）时都触发一次 `smooth` 滚动，动画叠加导致卡顿 | ① 章节号由消息历史推导：按时间遍历 assistant 消息的 `sceneAnalysis.chapterTitle`，标题变化就加 1，用 `useMemo` 计算，不再依赖 effect；② 去掉更新函数里的副作用；③ 流式期间用 `behavior: "auto"`，并用 rAF 节流，结束后再做一次 smooth 滚动 |
| P1-33 | `worldBookEngine.ts` | ① `selective`（SillyTavern 语义：主关键词**和**次关键词都命中才触发）被当成"任一命中即触发"，容易误触发；② 超出字符预算没有注入的条目，仍然出现在 `matchedEntryIds` 中，界面显示与实际不一致 | ① `selective` 为真时，要求主、次关键词各命中至少一个；② `matchedEntryIds` 只记录真正注入的条目 |
| P1-34 | `characterExtract.estimateTokens`，以及 `contextCompress` 中的 `CONTEXT_WINDOW_TOKENS` | 中文按 1.6 字符/token 估算（主流分词器下中文约 0.6–1 字符/token，**明显低估**）；上下文窗口固定按 128K 计算，32K 或 64K 窗口的模型会在提示压缩之前就超出上下文 | 中文字符（CJK）按 1 token/字，其余按 4 字符/token 估算；在 provider 或模型配置中增加 `contextWindow` 字段（默认 128K，可编辑），压缩阈值按实际窗口计算；如果 SSE 返回了 `usage`，用真实值校准 |
| P1-35 | `sessionStore.removeAll` | 内存中清空了 `favorites`，但数据库里的收藏还在；而单个删除 `remove()` 会阻止删除已收藏的会话，两处行为不一致 | 统一规则：要么 removeAll 时跳过已收藏的会话，要么同时删除数据库中的收藏（会话软删除，收藏保留并在恢复时一起恢复） |

---

### P2（第二部分）

1. **P2-8 标准 MCP 支持**：实现 MCP streamable HTTP 客户端。流程是 `initialize` → `tools/list` → `tools/call`（JSON-RPC 2.0），需要处理 `Mcp-Session-Id` 头和 SSE 响应。建议放在 Rust 端，可以评估官方 Rust SDK `rmcp`。保留现有的 REST 方式，作为"简易 HTTP 工具"类型。
2. **启动初始化改为并行**：`AppShell` 中 `initDb()` 之后 12 个串行的 `.then`，改为 `await Promise.allSettled([...])`。任何一项失败只记日志，不要让整个应用进入 `dbReady=false`。
3. **DuckDuckGo 兜底搜索**：4 个策略串行执行，每个超时 4.5 秒，最坏情况约 18 秒。可以改为 Bing HTML 和 DDG HTML 并发执行（`Promise.any`）。另外 `Promise.race` 超时并不会取消 Rust 端的请求，需要 P1-16 的客户端超时配合。每次搜索都调用 `http_clear_cookies` 会清掉所有站点的 cookie，应改为只清 DDG 和 Bing 的 cookie。
4. **场景分析的成本**：每条回复额外发起一次最多 3000 token 的请求，并且会自动重试一次。建议默认使用设置中的快速模型（`formatModel`）；没有配置时只生成推荐选项，不生成 `hiddenProgress`；并在设置页显示"每轮额外消耗约 X token"。
5. **`appLog.flushBatch`**：每次落盘都要读取整个日志文件来检查行数。改为维护一个内存计数，只有超过阈值时才读取并截断。在窗口关闭事件（`onCloseRequested`）中调用 `flushLogs()`，否则最后 30 秒的日志会丢失。
6. **`saveExtractedCharacters` 的同名匹配**：`(b.triggerWords || "").includes(info.name)` 是对 JSON 字符串做子串匹配，例如"李"会匹配到"李四"，导致合并错角色卡。改为先解析成数组，再做精确匹配。

### P3（第二部分）

- `uiStore` 持久化了 `settingsOpen`，下次启动会直接打开设置面板。建议不持久化。
- 首次启动时 `AppShell` 会自动创建空白会话并进入 dialogue 阶段，所以开局流程（onboarding）实际上永远不会自动出现。请确认这是否符合产品预期；如果不是，没有任何消息的空白会话也应该进入 onboarding。
- `DialogueNovel.tsx` 有 3 处 `eslint-disable react-hooks/exhaustive-deps`，`CreateModeView.tsx` 有 1 处。项目目前没有配置 ESLint，建议添加 `eslint-plugin-react-hooks` 并逐一核对依赖数组。
- 列表中有 15 处使用 `key={i}`（`DialogueNovel`、`WorldPanel`、`DraftPreview` 等）。对于可编辑或可重排的列表（例如 `WorldPanel` 的词条），改用稳定的 id 作为 key。

---

## 附：总体修复顺序建议

1. **第 1 批（可用性）**：P0-1、P0-2、P0-9、P0-10。完成后，联网搜索、工具调用和多服务商兼容可以正常工作。
2. **第 2 批（数据安全）**：P0-6、P0-7、P0-8、P0-11（短期部分）、P1-19、P1-21。
3. **第 3 批（交互与上下文）**：P0-3、P0-4、P0-5（`runTurn` 重构）、P1-11、P1-12、P1-15、P1-18、P1-20。
4. **第 4 批**：剩余的 P1 和 S 系列。
5. **第 5 批**：P2 和 P3。

每一批完成后，至少手动回归以下场景：
- 新建冒险、生成开局、连续对话 10 轮；
- 联网提问；
- 停止生成；
- 重新生成、编辑后重发；
- 保存记忆（压缩）；
- 从回收站恢复会话和规则书；
- 导出备份再导入；
- WebDAV 同步。

Android 端需要按 AGENTS.md 重新编译 `.so` 后再做同样的回归。
