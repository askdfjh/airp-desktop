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

## 0.3.1 安装包（含 W1–W3 复验补丁）

| 格式 | 文件 | 大小 | SHA-256 |
|---|---|---|---|
| NSIS | `灵叙 Narra_0.3.1_x64-setup.exe` | 7,236,931 B（6.90 MB） | `8B7DA7A589B40EB5691A4BC50DB56D850ADD20AAF9E6AEDC393EB4EFF9EC77ED` |
| MSI | `灵叙 Narra_0.3.1_x64_zh-CN.msi` | 9,134,080 B（8.71 MB） | `4741016A9AC94A463CED5D079AA8C51C14387916641779BCB3AF51179B555E22` |

位于 `src-tauri/target/x86_64-pc-windows-msvc/release/bundle/{nsis,msi}/`。0.3.0 旧包保留可回退。

## Android 0.3.1（含 W1–W3 复验补丁）

- 产物：`src-tauri/gen/android/app/build/outputs/apk/arm64/release/app-arm64-release.apk`
- 包名 `com.airp.app`，`versionName 0.3.1`，`versionCode 3002`，`minSdk 24`，`targetSdk 36`，仅 `arm64-v8a`
- 大小 25,737,982 B（24.55 MB）
- SHA-256 `E6701E78591ECBB026213DC2B28DA2D0F17C8407A2A8F22B65D51571CEC4E443`
- 已重新编译 `.so` 以嵌入最新前端，APK 内确认包含 `lib/arm64-v8a/libairp_desktop_lib.so`
- 本版补丁：顶栏避让状态栏；同域请求至少间隔 2 秒；连接时优先用 flash/mini 探测模型；W1–W3
- 正式 keystore 签名已通过 `apksigner` 校验：`CN=AIRP, OU=Mobile, O=AIRP`，SHA-256 `62afc9ffd54501102d985544ddc77900e187ba52d6ddf9d6acb8f45a605de7ba`
- 真机验证（2026-11-25）：OPPO PLJ110 已用 `adb install -r` 覆盖安装同一 `versionCode 3002`，保数据升级成功；实际打开书架、对话页、故事设定面板、简洁设置、连接页、经典设置与经典关于页，顶栏均在状态栏下方；应用无本进程崩溃。
- 截图：[书架](screens/batch6.2/01-android-safe-area.png)、[对话页](screens/batch6.2/02-android-chat-safe.png)、[故事设定](screens/batch6.2/03-android-panel-safe.png)、[简洁设置](screens/batch6.2/04-android-settings-safe.png)、[连接页](screens/batch6.2/05-android-connect-safe.png)、[经典设置](screens/batch6.2/06-android-classic-settings-safe.png)、[经典关于](screens/batch6.2/07-android-classic-about-safe.png)
- 真机未验证真实中转站的 flash 探测与 2 秒间隔：需要用户自己的密钥与实际服务，未在手机上发起计费请求。

## W1–W3 复验补丁（2026-11-25）

| 编号 | 结果 | 改动与验证 |
|---|---|---|
| W1 | ✅ | `useChat` 的生成参数统一改为 `presetForStory(storyPreset, activeGenPreset)`：故事显式绑定的文风优先，未绑定才回落全局；经典/简洁不再分叉。新增单测确认经典模式读取故事温度/Top P |
| W2 | ✅ | `migrateStyleScopeOnce` 先看 `uiMode`：只有简洁模式执行「固定旧故事 + 全局恢复 balanced」；经典模式直接返回，不迁移、不重置、也不写完成标记。新增单测覆盖两种模式 |
| W3 | ✅ | 安卓统一 `--android-safe-top = max(28px, env(safe-area-inset-top))`；覆盖书架/设置顶栏、对话头、故事面板、连接页、经典信息条/场景条/开局条/压缩条、经典设置页头、旧返回按钮、创建模式与创建历史/预览、欢迎配置页。真机逐页截图见上 |

补充说明：

- W2 对「已经在旧版完成迁移」的设备不做自动回滚：旧版没有保存迁移前的全局文风，无法可靠还原用户原值；强行改回会覆盖用户后来主动选的设置。本补丁保证后续升级不再改经典用户的全局文风。
- 本轮集中验证：`pnpm typecheck` ✅；`pnpm lint` 0 error / 17 个既存 warning；33 个单测 ✅；`pnpm build` ✅；`pnpm tauri:build` ✅；Android cargo + gradle `assembleArm64Release` ✅。
- 桌面 NSIS/MSI 已用同一代码重新打包，替换上方安装包表中的旧文件。

## R2 界面与交互修复（2026-11-25，0.3.2）

| 编号 | 结果 | 改动与验证 |
|---|---|---|
| R2-1 安卓返回 | ✅ 真机 | `SimpleChat` 无弹层时不再无条件回书架、返回 `false`，交给 `AppShell` 处理设置/连接等覆盖层；设置页按「模型弹层 → 备份密码/说明 → 加密/恢复确认 → 风格确认」逐层关闭；同步向导逐级后退；创建模式先关模型菜单、引导、历史、预览；素材库回书架；欢迎配置退回欢迎首页；高级设置/使用指南回设置主页。真机 `adb shell input keyevent 4` 验证：备份说明弹层只关弹层、设置回书架、高级设置回设置主页、素材库回书架、对话回书架。 |
| R2-2 更换模型 | ✅ 真机 | 「更换」列出当前服务 `models`（过滤非对话模型），点击即 `setActiveModel` 并提示「已切换到 xxx」；空列表提示模型缺失；「重新填写密钥」保留为弹层底部次要入口。真机点击后服务行变为 `gemini-3.8-flash` 并出现切换 toast。 |
| R2-3 备份项可见 | ✅ 界面（导出有残留） | 点「备份到文件」先弹说明，列出 11 个打包项目（不含废弃 `worldRules`）与中文标签，并注明包含 API 密钥、下一步可设密码。真机已确认列表、系统保存器、默认文件名 `灵叙备份-2026-11-25.json`；首次旧代码导出成功生成 232,190 B JSON。改用过滤后的 `backupItems` 后，OPPO 文件选择器返回的 `content://` 地址在写入 232 KB 时卡住（文件保持 0 B、界面转圈），`writeTextFile`、追加模式、`open` 非截断模式均未绕开，暂列为已知限制。 |
| R2-4 高级设置与字体 | ✅ 真机 | `ProviderConfigPanel` 新增 `chromeless`，只渲染分区内容；简洁 `AdvancedSettings` 使用新顶部返回、搜索、正文字体与分区标签；经典设置也改用同一套顶部标签/字体工具条，去掉旧底部图标导航。新增 `readerFont: system/serif/kai`，默认 `system`，用 `--reader-font` 驱动正文、旁白、助手气泡与输入框；「系统默认」落到本机 `--font`。真机设置页确认「正文字体 / 系统默认 / 宋体 / 楷体」，默认选中系统默认；高级设置确认返回、搜索框、字体段与横向标签。单测覆盖字体栈。 |
| R2-5 双指缩放 | ✅ 代码 | viewport 改 `maximum-scale=1.0, user-scalable=no`；`main.tsx` 拦截双指 `touchmove` 与 `gesturestart/gesturechange`；`html` 设 `touch-action: pan-x pan-y`，保留单指滚动。真机无多指注入手段，未做捏合实测。 |
| R2-6 更多菜单点空白 | ✅ 真机 | `.nx-chat-head` 的 `backdrop-filter` 会为 fixed 后代创建包含块，原遮罩只覆盖头部；现用 `createPortal` 把遮罩挂到 `body`，`.nx-menu-backdrop--head` 置于顶栏之下。真机点正文空白后菜单关闭。 |
| R2-7 输入提示 | ✅ 真机 | `FREE_CHAT_PLACEHOLDER`、`Composer`、`DialogueNovel` 统一为「可以描述行为，也可以直接对话…」；忙碌时显示「AI 正在回复...」。真机空白对话底部已显示新提示。 |

集中验证：`pnpm typecheck` ✅；`pnpm lint` 0 error（15 个既有 warning）；`node --test tests/*.test.mjs` 49 项 ✅；`pnpm build` ✅；Android `cargo build --release --target aarch64-linux-android` ✅；Gradle `clean assembleArm64Release` ✅；`pnpm tauri:build` ✅。

真机复测（2026-11-25）：OPPO PLJ110（`3B15B501YP200000`）用 `adb install -r` 覆盖安装 0.3.2（versionCode 3003），旧会话与故事保留；逐项确认字体、换模型、备份项目列表、系统返回、更多菜单、输入提示。截图见 `docs/ui/screens/batch6.2/r2-*`。

本轮限制：安卓系统返回只验证 `keyevent 4`，未在全面屏手势导航下逐项滑动；双指缩放无多指注入手段；安卓备份导出在 OPPO 文件选择器的 `content://` 写入仍会卡住（见 R2-3）。

## 开局随机性与自动匹配修复（2026-11-25）

- AI 即兴：删除 `getCompatibleTropes(...).slice(0, 3)`，改为完整兼容池随机选一个叙事引擎；每次 AI 开局再生成独立的场景/处境/异动/关系简报，带近期去重，避免连续开局落回同一模板。
- “随便来一个”：频道、题材、世界底座、基础规则块全部随机；第一幕固定走 AI 随机简报，不再从预设场景池抽一个冒充随机；不再暗中随机绑定用户角色卡。
- 自动文风：新增题材→预设映射，不再 `Math.random()` 抽；玩家视角固定 `player-control`。故事设置显示“自动匹配 · 实际文风”，正文提示词与采样参数共用同一解析。
- 主角性别：频道优先级改为“用户明确选择 > 题材专属频道 > 世界推断”；男频固定男主、女频固定女主，随机名字只作称呼，不再让 AI 按名字反推性别。名字池按男女拆分，切换频道自动重抽，手动改名不覆盖。
- 验证：typecheck ✅；lint 0 error（15 个既有 warning）；`node --test tests/*.test.mjs` 57 项 ✅（新增 8 项覆盖完整题材池、简报去重、文风映射、频道优先级、性别锁定、名字池）；`pnpm build` ✅；Android `.so` 重编 + Gradle `clean assembleArm64Release` ✅。
- 真机验证：OPPO PLJ110 覆盖安装后，“随便来一个”生成《长丰夜雨》（雨夜宗祠、权谋烂摊子），女频娱乐圈生成《浮华暗战》（化妆间被临时换角、主角“如意”），女频情感生成《豪门交易》（顶层餐厅相亲、主角“谢蘅”），男频重生小说视角生成《重返高考前夜》（第三人称“顾南川”），四个开局场景、人物与叙事结构均不同；小说视角故事设置显示“自动匹配 · 长篇叙事”。截图见 `docs/ui/screens/batch6.2/r3-*`。

## 0.3.2 安装包（含 R2）

| 格式 | 文件 | 大小 | SHA-256 |
|---|---|---|---|
| NSIS | `灵叙 Narra_0.3.2_x64-setup.exe` | 7,261,243 B（6.92 MB） | `3EF93967F8115E92548607B936B43000D19751C765F1BDCBBC6F31A684472D26` |
| MSI | `灵叙 Narra_0.3.2_x64_zh-CN.msi` | 9,191,424 B（8.76 MB） | `F1398F469A16A643B8D8EEA5D7F5393A883F048D3BD40D5647D3ADE61D0DA65A` |

## Android 0.3.2（含 R2）

- 产物：`src-tauri/gen/android/app/build/outputs/apk/arm64/release/app-arm64-release.apk`
- 包名 `com.airp.app`，`versionName 0.3.2`，`versionCode 3003`，仅 `arm64-v8a`
- 大小 26,218,488 B（25.00 MB）
- SHA-256 `DD075C3D8FDDB82AE4792334F151424998E45C7DC9C6E0E33C4C691ADDBBA933`
- 已重新编译 `.so` 并确认 APK 内含 `lib/arm64-v8a/libairp_desktop_lib.so`，前端 `assets/assets/index-B8LuaT4h.js`
- 正式 keystore 签名校验通过，证书 SHA-256 `62afc9ffd54501102d985544ddc77900e187ba52d6ddf9d6acb8f45a605de7ba`
- 真机已覆盖安装：测试机 `3B15B501YP200000`（OPPO PLJ110），旧会话与故事保留；本轮另验证开局随机、文风自动匹配与主角性别，备份写入限制见 R2-3

## 未覆盖

1. 5 位小白可用性测试与 Android 真机仍按用户指示跳过，不因 0.3.1 补做。
2. V2 迁移只在本机 9 条旧故事上实跑；未构造包含已删除/锁定会话的极端数据。
3. V4 只做单测，没有在本机构造真实重复卷数据库跑 `loadFromDb`；修复逻辑在 store 加载路径已接入。
4. 经典模式已实机检查设置、关于与空白对话；带世界/角色的故事信息条、场景条、开局条与压缩条未在真实故事上逐条触发，按 CSS 覆盖与代码路径确认。
