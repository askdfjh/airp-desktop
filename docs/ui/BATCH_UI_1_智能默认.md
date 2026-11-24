# UI 第 1 批：智能默认底座（界面结构不变）

> 来源：`docs/UI_REDESIGN_PLAN.md` 第 6 节和第 11 节 P1。本文件可以单独交给执行 AI。
> **前置条件**：无。
> **目标**：界面布局先不动，把"要用户手动判断"的事改成程序自动完成。做完后，即使后面的改版延期，现有界面也会明显省心。
> **涉及文件**：新增 `src/lib/providerPresets.ts`、`src/lib/smartDefaults.ts`、`src/lib/friendlyError.ts`；修改 `ProviderConfig.tsx`、`WelcomeApiSetup.tsx`、`providerStore.ts`、`uiStore.ts`、`useChat.ts`、`contextCompress.ts`、`sceneAnalyzer.ts` 的调用处、`AppShell.tsx`、`types/index.ts`、`MessageBubble.tsx`、`DialogueNovel.tsx`（只改错误展示和长故事提示条）

## 执行须知（每批通用）

1. **开工前先看三样东西**：
   - 项目根目录的 `AGENTS.md`；
   - `docs/UI_REDESIGN_PLAN.md` 中本批对应的章节；
   - 用浏览器打开 `docs/prototype/narra_ui_prototype.html`，对照着点一遍本批涉及的页面。**交互和文案以原型为准**，原型没覆盖到的，以规划文档为准。
2. **只做本批列出的任务**，不提前做后续批次。发现文档没写到的问题，记在回报里，不要自行扩大改动范围。
3. **不动核心逻辑**：
   - `useChat` 的 `runTurn`/`startStream`、`db.ts` 的已有表和列、各 store 已有字段，**语义一律不改**；
   - 新界面只通过现有 store 方法和 hook 调用；
   - 需要新增数据库字段时走迁移（`MIGRATIONS` 追加新版本），并同步更新备份、恢复、WebDAV 合并用到的列清单。
4. **两套外壳并存**：从第 2 批开始，所有新界面只在 `uiMode === "simple"` 时渲染；`uiMode === "classic"` 时必须和现在**完全一样**。
5. **视觉规范**：
   - 沿用 `src/index.css` 里现有的 `--seed-*` 颜色变量和字体，不引入新的 UI 库；
   - 图标继续用 `lucide-react`；
   - 新组件的样式写成 `index.css` 中以 `.nx-` 开头的类，**不要继续大量写内联 style**；
   - 正文阅读区使用衬线字体栈（`"Noto Serif SC","Source Han Serif SC","Songti SC",serif`），界面文字沿用 `--font`。
6. **Android 兼容**：
   - 新页面、弹层、菜单都要接入 `androidBack` 分层返回；
   - 可点区域不小于 44×44 px；
   - 桌面端靠悬停显示的操作，在 Android 上改为常显或长按。
7. **每个任务完成后都要通过**：
   ```powershell
   pnpm typecheck
   pnpm lint
   pnpm build
   cd src-tauri; cargo check   # 改了 Rust 或 capabilities 时
   ```
8. **提交规范**：一个任务一个提交，信息格式为 `feat(UI1-3): ...` 或 `fix(UI1-3): ...`。整批完成后打 tag `ui-batch-N`。
9. **这次必须实机测试**：每批的回归清单都要在桌面端实际运行验证，至少再在窗口宽度 390px 下看一遍布局。需要文件选择器等无法自动化的操作，写明"需人工"，不要标成通过。
10. **行号仅供参考**，以函数名和代码片段定位。

## 已采用的默认决策（规划第 14 节）

| 决策 | 采用 | 说明 |
|---|---|---|
| 内置试用 AI | 不做 | 已确认，保持"选服务 → 粘贴密钥" |
| 剧情助手默认 | 新装默认开启 | 已确认；老用户保持原有开关状态不变 |
| 老用户升级后的界面 | 默认简洁界面，首次提示可切回经典界面 | 暂按规划默认，如有变更另行通知 |
| 自由聊天入口 | 书架上的次要按钮 | 同上 |
| 新故事默认视角 | 玩家视角（第二人称"你"） | 同上 |
| 版本号 | 第 6 批完成后发布 0.3.0 | 同上 |

## 任务清单

- [ ] UI1-1 服务商预设抽成独立文件
- [ ] UI1-2 智能默认：自动选模型、场景模型、上下文窗口
- [ ] UI1-3 人话错误：结构化分类 + 一键操作，错误不再写进故事
- [ ] UI1-4 长故事提示改为不拦截，95% 时自动整理
- [ ] UI1-5 首次启动没有故事时进入开局流程
- [ ] UI1-6 简洁参数底座（回复长度、创作风格、剧情助手），本批只做数据和生效逻辑，不做界面

**建议顺序**：UI1-1 → UI1-2 → UI1-3 → UI1-6 → UI1-4 → UI1-5

---

## 任务详情

### UI1-1 服务商预设抽成独立文件

- **新建** `src/lib/providerPresets.ts`，把 `ProviderConfig.tsx` 中的 `PRESETS`、`PRESET_ORDER` 原样移过来并导出，`ProviderConfig.tsx` 改为从这里导入。**现有字段和数值不要改**。
- 每个预设增加以下可选字段：
  ```ts
  interface ProviderPresetMeta {
    note?: string;          // 一句话说明，例如"国内直连，价格低，写中文小说表现好"
    recommended?: boolean;  // 是否放在首次连接页的推荐卡片里
    keyUrl?: string;        // 创建密钥的页面
    topupUrl?: string;      // 充值页
    keyHint?: string;       // 例如"一串以 sk- 开头的字符"
    needsGlobalNetwork?: boolean;
  }
  ```
- **新增"硅基流动"预设**：`siliconflow`，接口地址 `https://api.siliconflow.cn/v1`，`ProviderType` 同步扩展。
- 推荐卡片顺序：DeepSeek、硅基流动、OpenRouter、Google Gemini。其余服务商放进"更多服务"。
- 链接初值如下。**执行时请逐个打开核实，失效的就留空，不要猜**：

  | 服务 | keyUrl | topupUrl |
  |---|---|---|
  | DeepSeek | https://platform.deepseek.com/api_keys | https://platform.deepseek.com/top_up |
  | 硅基流动 | https://cloud.siliconflow.cn/account/ak | https://cloud.siliconflow.cn/expensebill |
  | OpenRouter | https://openrouter.ai/keys | https://openrouter.ai/credits |
  | Google Gemini | https://aistudio.google.com/apikey | （留空） |

- **验收**：设置页的服务商列表和之前完全一样，并多了"硅基流动"。

### UI1-2 智能默认：自动选模型、场景模型、上下文窗口

- **新建** `src/lib/smartDefaults.ts`，导出以下函数（纯函数，写单元测试友好的形式）：
  ```ts
  isNonChatModel(id: string): boolean
  // 名字含 embed / tts / whisper / image / dall-e / moderation / rerank / audio / realtime 时返回 true

  pickStoryModel(models: string[], type: ProviderType): string | undefined
  // 按优先级白名单匹配第一个存在的模型，匹配不到就取第一个非 isNonChatModel 的模型

  pickFastModel(models: string[], storyModel: string): string | undefined
  // 名字含 flash / mini / lite / turbo / haiku / 8b 的模型优先，并且不能是 isNonChatModel；
  // 找不到时返回 undefined（表示跟随正文模型）

  guessContextWindow(model: string): number
  // 先从名字里解析 8k / 32k / 128k / 1m；解析不到就查对照表；都没有返回 128000

  applyProviderSmartDefaults(p: ProviderConfig, activeModel?: string): Partial<ProviderConfig> & { activeModel?: string }
  // 只补空值或失效值，不覆盖用户已有的选择
  ```
- 正文模型优先级白名单的初值：`deepseek-chat`、`deepseek-v3*`、`claude-sonnet*`、`gemini-2.5-pro*`、`gpt-4o`、`qwen3-235b*`、`qwen-max*`、`glm-4.6*`、`kimi-k2*`。规则表放在文件顶部的常量里，方便以后更新。
- 上下文窗口对照表的初值：`claude*` 200000、`gemini-2.5*`/`gemini-2.0*` 1000000、`gpt-4o*` 128000、`deepseek*` 64000、`qwen-plus*` 131072、`glm-4*` 128000、`kimi-k2*` 128000。**这些数值都是初值，执行时按各服务商官方文档核实**；查不到准确值的宁可偏小。
- `ProviderConfig` 类型新增可选字段 `fastModel?: string`。
- **接入点**：
  1. `ProviderConfig.tsx` 和 `WelcomeApiSetup.tsx` 中"获取模型列表"成功后调用 `applyProviderSmartDefaults`：
     - 当前 `activeModel` 为空或不在列表里时，自动设为 `pickStoryModel` 的结果；
     - `fastModel` 为空时自动填写；
     - `contextWindow` 为空时用 `guessContextWindow` 填写；
     - `visionModels` 为空时用现有的 `inferVisionModels` 填写。
  2. `uiStore.formatModel.mode` 增加 `"auto"` 选项，**新装默认 `"auto"`**；老用户的已有值不变。
     - `"auto"` 的含义：provider 有 `fastModel` 时用它做场景分析，没有时跟随正文模型。
     - `useChat.runSceneAnalysis` 中 `dedicated` 的判断改为：`mode === "custom" || (mode === "auto" && 用上了 fastModel)`。
  3. `contextCompress.getContextWindowTokens()` 在 provider 没有填写 `contextWindow` 时，改为调用 `guessContextWindow(activeModel)`。
- **验收**：
  - 新建一个 DeepSeek 服务、只填密钥并获取模型列表后，不做任何选择就能直接对话，场景分析自动用快速模型（如果有）。
  - 已经手动选过模型的老用户，升级后当前模型不变。

### UI1-3 人话错误：结构化分类 + 一键操作，错误不再写进故事

- **新建** `src/lib/friendlyError.ts`：
  ```ts
  type ChatErrorKind = "key" | "balance" | "rate" | "model" | "network" | "vision" | "context" | "unknown";
  interface ChatErrorInfo {
    kind: ChatErrorKind;
    title: string;
    detail: string;
    actions: ("reenterKey" | "topup" | "retry" | "switchModel" | "switchVisionModel")[];
    raw: string;
  }
  classifyChatError(raw: string, ctx: { hasImages: boolean; providerType?: ProviderType }): ChatErrorInfo
  ```
  - 判断时**优先使用** `parseCommandError` 拿到的 `status`，其次才用关键词匹配。
  - 分类和文案按规划第 6.6 节表格实现：401/403 → key，402/余额/quota → balance，429 → rate，404/model not found → model，网络和超时 → network，带图并且接口报不支持 → vision，上下文过长 → context。
  - 现有的 `friendlyChatError` 改为调用它，保留旧函数签名以兼容。
- **当前的 bug，本任务一起修**：生成失败时，错误文本被写成了 assistant 消息存进数据库（`useChat.ts` 中 `updateMessageContent(placeholderMsg.id, errMsg)`）。下次请求时，`buildApiMessages` 会把这条"错误回复"当成 AI 说过的话一起发出去。
  - **改为**：失败时从数据库删除占位消息（`deleteMessageDb`）；内存中保留这条消息，并在 `Message` 类型上新增**只存在内存的**字段 `error?: ChatErrorInfo`，不入库。
  - `buildApiMessages` 跳过带 `error` 的消息。
  - 重新加载会话后，错误消息自然消失，这是预期行为。
- **展示**：`DialogueNovel` / `MessageBubble` 中，带 `error` 的消息显示为简单的错误卡片：标题、说明、按钮，再加一个"查看详情"按钮（弹窗显示 `raw`）。第 4 批会重新设计样式，这里只要求功能正确。
- **按钮行为**：
  - `retry`：删除这条错误消息，从最后一条用户消息重新生成（复用 `regenerate` 路径）。
  - `reenterKey`：打开设置中当前服务商的配置。
  - `topup`：用 `@tauri-apps/plugin-shell` 的 `open()` 打开预设里的 `topupUrl`，没有链接时隐藏这个按钮。
  - `switchModel`：用 `pickStoryModel` 选一个不同于当前的模型，切换后自动重试。
  - `switchVisionModel`：从 `visionModelsOf(provider)` 中选第一个，切换后自动重试。
  - `rate`：5 秒后自动重试一次，卡片上显示倒计时；自动重试仍然失败就停止，等用户手动点。
- **验收**：
  - 用错误密钥发送消息：显示"密钥不对或已失效"卡片，点"重新填写密钥"能打开设置；改对后重试成功，历史里没有残留的错误消息。
  - 失败后再正常发一条消息：请求体里不包含错误文本（在诊断导出中确认）。

### UI1-4 长故事提示改为不拦截，95% 时自动整理

- `uiStore` 新增 `autoCompress: "auto" | "ask" | "off"`，默认 `"auto"`，需要持久化。
- `maybePromptCompress` 改为**永远不拦截发送**（只有正在压缩时才拦截），按占用比例分三种情况：
  - **低于 85%**：什么都不做。
  - **85% 到 95%**：设置 `uiStore.longStoryHint = { sessionId }`；对话页显示一条**不拦截**的提示条，文案和按钮见原型（"整理成新卷" / "以后再说"）。点"以后再说"沿用现有的冷却时间。
  - **95% 及以上**：
    - `autoCompress === "auto"`：在当前这轮回复**完成之后**（`runTurn` 正常结束时），自动调用 `runCompression(sessionId)`，并提示"故事很长了，正在整理成新的一卷……"；
    - `autoCompress === "ask"`：只显示提示条；
    - `autoCompress === "off"`：什么都不做。
- 现有的拦截确认弹窗（`setCompressPrompt`）在简洁界面下不再使用；经典界面下 `autoCompress === "ask"` 时仍保留原有弹窗。
- `COMPRESS_ALLOW_PCT` 拆成 `COMPRESS_HINT_PCT = 85` 和 `COMPRESS_AUTO_PCT = 95` 两个常量。
- 原来"未到 90% 不允许手动保存记忆"的限制，改为"历史消息超过 `KEEP_RECENT` 条即可手动整理"。
- **验收**：
  - 把 `contextWindow` 临时调成很小来模拟：到 85% 出现提示条，但仍可以正常发送；到 95% 时，回复完成后自动开始整理，完成后切换到新的一卷。
  - 把 `autoCompress` 设为 `"off"`：不提示，也不自动整理。

### UI1-5 首次启动没有故事时进入开局流程

- `AppShell.tsx` 启动判断中，没有任何会话时**不再** `createBlankSession()`，改为 `setAppPhase("onboarding")`（对应原审查报告的 P3-9）。
- 有会话但没有活跃会话时，激活最近的一个，保持现有逻辑。
- 检查所有假设"一定存在活跃会话"的代码（`FunctionBar`、`DialogueNovel`、`useChat` 等），在 `activeId` 为 null 时都不能报错。
- **验收**：清空数据目录启动，配置好 AI 后直接进入题材选择，而不是空白聊天框。

### UI1-6 简洁参数底座（本批只做数据和生效逻辑）

- `uiStore` 新增并持久化以下字段：
  ```ts
  replyLength: "short" | "medium" | "long";    // 默认 "medium"
  storyAssistOn: boolean;                       // 新装默认 true
  ```
- **回复长度**（在 `buildApiMessages` 中，追加到第一条 system 消息末尾，并注明"以本条为准"）：
  - `short`：追加"本次回复控制在约 300 字以内。"；当前预设 `maxTokens` 为 0 时，请求中使用 `max_tokens = 1024`。
  - `medium`：不追加任何内容，沿用当前文风预设里写的篇幅。
  - `long`：追加"本次回复可以充分展开，约 1500 字。"。
  - 只对故事（`kind !== "blank"`）生效，自由聊天不追加。
- **创作风格**：**不新增字段**，直接映射到现有内置预设：
  - 稳定 = `activePresetId: "stable"`；
  - 平衡 = `"balanced"`；
  - 天马行空 = `"creative"`；
  - 当前预设是其他 id 时显示为"自定义"。

  在 `smartDefaults.ts` 中导出 `creativityOf(activePresetId)` 和 `presetIdOf(creativity)`，供第 5 批使用。
- **剧情助手**：`storyAssistOn` 的 setter 同时写入 `narrativeGuardOn`、`progressionGuardOn`、`hiddenProgressOn` 三个开关。
  - 新装：默认 `true`，三个开关一起为 `true`。
  - 老用户（已有持久化数据，但没有 `storyAssistOn` 字段）：**不修改他们原有的三个开关**；`storyAssistOn` 取"三个开关中任一为 true"。
  - 写一个 persist migrate 函数实现上面两条。
  - `ensembleGuardOn` 和 `randomWorldEventOn` 不受影响。
- **验收**：在开发者工具中修改 `replyLength`，回复篇幅明显变化；新装后三个剧情插件默认开启，老用户的设置保持不变。

---

## 回归清单

- [ ] 新装：连接 DeepSeek，只粘贴密钥并获取模型列表，不做其他选择就能开始故事
- [ ] 老用户数据启动：当前服务商、模型、场景分析模型、剧情插件开关和升级前一致
- [ ] 错误密钥、断网、选择不存在的模型三种情况：各自显示对应的错误卡片，按钮可用；恢复后正常对话，请求历史中没有错误文本
- [ ] 429（可以用快速连续请求模拟，或者临时修改代码模拟）：倒计时后自动重试一次
- [ ] 长故事：85% 出现提示但不拦截，95% 时回复完成后自动整理
- [ ] 清空数据启动：配置 AI 后进入开局流程
- [ ] 回复长度设为 short 和 long：篇幅明显不同
- [ ] 经典界面原有功能（设置中各页面、手动保存记忆、切换模型、思考开关）全部正常

## 完成后的回报格式

保存为 `docs/ui/REPORT_UI_N.md`，然后贴给审查方验收：

```text
批次：UI 第 N 批
分支 / 提交：<分支名>，<提交哈希列表>，tag：ui-batch-N
| 编号 | 状态（完成/部分/跳过） | 改动文件 | 实机验证结果 | 备注 |
|---|---|---|---|---|
构建：pnpm typecheck ✅/❌；pnpm lint ✅/❌（error 数 / warning 数）；pnpm build ✅/❌；cargo check ✅/❌
回归清单：逐项 ✅ / ❌ / 需人工
截图：docs/ui/screens/batchN/（桌面宽度 + 390px 宽度，每个新页面各一张）
未解决或新发现的问题：...
```
