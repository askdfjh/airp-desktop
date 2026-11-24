# 第 3 批：交互与上下文（停止生成 / 工具回合重构 / 消息持久化）

> 来源：`docs/CODE_REVIEW_FIXES.md`（2026-11-24 审查）。本文件可以单独交给执行 AI。
> **前置条件**：第 1、2 批已合并。本批会重构 `useChat.ts` 的主流程，第 1 批改过的 `executeTool` 和第 2 批改过的 AbortError 分支都要保留。
> **完成后效果**：点停止立即生效（包括等待响应头和工具执行阶段）；工具调用后不丢失角色扮演上下文；三个入口的逻辑统一；生成中闪退不丢失整段内容。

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

- [ ] P0-3
- [ ] P0-4 + P0-5 + P1-11（`runTurn` 统一重构）
- [ ] P0-9 第 4 步（删除 `_toolsEnabled`）
- [ ] P1-15
- [ ] P1-12
- [ ] P1-18
- [ ] P1-20

**涉及文件**：`src-tauri/src/lib.rs`、`src-tauri/Cargo.toml`、`src/providers/openai.ts`、`src/hooks/useChat.ts`、`src/lib/contextCompress.ts`、`src/stores/sessionStore.ts`、`src/components/Layout/AppShell.tsx`（删除 `setToolsEnabled` 调用）、使用 `streaming` 控制发送按钮的组件（`FunctionBar.tsx`、`DialogueNovel.tsx` 等，改用 `busy`）

**建议顺序**：P0-3 → `runTurn` 重构（P0-5、P0-4、P1-11、P0-9 第 4 步，建议分 2–3 个提交）→ P1-15 → P1-12 → P1-18 → P1-20

## 本批协调说明（重要）

- **P0-3 前端部分**：第 2 批已经在 `readStream` 开头加了"中止时抛出 AbortError"。本批**保持抛异常的写法**，不要改回 `yield done`。本批新增的只有：在 `finally` 中流还没结束时调用 `chat_stream_abort`。
- **`runTurn` 重构的范围**：
  - `startStream` 改为接收外部传入的 `signal`，不再自己创建 AbortController；
  - 第 2 批的 AbortError 分支会调用 `resolve`，请保留；
  - `runTurn` 收到中止后要退出循环，在 finally 中重置 `toolRunning`、`busy`、`turnAbortRef`；
  - 实时类问题的重试（P1-11）也放进 `runTurn`，重试前删除第一条回复（界面和数据库都删）。
- **删除 `_toolsEnabled` 和 `setToolsEnabled`**：全局搜索它们的调用方（`AppShell.tsx` 第 109–117 行有一处），全部改为在需要时读取 `useUIStore.getState().webSearchOn`。
- **P1-15** 要求 `await insertMessage(placeholder)`：放在 `startStream` 的 async 部分里 await，不要阻塞 `setMessages` 的乐观更新。每 2 秒保存一次时，注意在中止和结束时清掉定时器。
- 重构完成后，`sendMessage`、`regenerate`、`editAndSend` 这三个入口应该只剩"准备消息、写数据库、调用 `runTurn`"，每个函数控制在 60 行以内。

---

## 任务详情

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

> ⚠️ **本批注意**：前端的中止检查已在第 2 批完成，见上方协调说明。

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

### P1-11 / P1-12 / P1-15 / P1-18 / P1-20（表格条目）

| 编号 | 文件 / 位置 | 问题 | 修复 |
|---|---|---|---|
| P1-11 | `useChat.ts` 的实时类问题重试，约第 797–806 行 | 第一次回答已经显示并入库，重试又生成一条，出现**两条 AI 回复**；重试时漏传 `isPostCompress(sessionId)` | 让 `startStream` 返回 `messageId`；重试前删除第一条回复（UI 和数据库都删）；补上第 5 个参数。并入 `runTurn` |
| P1-12 | `useChat.ts` 中的 `regenerate` | 内存中截断到 user 消息为止，但数据库**只删除了 assistantId**。中间的工具调用消息、工具结果消息以及之后的消息都还在数据库里，**重新加载后会重新出现** | 与 `editAndSend` 保持一致：删除 `cutoffIdx` 之后的所有消息（数据库中逐条删除，或者用 `DELETE ... WHERE sessionId=$1 AND createdAt > $2`） |
| P1-15 | `useChat.ts` 中的 `startStream` | 占位消息的 `insertMessage` 没有 await，后续的 update 和 delete 可能抢先执行，导致空消息或已删除的占位消息复活；流式期间不保存，闪退会丢失整段内容 | `await insertMessage(placeholder)`；流式期间每 2 秒节流保存一次 `updateMessageContent`；结束时再保存一次 |
| P1-18 | `contextCompress.ts` 中的 `maybePromptCompress` 和 `runCompression` | 弹窗确认时传入了 `sessionId`，但 `onConfirm` 调用 `runCompression()` 时没有传参，实际压缩的是 `ss.activeId`。用户在弹窗期间切换会话，就会压缩错会话 | `runCompression(sessionId?: string)`，优先使用传入的 id |
| P1-20 | `sessionStore.branchFromMessage` | 新会话没有复制 `archive`、`contextIndex`、`parentId`、`chainId`、`chainIndex`、`formatEnabled`。**从续集会话分支时，剧情档案和上卷关联全部丢失** | 补上这些字段（`locked` 不复制）；同时复制会话角色卡绑定（`createBranchSession` 已复制 `session_character_cards`，无需改动） |

### P0-9 第 4 步（来自第 1 批，推迟到本批）

删除 `useChat.ts` 中模块级的 `_toolsEnabled` 和 `setToolsEnabled`，以及 `AppShell.tsx` 中对 `setToolsEnabled` 的调用。需要时读取 `useUIStore.getState().webSearchOn`。

---

## 回归清单

- [ ] 发送后 1 秒内（响应头返回之前）点停止：Rust 日志立即出现 aborted；不再有后续 token 消耗
- [ ] 15 分钟以上的长文生成（或把读超时临时改小来模拟）：不被 600 秒总超时截断；120 秒没有数据时正确报超时
- [ ] 联网提问，在工具执行期间点停止：不再发起下一轮请求，工具消息标记为 aborted，发送按钮恢复可用
- [ ] 工具执行期间：发送按钮不可用，无法同时发出第二条消息
- [ ] 冒险会话开启联网并触发工具调用：工具之后的回复仍然遵守世界书和角色卡设定（检查请求体中包含世界书和角色卡注入）
- [ ] 连续 2 轮工具调用：第 2 轮的请求体包含第 1 轮的 tool_calls 和工具结果
- [ ] 实时类问题触发重试：最终只有一条 AI 回复
- [ ] 在有工具消息的会话中重新生成后重启：被截断的消息没有重新出现
- [ ] 生成过程中强制结束进程（任务管理器）后重启：保留了最近 2 秒以内的内容
- [ ] 压缩确认弹窗出现时切换会话，再点确认：压缩的是弹窗对应的会话
- [ ] 从续集会话分支：新会话有剧情档案，并且关联了上卷
- [ ] 重新生成、编辑后重发、普通发送三个入口：行为一致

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
