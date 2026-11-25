# REPORT_UI_6_1（V1–V4 返工与 0.3.1）

对应：[REVIEW_UI_4.1-6.md](REVIEW_UI_4.1-6.md) 的四项返工
基线：0.3.0 / `ui-batch-6`
修复版本：0.3.1
验证：`pnpm typecheck` ✅ / `pnpm lint` ✅（0 error、17 个既存 warning）/ 24 个单元测试 ✅ / `pnpm build` ✅ / `pnpm tauri:build` ✅
tag：`ui-batch-6.1`、`v0.3.1`

## 提交

| 提交 | 内容 |
|---|---|
| cf8be35 | V1：回复长度只在「短」设 1024 上限 |
| b13dad6 | V2：视角与文风跟随故事；创作风格只覆盖温度/Top P；0.3.0 数据迁移 |
| 0c96026 | V3：待删消息/角色登记，退出前落盘，最多等 2 秒 |
| 90dd22a | V4：重复卷修复沿 parentId 迁走分支后续卷 |
| 本次文档提交 | 0.3.1 版本、CHANGELOG、README、返工报告 |

说明：V4 的 store 接入改动实际随 V2 提交 `b13dad6` 进入（与 V2 共用 `sessionStore.loadFromDb` 调用点，未强行拆 hunk），`90dd22a` 只含纯函数与测试；最终工作树一致。

## V1 回复长度被截断

| 验收项 | 结果 |
|---|---|
| 「短」 | ✅ `max_tokens = 1024` |
| 「适中」 | ✅ 不写 `max_tokens`，只保留约 300/沿用文风/1500 字的正文指令 |
| 「长」 | ✅ 不写 `max_tokens` |
| 旧接口不认字段 | ✅ 未新增字段，仍是原有 `max_tokens` |
| 经典界面 | ✅ 不追加回复长度上限，保持 0.2.2 行为 |
| 实测 | ✅ 中等长度请求抓包 `max_tokens` 为空；单测覆盖 short=1024、medium/long/classic=undefined |

改动：`simpleSettingsMap.maxTokensOfReplyLength` 只对 short 返回 1024；`useChat` 改为 undefined 才跳过。规划 6.5 与单测同步更新。

## V2 视角串到其他故事

| 验收项 | 结果 |
|---|---|
| 玩家视角不再切全局 | ✅ `startAdventure` 简洁模式不再 `setActivePreset("player-control")` |
| 故事保存视角/文风 | ✅ 新建玩家故事写入 `stylePresetId = "player-control"`；小说/自定义写入所选或随机文风 id |
| 请求使用故事文风 | ✅ 简洁模式按 `session.stylePresetId` 取预设；经典仍用全局预设 |
| 创作风格作用域 | ✅ 只覆盖 `temperature` / `top_p`（0.6/0.9、0.9/0.95、1.0/0.98），Top K、惩罚、输出风格仍取自故事文风 |
| 「已自定义」 | ✅ 只比较当前这一档的温度/Top P；其他档被改不影响；视角切换不再误报 |
| 0.3.0 故事迁移 | ✅ 首次启动若全局仍是 `player-control`，把 `kind != blank` 且未设置文风的故事固定为该值，再把全局恢复 `balanced`；`app_settings` 标记保证只跑一次 |
| 新建玩家故事实测 | ✅ 全局保持 `balanced`，新会话 `stylePresetId = player-control` |
| 迁移实测 | ✅ 将全局临时设为 player-control 后重载：9 个旧故事全部写入 player-control，全局恢复 balanced；随后已恢复测试前数据库 |
| 单测 | ✅ 覆盖风格参数、当前档自定义判定、简单/经典参数差异 |

已知边界：经典界面继续沿用全局预设，和 0.2.2 一致；简洁故事切到经典后不保证继续用故事文风（本批未改经典语义）。

## V3 退出丢失撤销期删除

| 验收项 | 结果 |
|---|---|
| 登记 | ✅ 消息删除、角色延迟删除都登记到模块级 `pendingWrites` |
| 撤销/超时/切换 | ✅ 撤销或到时提交时注销，不会重复执行 |
| 退出确认 | ✅ 桌面关窗「退出」与 Android 二次返回退出前统一 flush |
| 时间上限 | ✅ `flushPendingWrites` 默认 2 秒，整体 `Promise.race` 到点也必须退出 |
| 单测 | ✅ 全部执行、注销、单项失败不影响其他、卡住 60ms 超时返回 |
| 端到端实测 | ✅ 在故事里发送「V3退出测试」→ 删除这对消息 → 立即关窗并点「退出」；重启前查库，测试消息已不存在，只剩原开局两条 |

## V4 分支后续卷仍留在原书

| 验收项 | 结果 |
|---|---|
| 迁移对象 | ✅ 分支根 + 沿 `parentId` 找到的同 `chainId` 后代续卷 |
| 新 chainId | ✅ 整组使用分支根自己的 id |
| 标题 | ✅ 只给分支根加「· 另一条故事线」，后续卷标题不变 |
| 原书 latest | ✅ 单测构造 v1/v2/v3 + 分支 v3 + 分支后续 v4：迁移后原书 latest 仍是 v3，分支书 latest 是 v4 |
| 幂等 | ✅ 已 claimed 的会话不重复迁移 |

## 版本与文档

- `package.json` / `src-tauri/Cargo.toml` / `Cargo.lock` → 0.3.1。
- CHANGELOG 顶部新增「2026-11-24 · 0.3.1 修复」。
- 设置「使用指南」显示 `灵叙 Narra 0.3.1`，截图 `docs/ui/screens/batch6.1/01-version-0.3.1.png`。
- `docs/ui/README.md` 第 5、6 批状态更新为已返工 / 0.3.1。

## 0.3.1 安装包

| 格式 | 文件 | 大小 | SHA-256 |
|---|---|---|---|
| NSIS | `灵叙 Narra_0.3.1_x64-setup.exe` | 7,234,289 B（6.90 MB） | `FFB7B272ADEBFCE4275AEC4DE2DDD46EAA593522B72241A0C4947AE8AD525E9B` |
| MSI | `灵叙 Narra_0.3.1_x64_zh-CN.msi` | 9,134,080 B（8.71 MB） | `BBDC2257FE7282C0C9C2AA07ABBD9CFDDD2D3BD9647C72FA7ECB57154AABA03D` |

位于 `src-tauri/target/x86_64-pc-windows-msvc/release/bundle/{nsis,msi}/`。0.3.0 旧包保留可回退。

## Android 0.3.1

- 产物：`src-tauri/gen/android/app/build/outputs/apk/arm64/release/app-arm64-release.apk`
- 包名 `com.airp.app`，`versionName 0.3.1`，`versionCode 3002`，`minSdk 24`，`targetSdk 36`，仅 `arm64-v8a`
- 大小 25,737,666 B（24.55 MB）
- SHA-256 `352A267CF26CBDB9C4390A9F0AC2D839C1544A619D28ED95630A4DE128B7289D`
- 已重新编译 `.so` 以嵌入最新前端，APK 内确认包含 `lib/arm64-v8a/libairp_desktop_lib.so`
- 本版补丁：顶栏避让状态栏；同域请求至少间隔 2 秒；连接时优先用 flash/mini 探测模型
- 正式 keystore 签名已通过 `apksigner` 校验：`CN=AIRP, OU=Mobile, O=AIRP`，SHA-256 `62afc9ffd54501102d985544ddc77900e187ba52d6ddf9d6acb8f45a605de7ba`
- 真机验证（2026-11-25）：OPPO PLJ110 已安装 `versionCode 3002`，实际打开书架、对话页与故事设定面板，顶栏均在状态栏下方，不再被时间/信号栏压住；应用无本进程崩溃。
- 截图：[书架](screens/batch6.2/01-android-safe-area.png)、[对话页](screens/batch6.2/02-android-chat-safe.png)、[故事设定](screens/batch6.2/03-android-panel-safe.png)
- 真机未验证真实中转站的 flash 探测与 2 秒间隔：需要用户自己的密钥与实际服务，未在手机上发起计费请求。

## 未覆盖

1. 5 位小白可用性测试与 Android 真机仍按用户指示跳过，不因 0.3.1 补做。
2. V2 迁移只在本机 9 条旧故事上实跑；未构造包含已删除/锁定会话的极端数据。
3. V4 只做单测，没有在本机构造真实重复卷数据库跑 `loadFromDb`；修复逻辑在 store 加载路径已接入。
4. 经典模式与第 1–5 批旧清单未逐页重跑；改动只在简洁分支或保留旧回退。
