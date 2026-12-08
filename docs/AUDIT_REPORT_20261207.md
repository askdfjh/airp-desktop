# 灵叙 Narra 项目完整审查报告

**审查日期**：2026-12-07
**审查范围**：项目结构 / 分层架构 / 代码质量 / 安全性 / Rust 后端 / 工程化
**项目版本**：v0.3.2

---

## 一、项目概况

| 项 | 详情 |
|---|---|
| 类型 | Tauri 2 桌面 + Android 双端应用 |
| 前端 | React 19 + TypeScript 5 + Vite 8 + TailwindCSS 4 + Zustand 5 |
| 后端 | Rust (edition 2021) + reqwest + sqlx + tokio |
| 包管理 | pnpm 11 |
| 源文件数 | 167（.ts/.tsx） + 3（.rs） |
| Node 要求 | ^20.19.0 \|\| ^22.13.0 \|\| >=24 |

### 目录分布

```
src/                           文件数
├── lib/                         84   ← ⚠️ 最大模块，含工具+服务层
├── components/                  61   ← Chat/Settings/Home/Layout/Onboarding/Create/Connect/Sidebar/Library
├── stores/                      11   ← session / ui / provider / generation / world / character / mcp / create / onboarding / promptInjection / template
├── hooks/                        3   ← useChat / useAnimatedVisibility / useKeyboardShift
├── tools/                        2   ← builtinTools / search
├── providers/                    1   ← openai
├── presets/                      1   ← meowssiahNative
├── styles                        2   ← index.css + narra.css
├── types/                        1   ← index.ts（全部类型集中）
├── App.tsx
├── main.tsx
└── vite-env.d.ts

src-tauri/
├── src/lib.rs                    584 行   HTTP 命令 + 流式聊天 + cookie 管理
├── src/backup_import.rs        1209 行   备份导入事务 + 7 个 tokio 单元测试
├── src/main.rs                     5 行   入口，极薄 ✅
├── capabilities/default.json              ACL 权限最小化 ✅
├── tauri.conf.json                       CSP 严格 ✅
└── gen/android/                           安卓工程（gitignore 不入库）
```

### 构建验证快照

| 检查 | 结果 |
|---|---|
| `tsc --noEmit` | ✅ 0 errors |
| `eslint src` | ✅ 0 errors, 15 warnings（全部 `react-hooks/exhaustive-deps`） |
| 测试文件 | ✅ 28 个 `.test.mjs`（pure-lib 层）+ 7 个 Rust tokio 测试 |
| import 风格 | ✅ `@/` 别名 492 处，相对路径 122 处（仅目录内部） |
| TODO/FIXME | 4 处（非泛滥） |

---

## 二、分层架构违规（🔴 P0-P1）

### P0-1. `lib/` 层反向依赖 `stores`

**正常分层**：`components → stores → lib → types`

**实际情况**：`lib/` 层有 **15+ 文件**直接 import Zustand store hooks。这意味着 `lib/` 不再是纯工具层，而是混入了应用服务层。

#### 最严重：`db.ts` 一处反向依赖

| 文件 | 行号 | 引用 | 用途 |
|---|---|---|---|
| `src/lib/db.ts` | L6 | `import { useUIStore } from "@/stores/uiStore"` | 数据库迁移失败时弹通知 |
| `src/lib/db.ts` | L394 | `useUIStore.getState().notify(...)` | 迁移 catch 块里调用一次 |

**风险**：DB 是应用最底层，反向依赖 UI 状态 store 违反单向依赖原则。这使得：
- 无法在 store 之外初始化 DB（store 还没创建）
- 单元测试必须 mock Zustand
- 未来重构时会形成循环依赖

**建议修法（改动极小）**：把迁移逻辑从 `initDb()` 拆出 `runMigrations(db, version)` 纯函数，让调用方（main.tsx 或某个 store）来决定是否通知用户。`db.ts` 里删掉 `useUIStore` import。

#### 完整 lib→stores 依赖清单

| 文件 | 导入的 store | 严重度 |
|---|---|---|
| `db.ts` | `useUIStore` | 🔴 **最严重** |
| `contextCompress.ts` | session + provider + ui + world（4 个） | 🟠 编排层 |
| `startAdventure.ts` | session + provider + ui + onboarding + world + character + generation（7 个） | 🟠 编排层 |
| `settingsBackup.ts` | provider + ui + generation + promptInjection + world + template + character + mcp + session（8 个） | 🟡 备份快照合理 |
| `debugExport.ts` | session + provider + world + generation + ui + promptInjection（6 个） | 🟡 同上 |
| `styleScopeMigration.ts` | generation + session + ui（3 个） | 🟡 一次性迁移工具 |
| `autoCast.ts` | provider（1 个） | 🟡 业务逻辑 |
| `connectProvider.ts` | provider（1 个） | 🟡 同上 |
| `characterExtract.ts` | createStore 类型（仅 `import type`） | ✅ 类型导入可接受 |
| `worldExtract.ts` | createStore 类型（仅 `import type`） | ✅ 同上 |
| `simpleSettingsMap.ts` | uiStore 类型（仅 `import type`） | ✅ 同上 |

**结论**：前 6 个文件（运行时 store 调用）应迁移到新目录 `src/services/`，`lib/` 回归纯函数层。`characterExtract.ts` / `worldExtract.ts` / `simpleSettingsMap.ts` 只导入类型，保留在 lib 没问题。

---

### P1-1. `db.ts` 巨型文件（2321 行）

| 区间 | 内容 | 行范围 |
|---|---|---|
| Schema | CREATE TABLE + 索引（约 16 张表） | L24-L~350 |
| 迁移 | MIGRATIONS 数组 + runMigrations + 升级循环 | L~350-L400 |
| preset | PRESET_WORLD_BOOKS 加载 | L1960 |
| CRUD | sessions / messages / characters / worldBooks / favorites 等全部增删改查 | L400-L2300 |
| 工具函数 | search / 清理 / 批量插入 | 分散 |

**建议拆分**：
```
src/lib/db/
├── index.ts          — 对外统一导出 barrel
├── init.ts           — initDb + runMigrations
├── schema.ts         — 所有 CREATE TABLE SQL + PRAGMA
├── migrations.ts     — MIGRATIONS 数组
├── sessions.ts       — loadSessions / insertSession / updateSession / ...
├── messages.ts       — loadMessages / insertMessage / deleteMessage / ...
├── characters.ts     — 角色卡 CRUD
├── world.ts          — worldBooks / worldBookEntries / world_rules
├── favorites.ts
├── search.ts
└── types.ts          — 本模块内部 DBRow 映射类型
```

`db.ts` 当前被 sessionStore / worldStore / characterStore / useChat / contextCompress 等多个模块引用，拆分后对外接口保持不变（barrel re-export）即可平滑迁移。

---

## 三、🟠 巨型文件榜单（>600 行，共 14 个）

| 排名 | 行 | 文件 | 定位 | 拆分建议 |
|---|---|---|---|---|
| 1 | 2321 | [db.ts](file:///c:/Users/OOTD/airp-desktop/src/lib/db.ts) | DB 全栈 | 按 entity 拆（见 P1-1） |
| 2 | 1692 | [preset_worldbooks.ts](file:///c:/Users/OOTD/airp-desktop/src/lib/preset_worldbooks.ts) | 硬编码世界书数据 | 拆成多文件 preset 或 JSON |
| 3 | 1502 | [useChat.ts](file:///c:/Users/OOTD/airp-desktop/src/hooks/useChat.ts) | 聊天主 hook | 拆 chatStream / chatComposer / messageLifecycle |
| 4 | 1369 | [ProviderConfig.tsx](file:///c:/Users/OOTD/airp-desktop/src/components/Settings/ProviderConfig.tsx) | 服务商设置面板 | 拆 ProviderForm / ModelPicker / TestConnection |
| 5 | 1209 | [backup_import.rs](file:///c:/Users/OOTD/airp-desktop/src-tauri/src/backup_import.rs) | 备份导入事务 | 内部已分模块，暂时 OK |
| 6 | 1118 | [DialogueNovel.tsx](file:///c:/Users/OOTD/airp-desktop/src/components/Chat/DialogueNovel.tsx) | 对话小说视图 | 与 SimpleChat 抽共享子组件 |
| 7 | 807 | [DataPanel.tsx](file:///c:/Users/OOTD/airp-desktop/src/components/Settings/DataPanel.tsx) | 备份/恢复 | 见 P2-1 重叠问题 |
| 8 | 773 | [SimpleChat.tsx](file:///c:/Users/OOTD/airp-desktop/src/components/Chat/SimpleChat.tsx) | 自由聊天视图 | 同上 |
| 9 | 758 | [SimpleSettings.tsx](file:///c:/Users/OOTD/airp-desktop/src/components/Settings/SimpleSettings.tsx) | 设置面板 | 见 P2-1 |
| 10 | 688 | [SessionPopup.tsx](file:///c:/Users/OOTD/airp-desktop/src/components/Chat/SessionPopup.tsx) | 会话管理 popup | — |
| 11 | 652 | [WelcomeApiSetup.tsx](file:///c:/Users/OOTD/airp-desktop/src/components/Layout/WelcomeApiSetup.tsx) | 欢迎引导 | — |
| 12 | 631 | [CreateModeView.tsx](file:///c:/Users/OOTD/airp-desktop/src/components/Create/CreateModeView.tsx) | 创建向导 | — |
| 13 | 614 | [CharacterPanel.tsx](file:///c:/Users/OOTD/airp-desktop/src/components/Settings/CharacterPanel.tsx) | 角色设置 | — |
| 14 | 610 | [sessionStore.ts](file:///c:/Users/OOTD/airp-desktop/src/stores/sessionStore.ts) | 会话 store | 内部按功能块分区，可接受 |

**整体统计**：167 源文件中，46 个超过 300 行，14 个超过 600 行。

---

## 四、🟡 模块重叠与边界模糊

### P2-1. 设置面板备份功能重复

`DataPanel.tsx`（807 行）和 `SimpleSettings.tsx`（758 行）**都实现了备份/导出/导入 UI**：

| 能力 | DataPanel | SimpleSettings |
|---|---|---|
| 本地备份导出（可加密） | ✅ | ✅ 也有 |
| 备份文件导入 + 解密 | ✅ | ✅ 也有 |
| WebDAV 同步 | ✅ | ❌ |
| 保留策略 | ✅ | ❌ |
| 模型/API key/生成参数设置 | ❌ | ✅ |

两个文件各自走不同的调用路径（Rust 事务 vs settingsBackup 工具），但用户从设置入口很难区分该去哪里操作。**建议**：备份/导入全部收敛到 `DataPanel`，`SimpleSettings` 只保留纯粹的配置字段面板。

### P2-2. Chat 目录两个大组件职责分离 + 内部重复

| 文件 | 行 | 职责 |
|---|---|---|
| `SimpleChat.tsx` | 773 | 自由聊天模式 |
| `DialogueNovel.tsx` | 1118 | 故事模式 |

两者**共享**：Composer 工具栏、MarkdownRender 消息渲染、流式文本组件、空状态逻辑。**各自**：根据 `session.kind` 路由。

**建议**：抽出 `MessageView.tsx`（消息列表 + 渲染）、`ChatToolbar.tsx`（工具栏）、`ChatEmptyState.tsx`（空状态）三个共享组件，两个场景各自只组装差异部分。

---

## 五、🟢 命名/结构合理项（不是问题，是证据）

### 5.1 不是重复，是合理设计

| 看似重复的文件对 | 实际关系 | 结论 |
|---|---|---|
| `MarkdownRender.tsx` vs `MarkdownRenderer.tsx` | Render 是 9 行的 `React.lazy(Suspense)` 包装，Renderer 是实际实现 | ✅ 懒加载入口 + 实现，健康 |
| `WideShelfRail.tsx` vs `Bookshelf.tsx` | WideShelfRail 是宽屏常驻侧边栏（对话页内嵌），Bookshelf 是首页书架 | ✅ 场景分离 |
| `SimpleChat.tsx` vs `DialogueNovel.tsx` | 自由聊天 vs 故事模式，session.kind 路由 | ✅ 场景分离，但内部有重复（P2-2） |
| `freeChatCopy.ts`（10 行） | 只有常量文案，注释说"差异集中可见" | ✅ 不是废弃文件 |
| `db.ts` vs Rust `backup_import.rs` | 前端 CRUD vs 后端备份事务，完全不同层级 | ✅ 不重复 |

### 5.2 做得好的结构

- ✅ `src/types/index.ts` 所有共享类型集中
- ✅ `src-tauri/src/main.rs` 仅 5 行（`airp_desktop_lib::run()`）
- ✅ `randomness/` 子目录（25 文件）独立子系统边界清晰
- ✅ `@/` 路径别名覆盖 112 文件（492 处），无相对路径泛滥
- ✅ 无 Barrel index.ts 泛滥（仅 types/index.ts）
- ✅ Rust 端 `backup_import.rs` 内含 7 个 tokio 单元测试
- ✅ 测试目录命名与源文件对齐（`contextBudget.test.mjs` → `contextBudget.ts`）
- ✅ Zustand store 用 `persist` middleware + 明确 version + migrate

---

## 六、🔒 安全性审查

### 做得好的

| 项 | 证据 |
|---|---|
| CSP 严格 | `tauri.conf.json` 禁用 inline-script、object-src、frame-ancestors |
| 权限最小化 | `capabilities/default.json` 限制 fs 到 $APPDATA/$APPLOCALDATA 范围 |
| Rust 端 URL 白名单 | `http_fetch` 仅允许 http/https |
| Rust 端响应体大小 | 20MB 上限防 DoS |
| Cookie header 忽略 | Rust 端主动跳过用户传入的 Cookie |
| 备份加密 | WebCrypto PBKDF2-GCM，随机 IV/Salt |
| 备份导入防注入 | serde `deny_unknown_fields`、SQL 标识符白名单、外键完整性校验 |

### 可改进

| 等级 | 项 | 证据 |
|---|---|---|
| 🟡 P2 | API Key 明文存储 SQLite（本地应用可接受，但设备 root 可直接读） | `src/lib/providerStore.ts` persist 默认行为 |
| 🟡 P2 | API Key 同时存在于 localStorage（zustand persist），可被 WebView 内 XSS 读取 | providerStore 的 persist middleware 默认保存整个 store state |
| 🟡 P2 | `webdav_request` 无 URL scheme 校验（对比 `http_fetch` 有） | `src-tauri/src/lib.rs` L256-L307 |
| 🟢 P3 | Rust 端用 `println!` 打日志，无统一日志系统 | `lib.rs` 多处 `println!` |

---

## 七、🟢 工程化亮点

| 项 | 说明 |
|---|---|
| TypeScript 严格模式 | 全部通过 tsc --noEmit |
| ESLint 干净 | 0 errors，15 warnings（全部 hooks 依赖数组） |
| 渐进式 DB 加载 | 会话列表只查轻量列，打开会话才 hydrate archive/summary/contextIndex |
| hydrateTasks Map 去重 | 同一会话并发调用只发一次 DB 请求 |
| WAL + busy_timeout | `PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;` |
| 备份导入事务 | 先完整校验 → 单事务写入 → 外键校验 → 失败回滚 |
| DB 迁移版本化 | `PRAGMA user_version` + MIGRATIONS 数组 |
| Zustand persist version + migrate | providerStore v0→v1 一次性净化旧数据 |
| 流式聊天中断 | CancellationToken + 120s 读超时兜底 |
| Android 端资源处理 | generate_context! 编译期嵌入 .so（AGENTS.md 完整记录） |

---

## 八、🟡 Schema 三处定义需要同步

Rust 端和前端对同一套表结构各自维护了 schema 定义：

| 定义位置 | 形式 | 覆盖范围 |
|---|---|---|
| `src/lib/db.ts` L24-L~350 | `CREATE TABLE IF NOT EXISTS` SQL | 全部 16 张表 + 迁移 |
| `src-tauri/src/backup_import.rs` L38-L540 | `TABLE_SPECS` 常量数组（表名、列、默认值） | 14 张表（备份覆盖范围） |
| `src-tauri/src/backup_import.rs` L1049-L1074 | Rust 单元测试里的 CREATE TABLE | 8 张测试表 |

**风险**：新增列时很容易漏改某一处。**建议**：抽取单一数据源（JSON schema 或 Rust build script 从一处生成）。

---

## 九、🟢 待办清单汇总（4 处）

| 文件 | 用途 | 结论 |
|---|---|---|
| `src/lib/randomness/drawHistory.ts` | HACK 标记 | 内部技术债，可接受 |
| `src/types/index.ts` | @deprecated 字段 | 明确标记的废弃 API，正确 |
| `src/lib/friendlyError.ts` | TODO | 待完善错误映射 |
| `src/hooks/useAnimatedVisibility.ts` | HACK | 内部实现注释 |

不是泛滥的技术债，属于正常项目演化痕迹。

---

## 十、🟢 id 生成风格（小问题）

| 位置 | 写法 |
|---|---|
| `createBlankSession` / `branchFromMessage` | `'s_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8)` |
| `createContinuationSession` / `createRoleplaySession` | `crypto.randomUUID()` |

**建议**：全部统一到 `crypto.randomUUID()`。无兼容性问题。

---

## 十一、总结评分

| 维度 | 评分 | 说明 |
|---|---|---|
| **代码质量** | ⭐⭐⭐⭐⭐ | tsc 全过，ESLint 干净，hooks warning 极少 |
| **架构设计** | ⭐⭐⭐⭐ | 组件按场景分组好、渐进式加载、续集/归档/收藏链路完整；但 `lib/` 层混入服务层，分层模糊 |
| **安全性** | ⭐⭐⭐⭐ | CSP 严格 + Rust 端防护到位 + 备份加密；API Key 双存储可改进 |
| **可维护性** | ⭐⭐⭐ | db.ts 巨型文件、schema 三处定义、lib→stores 反向依赖是主要技术债 |
| **工程化** | ⭐⭐⭐⭐ | WAL、迁移版本化、事务导入、AGENTS.md 完整记录安卓构建坑 |
| **测试** | ⭐⭐⭐ | 28 个 pure-lib 测试 + 7 个 Rust tokio 测试，但 store/components 层无测试 |

---

## 十二、修复优先级

| 优先级 | 编号 | 问题 | 改动量 | 风险 |
|---|---|---|---|---|
| 🔴 P0 | P0-1 | `db.ts` → `useUIStore` 反向依赖（L6, L394） | 小 | 低 |
| 🟠 P1 | P1-1 | `db.ts` 2321 行拆分 | 中 | 中 |
| 🟠 P1 | P1-2 | `lib/` 层反向依赖 stores 的 6 个文件迁移到 services/ | 中 | 低 |
| 🟡 P2 | P2-1 | DataPanel + SimpleSettings 备份功能收敛 | 中 | 低 |
| 🟡 P2 | P2-2 | SimpleChat + DialogueNovel 抽共享子组件 | 中 | 低 |
| 🟡 P2 | P2-3 | Schema 三处定义统一 | 中 | 中 |
| 🟡 P2 | P2-4 | API Key 从 localStorage 移除 | 小 | 中 |
| 🟡 P2 | P2-5 | preset_worldbooks.ts 拆分成多文件 | 小 | 低 |
| 🟡 P2 | P2-6 | webdav_request 补 URL scheme 校验 | 小 | 低 |
| 🟢 P3 | P3-1 | id 生成统一为 `crypto.randomUUID()` | 极小 | 无 |
| 🟢 P3 | P3-2 | 15 处 hooks warning 清理 | 极小 | 无 |
| 🟢 P3 | P3-3 | Rust 端 println! → tracing | 小 | 低 |

---

*报告完。所有结论基于本次会话内实际工具调用验证（Glob / Read / Grep / Shell）。所有文件引用均可点击跳转。*
