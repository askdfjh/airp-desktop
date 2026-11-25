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
| R2-1 安卓返回 | ✅ 代码 | `SimpleChat` 无弹层时不再无条件回书架、返回 `false`，交给 `AppShell` 处理设置/连接等覆盖层；设置页按「模型弹层 → 备份密码/说明 → 加密/恢复确认 → 风格确认」逐层关闭；同步向导逐级后退；创建模式先关模型菜单、引导、历史、预览；素材库回书架；欢迎配置退回欢迎首页；高级设置/使用指南回设置主页。静态检查通过，真机未复测。 |
| R2-2 更换模型 | ✅ | 「更换」列出当前服务 `models`（过滤非对话模型），点击即 `setActiveModel` 并提示「已切换到 xxx」；空列表提示模型缺失；「重新填写密钥」保留为弹层底部次要入口。 |
| R2-3 备份项可见 | ✅ 界面 | 点「备份到文件」先弹「备份到文件」说明，列出 `ALL_BACKUP_GROUPS`（已去掉废弃 `worldRules`）与中文标签，并注明包含 API 密钥、下一步可设密码；「开始备份」后才进入密码/导出。恢复确认弹层同样列出将恢复的项目。Android 文件保存对话框仍未真机验证。 |
| R2-4 高级设置与字体 | ✅ | `ProviderConfigPanel` 新增 `chromeless`，只渲染分区内容；简洁 `AdvancedSettings` 使用新顶部返回、搜索、正文字体与分区标签；经典设置也改用同一套顶部标签/字体工具条，去掉旧底部图标导航。新增 `readerFont: system/serif/kai`，默认 `system`，用 `--reader-font` 驱动正文、旁白、助手气泡与输入框；「系统默认」落到本机 `--font`。单测覆盖字体栈。 |
| R2-5 双指缩放 | ✅ | viewport 改 `maximum-scale=1.0, user-scalable=no`；`main.tsx` 拦截双指 `touchmove` 与 `gesturestart/gesturechange`；`html` 设 `touch-action: pan-x pan-y`，保留单指滚动。 |
| R2-6 更多菜单点空白 | ✅ | `.nx-chat-head` 的 `backdrop-filter` 会为 fixed 后代创建包含块，原遮罩只覆盖头部；现用 `createPortal` 把遮罩挂到 `body`，`.nx-menu-backdrop--head` 置于顶栏之下，点正文空白即可关闭。 |
| R2-7 输入提示 | ✅ | `FREE_CHAT_PLACEHOLDER`、`Composer`、`DialogueNovel` 统一为「可以描述行为，也可以直接对话…」；忙碌时显示「AI 正在回复...」。 |

集中验证：`pnpm typecheck` ✅；`pnpm lint` 0 error；`node --test tests/*.test.mjs` 49 项 ✅；`pnpm build` ✅；Android `cargo build --release --target aarch64-linux-android` ✅；Gradle `clean assembleArm64Release` ✅；`pnpm tauri:build` ✅。

本轮限制：Android 测试机未连接 adb，7 项均未做真机手势/文件对话框复测；桌面包已构建，但因本机同名旧版实例与截图会话不在同一桌面，未完成逐项视觉截图。

## 0.3.2 安装包（含 R2）

| 格式 | 文件 | 大小 | SHA-256 |
|---|---|---|---|
| NSIS | `灵叙 Narra_0.3.2_x64-setup.exe` | 7,263,855 B（6.93 MB） | `EABB070DE624F8792C7B1EA7B5B05EB55DFE66F3F09411656493CBEF35839718` |
| MSI | `灵叙 Narra_0.3.2_x64_zh-CN.msi` | 9,191,424 B（8.76 MB） | `D4478F7D144CD82CA2F6A98B45F9B5565212BDC2076ADB3032E552CFDDC51B85` |

## Android 0.3.2（含 R2）

- 产物：`src-tauri/gen/android/app/build/outputs/apk/arm64/release/app-arm64-release.apk`
- 包名 `com.airp.app`，`versionName 0.3.2`，`versionCode 3003`，仅 `arm64-v8a`
- 大小 26,209,416 B（25.00 MB）
- SHA-256 `F47C2EBDB2716FAECD7A5CB6405374BA06773E95F8C48BEAFE019E3905C6E0D0`
- 已重新编译 `.so` 并确认 APK 内含 `lib/arm64-v8a/libairp_desktop_lib.so`，前端 `assets/assets/index-zT7gRnBD.js` 含「正文字体」
- 正式 keystore 签名校验通过，证书 SHA-256 `62afc9ffd54501102d985544ddc77900e187ba52d6ddf9d6acb8f45a605de7ba`
- 真机未安装：测试机 `3B15B501YP200000` 本轮未连接 adb，无法复测返回手势与保存对话框

## 未覆盖

1. 5 位小白可用性测试与 Android 真机仍按用户指示跳过，不因 0.3.1 补做。
2. V2 迁移只在本机 9 条旧故事上实跑；未构造包含已删除/锁定会话的极端数据。
3. V4 只做单测，没有在本机构造真实重复卷数据库跑 `loadFromDb`；修复逻辑在 store 加载路径已接入。
4. 经典模式已实机检查设置、关于与空白对话；带世界/角色的故事信息条、场景条、开局条与压缩条未在真实故事上逐条触发，按 CSS 覆盖与代码路径确认。
