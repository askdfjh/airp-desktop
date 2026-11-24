# 全批次修复验收结论与返工任务

> 验收日期：2026-11-24 ｜ 验收对象：`docs/全批次修复报告.md`（第 1–5 批，工作区未提交）
> 方法：逐项阅读改动后的源码（无法运行 git 和程序，**未做运行时测试**）
> 结论：**大部分修复已正确落地，但发现 3 个会导致功能不可用的新回归（R1–R3），必须修复后才能提交。**

---

## 0. 执行须知

1. 先读 `AGENTS.md`；只做本文件列出的返工项；一个编号一个提交，例如 `fix(R1): ...`。
2. 每项完成后都要通过 `npm run build`、`npm run typecheck`、`cd src-tauri; cargo check`。
3. R1–R3 修完后再开始按编号拆分提交第 1–5 批的改动（报告第 8 节第 8 条）。

---

## 1. 已核实正确的部分（不用返工）

| 范围 | 核实结果 |
|---|---|
| P0-1 工具调用截断 | ✅ 兜底已移出读流循环；`safeParseArgs` 和 `executeTool` 统一截断结果 |
| P0-2 / P0-9 降级 | ✅ `omitThinking`/`omitTools` 闭包；`/\bAPI error 400\b/`；工具相关错误优先去掉 tools；首个分块到达时回写配置；首次启动联网默认关闭 |
| P0-3 停止生成 | ✅ Rust 端先登记 `CancellationToken`，`tokio::select!` 同时覆盖连接阶段和读取阶段，读取超时 120 秒，复用 `STREAM_CLIENT` |
| P0-8 中止语义 | ✅ `readStream` 中止时抛出 AbortError；`startStream` 的中止分支已调用 resolve；压缩创建续集前再检查一次 |
| P0-4/5 `runTurn` | ✅ 整个回合共用一个 AbortController，`busyRef` 防止并发，transcript 累积 tool_calls；`_toolsEnabled` 已删除（工具系统提示的问题见 R2） |
| P0-10 MCP | ✅ 改走 `listTools`（Rust 端发请求）；只替换当前服务器的工具；通过工具名映射表解析 |
| P0-7 / P0-11 短期 | ✅ 排除本机专属键；导入前做内存快照和文件快照；冲突选"上传"时先合并再上传 |
| P1-18 / P1-19 / P1-20 / P1-21 | ✅ 压缩指定目标会话；新增 `removeLocal` 回滚；分支会话继承档案等字段；`SESSION_FIELDS` 含 `kind`，`undefined` 字段不写入 |
| P1-9 / P1-10 | ✅ `deleteSessionCascade` 删除 5 张表并记录墓碑；启动时清理孤儿数据；搜索有 `ESCAPE` 并过滤 `deleted=0` |
| S-18 / S-20 / S-22 / P1-29 | ✅ 插件顺序 `raw → sanitize → highlight → markText`；`http_fetch` 只允许 http/https，响应限 20MB；fs scope 已收紧；图片预览改为应用内灯箱（`style` 的问题见 R6） |
| P2-1 / P2-2 / P2-3 | ✅ `Utf8StreamDecoder` 跨块保留不完整字节；Rust 端按行解析 SSE；前端改为事件驱动，不再轮询 |
| P2-4 / P0-11 中期 | ✅ `user_version` 迁移 1→2；upsert 按 `excluded.updatedAt > 本地值` 判断；墓碑按"本地不晚于墓碑时间"才删除 |
| P3 系列 | ✅ 版本号统一为 0.2.2 并引用 package.json；改用 pnpm（`node_modules/.pnpm` 存在，lock 文件已删）；`settingsOpen` 不再持久化 |

---

## 2. 返工项

### R1【P0 · 新回归】联网搜索用过一次后，这个会话之后的请求都会失败

- **文件**：`src/hooks/useChat.ts` 的 `runTurn`（约第 880 行）、`buildApiMessages`（约第 484–495 行）；`src/components/Chat/DialogueNovel.tsx` 第 259 行；`src/components/Chat/MessageBubble.tsx` 第 22 行
- **根因**：
  1. 工具结果消息原来是 `role: "system"` 加 `[工具 X 返回]` 前缀，现在改成了 `role: "tool"`。但 `toolCallId` **没有写进数据库**（`insertMessage` 的列里没有它），对应的 assistant 消息里的 `toolCalls` 也没有存。
  2. `buildApiMessages` 处理历史消息时执行 `result.push({ role: m.role, content: m.content })`，把 `role:"tool"` 的消息原样发了出去：没有 `tool_call_id`，前面的 assistant 工具调用消息也被跳过了（`m.tools && !content` 那一行 `continue`）。
  3. OpenAI 兼容接口会对这种消息返回 400：`messages with role 'tool' must be a response to a preceding message with 'tool_calls'`。降级的 4 步都没法修复这个问题，最后全部失败。**这个会话从此不能再发消息，重启后也一样**，因为这些消息已经存进数据库了。
  4. 界面上，`DialogueNovel` 会过滤掉 `role === "tool"` 的消息，`MessageBubble` 的 `isToolResult` 只认 `role === "system"`，所以**工具结果也不显示了**。
- **修复**：
  ```ts
  // buildApiMessages 的 for (const m of hist) 循环中，放在最前面：
  if (m.role === "tool") {
    // 历史中的工具结果没有对应的 tool_calls 配对，不能以 tool 角色发送：降级为 system 参考信息
    result.push({ role: "system", content: `[工具 ${m.toolName ?? ""} 返回]\n${m.content}`.slice(0, 6000 + 64) });
    continue;
  }
  ```
  - 同时加一道白名单，只允许 `user`、`assistant`、`system` 三种角色发出，防止以后再出现类似问题。
  - 界面：`MessageBubble` 中改为 `const isToolResult = message.role === "tool" || (message.role === "system" && message.content.startsWith("[工具"));`；`DialogueNovel` 第 259 行不要过滤 `role === "tool"`，或者单独为它渲染工具结果卡片。
  - `toolName` 也没存进数据库，重启后显示为空。建议给 `messages` 增加 `toolName` 列（迁移第 3 号），或者把工具结果改回 `role:"system"` 加 `[工具 X 返回]` 前缀的写法，这样最简单，不需要迁移。**推荐改回去**，`runTurn` 内存中的 transcript 仍然使用真正的 `role:"tool"` 和 `tool_call_id`，这部分不受影响。
- **验收**：开启联网提问"今天的新闻"，触发搜索；**接着再发一条普通消息**，能正常回复；重启后再发一条，仍然正常；工具结果卡片能显示。

### R2【P1 · 新回归】工具调用后的系统提示写反了，会让模型一直重复调用工具

- **文件**：`src/hooks/useChat.ts` 的 `runTurn`，约第 914–923 行
- **根因**：拿到工具结果后，追加到第一条 system 消息的提示是"**必须在本次回复中实际调用提供的工具**，不要仅复述搜索建议"。这时工具已经调用过了，这句话会让模型**再次调用工具**，一直循环到 `MAX_TOOL_ROUNDS` 上限。原文档要求的"基于搜索结果回答、不要编造"那层意思也没有了。
- **修复**：改为
  `"\n\n【关键】你刚才通过工具获取了实时结果。必须基于下方工具返回的内容回答用户问题，引用其中的具体信息和来源，不要凭自身知识编造；如果结果不足以回答，请直接说明。"`
- **验收**：联网提问时，只调用 1 轮工具就给出答案，回答中引用了搜索结果。

### R3【P0 · 新回归】规则书从回收站恢复总是失败；恢复后同步一次又会被删掉

- **文件**：`src/lib/db.ts` 的 `restoreFromTrash`（约第 1760 行）
- **根因**：
  1. 代码**先插入词条，再补回规则书本身**。`world_book_entries.bookId` 有外键指向 `world_books(id)`，并且开启了 `PRAGMA foreign_keys = ON`。规则书被删除后，第一条词条插入就会报 `FOREIGN KEY constraint failed`，整个恢复失败，回收站里的条目也还在。
  2. `if (!entry?.uid ...) continue;` 会跳过 `uid === 0` 的词条。
  3. 删除时记录了 `world_books` 的墓碑，恢复时没有清除；恢复的规则书 `updatedAt` 还是旧值，比墓碑时间早。所以下次 WebDAV 同步时，墓碑会把刚恢复的规则书再删一次，其他设备也会跟着删除。
- **修复**：
  ```ts
  const now = Date.now();
  // 1) 先补回规则书本身，并更新 updatedAt
  if (bookExists.length === 0) await insertWorldBook({ ...parsed.book, entries: undefined, updatedAt: now });
  else await updateWorldBook(bookId, { updatedAt: now });
  // 2) 再插入词条（uid 为 null 或 undefined 时才跳过；0 是合法值）
  if (entry?.uid == null || existingUids.has(Number(entry.uid))) continue;
  // 3) 清除这本书的墓碑
  await getDb().execute("DELETE FROM sync_tombstones WHERE id = $1 AND tableName = 'world_books';", [bookId]);
  ```
  - 整理顺序时，把 `bookExists` 的查询移到插入词条之前。
  - 请顺带检查角色卡、会话等其他"从回收站恢复"的路径：如果对应的删除操作会记录墓碑，恢复时也要清除墓碑并更新 `updatedAt`。会话目前是软删除，不记录墓碑，不受影响。
- **验收**：删除一个有 20 条词条的规则书，从回收站恢复后仍是 20 条（包括 uid 为 0 的词条）；接着执行一次 WebDAV 同步，规则书仍然存在。

### R4【P1】从搜索结果跳转到会话时，不会加载剧情档案和摘要（P2-6 的遗漏）

- **文件**：`src/stores/sessionStore.ts`
- **根因**：会话列表现在只查轻量字段，大字段只在 `setActive` 里调用 `hydrateSessionHeavyFields` 时加载。但 `jumpToMessage` 是直接 `set({ activeId })`，跳过了这一步。从搜索结果打开一个续集会话后，`archive`、`contextSummary`、`sessionEntries` 都是空的，请求里少了剧情档案和上卷档案。另外，切换会话后马上发送消息，大字段可能还没加载完。
- **修复**：
  - `jumpToMessage` 中也调用 `hydrateSessionHeavyFields(sessionId, get, set)`。更好的做法是把这个调用集中到一个 `activeId` 变化的订阅里，以后新增的入口也不会漏。
  - 用一个 `Map<id, Promise>` 记录每个会话的加载状态，在 `useChat.sendMessage` 和 `regenerate` 开始前 `await ensureSessionHydrated(sessionId)`。
- **验收**：通过搜索跳转到一个续集会话后立刻发送消息，在诊断导出中看到请求预览里有【剧情档案】和【上卷档案】。

### R5【P1】附件的大小预检实际不生效

- **文件**：`src-tauri/capabilities/default.json`
- **根因**：`AttachmentPicker` 调用 `stat()` 检查大小，但 `fs:default` 只包含 `read_dir`、`read_file`、`read_text_file`、`exists`、`mkdir` 等命令（已在 `gen/schemas/acl-manifests.json` 中核实），**没有 `stat`**。所以 `stat` 每次都会失败，被 `catch` 吞掉，之后照样读取整个文件，P1-28 第 ① 点没有起作用。
- **修复**：在 permissions 中加上 `"fs:allow-stat"`。改完后必须重新编译 Rust。
- **验收**：选择一个 50MB 的文件，立即提示超限，不卡顿。

### R6【P2】`style` 白名单仍然允许 `url()`

- **文件**：`MarkdownRenderer.tsx` 中的 `STYLE_ALLOWED`
- **根因**：注释说会禁止 `url()`，但取值部分 `[^;<]*` 能匹配 `background: url(https://...)`。远程资源仍然可以加载（CSP 的 `img-src` 允许 `https:`），可以用来追踪用户 IP。
- **修复**：在正则开头加 `(?![\s\S]*(?:url\s*\(|expression\s*\(|@import|javascript:))`。
- **验收**：`<span style="background:url(https://example.com/x.png)">` 中的 style 被清除；`<span style="color:red">` 保留。

### R7【P3】结构化错误解析不出状态码

- **文件**：`src-tauri/src/lib.rs` 的 `classify_stream_error`
- **根因**：错误信息是 `API error 400 Bad Request: ...`，取冒号前的部分得到 `"400 Bad Request"`，`parse::<u16>()` 失败，`status` 总是 `None`。前端目前是按文字匹配的，所以暂时不影响功能。
- **修复**：`rest.split_whitespace().next().and_then(|s| s.parse().ok())`。之后前端的 400 判断可以优先使用 `status === 400`。

### R8【P3】图片压缩会丢失动画和透明背景

- **文件**：`AttachmentPicker.tsx` 中的 `compressImage`
- **根因**：所有图片都转成 JPEG。GIF 动画只剩第一帧，PNG 的透明背景会变成黑色。
- **修复**：GIF 保持原样；PNG 和 WebP 改为输出 `image/webp`（如果模型不支持 WebP，就先铺白底再转 JPEG）；只有超过尺寸时才压缩。

### R9【P3】导入回滚不完整

- **文件**：`src/lib/settingsBackup.ts` 的 `importAllData`
- **根因**：① `exportAllData` 失败时，`rollback` 为 null，没有快照也继续导入；② 会话组是按行合并的，回滚时无法删除刚合并进来的新会话。
- **修复**：快照失败时直接终止导入并提示；导入确认弹窗中说明"会话与消息为合并导入，失败时只能回滚设置项"。

---

## 3. 对修复报告本身的意见

1. 报告中每一项的"验收方式"都没有实际执行过（报告第 8 节第 9 条也承认了这一点）。R1 和 R3 这类问题只有在运行时才会暴露。**修完 R1–R5 之后，请至少实际测试一次报告第 7 节的第 4、6、8、12、13、15 项。**
2. 改动全部还在工作区，没有提交，风险很高。修完返工项后立即按编号拆分提交。
3. S-19（密钥托管）、P2-8（标准 MCP）、P3-7（其余命令）、P3-9（产品确认）可以作为后续单独排期，同意报告中的处理方式。

## 4. 回报格式

与 BATCH 文件相同：每个编号的状态、改动文件、验收结果，以及构建结果和运行时测试结果。
