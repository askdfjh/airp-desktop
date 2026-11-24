# 批次 UI1 回报：智能默认

- 批次：**UI 简化改版第 1 批**，任务 UI1-1 ~ UI1-6
- 分支：`master`（本地，未推送）
- 提交：`feat(UI1-1)` → `feat(UI1-6)` 共 6 个任务提交 + `docs(ui-batch-1)` 1 个文档提交
- Tag：`ui-batch-1`（打在本批最后一个提交上）
- 构建：`pnpm typecheck` 通过；`pnpm lint` 0 error / 17 warning（均为既存 `react-hooks/exhaustive-deps`）；`pnpm build` 通过
- 实机测试：dev 包（`com.airp.app.dev`）+ WebView2 远程调试（CDP）驱动，配合本地假 OpenAI 服务（`docs/ui/tools/mock-openai.mjs`）复现各类错误与上下文压力

---

## 一、任务表

| 任务 | 内容 | 状态 | 关键证据 |
| --- | --- | --- | --- |
| UI1-1 | 服务商预设抽到 `src/lib/providerPresets.ts`，新增硅基流动、元信息字段与推荐顺序 | 完成 | 设置页服务商列表出现「硅基流动」，位置在 DeepSeek 之后，其余服务商顺序未变（截图 `13-settings-providers-1000.png`） |
| UI1-2 | `src/lib/smartDefaults.ts` 智能默认 + `formatModel` 新增「自动」 | 完成 | 只粘贴密钥 → 获取模型列表后：`activeModel` 自动 = `deepseek-chat`、`fastModel` 自动 = `deepseek-chat-flash`、`contextWindow` 自动 = 64000；场景分析请求实测发往 `deepseek-chat-flash`（独立模型生效） |
| UI1-3 | 人话错误卡片（8 类）+ 错误不写库 + 429 五秒倒计时自动重试一次 + 查看详情弹窗 | 完成 | 401/402/404/429/断网 五类实测通过；重载页面后错误消息消失；失败后正常发消息，请求体不含错误文本（`05/09/10/11/12/14` 截图） |
| UI1-4 | 长故事不再拦截：85% 提示条、95% 本轮结束后自动整理、`autoCompress` 三态、手动门槛 >30 条 | 完成 | 85% 提示条出现时消息已成功发送（不拦截）；95% 实测自动完成「角色/剧情档案/世界观」三步整理并切到新卷（上下文占用从 97% 归零）；off/ask 三态实测 |
| UI1-5 | 无会话不再 `createBlankSession`，改为进入开局流程 | 完成 | 清空数据启动 → 配置 AI → 直接进入「选择你想玩的题材」（截图 `02-onboarding-topics-1000.png`） |
| UI1-6 | 篇幅 `replyLength` / `storyAssistOn` / `persist` migrate / 篇幅指令 / `max_tokens` / 创作风格映射 | 完成 | 新装默认：`formatModel=auto`、三个叙事开关 true、`replyLength=medium`、`autoCompress=auto`；short 时请求 `max_tokens=1024` 且 system 末尾有篇幅指令，long 时不设上限且指令换成 1500 字版本 |

### 提交与文件归属

一个任务一个提交，但 `useChat.ts` / `uiStore.ts` / `DialogueNovel.tsx` / `index.css` 同时承载多个任务的改动；按 hunk 拆开会导致单个提交无法编译，故这四个共享文件集中放进 `feat(UI1-6)`，其余任务提交只放专属文件。这是本批唯一的提交粒度妥协，`ui-batch-1` tag 代表整批最终状态。

---

## 二、构建与规范校验

| 命令 | 结果 |
| --- | --- |
| `pnpm typecheck` | 通过（退出码 0，无输出） |
| `pnpm lint` | 0 error，17 warning（`react-hooks/exhaustive-deps` 类，分布在 StreamingText / AppShell / EditDialog / CharacterPanel / ProviderConfig / ToolsPanel / WorldPanel / useChat，均为既存告警） |
| `pnpm build` | 通过，产物 `dist/assets/index-*.js` 等；仅 chunk >500kB 的体积提示 |
| `cargo check` | 本批无 Rust 改动，未执行 |

---

## 三、回归清单逐项

### 1. 智能默认（UI1-2）

- 环境：全新数据目录启动 → 欢迎页 → 「开始配置 API」→ 自定义服务商 → 粘贴密钥 + 地址 → 获取模型列表。
- 结果：未做任何模型/窗口选择，直接「保存并继续」即进入开局流程，模型的三大默认值均被自动填好（`activeModel=deepseek-chat`、`fastModel=deepseek-chat-flash`、`contextWindow=64000`，`models` 列表保持原样未被并入自动选中的模型）。
- `formatModel` 显示为「自动」，场景分析请求实际发往 `deepseek-chat-flash`（独立模型），主对话发往 `deepseek-chat`。
- 设置页仍能显示实际 API 地址（`预览: http://127.0.0.1:8710/v1/chat/completions`），旧功能未破。

### 2. 人话错误（UI1-3）

| 触发 | 卡片标题 / 说明 | 按钮 | 结果 |
| --- | --- | --- | --- |
| 401 | 密钥不对或已失效 / 可能是复制时漏了几个字符… | 重新填写密钥、查看详情 | 通过（`05-error-key-1000.png`、`14-error-key-390.png`） |
| 402 | AI 服务的余额用完了 / 充值后回来点"重试"就行，故事不会丢。 | 重试、查看详情（自定义服务商无充值链接 → 「打开充值页」按规范隐藏） | 通过（`10-error-balance-1000.png`） |
| 404 | 这个模型已经下线了 / 换一个还能接着写。 | 自动换一个、查看详情 | 通过；点「自动换一个」后模型切到 `deepseek-reasoner` 并自动重试成功（`09-error-model-1000.png`） |
| 429（一次性） | 请求太快了 / 稍等几秒会自动重试。 | 立即重试、查看详情，卡片上有"4 秒后自动重试…"倒计时 | 通过：5 秒后自动重试一次并成功，卡片消失（`11-error-rate-countdown-1000.png`） |
| 429（持续） | 同上 | — | 通过：自动重试一次仍失败即停止，不再自动重试，等用户手动点 |
| 断网（baseUrl 指向未监听端口） | 连不上 AI 服务 / 检查一下网络… | 重试、查看详情 | 通过（`12-error-network-1000.png`）；首轮测试发现原始报文 `请求失败: error sending request for url (...)` 未被归入 network，已补匹配规则后修复 |
| 「查看详情」 | 弹窗展示原始报文（`nx-rawdialog`），Esc/背景点击/关闭按钮均可关闭 | — | 通过 |

- 错误不写库：错误卡片出现后 `location.reload()`，错误消息从会话中消失，仅保留用户那句话。
- 错误文本不进上下文：失败后再正常发一条消息，抓到的请求体 `messages` 不包含错误文案，assistant 错误消息被跳过。
- `max_tokens` 未被全局写死：medium 时请求不带 `max_tokens`，仅 short 时补 `1024`。

### 3. 长故事不拦截（UI1-4）

- 把 `contextWindow` 临时调小（680 / 660 / 300）制造 85%、95%、100% 三档压力（规范允许的方式）。
- 85%：出现提示条「故事很长了，要不要把前面的剧情整理成新的一卷？（整理时会记住剧情，原会话只读）」+「整理成新卷 / 以后再说」，**发送没有被拦截**，本轮正常完成（`06-longtip-1000.png`）。
- 95% 且 `autoCompress=auto`：提示条不渲染，本轮回复完成后自动开始整理，三步分析请求（角色、剧情档案、世界观）实测发出，完成后切到新卷、上下文占用归零（原会话转只读，再发送不再产生请求）。
- `ask`：只显示提示条，不自动整理、不弹窗（见"未解决问题"第 1 条）。
- `off`：100% 占用下既不显示提示条也不自动整理。
- 「以后再说」：提示条消失，随后再以 100% 占用发送也不再弹出（冷却生效）。
- 手动门槛：消息数 ≤30 时点击「保存记忆」，提示「历史消息还没超过 30 条，暂时不需要整理」。
- 设置页说明文案同步改为「达到窗口 85% 时提示整理成新卷（不拦截发送），95% 时本轮结束后自动整理」。

### 4. 首次启动（UI1-5）

- 清空 `%APPDATA%\com.airp.app.dev` + `%LOCALAPPDATA%\com.airp.app.dev`（数据库与 WebView 本地存储）后启动：欢迎页 → 配置 AI → 题材选择（`01/02/03` 截图）。
- 启动过程中不再出现自动创建的空白会话。
- 边角：在欢迎页点「跳过，直接进入对话」时为零会话状态，页面渲染空白落笔页且没有报错（`08-skip-no-session-1000.png`）；该路径未改为开局流程，见"未解决问题"第 3 条。

### 5. 简洁参数底座（UI1-6）

- 新装默认：`formatModel.mode=auto`、`narrativeGuardOn/progressionGuardOn/hiddenProgressOn=true`，`replyLength=medium`、`autoCompress=auto`。
- 把持久化状态里的 `replyLength` 改成 `short`：请求 `max_tokens=1024`，首条 system 末尾追加「本次回复控制在约 300 字以内。（以本条为准）」。
- 改成 `long`：请求不带 `max_tokens`，末尾追加「本次回复可以充分展开，约 1500 字。（以本条为准）」。
- `medium`：不追加任何篇幅指令。

---

## 四、截图

目录：`docs/ui/screens/batch1/`

| 文件 | 内容 |
| --- | --- |
| `01-welcome-1000.png` | 首启欢迎页（桌面 1000px） |
| `02-onboarding-topics-1000.png` | 开局流程·题材选择（配置 AI 后直接进入） |
| `03-onboarding-setup-1000.png` | 开局流程·主角与开局 |
| `04-dialogue-1000.png` | 对话页（桌面 1000px） |
| `05-error-key-1000.png` | 错误卡片·密钥 401 |
| `06-longtip-1000.png` | 长故事 85% 提示条（消息已发送，未拦截） |
| `07-dialogue-390.png` | 对话页 390px |
| `08-skip-no-session-1000.png` | 欢迎页跳过后的零会话状态 |
| `09-error-model-1000.png` | 错误卡片·模型已下线 |
| `10-error-balance-1000.png` | 错误卡片·余额不足 |
| `11-error-rate-countdown-1000.png` | 错误卡片·限流倒计时 |
| `12-error-network-1000.png` | 错误卡片·连不上服务 |
| `13-settings-providers-1000.png` | 设置页·模型服务列表（含硅基流动） |
| `14-error-key-390.png` | 错误卡片 390px |

说明：主窗口配置 `minWidth=640`，390px 截图是通过 WebView2 设备度量覆盖（`Emulation.setDeviceMetricsOverride 390×844`）渲染的真实 CSS 布局，不是在 640 窗口里截窄图。

---

## 五、未解决问题

1. **95% + `ask` 的弹窗冲突**：规范里「ask 只显示提示条」与「经典界面保留原弹窗」两句互相冲突。本批统一取"提示条、不弹窗"，弹窗留到第 2 批 `uiMode==="classic"` 落地时恢复，代码里有注释说明。如果审查方要现在保留弹窗，需要改 `contextCompress.maybePromptCompress`。
2. **篇幅差异只能用真实模型验收**：本次用本地假服务，验证到的是请求层（`max_tokens` 与指令文本），"篇幅明显不同"需要真实 DeepSeek 账号人工确认。
3. **欢迎页「跳过，直接进入对话」在零会话下进入空白落笔页**：不报错，但与"没有故事就进开局流程"的目标不一致。因为属于第 2 批（连接 AI 页重做）范围，本批未改动。
4. **视觉错误分类未实测**：`visionModels` 为空的自定义服务商无法挂图，8 类里的"图片处理失败"需要带视觉模型的服务商人工验证。
5. **真实服务商未联调**：本次所有请求打到本地假服务；硅基流动/OpenRouter 的真实模型列表、402 充值链接跳转、429 限流节奏需人工用真实密钥复核。硅基流动模型 ID 已按官方命名规范（`deepseek-ai/DeepSeek-V3`、`Qwen/...`）核对，价格与上下文窗口未逐条核实。
6. **安卓侧未验证**：44×44 可点区域、悬停态在窄屏的表现需要真机；390px 下消息操作按钮与正文有重叠（`07-dialogue-390.png`），属第 4 批对话页重构范畴，本批未修。
7. **新发现（非本批引入）**：助手回复中的 `【正文】` 标记会在下一轮请求里原样带回；本批未处理，建议后续批次统一在 `parseSceneReply` 收口。
8. **测试工具留库**：`docs/ui/tools/mock-openai.mjs`（假 OpenAI 服务）与 `docs/ui/tools/cdp-drive.ps1`（WebView2 调试驱动）随本批一起入库，便于复跑；不需要可单独移除。
