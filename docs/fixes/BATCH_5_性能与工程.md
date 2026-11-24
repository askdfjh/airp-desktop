# 第 5 批：性能、架构与工程整理

> 来源：`docs/CODE_REVIEW_FIXES.md`（2026-11-24 审查）。本文件可以单独交给执行 AI。
> **前置条件**：第 1–4 批已合并。本批不修复功能 bug，主要是性能、架构和代码整洁度。**每项都要能独立回滚**，大改动（P2-1、P2-4、P2-8、P0-11 中期）各自单独开分支。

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

**5.1 基础设施（先做，P0-11 中期依赖它）**
- [ ] P2-4
- [ ] P2-7

**5.2 流式与网络性能**
- [ ] P2-1
- [ ] P2-2
- [ ] P2-3
- [ ] P2-10

**5.3 数据与启动性能**
- [ ] P2-5
- [ ] P2-6
- [ ] P2-9
- [ ] P2-12

**5.4 成本与准确性**
- [ ] P2-11
- [ ] P2-13

**5.5 功能扩展**
- [ ] P2-8
**5.6 WebDAV 同步升级**
- [ ] P0-11 中期（依赖 P2-4）

**5.7 工程整理**
- [ ] P3-1 ～ P3-11（见下方清单，可以分别提交）

## 本批协调说明（重要）

- **P2-4（迁移版本化）必须最先做**：把现有约 40 条 `ALTER ... .catch(()=>{})` 原样整理成第 1 号迁移（对已经存在的列仍然要容错，因为老用户的数据库已经有这些列），之后的新列从第 2 号迁移开始。P0-11 中期给 `messages` 增加 `updatedAt` 列就是第 2 号迁移。
- **P2-1 要同时改 Rust 和前端**，不能只改一边。改完后流式输出的中文不能乱码（重点测试 UTF-8 多字节字符跨分块的情况）。
- **P2-8（标准 MCP）是新功能**，工作量大，可以单独排期；保留现有的"HTTP 工具服务器"类型，不要破坏它。
- **P3 中的"应用标识 `com.airp.app`"只记录不修改。**
- **P3 中的"统一包管理器"**：先确认本机 pnpm 可用（AGENTS.md 提到 Android 打包依赖 `npm.cmd`），不确定时选择保留 npm、删除 pnpm 相关文件。

---

## 任务详情

### 5.1 基础设施（先做，P0-11 中期依赖它）

#### P2-4　**数据库迁移版本化**：用 `PRAGMA user_version` 记录版本号，把约 40 条 `ALTER ... .catch(()=>{})` 改成有序的迁移数组，只执行比当前版本新的迁移；失败时记录日志并提示用户。同时在 `initDb` 中执行 `PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;`。

#### P2-7　**静默吞错**：全项目有 68 处 `.catch(() => {})`（其中 `db.ts` 32 处、`useChat.ts` 24 处）。新增工具函数 `bg(promise, tag)`，失败时调用 `logError(tag, ...)`；关键写入（消息、设置）失败时调用 `notify` 提示用户。

### 5.2 流式与网络性能

#### P2-1　**流式传输改用 String**：`Channel<Vec<u8>>` 会把每个字节序列化成 JSON 数字（体积约 4 倍）。改为在 Rust 端按 UTF-8 边界切分后发送 `Channel<String>`：
```rust
let mut carry: Vec<u8> = Vec::new();
// 收到 bytes 后：
carry.extend_from_slice(&b);
let valid = match std::str::from_utf8(&carry) { Ok(_) => carry.len(), Err(e) => e.valid_up_to() };
if valid > 0 { ch.send(String::from_utf8_lossy(&carry[..valid]).into_owned())?; carry.drain(..valid); }
```
前端对应去掉 `TextDecoder`，`Channel<string>`。

#### P2-2　**去掉 15 毫秒轮询**：`readStream` 中的 `waiter` 从来没有被赋值，实际靠 `setTimeout(15)` 轮询。改成真正的等待：`next()` 中队列为空时 `await new Promise(r => waiter = r)`；在 `invoke` 的 `.then` 和 `.catch` 中也要唤醒 `waiter`。

#### P2-3　**SSE 解析容错**：
- 同时接受 `data:` 和 `data: `；
- 解析到 `{ error: {...} }` 时抛出可读的错误，不要静默跳过；
- 兼容 `delta.reasoning`（OpenRouter）和 `delta.reasoning_content`；
- 读取 `usage` 字段（`stream_options.include_usage`）。拿到真实 token 数时替换掉估算值。

#### P2-10　**DuckDuckGo 兜底搜索**：4 个策略串行执行，每个超时 4.5 秒，最坏情况约 18 秒。可以改为 Bing HTML 和 DDG HTML 并发执行（`Promise.any`）。另外 `Promise.race` 超时并不会取消 Rust 端的请求，需要 P1-16 的客户端超时配合。每次搜索都调用 `http_clear_cookies` 会清掉所有站点的 cookie，应改为只清 DDG 和 Bing 的 cookie。

### 5.3 数据与启动性能

#### P2-5　**批量写入**：`restoreConversations`、`batchInsertWorldBookEntries`、`createBranchSession` 都是一行一次 IPC 调用。改为多行 `INSERT ... VALUES (...),(...)`，每批不超过 SQLite 变量上限 999 除以列数；或者交给 Rust 端处理。

#### P2-6　**`loadSessions` 只查列表需要的列**，大字段（`contextSummary`、`archive`、`contextIndex`、`sessionEntries`）在打开会话时再加载。

#### P2-9　**启动初始化改为并行**：`AppShell` 中 `initDb()` 之后 12 个串行的 `.then`，改为 `await Promise.allSettled([...])`。任何一项失败只记日志，不要让整个应用进入 `dbReady=false`。

#### P2-12　**`appLog.flushBatch`**：每次落盘都要读取整个日志文件来检查行数。改为维护一个内存计数，只有超过阈值时才读取并截断。在窗口关闭事件（`onCloseRequested`）中调用 `flushLogs()`，否则最后 30 秒的日志会丢失。

### 5.4 成本与准确性

#### P2-11　**场景分析的成本**：每条回复额外发起一次最多 3000 token 的请求，并且会自动重试一次。建议默认使用设置中的快速模型（`formatModel`）；没有配置时只生成推荐选项，不生成 `hiddenProgress`；并在设置页显示"每轮额外消耗约 X token"。

#### P2-13　**`saveExtractedCharacters` 的同名匹配**：`(b.triggerWords || "").includes(info.name)` 是对 JSON 字符串做子串匹配，例如"李"会匹配到"李四"，导致合并错角色卡。改为先解析成数组，再做精确匹配。

### 5.5 功能扩展

#### P2-8　**标准 MCP 支持**：实现 MCP streamable HTTP 客户端。流程是 `initialize` → `tools/list` → `tools/call`（JSON-RPC 2.0），需要处理 `Mcp-Session-Id` 头和 SSE 响应。建议放在 Rust 端，可以评估官方 Rust SDK `rmcp`。保留现有的 REST 方式，作为"简易 HTTP 工具"类型。

### 5.6 P0-11 中期：WebDAV 按行合并与删除同步

背景见第 2 批的 P0-11（短期部分已完成）。本项内容：

- 给 `messages` 增加 `updatedAt` 列（走迁移，旧数据用 `createdAt` 填充），所有 update 函数同步写入这一列；
- 合并改为按行 upsert，规则是谁新用谁：`INSERT ... ON CONFLICT(id) DO UPDATE SET ... WHERE excluded.updatedAt > table.updatedAt`；
- 新增 `sync_tombstones(id, tableName, deletedAt)` 表，记录删除操作；同步时一起上传，合并时按删除标记执行删除。

**验收**：在 A 设备修改词条并同步后，B 设备能看到修改；在 A 设备删除会话并同步后，B 设备同步后也删除了；多次同步结果稳定，不会来回反复。

### 5.7 工程整理（P3）

- [ ] **P3-1** 版本号统一：`tauri.conf.json` 中写 `"version": "../package.json"`；`Cargo.toml` 与 `package.json` 保持一致（当前分别是 0.2.2 和 0.2.1）。
- [ ] **P3-2** 包管理器统一用 pnpm：删除 `package-lock.json`；`beforeBuildCommand` 和 `beforeDevCommand` 改为 `pnpm build` 和 `pnpm dev`。注意 AGENTS.md 提到本机只有 `npm.cmd`，需要先确认 pnpm 可用；如果不能统一，就删掉 pnpm 相关文件。
- [ ] **P3-3** 根目录临时文件 `err.txt`、`out.txt`、`read_db.py`、`ocr_screenshot.ps1`、`mcp-search-server.cjs`：确认是否还在用，不用的删除，还要用的移到 `scripts/`。
- [ ] **P3-4** 去掉 `autoprefixer`（Tailwind v4 不再需要）；考虑改用 `@tailwindcss/vite`。
- [ ] **P3-5** `tsconfig`：开启 `noUnusedLocals`、`noUnusedParameters`、`noFallthroughCasesInSwitch`，并修复由此出现的报错。
- [ ] **P3-6** 应用标识 `com.airp.app`：修改会导致 `$APPDATA` 路径变化，老用户数据"消失"。**除非同时编写数据迁移，否则不要改**。只记录为技术债。
- [ ] **P3-7** `chat_completions_stream` 等命令的错误统一返回结构化 JSON `{ code, status, message }`，前端不再用正则解析错误字符串。
- [ ] **P3-8** `uiStore` 持久化了 `settingsOpen`，下次启动会直接打开设置面板。建议不持久化。
- [ ] **P3-9** 首次启动时 `AppShell` 会自动创建空白会话并进入 dialogue 阶段，所以开局流程（onboarding）实际上永远不会自动出现。请确认这是否符合产品预期；如果不是，没有任何消息的空白会话也应该进入 onboarding。**（需要产品方确认，执行 AI 不要自行修改，在回报中列出即可）**
- [ ] **P3-10** `DialogueNovel.tsx` 有 3 处 `eslint-disable react-hooks/exhaustive-deps`，`CreateModeView.tsx` 有 1 处。项目目前没有配置 ESLint，建议添加 `eslint-plugin-react-hooks` 并逐一核对依赖数组。
- [ ] **P3-11** 列表中有 15 处使用 `key={i}`（`DialogueNovel`、`WorldPanel`、`DraftPreview` 等）。对于可编辑或可重排的列表（例如 `WorldPanel` 的词条），改用稳定的 id 作为 key。

---

## 回归清单

- [ ] 老版本数据库（用发布版 0.2.1 的数据目录）升级后：数据完整，`PRAGMA user_version` 正确
- [ ] 全新安装：迁移从 0 执行到最新版本
- [ ] 流式输出中文、emoji、代码块：没有乱码，没有丢字；CPU 占用比之前低
- [ ] 一万条消息以上的会话：恢复备份、创建分支所需时间明显缩短
- [ ] 启动时其中一项加载失败（可以人为抛异常模拟）：应用仍然能进入，日志有记录
- [ ] 关闭窗口后：最后的日志已经写入 `narra-runtime.log`
- [ ] 两台设备的 WebDAV 同步：新增、修改、删除都能双向同步
- [ ] 桌面端安装包和 Android 端（按 AGENTS.md 重新编译 `.so`）完整回归一轮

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
