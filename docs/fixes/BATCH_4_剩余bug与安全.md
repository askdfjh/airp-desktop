# 第 4 批：剩余 bug 与安全加固

> 来源：`docs/CODE_REVIEW_FIXES.md`（2026-11-24 审查）。本文件可以单独交给执行 AI。
> **前置条件**：第 1–3 批已合并。
> 本批任务彼此比较独立，按 4.1 → 4.5 分组，**每组可以交给不同的 AI 并行执行**（4.2 和 4.3 都会改 `MarkdownRenderer` 或 `DialogueNovel` 附近的代码，并行时注意合并冲突）。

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

**4.1 数据层与 Rust 网络**
- [ ] P1-8
- [ ] P1-9
- [ ] P1-10
- [ ] P1-16
- [ ] P1-17
- [ ] P1-35

**4.2 渲染与安全**
- [ ] P1-13
- [ ] P1-14
- [ ] P1-29
- [ ] S-18
- [ ] S-20
- [ ] S-21
- [ ] S-22
- [ ] S-23

**4.3 压缩与上下文质量**
- [ ] P1-22
- [ ] P1-23
- [ ] P1-34
- [ ] P1-31
- [ ] P1-32
- [ ] P1-33

**4.4 搜索、工具、附件、同步与其他**
- [ ] P1-24
- [ ] P1-25
- [ ] P1-26
- [ ] P1-27
- [ ] P1-28
- [ ] P1-30

**4.5 密钥安全存储（工作量较大，可单独排期）**
- [ ] S-19

## 本批协调说明（重要）

- **S-18 和 P1-13 要一起做**：插件顺序必须是 `rehypeRaw → rehypeSanitize → rehypeHighlight → rehypeMarkText`，sanitize 在 highlight 之前（否则 highlight 生成的 `hljs-*` class 会被清掉，需要在 schema 中放开 `className`）。需要新增依赖 `rehype-sanitize`、`unist-util-visit`，以及类型包 `@types/hast`。
- **S-22（收紧 fs scope）后必须回归**：附件选择（`AttachmentPicker`）、备份导入导出（`DataPanel`）、日志写入（`appLog`，写在 `$APPDATA` 中，不受影响）。用户通过 dialog 选择的路径由 Tauri 自动授权。如果某个功能失败，说明它不是通过 dialog 拿到的路径，记录在回报里。
- **S-20 不能影响**：模型接口（支持 http 的本地服务）、搜索、WebDAV、工具服务器。只拦截非 http/https 协议，暂时不做域名白名单。
- **P1-26 截断工具结果**：在第 1、3 批改过的 `executeTool` 出口统一处理，不要在每个工具里分别处理。
- **P1-34 `contextWindow`**：在 provider 配置中增加可选字段，设置页面增加输入框；`CONTEXT_WINDOW_TOKENS` 改为读取当前模型的配置，读不到时用 128000。
- **S-19 改动较大**（Rust 新增 keyring 命令、数据迁移、Android 兼容），如果时间不够可以只做"备份导出时用密码加密"这一项，其余记录在回报里。
- **P1-35 选第一种方案**：`removeAll` 跳过已收藏的会话（与单个删除 `remove()` 的规则一致），完成后提示“已保留 N 个收藏的会话”。
- **P1-32 第 ① 点**：章节号改由消息历史推导后，删除组件里的 `chapterNo` 和 `chapterInitRef` 等状态。

---

## 任务详情

### 4.1 数据层与 Rust 网络

| 编号 | 文件 / 位置 | 问题 | 修复 |
|---|---|---|---|
| P1-8 | `db.ts` 中的 `createBranchSession`，约第 1928 行 | `r.tools` 从数据库读出时已经是 JSON 字符串，又做了一次 `JSON.stringify`，造成双重编码；`sceneAnalysis` 和 `tokenUsage` 也没有复制 | 直接传 `r.tools`；INSERT 加上 `sceneAnalysis` 和 `tokenUsage` 两列。另外用 `PRAGMA table_info` 检查一下已有分支会话的 tools 字段，在 `rowToMessage` 中兼容双重编码（解析结果仍是字符串时再解析一次） |
| P1-9 | `db.ts` 中的 `purgeSession` 和 `hardDeleteSession` | `purgeSession` 没有删除 `session_characters`、`session_character_cards`、`character_arcs`（这几张表**没有**指向 sessions 的外键），会留下孤儿数据；`hardDeleteSession` 重复删除了 `session_character_cards` | 抽一个 `deleteSessionCascade(id)` 统一删除这 5 张表加 sessions，两个函数都调用它。启动时执行一次孤儿清理：`DELETE FROM session_characters WHERE sessionId NOT IN (SELECT id FROM sessions)`，其他表同理 |
| P1-10 | `db.ts` 中的 `searchMessages` | 没有过滤 `s.deleted = 0`，回收站里的会话出现在搜索结果中；用户输入的 `%`、`_` 没有转义 | `const esc = trimmed.replace(/[\\%_]/g, c => "\\" + c);`，SQL 写 `LIKE $1 ESCAPE '\\'`，两个查询都加 `deleted = 0` 条件 |
| P1-16 | `lib.rs` 中共用的 `HTTP_CLIENT` | 没有任何超时设置。MCP 健康检查连续试 3 个地址，服务挂掉时每个都要等系统 TCP 超时（约 21 秒） | `.connect_timeout(10s).timeout(60s)` |
| P1-17 | `lib.rs` 中的 `http_clear_cookies` | 只让 5 个固定名字的 cookie 过期，其余 cookie 并没有清除 | 把 `COOKIE_JAR` 改成 `RwLock<Arc<Jar>>`，并让 client 按 jar 重建；或者换用 `reqwest_cookie_store::CookieStoreMutex`（支持 `clear()`） |
| P1-35 | `sessionStore.removeAll` | 内存中清空了 `favorites`，但数据库里的收藏还在；而单个删除 `remove()` 会阻止删除已收藏的会话，两处行为不一致 | 统一规则：要么 removeAll 时跳过已收藏的会话，要么同时删除数据库中的收藏（会话软删除，收藏保留并在恢复时一起恢复） |

### 4.2 渲染与安全

| 编号 | 文件 / 位置 | 问题 | 修复 |
|---|---|---|---|
| P1-13 | `MarkdownRenderer.tsx`，约第 75 行 | `components.text` **不会被 react-markdown 调用**（只对元素生效），搜索关键词高亮实际无效 | 改成 rehype 插件，见下方代码 A |
| P1-14 | `MarkdownRenderer.tsx`，约第 93–154 行 | 没有写语言的代码块没有 `language-*` 类名，会被当成行内代码渲染；`pre` 又被替换成 Fragment，多行代码挤成一行 | 用节点位置判断是否为块级代码：`const isBlock = /language-/.test(className ?? "") \|\| (node?.position && node.position.start.line !== node.position.end.line) \|\| String(children).includes("\n");` |
| P1-29 | `MessageBubble.tsx` 约第 258–262 行 | 图片预览用 `window.open` 加 `document.write(\`<img src="${url}">\`)`，`url` 没有转义。如果 `images` 来自导入的备份或同步数据，就存在 HTML 注入风险 | 改成应用内的灯箱组件（React 渲染 `<img src={url}>`），不要使用 `document.write`；并且只接受以 `data:image/` 开头的地址 |

| 编号 | 问题 | 修复 |
|---|---|---|
| S-18 | `rehypeRaw` 没有清洗，角色卡或模型输出中的 `<style>` 可以篡改整个界面，远程 `<img>` 可以用来追踪用户 IP | 添加 `rehype-sanitize`。schema 以 `defaultSchema` 为基础，放开 `span`、`div`、`details`、`summary`、`ruby`、`rt`、`font`，以及 `className`、有限的 `style`（通过 `rehype-sanitize` 的 attributes 白名单）。**禁止 `style` 标签、`iframe`、事件属性**。按代码 A 的插件顺序排列，sanitize 必须在 highlight 之前 |
| S-20 | `http_fetch` 可以请求任意地址，前端一旦被 XSS 就能借它绕过 CSP，访问内网或任意地址 | 只允许 `http` 和 `https` 协议；对 `file:` 等协议直接报错；限制响应体大小（例如 20MB）；考虑按功能拆分命令（模型列表、MCP、搜索），各自做地址校验 |
| S-21 | `http_set_cookie` 会打印 cookie 值；前端有 47 处 `console.log`，其中包括请求体 | Rust 日志不打印 cookie 值；`vite.config.ts` 中加 `esbuild: { drop: process.env.NODE_ENV === "production" ? ["console", "debugger"] : [] }`（如果需要保留 `console.error`，改用 `pure: ["console.log"]`） |
| S-22 | `capabilities/default.json` 中 `fs:scope` 包含 `$HOME/**`，并且给了写文件权限 | 只保留 `$APPDATA/**`、`$APPLOCALDATA/**`。用户导入导出的文件通过 dialog 选择，Tauri 2 会自动把选中的路径加入访问范围。修改后要回归测试：导入角色卡、导出备份、附件选择（`AttachmentPicker.tsx`） |
| S-23 | `sql:allow-execute` 让前端可以执行任意 SQL | 短期：确认所有 SQL 都已参数化（审查结论：已参数化，动态部分只有白名单列名和表名，没问题）。长期：把写操作收进 Rust 命令 |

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

### 4.3 压缩与上下文质量

| 编号 | 文件 / 位置 | 问题 | 修复 |
|---|---|---|---|
| P1-22 | `contextCompress.buildSummaryWindowText`、`characterExtract.buildWindowText` | 生成摘要时，累计超过 20000 字符就 `break`，**只总结了窗口开头的部分**；角色提取只看窗口最后 40 条消息。90% 阈值下窗口通常有几百条消息，中间的剧情会被丢掉 | 改成分块摘要：每块约 15000 字符，分别总结后再合并（map-reduce）。块与块之间可以并发 2 个请求，各自设置超时；或者至少改为在整个窗口上均匀抽样。角色提取同样按块处理后合并去重 |
| P1-23 | `contextCompress.isPostCompress` | 用"压缩完成后 5 秒内"判断是否需要强制注入角色卡，用户 5 秒后才发送消息就不会注入 | 改成会话级的一次性标志：存进 store，或者在续集会话上加 `pendingForceInject` 字段，消费一次后清除 |
| P1-34 | `characterExtract.estimateTokens`，以及 `contextCompress` 中的 `CONTEXT_WINDOW_TOKENS` | 中文按 1.6 字符/token 估算（主流分词器下中文约 0.6–1 字符/token，**明显低估**）；上下文窗口固定按 128K 计算，32K 或 64K 窗口的模型会在提示压缩之前就超出上下文 | 中文字符（CJK）按 1 token/字，其余按 4 字符/token 估算；在 provider 或模型配置中增加 `contextWindow` 字段（默认 128K，可编辑），压缩阈值按实际窗口计算；如果 SSE 返回了 `usage`，用真实值校准 |
| P1-31 | `sceneAnalyzer.analyzeSceneOnce`，约第 113 行 | 在 `content` 为空时把 `thinking` 拼进 `out`，推理模型的思考内容会混进 JSON 文本，导致解析失败（思考内容里常有 `{`） | 分别保存 `content` 和 `thinking` 两个缓冲；只有流结束后 `content` 仍为空时，才尝试从 `thinking` 中解析 |
| P1-32 | `DialogueNovel.tsx` | ① 章节号 `chapterNo` 只存在组件状态里（`useState(1)`），**重启或切换会话后恢复为第 1 章**；② 在 `setChapterName` 的更新函数里调用 `setChapterNo`，开发环境 StrictMode 会执行两次，章节号加 2；③ 第 103–109 行在每次流式刷新（约 50 次/秒）时都触发一次 `smooth` 滚动，动画叠加导致卡顿 | ① 章节号由消息历史推导：按时间遍历 assistant 消息的 `sceneAnalysis.chapterTitle`，标题变化就加 1，用 `useMemo` 计算，不再依赖 effect；② 去掉更新函数里的副作用；③ 流式期间用 `behavior: "auto"`，并用 rAF 节流，结束后再做一次 smooth 滚动 |
| P1-33 | `worldBookEngine.ts` | ① `selective`（SillyTavern 语义：主关键词**和**次关键词都命中才触发）被当成"任一命中即触发"，容易误触发；② 超出字符预算没有注入的条目，仍然出现在 `matchedEntryIds` 中，界面显示与实际不一致 | ① `selective` 为真时，要求主、次关键词各命中至少一个；② `matchedEntryIds` 只记录真正注入的条目 |

### 4.4 搜索、工具、附件、同步与其他

| 编号 | 文件 / 位置 | 问题 | 修复 |
|---|---|---|---|
| P1-24 | `debugExport.ts` 第 234、252 行 | `estimateTokens(String(totalChars))` 把**数字转成字符串**再估算，例如 "12345" 只有 5 个字符，结果约 4 个 token。诊断导出和请求预览里的 token 数完全错误 | 直接用 `Math.ceil(totalChars / 1.6)`，或者对拼接后的全文调用 `estimateTokens` |
| P1-25 | `builtinTools.ts` 中 `web_search` 的 `execute` | ① 删除不在"今年 ±1 年"范围内的年份，**会破坏历史类查询**，例如"1949年"变成"年"；② 每个查询都追加当天日期 `2026-11-24`，严重降低 Serper、Bing 等引擎的搜索质量 | 删掉删年份的逻辑；不追加日期（日期已经写在 system 提示里）。如果需要时效性，Serper 用 `tbs=qdr:w`，Brave 用 `freshness=pw`，Tavily 用 `topic:"news"` 和 `days` |
| P1-26 | `useChat.executeTool` 和 `search.ts` | 工具结果没有长度上限，Tavily 正文或 MCP 返回的大段 JSON 会让上下文暴涨 | 工具结果统一截断到 6000 字符并标注"（已截断）"；去掉搜索结果片段里的 HTML 实体（`&amp;`、`&quot;`、`&#39;`） |
| P1-27 | `webdavClient.listCloudBackups` 和 `cleanupCloudBackups` | 为了显示摘要，**把每个备份文件完整下载一遍**（最多 30 个，每个可能包含全部会话）；清理时又调用一次 list，再全部下载一遍 | 列表只解析 PROPFIND 返回的文件名、大小和时间；摘要在用户点开某个备份时再加载，或者上传时额外写一个 `backup-xxx.meta.json`；清理时只用文件名排序 |
| P1-28 | `AttachmentPicker.tsx` | ① **先读完整个文件再检查大小**，选到大文件会导致内存暴涨或闪退；② 文本文件允许 10MB（与 `openai.ts` 中 `FILE_SIZE_LIMIT = 5MB` 不一致），会被原样拼进 prompt；③ 只用 UTF-8 解码，GBK 编码的文本会乱码；④ 图片以 base64 存进 `messages.images`，数据库、备份和同步文件都会膨胀；⑤ `MAX_IMAGES` 和 `MAX_FILES` 没有生效 | ① 先用 `@tauri-apps/plugin-fs` 的 `stat()` 检查大小再读取；② 统一使用 `openai.ts` 中的常量，文本超过约 200KB 时截断并提示；③ 先用 `new TextDecoder("utf-8", { fatal: true })`，失败后改用 `gb18030`；④ 发送前把图片缩放到长边 ≤1568px，并转成 JPEG 或 WebP（质量 0.85）；长期改为文件存到 `$APPDATA/attachments/`，数据库只存路径；⑤ 加上数量检查 |
| P1-30 | `ProviderConfig.tsx` 第 55 行的 Google 预设 | `baseUrl` 是 `.../v1beta`，拼上 `/chat/completions` 后会返回 404。Google 的 OpenAI 兼容地址是 `.../v1beta/openai` | 改成 `https://generativelanguage.googleapis.com/v1beta/openai`。另外预设模型名（`gemini-2.0-flash-exp`、`claude-3-5-*` 等）可能已经下线，预设只作占位，以"获取模型列表"的结果为准；拉取失败时提示用户手动填写 |

### 4.5 密钥安全存储（工作量较大，可单独排期）

| 编号 | 问题 | 修复 |
|---|---|---|
| S-19 | API Key 明文存在 localStorage（`airp-providers`）；WebDAV 密码明文存在 SQLite；备份 JSON 明文 | 桌面端：用 `keyring` crate 存入 Windows 凭据管理器，新增 Rust 命令 `secret_get`、`secret_set`、`secret_delete`；store 中只保存 `apiKeyRef`。Android 端：可以先保持现状，或者用 `tauri-plugin-stronghold`。备份导出时增加"使用密码加密"选项（WebCrypto AES-GCM 配合 PBKDF2） |

---

## 回归清单

- [ ] 搜索消息关键词：结果中关键词高亮，代码块内的内容不高亮；回收站中的会话不出现在搜索结果里；搜索 `%` 能正确匹配字面字符
- [ ] 没有写语言的多行代码块：保持换行和块级样式
- [ ] 消息中包含 `<style>body{display:none}</style>`、`<img src=x onerror=...>`：不生效，界面正常
- [ ] 角色卡中常用的 HTML（`<span style="color:...">`、`<details>`）：仍然正常显示
- [ ] 附件：选择 50MB 文件时立即提示超限，不卡死；GBK 编码的 txt 不乱码；图片自动压缩
- [ ] 点击图片预览：在应用内灯箱打开
- [ ] 导入备份、导出备份、选择附件：在收紧 fs scope 后仍然可用
- [ ] Google 预设能正常对话；获取模型列表失败时有提示
- [ ] 搜索"1949年 开国大典"：查询语句中年份保留，并且没有被追加日期
- [ ] WebDAV 云端备份列表：打开时不再下载所有备份全文（查看网络日志或 Rust 日志）
- [ ] 生成长文后重启：章节号保持正确
- [ ] 世界书中 `selective` 条目：只有主关键词和次关键词同时命中时才注入
- [ ] 彻底删除会话后：`session_characters`、`session_character_cards`、`character_arcs` 中没有残留数据
- [ ] 生产构建（`npm run build`）后的包中没有 `console.log` 输出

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
