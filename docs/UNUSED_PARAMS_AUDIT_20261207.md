# 灵叙 Narra 未使用参数模块核查报告

**核查日期**：2026-12-07
**项目版本**：v0.3.2
**核查范围**：`src/` 前端模块可达性（以 `src/main.tsx` 为根）、`stores/` 参数开关与持久化字段、`lib/` 参数配置与随机池、`components/Settings/` 设置面板、`types/index.ts` 与 `db.ts` 存储字段

---

## 一、总览

经静态依赖图追踪与引用核查，当前项目中存在 **4 类未真正投入使用或未按预期生效的参数模块 / 字段**：

| 类别 | 涉及模块 / 字段 | 现状摘要 |
|---|---|---|
| 未接入 UI 的孤立参数模块 | `SillyTavernCompatibilityPanel`、`sillyTavernPresetAdapter`、`sillyTavernWorldInfoAdapter`、`meowssiahNative`、`TemplatePicker` | 代码已实现且部分有单测，但主入口不可达，应用内无入口调用 |
| 空转开关与死代码函数 | `uiStore.ensembleGuardOn`、`smartDefaults.creativityOf/presetIdOf`、`randomness/npcPool` | 已定义/持久化或标注待接入，但无任何运行逻辑读取 |
| 运行时被覆盖的生效链路 | `simpleSettingsMap.generationParamsOf` 中的 `temperature` / `topP` | 简洁模式下高级设置里修改的温度与 Top P 会被 `CREATIVITY_PARAMS` 覆盖 |
| 仅建表存储未消费的数据字段 | `WorldBook.violationWords`、`WorldBookEntry.linkedCharacterIds`、`CharacterCard.characterBookEntries/firstMes/mesExample`、`worldRules` | 写入或保留在数据库与类型中，但提示词引擎与业务流未消费 |

---

## 二、未接入 UI 入口的孤立参数模块

以 `src/main.tsx` 为入口进行导入可达性分析，共发现以下参数/预设相关模块未被主应用链路引用：

### 1. SillyTavern 预设与世界书兼容模块

* **相关文件**：
  * [src/components/Settings/SillyTavernCompatibilityPanel.tsx](file:///c:/Users/OOTD/airp-desktop/src/components/Settings/SillyTavernCompatibilityPanel.tsx)
  * [src/lib/sillyTavernPresetAdapter.ts](file:///c:/Users/OOTD/airp-desktop/src/lib/sillyTavernPresetAdapter.ts)（`convertSillyTavernPreset`、`exportSillyTavernPreset`）
  * [src/lib/sillyTavernWorldInfoAdapter.ts](file:///c:/Users/OOTD/airp-desktop/src/lib/sillyTavernWorldInfoAdapter.ts)（`convertSillyTavernWorldInfo`、`exportSillyTavernWorldInfo`）
* **断链原因**：
  * [src/stores/uiStore.ts#L29](file:///c:/Users/OOTD/airp-desktop/src/stores/uiStore.ts#L29) 的 `SettingsView` 联合类型中声明了 `"sillyTavern"`。
  * [src/components/Settings/SimpleSettings.tsx#L368-L384](file:///c:/Users/OOTD/airp-desktop/src/components/Settings/SimpleSettings.tsx#L368-L384) 仅分发 `"advanced"`、`"help"`、`"sync"` 三个子视图，未处理 `"sillyTavern"`。
  * [src/components/Settings/AdvancedSettings.tsx#L11-L18](file:///c:/Users/OOTD/airp-desktop/src/components/Settings/AdvancedSettings.tsx#L11-L18) 与 [src/components/Settings/ProviderConfig.tsx#L1276-L1293](file:///c:/Users/OOTD/airp-desktop/src/components/Settings/ProviderConfig.tsx#L1276-L1293) 也无任何标签页或按钮跳转到 `SillyTavernCompatibilityPanel`。
* **连带闲置能力**：
  * [src/lib/apiMessageBuilder.ts#L109-L128](file:///c:/Users/OOTD/airp-desktop/src/lib/apiMessageBuilder.ts#L109-L128)、[src/hooks/useChat.ts#L570](file:///c:/Users/OOTD/airp-desktop/src/hooks/useChat.ts#L570) 与 [src/components/Settings/GenerationPanel.tsx#L250-L301](file:///c:/Users/OOTD/airp-desktop/src/components/Settings/GenerationPanel.tsx#L250-L301) 已支持消费预设中的 `promptBlocks` 和 `replyMode: "native"`，但因导入入口和下方原生预设均未接入，目前用户在应用内无法创建或选用包含 `promptBlocks` / `replyMode` 的预设。

### 2. 原生预设模块 `MEOWSSIAH_NATIVE_PRESET`

* **相关文件**：[src/presets/meowssiahNative.ts](file:///c:/Users/OOTD/airp-desktop/src/presets/meowssiahNative.ts)
* **现状**：导出了 `MEOWSSIAH_NATIVE_PRESET`（包含 11 个 `promptBlocks` 和 `replyMode: "native"`），但未加入 [src/stores/generationStore.ts#L6-L116](file:///c:/Users/OOTD/airp-desktop/src/stores/generationStore.ts#L6-L116) 的 `BUILTIN_PRESETS`，目前仅在 [tests/sillyTavernPresetAdapter.test.mjs#L142](file:///c:/Users/OOTD/airp-desktop/tests/sillyTavernPresetAdapter.test.mjs#L142) 单测中被引用。

### 3. Prompt 模板库选择器 `TemplatePicker`

* **相关文件**：
  * [src/components/Settings/TemplatePicker.tsx](file:///c:/Users/OOTD/airp-desktop/src/components/Settings/TemplatePicker.tsx)
  * [src/stores/templateStore.ts](file:///c:/Users/OOTD/airp-desktop/src/stores/templateStore.ts)
* **现状**：
  * [src/components/Layout/AppShell.tsx#L69](file:///c:/Users/OOTD/airp-desktop/src/components/Layout/AppShell.tsx#L69) 启动时仍执行 `useTemplateStore((s) => s.loadFromDb)`，从 SQLite `prompt_templates` 表初始化并加载内置模板；[src/lib/settingsBackup.ts#L454](file:///c:/Users/OOTD/airp-desktop/src/lib/settingsBackup.ts#L454) 也在备份/恢复时同步该表。
  * 但唯一展示和操作该 store 的组件 `TemplatePicker` 未被任何聊天输入框或设置界面导入。

---

## 三、已定义/持久化但无消费逻辑的开关与参数函数

### 1. `ensembleGuardOn`（角色群像开关）

* **相关文件**：[src/stores/uiStore.ts#L64-L66](file:///c:/Users/OOTD/airp-desktop/src/stores/uiStore.ts#L64-L66)、[src/stores/uiStore.ts#L226-L227](file:///c:/Users/OOTD/airp-desktop/src/stores/uiStore.ts#L226-L227)、[src/stores/uiStore.ts#L404](file:///c:/Users/OOTD/airp-desktop/src/stores/uiStore.ts#L404)
* **现状**：在 `useUIStore` 中定义了 `ensembleGuardOn` 与 `setEnsembleGuardOn`，并包含在 `partialize` 持久化列表（`airp-ui-v3`）中；但 [src/components/Settings/PluginsPanel.tsx](file:///c:/Users/OOTD/airp-desktop/src/components/Settings/PluginsPanel.tsx)、[src/lib/narrativeGuard.ts](file:///c:/Users/OOTD/airp-desktop/src/lib/narrativeGuard.ts) 及 [src/lib/apiMessageBuilder.ts](file:///c:/Users/OOTD/airp-desktop/src/lib/apiMessageBuilder.ts) 均未读取或渲染该开关。

### 2. `smartDefaults.ts` 中的旧版风格映射函数

* **相关文件**：[src/lib/smartDefaults.ts#L174-L185](file:///c:/Users/OOTD/airp-desktop/src/lib/smartDefaults.ts#L174-L185)
* **现状**：导出的 `Creativity` 类型、`creativityOf()` 与 `presetIdOf()` 在全项目中无任何引用，已被 [src/lib/simpleSettingsMap.ts](file:///c:/Users/OOTD/airp-desktop/src/lib/simpleSettingsMap.ts) 的映射逻辑取代。

### 3. 普通 NPC 随机池 `NPC_POOL`

* **相关文件**：[src/lib/randomness/npcPool.ts](file:///c:/Users/OOTD/airp-desktop/src/lib/randomness/npcPool.ts)
* **现状**：导出了 `NpcKind`、`NpcTemplate` 与 14 条 `NPC_POOL` 模板；尽管 [src/lib/randomness/personaPool.ts#L1](file:///c:/Users/OOTD/airp-desktop/src/lib/randomness/personaPool.ts#L1) 注明“普通 NPC 走 `npcPool.ts`”，但 [src/lib/randomness/draw.ts](file:///c:/Users/OOTD/airp-desktop/src/lib/randomness/draw.ts) 及整个项目（含测试）均未导入该模块。

---

## 四、运行时被覆盖的参数链路

### 简洁模式下高级设置中的 `temperature` 与 `topP` 被覆盖

* **相关文件**：
  * [src/lib/simpleSettingsMap.ts#L129-L153](file:///c:/Users/OOTD/airp-desktop/src/lib/simpleSettingsMap.ts#L129-L153)
  * [src/components/Settings/SimpleSettings.tsx#L94-L95](file:///c:/Users/OOTD/airp-desktop/src/components/Settings/SimpleSettings.tsx#L94-L95)
  * [src/components/Settings/GenerationPanel.tsx#L241-L242](file:///c:/Users/OOTD/airp-desktop/src/components/Settings/GenerationPanel.tsx#L241-L242)
* **问题详情**：
  1. 当前默认界面为 `uiMode === "simple"`（[src/stores/uiStore.ts#L344](file:///c:/Users/OOTD/airp-desktop/src/stores/uiStore.ts#L344)）。
  2. 当用户在「设置 → 高级设置 → 文风与输出」（`GenerationPanel`）修改某个预设的 `temperature` 或 `topP`（或新建自定义预设）时，`SimpleSettings` 中的 `styleStateOf` 会检测到变化并展示「已自定义」标签。
  3. 但在发起请求组装参数时，`generationParamsOf()`（[src/lib/simpleSettingsMap.ts#L136-L140](file:///c:/Users/OOTD/airp-desktop/src/lib/simpleSettingsMap.ts#L136-L140)）只要处于 `uiMode === "simple"`，就会直接用 `CREATIVITY_PARAMS[input.creativity]`（`stable: 0.6/0.9`、`balanced: 0.9/0.95`、`creative: 1.0/0.98`）覆盖掉预设的 `temperature` 和 `topP`。
  4. 注：预设中的 `topK`、`minP`、`presencePenalty`、`frequencyPenalty`、`maxTokens` 仍正常读取，仅 `temperature` 和 `topP` 在简洁模式下无法通过高级设置独立覆盖。

---

## 五、仅用于定义/存储、未参与业务消费的字段与旧接口

| 字段 / 接口 | 定义与存储位置 | 现状说明 |
|---|---|---|
| `WorldBook.violationWords` | [src/types/index.ts#L260](file:///c:/Users/OOTD/airp-desktop/src/types/index.ts#L260)、[src/lib/preset_worldbooks.ts](file:///c:/Users/OOTD/airp-desktop/src/lib/preset_worldbooks.ts)、[src/lib/db.ts#L184](file:///c:/Users/OOTD/airp-desktop/src/lib/db.ts#L184) | 内置世界书配置了违禁词数组并存入数据库，但无任何提示词注入或输出校验逻辑读取 |
| `WorldBookEntry.linkedCharacterIds` | [src/types/index.ts#L247](file:///c:/Users/OOTD/airp-desktop/src/types/index.ts#L247)、[src/lib/db.ts#L207](file:///c:/Users/OOTD/airp-desktop/src/lib/db.ts#L207) | 建表并支持读写，但 [src/lib/worldBookEngine.ts](file:///c:/Users/OOTD/airp-desktop/src/lib/worldBookEngine.ts) 与 UI 未消费 |
| `CharacterCard.characterBookEntries` | [src/types/index.ts#L210](file:///c:/Users/OOTD/airp-desktop/src/types/index.ts#L210)、[src/lib/db.ts#L303](file:///c:/Users/OOTD/airp-desktop/src/lib/db.ts#L303) | 建表并支持读写，但角色注入与世界书引擎未消费 |
| `CharacterCard.firstMes` / `mesExample` | [src/types/index.ts#L207-L208](file:///c:/Users/OOTD/airp-desktop/src/types/index.ts#L207-L208)、[src/lib/randomness/cardPrompt.ts#L186-L187](file:///c:/Users/OOTD/airp-desktop/src/lib/randomness/cardPrompt.ts#L186-L187) | 合成角色卡时生成并落库，但 [src/lib/characterExtract.ts](file:///c:/Users/OOTD/airp-desktop/src/lib/characterExtract.ts) 上下文注入与界面均未使用 |
| `worldRules` 系列数据库函数与 `WorldRule` | [src/types/index.ts#L322](file:///c:/Users/OOTD/airp-desktop/src/types/index.ts#L322)、[src/lib/db.ts#L1532-L1600](file:///c:/Users/OOTD/airp-desktop/src/lib/db.ts#L1532-L1600) | 已废弃的旧规则表接口，仅 [src/lib/settingsBackup.ts#L64](file:///c:/Users/OOTD/airp-desktop/src/lib/settingsBackup.ts#L64) 保留对历史备份的兼容导入 |

---

## 六、附：其他未接入主壳的旧版 UI 文件（非参数模块）

以下文件同样从 [src/main.tsx](file:///c:/Users/OOTD/airp-desktop/src/main.tsx) 不可达，主要为新版简洁外壳上线后遗留的旧版引导与布局组件：
* `src/components/Onboarding/OnboardingFlow.tsx`、`ProtagonistSelect.tsx`、`StyleModeSelect.tsx`、`TopicSelect.tsx`
* `src/components/Layout/WelcomeScreen.tsx`、`WelcomeApiSetup.tsx`
* `src/components/Home/WideShelfRail.tsx`、`src/components/Sidebar/SessionList.tsx`、`src/components/Chat/MessageBubble.tsx`

---

## 七、后续处理建议

1. **明确 SillyTavern 兼容能力的去留**：
   * 若计划开放：在 [SimpleSettings.tsx](file:///c:/Users/OOTD/airp-desktop/src/components/Settings/SimpleSettings.tsx#L368) 补齐 `settingsView === "sillyTavern"` 分支，并在高级设置或数据页添加入口；同时决定是否将 `MEOWSSIAH_NATIVE_PRESET` 纳入 `BUILTIN_PRESETS`。
   * 若暂不开放：可标记归档或从构建树中清理，避免持续维护孤立代码。
2. **修正简洁模式的采样参数优先级**：
   * 若允许用户在简洁模式下通过高级设置微调 `temperature` / `topP`，建议当 `styleStateOf(...) === "custom"` 或选择了非内置档位的自定义预设时，保留预设的 `temperature` / `topP`，不再被 `CREATIVITY_PARAMS` 强制覆盖。
3. **清理空转开关与启动冗余加载**：
   * 确认 `ensembleGuardOn`、`TemplatePicker`、`NPC_POOL`、`violationWords` 是否有后续启用计划；若无，可从 `uiStore` 持久化、`AppShell` 启动加载（`loadTemplates`）及内置数据结构中移除，减少无谓的状态维护与启动 I/O。
