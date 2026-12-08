# 灵叙 Narra（airp-desktop）项目完整审查报告

**审查日期**：2026-12-07
**最后更新**：2026-12-07（复核并修复后更新：纠正过期判断与偏差数据，记录本轮实际改动）
**项目路径**：`C:\Users\OOTD\airp-desktop`
**项目版本**：v0.3.2
**审查方式**：浏览项目目录结构、关键配置（`package.json`/`Cargo.toml`/`tauri.conf.json`/权限清单）、核心源码（`db.ts`、`lib.rs`、`MarkdownRenderer.tsx`、`appLog.ts` 等），并对项目内已有的 4 份历史审查文档（见附录）逐条做**现状复核**；复核后对可安全修复的项直接改代码，并统一编译验证。

---

## 一、项目概况

| 项 | 详情 |
|---|---|
| 名称 | 灵叙 Narra（品牌名），代号/包名 `com.airp.app` |
| 定位 | 本地运行的文字创作与排版工具，桌面端（Windows）+ 移动端（Android）共用一套代码 |
| 技术栈（前端） | React 19 + TypeScript 5 + Vite 8 + TailwindCSS 4 + Zustand 5（状态管理，带 persist） |
| 技术栈（后端） | Rust (edition 2021) + Tauri 2 + reqwest + sqlx + tokio |
| 数据存储 | SQLite（`tauri-plugin-sql`），本地优先，不强制上传 |
| 包管理 | pnpm 11（`package.json` 声明 `packageManager: pnpm@11.17.0`，仓库只有 `pnpm-lock.yaml`） |
| 许可证 | MIT（含完整 NOTICE.md 第三方依赖致谢） |
| 发布渠道 | GitHub Releases + 夸克网盘 + 蓝奏云镜像，README 附 SHA-256 校验值 |

### 规模统计（均为脚本实测）

| 维度 | 数值 |
|---|---|
| TS/TSX 源文件 | 169 个 |
| Rust 源文件 | 3 个（`main.rs` / `lib.rs` / `backup_import.rs`）+ `src-tauri/build.rs` |
| `src/lib/` 工具层 | 86 文件，约 15,315 行 —— 项目中最大的模块 |
| `src/components/` | 61 文件，约 18,827 行 |
| `src/stores/`（Zustand） | 11 个 store，约 2,760 行 |
| `src/hooks/` | 3 个文件，约 1,288 行（`useChat.ts` 占主要部分） |
| 单测 | `tests/*.test.mjs` 共 29 个文件、220 条用例 + Rust `cargo test --lib` 13 条 |
| 文档沉淀 | `docs/` 下已有 4 份历史审查报告 + 6 批 UI 改版记录 + 6 批问题修复记录 |

### 目录结构（简化）

```
src/
├── lib/            业务逻辑与工具函数（含 randomness/ 子系统，26 个文件）
├── components/     按场景分组：Chat / Settings / Home / Layout / Onboarding / Create / Connect / Library / Sidebar
├── stores/         Zustand 状态（session / provider / world / character / ui / generation / mcp / ...）
├── hooks/          useChat（聊天主逻辑）等
├── providers/      openai.ts（OpenAI 兼容协议客户端）
├── types/          全部共享类型集中在 index.ts
└── App.tsx / main.tsx

src-tauri/
├── src/lib.rs            HTTP 转发、流式聊天、WebDAV 等 Tauri 命令
├── src/backup_import.rs  备份导入 / 同步合并事务（含 13 个 Rust 单测）
├── src/main.rs            5 行，极薄入口
└── capabilities/          ACL 权限清单
```

---

## 二、整体评估结论（先说结论）

| 维度 | 评级 | 一句话结论 |
|---|---|---|
| 代码质量 | ⭐⭐⭐⭐☆ | `tsc --noEmit` / `eslint` 复核均为 0 error、0 warning；但巨型文件偏多，`db.ts` 2,349 行仍是最大单体 |
| 架构设计 | ⭐⭐⭐☆☆ | 组件按场景分组清晰、随机性子系统边界好；`db.ts` 反向依赖已解除，但仍有 8 个编排型文件放在 `lib/`，三处表结构定义未统一 |
| 安全性 | ⭐⭐⭐⭐☆ | CSP 严格、权限最小化、备份加密、SQL 注入防护到位、`webdav_request` 已补协议校验；API Key 仍明文落地是主要遗留项 |
| 功能正确性 | ⭐⭐⭐⭐☆ | 11 月底发现的多项 P0 级 bug（工具调用截断、中止失效、备份丢数据）已在后续版本修复并有变更记录佐证 |
| 工程化 | ⭐⭐⭐⭐☆ | WAL、迁移版本化、事务化导入、AGENTS.md 完整记录 Android 打包坑点，是本项目的突出优点 |
| 测试覆盖 | ⭐⭐⭐☆☆ | 纯逻辑层 29 文件 / 220 用例 + Rust 备份导入 13 条，基础扎实；但 UI 组件、Zustand store、Rust HTTP 层基本无测试 |

**项目画像**：这是一个由 AI 辅助开发、但经过多轮真实审查与回归验证的中等规模桌面 + 移动应用。最大特点是**历史审查文档本身很完整**——本轮工作的一大部分价值是核实"之前发现的问题现在是什么状态"，而不是从零找新 bug。

---

## 三、架构与代码质量

### 3.1 🟢 已修复：`lib/` 工具层反向依赖 `stores`

正常分层应为 `components → stores → lib → types`（单向）。修复前 `src/lib/db.ts`（数据库最底层模块）反向依赖 UI store：

```ts
// 修复前 db.ts 第 6 行
import { useUIStore } from "@/stores/uiStore";
// 第 413 行，迁移失败时直接弹通知
useUIStore.getState().notify(`数据库升级到 v${m.version} 失败...`, "settings");
```

**本轮改动**：`db.ts` 不再 import 任何 store；`initDb` 增加可选参数 `InitDbOptions.onMigrationError?: (message: string) => void`，迁移失败时调用回调，由调用方决定如何提示：

```ts
// db.ts
export async function initDb(options: InitDbOptions = {}): Promise<void>
// AppShell.tsx 启动逻辑
await initDb({ onMigrationError: (msg) => useUIStore.getState().notify(msg, "settings") });
```

**仍需处理**：`src/lib/` 下还有 8 个文件在运行时导入 store——`contextCompress.ts`、`debugExport.ts`、`connectProvider.ts`、`startAdventure.ts`、`settingsBackup.ts`、`styleScopeMigration.ts`、`apiMessageBuilder.ts`、`randomness/autoCast.ts`。它们更接近"编排层"而非纯工具，迁移到 `src/services/` 仍是待办（原报告写"6 个"，数量不准）。

**影响**：DB 初始化已可脱离 Zustand 单独测试；剩余文件长期有循环依赖风险。

### 3.2 🟠 巨型文件：规模稳定但偏大

| 文件 | 实测行数 | 上一版报告 | 说明 |
|---|---|---|---|
| `src/lib/db.ts` | **2,349** | 2,544 / 2,549 | 此前的 2,5xx 系统计偏差（差额约 200 行）；仍是一号巨型文件 |
| `src/lib/preset_worldbooks.ts` | 1,692 | 1,708 | 纯数据文件，拆分收益低 |
| `src/components/Settings/ProviderConfig.tsx` | 1,345 | 1,411 / 1,416 | 含本轮新增注释 |
| `src-tauri/src/backup_import.rs` | 1,453 | 1,504 | 含 13 条单测 |
| `src/hooks/useChat.ts` | 1,207 | 1,269 / 1,271 | 略降 |
| `src-tauri/src/lib.rs` | 534 | 573 / 579 | 略降（已移除未用命令） |

**结论**：`db.ts` 同时承担 schema 定义、迁移、CRUD、同步墓碑四类职责，拆分（按 entity 拆成 `src/lib/db/{sessions,messages,characters,world,...}.ts`）仍是收益最高的重构；继续往里加代码只会让后续迁移更难。

### 3.3 🟡 模块职责重叠（未见改动迹象）

- **`DataPanel.tsx`（备份/WebDAV/保留策略）与 `SimpleSettings.tsx`（也含备份导出/导入）功能重叠**，两者各走不同代码路径（Rust 事务 vs 前端工具），用户从入口难以区分该去哪操作。
- **`SimpleChat.tsx` 与 `DialogueNovel.tsx`** 共享 Composer / Markdown 渲染 / 流式文本等逻辑，但未抽出共享子组件。

这两项历史审查已指出，本次复核未发现相关重构，仍是待办。

### 3.4 🟢 合理的设计（不是重复，是证据）

- `MarkdownRender.tsx`（懒加载包装，9 行）vs `MarkdownRenderer.tsx`（实际实现）—— 合理分层。
- `WideShelfRail.tsx`（对话页内嵌宽屏书架）vs `Bookshelf.tsx`（首页书架）—— 场景分离。
- `src/types/index.ts` 集中管理所有共享类型；`@/` 路径别名覆盖度高，未见相对路径泛滥。
- `randomness/` 子目录（26 文件）作为独立子系统，边界清晰。

---

## 四、安全性现状

### 4.1 已验证修复 / 维持良好的项

| 项 | 验证方式 | 结论 |
|---|---|---|
| CSP 严格 | 读取 `tauri.conf.json` | `script-src 'self'`、`object-src 'none'`、`frame-ancestors 'none'`，未放宽 |
| 权限最小化 | 读取 `capabilities/default.json` | `fs:scope` 仅开放 `$APPDATA/**`、`$APPLOCALDATA/**`，未见 `$HOME/**` 过宽范围 |
| Markdown XSS 防护 | 读取 `MarkdownRenderer.tsx` | `rehypeRaw → rehypeSanitize(schema) → rehypeHighlight → rehypeMarkText` 顺序正确，`sanitizeSchema` 已启用 |
| 外链点击无响应 | 读取同一文件 | 已改为 `onClick` 拦截 + `openExternalUrl`（底层走 `@tauri-apps/plugin-shell` 的 `open()`），不依赖被 WebView 丢弃的 `target="_blank"` |
| 未使用的高风险后端命令 | 搜索 `lib.rs` | `http_list_cookies`（会把 cookie 明文返回前端）、`http_clear_cookies`、未用的 `FetchArgs` 结构体均已移除 |
| `webdav_request` 缺 URL scheme 校验 | 读取 `lib.rs` | **本轮已补**：只允许 http/https，非法协议直接报错，与 `http_fetch` 对齐（`lib.rs:234` 起） |
| 备份导入防注入 | 读取 `backup_import.rs` | 表名/列名编译期常量、`deny_unknown_fields`、事务内引用校验、失败整体回滚 |
| 日志里 Error 对象丢失堆栈 | 读取 `appLog.ts` | `safeStringify` 已加 `instanceof Error` 判断，正确输出 `{name, message, stack}` |
| WebDAV 备份下载 `JSON.parse` 无 try | 读取 `webdavClient.ts` | 原报告结论**不成立**：`JSON.parse` 在 try 内（第 312–316 行），失败提示"服务器可能返回了登录页"；`webdavSync.parseSyncFile` 同样有 try |
| hooks 依赖告警 | `npx eslint src` | **本轮已清零**：15 条 `exhaustive-deps` warning → 0；另有 2 处刻意保留的依赖写法加了 `eslint-disable` 与原因注释（项目内 `eslint-disable` 注释共 8 处，不等于"8 处警告"） |

### 4.2 仍存在的风险

| 等级 | 问题 | 说明 |
|---|---|---|
| 🟡 中 | **API Key 明文存储** | 同时存在于 SQLite（`providerStore` 持久化）和 `localStorage`（zustand persist 默认行为）。本地应用风险可接受，但 WebView 内一旦 XSS，密钥可被直接读取；长期建议改系统凭据管理器（Windows Credential Manager / `keyring` crate）。 |
| 🟡 低 | **WebDAV 允许 `http://` 明文传输，密码明文存 SQLite** | 账号密码若被写进 URL，存在进日志风险（日志已改为只打印域名，但传输层仍是明文可选项）。 |
| 🟢 低 | **`http_fetch` 不限制目标地址**（可访问 127.0.0.1 / 局域网） | 本地应用绕过 CORS 的必要设计，配合当前 Markdown 净化链路是可接受权衡；但需清楚这是"一旦有 XSS，密钥可被发往任意 https 地址"的风险敞口。 |

---

## 五、功能正确性：历史问题修复状态总览

项目在 2026-11-24（`CODE_REVIEW_FIXES.md`）和 2026-12-07（`CODE_REVIEW_20261207.md`）两轮做过代码级审查，共识别 11 项 P0、35+ 项 P1、6 项安全问题。逐项抽样复核（结合 `CHANGELOG.md` 与源码）现状如下。

### ✅ 已确认修复

| 问题 | 原始风险 | 验证依据 |
|---|---|---|
| 工具调用参数被截断（联网搜索随机失败） | 联网搜索经常报错 | `CHANGELOG` 2026-11-24 起多轮修复；`CODE_REVIEW_FIXES.md` 注明"第 1–4、6–12 项已修复" |
| `thinking` 参数导致严格接口 400 | 部分模型无法对话 | 同上 |
| 点"停止"无法真正中止请求，仍消耗 token | 流式请求无法取消 | `lib.rs` 已实现 `CancellationToken` + `token_for()` |
| 工具调用后角色扮演上下文全部丢失 / 并发重复请求 | 多轮工具调用后上下文丢失 | `CHANGELOG` 记录 `runTurn` 式重构 |
| 回收站恢复规则书丢失词条 | 数据丢失 | 已有历史修复记录 |
| 备份导入无事务保护，可能覆盖/丢失 WebDAV 账号 | 数据丢失 | `db.ts` 的 `syncMerge`（第 2336–2342 行）已带 `mode: "sync"`，与备份导入共用同一 Rust 事务 |
| 外链点击无响应 | 功能失效 | 第 4.1 节已核实 |
| WebDAV 同步丢失规则书"注入配置"（`injection` 列） | 数据丢失/配置丢失 | `db.ts` 中 `injection` 已贯穿 schema、CRUD、序列化 |
| 角色状态（称呼/态度/已知/未决）不在备份与同步范围 | 换机/恢复后清零 | `backup_import.rs` 已有 `character_states` 表定义与单测；`snapshotConversations` 已含 `characterStates` |
| 运行日志里 Error 对象序列化成 `{}` | 排障困难 | 第 4.1 节已核实 |
| 三个无调用方的高风险后端命令 | 攻击面/维护负担 | 第 4.1 节已核实 |
| `npm test` 未接入 package.json | 测试不便执行 | `package.json` 已有 `"test": "node scripts/test.mjs"` |
| Markdown 行内代码误判、`rehype-sanitize` 缺失 | XSS + 渲染错误 | 第 4.1 节已核实 |
| `db.ts` 反向依赖 `useUIStore` | 分层破坏、单测需 mock | **本轮已修复**（见 3.1） |
| `webdav_request` 缺协议校验 | 可访问本地协议 | **本轮已修复**（见 4.1） |
| 15 条 `exhaustive-deps` 告警 | 依赖不完整/潜在闭包陈旧 | **本轮已清零**（见 4.1） |

### ⚠️ 仍待处理

| 优先级 | 问题 | 位置 | 备注 |
|---|---|---|---|
| 🟠 | `db.ts` 2,349 行未拆分 | `db.ts` 全文件 | 见 3.2 节，收益最高的重构 |
| 🟠 | `lib/` 下 8 个文件运行时依赖 store（编排逻辑放在工具层） | `contextCompress` / `debugExport` / `connectProvider` / `startAdventure` / `settingsBackup` / `styleScopeMigration` / `apiMessageBuilder` / `randomness/autoCast` | 见 3.1 节，建议迁往 `src/services/` |
| 🟡 | DataPanel / SimpleSettings 备份功能重叠 | 见 3.3 节 | UI/IA 层问题，不影响数据正确性 |
| 🟡 | Schema 三处定义未收敛（`db.ts` / `backup_import.rs` TABLE_SPECS / Rust 测试 CREATE TABLE） | 多文件 | 实测 `db.ts` 19 处 `CREATE TABLE`（含一张迁移临时表），Rust 测试区 11 处手写建表；新增列容易漏改 |
| 🟡 | `deleteSessionCascade` 多条独立 DELETE 无事务 | `db.ts:648` | 子表先删、`sessions` 最后删，且 `initDb` 启动时有孤儿清理兜底，半删除只会留孤儿、不会误删活会话；改单事务需新增 Rust 命令，可延后 |
| 🟢 | id 生成风格不统一（`Date.now()+random` vs `crypto.randomUUID()`） | 多处 | 无兼容性问题，建议统一 |
| ⚪ | `backfillSourceArchive` 无条件覆盖原卷档案是否为预期设计 | `sessionStore.ts:471` | 设计取舍，需产品侧确认，不作为缺陷 |

### 原报告中已被复核推翻的三项

1. **"Rust 侧新增行为缺单测"**：`backup_import.rs` 实际已有 13 条 `#[tokio::test]`，`number_in_text_column_round_trips_as_text`、`dangling_optional_reference_rejected_in_backup_import`、`missing_parent_reference_rolls_back`、`oversized_table_is_rejected` 正好覆盖数值 TEXT 落盘、可选引用校验、父引用回滚、导入行数上限。
2. **"`webdavClient.ts` 的 `JSON.parse` 无 try"**：第 312–316 行已在 `try/catch` 内，错误文案为"云端文件不是有效 JSON（服务器可能返回了登录页，请检查地址和账号）"。
3. **"ESLint `exhaustive-deps` 尚有 8 处未清理"**：8 是项目内 `eslint-disable` 注释总数（含其他规则），不是剩余告警数；`eslint src` 现在为 0 error / 0 warning。

---

## 六、工程化评估

### 6.1 亮点

- **AGENTS.md 对 Android 打包坑点记录非常详尽**：明确指出"前端资源在编译期嵌入 `.so`，改前端后光复制 assets 不生效"，并给出完整 PowerShell 命令序列（NDK 环境变量、编译顺序、gradle 跳过项、签名回退条件）。
- **数据库工程化扎实**：`PRAGMA journal_mode=WAL` + `busy_timeout=5000`、`PRAGMA user_version` 驱动的版本化迁移、渐进式加载（会话列表只查轻量列，打开会话才 hydrate 大字段）、hydrateTasks 并发去重。
- **备份/同步走单一 Rust 事务**：先完整校验 → 单事务写入 → 外键校验 → 失败回滚，用 `mode` 参数把"备份导入"和"WebDAV 同步合并"收敛成一条路径。
- **历史审查沉淀完整**：`docs/` 下有系统审查记录（见附录），说明有持续的质量把控习惯。
- **文档透明度高**：README 的免责声明、品牌声明、发布渠道 SHA-256 校验值齐全。

### 6.2 待改进

- **测试覆盖面窄**：29 个 `.test.mjs`（220 条用例）全部集中在纯逻辑层（`lib/randomness`、`contextBudget`、`worldBookEngine` 等），**UI 组件（61 个）、11 个 Zustand store、Rust 的 HTTP/流式转发逻辑基本无测试**。备份导入已有 13 条 Rust 测试，可继续往"数据正确性关键路径"延伸（如 WebDAV 合并冲突场景）。
- **发布记录滞后**：`tauri.conf.json` 正确引用 `../package.json` 作为版本号单一来源；但 README 的 SHA-256 校验值对应 `0.2.2` 安装包，正文已注明"新版本发布后同步更新"，避免被误读为 `0.3.2` 的哈希。

### 6.3 已修复（原列为待改进）

- **包管理器口径已统一**：README 构建命令改为 `pnpm install` / `pnpm tauri:dev` / `pnpm tauri:build` / `pnpm build`，与 `package.json` 的 `packageManager` 和仓库唯一的 `pnpm-lock.yaml` 一致。

---

## 七、总评分

| 维度 | 评分 |
|---|---|
| 代码质量 | ⭐⭐⭐⭐☆ |
| 架构设计 | ⭐⭐⭐☆☆ |
| 安全性 | ⭐⭐⭐⭐☆ |
| 功能正确性（当前状态） | ⭐⭐⭐⭐☆ |
| 工程化 | ⭐⭐⭐⭐☆ |
| 测试覆盖 | ⭐⭐⭐☆☆ |

**总体评价**：这是一个质量明显高于"AI 一次性生成"水平的项目——关键证据是它有多轮真实的审查-修复-回归循环，绝大多数 P0 级问题（数据丢失、功能失效）已修复。当前最值得投入的不是"找新 bug"，而是**结构性债务清理**：`db.ts` 拆分、剩余 8 个文件的编排逻辑收编、三处 schema 定义统一。这三项改动量都不小，但都属于"现在改风险低、拖得越久风险越高"的技术债。

---

## 八、后续建议优先级清单

| 优先级 | 事项 | 类型 | 预估改动量 |
|---|---|---|---|
| 1 | `db.ts` 按 entity 拆分为 `src/lib/db/{init,schema,migrations,sessions,messages,characters,world,favorites,search}.ts` | 架构 | 中 |
| 2 | 把 8 个运行时依赖 store 的工具文件迁移到新建的 `src/services/` | 架构 | 中 |
| 3 | Schema 三处定义收敛到单一数据源（JSON schema 或从 Rust 常量生成前端类型） | 工程化 | 中 |
| 4 | API Key 迁移到系统凭据管理器（Windows Credential Manager / `keyring`） | 安全 | 中（需桌面+移动两端方案） |
| 5 | DataPanel 与 SimpleSettings 的备份功能收敛到统一入口 | UX/架构 | 中 |
| 6 | 补充 UI 组件与 store 层测试，覆盖至少核心用户路径 | 测试 | 中-大 |
| 7 | 确认 `backfillSourceArchive` 无条件覆盖是否为预期设计 | 产品确认 | 极小 |
| 8 | `deleteSessionCascade` 改为单事务（需新增 Rust 命令，走 `DbInstances` 的 pool；当前有孤儿清理兜底，可延后） | 数据一致性 | 中 |
| 9 | id 生成风格统一到 `crypto.randomUUID()` | 规范 | 小 |

> 已从清单移除并完成：`db.ts` 对 `useUIStore` 的依赖、`webdav_request` 协议校验、ESLint `exhaustive-deps` 告警、README 包管理器口径、Rust 新增行为单测（本就有 13 条）。

---

## 附录：本报告参考的项目内既有审查文档

1. `docs/AUDIT_REPORT_20261207.md` —— 项目结构/分层/巨型文件/安全/评分，2026-12-07
2. `docs/CODE_REVIEW_20261207.md` —— 代码级审查（Rust 后端、网络流式层、备份/同步、聊天主链路），2026-12-07
3. `docs/CODE_REVIEW_FIXES.md` —— 代码审查修复任务书（11 项 P0、35 项 P1、6 项安全问题），2026-11-24
4. `docs/UNUSED_PARAMS_AUDIT_20261207.md` —— 未使用参数专项审计，2026-12-07
5. `CHANGELOG.md` —— 修复状态的交叉验证依据

本报告的增量价值：对上述文档中标记为"待修复"的关键项逐一回到当前源码核实，区分"已修复 / 仍未修复 / 设计取舍 / 原报告误判"四类状态，并补充当前代码量统计与一份去重后的统一优先级清单。

---

## 复核修复记录（2026-12-07）

| 项 | 改动 | 文件 |
|---|---|---|
| WebDAV 协议校验 | `webdav_request` 增加 http/https 白名单，与 `http_fetch` 对齐 | `src-tauri/src/lib.rs` |
| 分层反向依赖 | `initDb` 支持 `onMigrationError` 回调；`db.ts` 不再 import `useUIStore`，提示由 `AppShell` 注入 | `src/lib/db.ts`、`src/components/Layout/AppShell.tsx` |
| ESLint 依赖告警 | 15 条 `exhaustive-deps` 全部处理：能安全补依赖的补齐，2 处刻意按数量/会话 id 触发的加注释与 `eslint-disable` | `StreamingText`、`AppShell`、`CharacterPanel`、`WorldPanel`、`ToolsPanel`、`EditDialog`、`ProviderConfig`、`useChat` |
| 渲染性能 | `ProviderDetail` 的 `fetchedModels[p.id] || []` 改为共享空数组常量，避免每次渲染生成新引用让 `useMemo` 失效 | `src/components/Settings/ProviderConfig.tsx` |
| README 口径 | 构建命令统一为 pnpm；SHA-256 表注明对应 0.2.2 | `README.md` |
| 报告校正 | 行数/文件数/测试数改为实测；推翻"Rust 缺单测""JSON.parse 无 try""ESLint 尚剩 8 处告警"三项错判；统一二表与总评分的架构评级 | 本报告 |

**验证结果**：`tsc --noEmit` 通过；`eslint src` 0 error / 0 warning；`npm test` 220/220 通过；`cargo test --lib` 13/13 通过；`cargo build` 成功；debug 窗口已用新构建启动。

*报告完。*
