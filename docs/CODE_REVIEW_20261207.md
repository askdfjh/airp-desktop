# 灵叙 Narra 代码级审查报告

**审查日期**：2026-12-07
**版本**：v0.3.2（含 7 个未提交文件的改动）
**范围**：Rust 后端（lib.rs / backup_import.rs）、网络与流式层、SQLite 存储与迁移、备份/WebDAV 同步、聊天主链路（useChat）、Markdown 渲染、工程配置。

> 本报告只做代码级审查，不重复 `AUDIT_REPORT_20261207.md` 里的分层/文件体积结论；那部分仍有效。

## 修复状态（2026-12-07）

第 1–4、6–12 项已修复并提交，Rust 侧补了 6 个导入事务测试。未改动：第 5 项里「压缩后回写原卷档案改为无条件覆盖」属于设计取舍，保留现状待确认；第 13 项只改了日志（不再打印完整地址），http 明文提示、第 14–18 项未处理。

第 4 项的修法与报告里写的略有不同：同步合并没有另写一套按 `updatedAt` 的逻辑，而是给 `backup_import_transaction` 加了 `mode: "sync"`，与备份导入共用同一个 Rust 事务。

---

## 一、验证结果

| 检查 | 结果 |
|---|---|
| `tsc --noEmit` | ✅ 0 errors |
| `eslint src` | ✅ 0 errors，15 warnings（全部 `react-hooks/exhaustive-deps`） |
| `node --test tests/*.test.mjs` | ✅ 204 / 204 通过（28 个文件） |
| `cargo test --lib` | ✅ 7 / 7 通过；1 个 warning（`FetchArgs` 未使用） |
| `pnpm audit` | ⚠️ 无法执行：当前 registry 是 npmmirror，不提供 audit 接口 |
| 工作区 | 7 个已修改文件未提交（+167 / −69），另有约 20 张截图未跟踪 |
| 未覆盖 | 61 个 UI 组件只抽查了渲染相关的 3 个；安卓打包与真机运行未执行 |

---

## 二、🔴 建议发布前修复

### 1. 回复里的外链点了没反应（`target="_blank"` 被系统拦截）

`MarkdownRenderer.tsx:199`、`AboutPanel.tsx:119`、`ToolsPanel.tsx:99` 的链接都用 `target="_blank"`。但 `src-tauri/src/lib.rs` 没有注册任何新窗口处理。

我查了当前锁定版本 `wry 0.55.1` 的 WebView2 实现：没有处理函数时，新窗口请求会直接 `SetHandled(true)`，也就是静默丢弃。所以 AI 回复里的链接、关于页、工具页的注册链接在桌面端都无法打开。（这是按代码和依赖源码推断的，没有真机点击验证，点一下即可确认。）

**修法**（二选一）：
- 前端：在 `MarkdownRenderer` 的 `a` 组件里拦截 `onClick`，调用 `@tauri-apps/plugin-shell` 的 `open(href)`（`shell:default` 已允许打开 http/https/mailto/tel）。`friendlyError.ts:194` 已经是这么做的，可以直接复用。
- 后端：`tauri::Builder` 上加 `.on_new_window(...)`，用系统浏览器打开后返回 `NewWindowResponse::Deny`。

### 2. WebDAV 同步会丢规则书词条的「注入配置」

`db.ts:2436` 的 `mergeWorldBooks` 里，`entryColumns` 没有 `injection` 列（迁移 5 新增的字段）。同步时词条按这组列 upsert，远端词条写入后 `injection` 回落到默认值 `'{}'。

对照结果：

| 路径 | 词条 `injection` |
|---|---|
| 备份文件导入（Rust `TABLE_SPECS`，`backup_import.rs:292`） | ✅ 保留 |
| WebDAV 同步（`db.ts:2436`） | ❌ 丢失 |

结果是：桌面端配置好的酒馆兼容注入深度/位置，同步到安卓端后消失；再次同步回桌面端时，如果安卓端的 `updatedAt` 更新，桌面的配置也会被覆盖掉。

**修法**：`entryColumns` 与 `entryDefaults` 各补一项 `"injection"` / `"{}"`。

### 3. 角色状态（称呼 / 态度 / 已知 / 未决）不在备份和同步范围内

`character_states` 表（迁移 7，`db.ts:360`）既不在 `snapshotConversations`（`db.ts:2341-2353`），也不在 Rust 的 `TABLE_SPECS` 里。

影响：换机、恢复备份、WebDAV 同步之后，所有角色的状态锚点清零，回到「初次见面」。`contextCompress` 里专门做了 `copyCharacterStates`（`contextCompress.ts:359`）来避免压缩时丢状态，但备份/同步这条路径漏了。

**修法**：`ConversationsSnapshot` 增加 `characterStates`，`TABLE_SPECS` 增加对应表（主键是 `(sessionId, cardId)` 复合键，需要单独处理 `primary_column` 和 `ON CONFLICT`），`TOMBSTONE_TABLES` 同步补上。

### 4. WebDAV 合并写入没有事务，也没有引用校验

备份导入走 Rust 单事务，先校验引用再写入（`backup_import.rs:1010-1033`），这部分做得很好。但 WebDAV 同步的合并走的是前端 `plugin-sql` 逐批写入（`db.ts:2368-2421`、`2426-2470`）：

- 没有事务：第 N 批失败时，前 N−1 批已经落库，不会回滚。
- 没有引用校验：远端文件里如果有一条消息的 `sessionId` 在本地和远端都不存在（例如旧版本同步文件、或另一端删了会话但墓碑已过 90 天），整批 upsert 因外键失败而报错，之后每次同步这一组都会失败。

**修法**：让同步合并也走 `backup_import_transaction`。它的「合并表 `ON CONFLICT DO NOTHING`」语义与同步的「谁新用谁」不同，需要给命令加一个 `mode` 参数，或者在 Rust 侧补上按 `updatedAt` 的 upsert 分支。改动量中等，但两条写入路径能收敛成一条。

---

## 三、🟠 建议近期处理

### 5. 未提交的改动质量不错，但有三点要注意

这次改动是一组连贯的修复（压缩健壮性、导入加固），逻辑上我没有发现错误。具体：

- **Rust 侧三处行为变更没有对应测试**：数字值按 TEXT 落盘（`backup_import.rs:700-708`）、`characterCards.worldBookId` / `sessions.parentId` 的引用校验（`:878-880`）、导入行数上限（`:731-756`）。现有 7 个测试没有覆盖，建议各补一个用例。
- **`backfillSourceArchive` 改成了无条件覆盖**（`sessionStore.ts` 新增方法）。旧代码有 `!source.archive` 的保护，注释写明「已有档案的卷不覆盖，避免丢前史」。现在一个「本身是续集、已有档案」的会话再次被压缩时，它的档案会被新生成的覆盖。新档案生成时注入了父卷档案，通常不会丢内容，但这与原先的设计意图不同，请确认是有意为之。
- **内存与数据库可能短暂不一致**：`backfillSourceArchive` 先改内存再写库，写库失败只打日志。下次重启前，界面显示的档案和数据库里的不一样。影响小，知道即可。

建议把这批改动连同 `docs/AUDIT_REPORT_20261207.md` 一起提交，避免工作区长期挂着 7 个文件的修改。

### 6. 中止不存在的请求会永久占用内存

`lib.rs:613-615` 的 `chat_stream_abort` 调用 `token_for(&request_id)`，而 `token_for`（`lib.rs:418-425`）在找不到时会新建一个令牌插入静态 `HashMap`。正常流程里 `chat_completions_stream` 结束时会清理，但以下两种情况会留下垃圾：

- `openai.ts:413` 在消费方提前 `break` 时，会对一个已经正常结束并清理掉的 `requestId` 再发一次 abort。
- 任何对无效 `requestId` 的 abort 调用。

每次泄漏一个很小的对象，长时间使用影响不大，但修起来只要两行：abort 时先 `get` 再 `cancel`，不要 `insert`。

### 7. 三个没人用的后端命令应当移除

| 命令 | 位置 | 问题 |
|---|---|---|
| `http_list_cookies` | `lib.rs:345-377` | 会把 cookie **明文值**返回给前端；日志里特意不打印，但返回值里是完整的。前端没有任何调用。 |
| `http_clear_cookies` | `lib.rs:379-391` | 前端没有任何调用（`search.ts:188` 的注释说明已弃用）。 |
| `FetchArgs` | `lib.rs:11-20` | 未使用的结构体，cargo 已给出 warning。 |

删掉后攻击面更小，`invoke_handler` 也更干净。

### 8. 运行日志里的 Error 对象会变成 `{}`

`appLog.ts:55-61` 的 `safeStringify` 直接 `JSON.stringify`。`Error` 对象的 `message` / `stack` 是不可枚举属性，序列化结果是 `{}`。

受影响的调用很多，例如 `useChat.ts:1043` 的 `logError(tag, "正文流请求失败", { ..., reason: raw })`——这里 `reason` 是字符串没问题；但 `useChat.ts:65` 的 `logError(tag, e.message, e)`、`db.ts:22` 的 `logError(msg, e)` 把 Error 作为 `meta` 或 `msg` 传入，日志文件里看不到堆栈。

**修法**：`safeStringify` 里判断 `v instanceof Error`，输出 `{ name, message, stack }`。

### 9. 测试没有接入 npm scripts

`package.json` 没有 `test` 脚本。直接运行 `node --test tests\`（传目录）在 Node 22.23 下会报 1 个失败，必须显式传文件列表才能跑。

**修法**：加一行 `"test": "node --test tests/*.test.mjs"`（Node 21+ 自己会展开通配符，不依赖 shell）。

### 10. 诊断导出与真实请求已经不一致

`debugExport.ts:39` 的 `buildRequestPreview` 是手工模拟 `useChat.buildApiMessages` 的结果，两边已经漂移：

| 项 | 真实请求（`useChat.ts`） | 诊断导出（`debugExport.ts`） |
|---|---|---|
| 文风预设 | 按会话解析（`resolveGenerationPreset`） | 直接取全局预设（`:76`） |
| 旧卷档案 | 首卷 + 段落去重，800 字上限 | 父卷档案整份拼接（`:102`） |
| 会话临时条目、随机事件、角色状态锚点 | 有 | 无 |

用户用「导出诊断」排查提示词问题时，看到的不是实际发送的内容。建议把 `buildApiMessages` 的组装逻辑抽成纯函数，两边共用。

### 11. 「每 6 条消息刷新角色状态」的触发时机是随机的

`useChat.ts:982` 用 `apiMessages.length % 6 === 0` 判断，而 `apiMessages` 包含大量 system 注入消息（规则书、档案、角色卡、状态锚点等），数量随内容变化。实际可能连续两轮都刷新，也可能十几轮都不刷新。改成按用户消息计数即可。

---

## 四、🟡 低优先级 / 知悉即可

| # | 位置 | 说明 |
|---|---|---|
| 12 | `webdavClient.ts:311` | `JSON.parse(res.body)` 没有 try。WebDAV 服务器返回登录页 HTML 时，用户看到的是 `Unexpected token '<'`。建议包一层并提示「服务器返回的不是备份文件」。 |
| 13 | `webdavSync.ts:169`、`lib.rs:303-308` | WebDAV 允许 `http://`，Basic 认证明文传输；`sync_config` 里的密码明文存 SQLite；Rust 日志打印完整 URL，若用户把账号密码写进 URL 会进日志。建议 http 地址给一句风险提示，日志只打印域名。 |
| 14 | `tauri.conf.json` CSP | `img-src` 含 `https:`，模型输出里的 Markdown 图片会被直接加载（可被用作追踪像素）。回复中的图片基本都是 base64，可以考虑收紧为 `'self' data: blob: asset:`。 |
| 15 | `db.ts:624-633` | `deleteSessionCascade` 是 7 条独立语句，没有事务。中途崩溃会留下半删除状态。 |
| 16 | `sessionStore.ts:131-134, 185-195` 等 | `add` / `rename` / `updateTimestamp` 是先改内存再异步写库，失败只 `console.error`，界面不会提示。 |
| 17 | `lib.rs:167-254` | `http_fetch` 不限制目标地址，可以访问 `127.0.0.1` 和局域网。本地应用里这是为了绕过 CORS 的必要设计，但它和 `connect-src https:` 一起，意味着一旦出现 XSS，密钥可以被发往任意 https 地址。目前 Markdown 渲染链路（`rehypeRaw → rehypeSanitize`，style 白名单）是可靠的防线，保持即可。 |
| 18 | 15 处 ESLint warning | 都是 `exhaustive-deps`。`useChat.ts:1369` 那条（缺 `activeSession`）是故意不重跑的，其余可以逐个确认。 |

---

## 五、做得好的地方

这些是实打实的质量证据，不是客套：

- **备份导入**：表名、列名全部来自编译期常量，值全部参数绑定；`deny_unknown_fields` 拒绝未知表；事务内二次校验引用；失败完整回滚；7 个测试覆盖了回滚、合并、墓碑、注入尝试等场景。
- **流式转发**：`Utf8StreamDecoder` 正确处理了跨字节块的多字节字符截断（`lib.rs:428-476`）；`CancellationToken` 同时覆盖连接阶段和读流阶段；120 秒无数据超时兜底。
- **聊天主链路的中止处理**：`readStream` 在消费方提前退出时会主动通知 Rust 中止（`openai.ts:410-414`），没有泄漏连接；空回复中止时会删掉占位消息。
- **Markdown 渲染**：`rehypeRaw → rehypeSanitize → rehypeHighlight` 的顺序正确，`style` 属性用正则白名单限制了可用属性，并排除了 `url()` / `expression()`。
- **密钥安全**：备份加密使用 AES-256-GCM + PBKDF2-SHA256 210k 次；本次改动还给不可信的 `iterations` 加了上限（`settingsBackup.ts:246-250`），防止恶意备份文件锁死 CPU。
- **权限最小化**：`capabilities/default.json` 的 `fs:scope` 只开放 `$APPDATA` 和 `$APPLOCALDATA`；`shell:default` 只允许打开 http/https/tel/mailto 链接。

---

## 六、修复优先级

| 优先级 | 编号 | 问题 | 改动量 |
|---|---|---|---|
| 🔴 | 1 | 外链无法打开 | 小 |
| 🔴 | 2 | WebDAV 同步丢失词条 `injection` | 极小（两行） |
| 🔴 | 3 | 角色状态不在备份/同步范围 | 中 |
| 🔴 | 4 | WebDAV 合并无事务、无引用校验 | 中 |
| 🟠 | 5 | 提交当前改动 + 补三个 Rust 测试 + 确认覆盖档案是否有意 | 小 |
| 🟠 | 6 | abort 令牌泄漏 | 极小 |
| 🟠 | 7 | 移除未使用的后端命令 | 极小 |
| 🟠 | 8 | 日志里的 Error 序列化 | 极小 |
| 🟠 | 9 | 加 `npm test` 脚本 | 极小 |
| 🟠 | 10 | 诊断导出与真实请求统一 | 中 |
| 🟠 | 11 | 角色状态刷新计数方式 | 极小 |
| 🟡 | 12–18 | 见第四节 | — |

建议按「一整类做完再统一验证」的方式推进：第 2、6、7、8、9、11 项都是几行的改动，可以合成一批；第 1、3、4 项各自动到不同的层，分开做更稳。
