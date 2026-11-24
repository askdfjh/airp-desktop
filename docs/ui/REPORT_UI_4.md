# REPORT_UI_4（界面改版第 4 批：对话页）

批次：UI 第 4 批
分支 / 提交：master，49fa3fb（UI4-1）/ 2b58491（UI4-2）/ ce9c1ff（UI4-3）/ 48ed2e8（UI4-4）/ 25ea9bc（UI4-5）/ 8708ef5（UI4-6）/ 1aa743c（UI4-7）/ fe83746（UI4-8，空提交）/ 767794f（UI4-9）+ docs 提交，tag：ui-batch-4

说明：本批 UI 代码是一次性整体落地的，`SimpleChat.tsx` 与 `index.css` 覆盖了多个任务，所以 UI4-7 的提交里同时带上了对话页外壳与全部第 4 批样式；UI4-8 的差异实现随 UI4-1/UI4-7 的文件落地，该提交只记录任务与验收（空提交），没有拆成"能独立编译"的分步历史。

| 编号 | 状态 | 改动文件 | 实机验证结果 | 备注 |
|---|---|---|---|---|
| UI4-1 | 完成 | src/types/index.ts、src/lib/db.ts、src/stores/sessionStore.ts、src/hooks/useChat.ts | 实机 ✅：旧库升级后 `user_version=3`，`sessions` 出现 `webSearchOn`/`stylePresetId`；选"稳定输出"后 DB 写入 `stylePresetId='stable'`；「+」里开联网后写入 `webSearchOn=1`；从快照恢复后再打开仍自动迁到 v3，旧数据（11 个可见会话）完整 | `webSearchOn` 故意不进 `SESSION_BOOL_FIELDS`，否则 null 会被写成 0、无法表达"回到故事默认关"；`loadSessions`、`restoreConversations`、WebDAV 合并用的列清单已一起补齐 |
| UI4-2 | 完成 | src/components/Chat/ChatHeader.tsx（新增）、src/components/Chat/DialogueNovel.tsx、src/components/Layout/AppShell.tsx、src/lib/groupUndo.ts（新增）、src/components/Home/Bookshelf.tsx | 实机 ✅：顶栏为返回、书名（点击可重命名）、"第 N 卷 ▾ · 第 N 章 · 章节名"（单卷不显示卷号）、故事设定、⋯；卷弹层里当前卷标"正在写"、旧卷标"只读"，点击可切卷；⋯ 菜单项与规范一致；删故事回书架后 5 秒撤销 toast 正常 | 旧 AppShell 的 `.nx-chatback`"书架"按钮已删除（与新顶栏重叠）；经典模式走另一条分支，不显示新顶栏 |
| UI4-3 | 完成 | src/components/Chat/Composer.tsx（新增）、src/components/Chat/AttachmentPicker.tsx | 实机 ✅：常驻只有「+」、输入框、发送/停止；「+」菜单里图片在当前模型不支持视觉时置灰并写"当前 AI 看不了图片"，联网按 toolsUnsupported 置灰；附件预览、textarea 自增高、停止生成均可用；只读卷显示"这是第 N 卷，已经整理归档。[去最新一卷继续写]"并可切到最新卷 | ≤640px 占位文字换短句（否则被裁）；桌面仍用规范原文"写下你接下来要做的事，或者直接点上面的推荐……" |
| UI4-4 | 完成 | src/components/Chat/StoryPanel.tsx（新增） | 实机 ✅：四个标签"当前场景/出场角色/世界设定/文风"；当前场景读到地点（走廊尽头）、时间（深夜）、人物（你、陌生人）、最近进展；文风列表选中"稳定输出"后写库、重载保留；面板桌面 380px 右侧抽屉，390px 为底部 72% 抽屉并铺满宽度 | 世界设定里的"在素材库里编辑世界"入口接入 Library，未逐个点写操作 |
| UI4-5 | 完成 | src/components/Chat/MessageActions.tsx（新增） | 实机 ✅：每个气泡有「⋯」；菜单含复制、编辑这段、从这里分出新故事线（含"原来的故事不受影响"说明）、删除；桌面悬停出现，390px 长按弹出；删除后 5 秒撤销恢复 | 菜单改为 fixed 定位并按视口夹取，修掉了窄屏下菜单跑到屏幕左侧外面的问题 |
| UI4-6 | 完成（样式）/ 部分（长故事提示条未触发实机） | src/components/Chat/ErrorCard.tsx、src/lib/smartDefaults.ts、src/index.css | 实机 ✅ 错误卡片：断开 mock 服务后发送，出现"连不上 AI 服务 / 检查一下网络，或者过一会儿再试。"+ 重试（主按钮）+ 查看详情，警告图标为圆形徽标；长故事提示条只改了样式，未能触发（见未解决问题） | 顺带修了 `uiStore.notify` 没有落点的问题（新增 `.nx-globaltoast`），否则整理类的失败提示会静默丢失；换模型弹窗不再把 `BAAI/bge-m3` 这类向量模型列进来 |
| UI4-7 | 完成 | src/components/Chat/SimpleChat.tsx（新增）、src/components/Chat/freeChatCopy.ts（新增）、src/index.css | 实机 ✅：故事正文衬线、字号跟随 messageFontSize（sm 15 / md 17 / lg 19）、行高 1.9、最大宽 700px 居中；用户消息右侧浅色气泡（无衬线 15px）；"第 3 卷"卷首与"第 N 章 · 章节名"分隔线；思考折叠"AI 的构思过程 ▸"可展开；生成中"AI 正在构思"三点；最后一条 AI 常显"重写"；推荐"你可以："点击即发送 | 思考秒数只在内存里计时，重载后按规范回落到"AI 的构思过程"；对话页不再提供思考开关 |
| UI4-8 | 完成 | src/components/Chat/freeChatCopy.ts、src/components/Chat/SimpleChat.tsx、src/components/Chat/Composer.tsx | 实机 ✅：空状态"有什么想聊的？/问问题、改文章、头脑风暴都可以"；正文无衬线、字号比故事小 2px、走 MarkdownRenderer；无章节/推荐/故事设定；底栏默认"已开启联网查资料"；首条消息发出后标题变成消息前 16 字（实测"帮我改一段自我介绍，要简短有力"） | 自动标题只在标题仍是默认值（新的聊天/新聊天/空白会话）时改，用户改过标题不会被覆盖 |
| UI4-9 | 完成（换模型）/ 需人工（导出保存对话框） | src/components/Chat/ModelSheet.tsx（新增）、src/lib/exportStory.ts（新增） | 换模型弹窗实机 ✅：列出 deepseek-chat / deepseek-chat-flash / deepseek-reasoner（bge 已过滤），前两个标"推荐"，当前模型打勾，底部说明与规范一致；导出故事的文本拼装逻辑已写好，但系统保存对话框无法自动化，只到"点开菜单不报错" | 导出为 TXT：按卷号升序、"第 N 卷 · 标题"、"第 N 章 · 章节名"、正文、【你】…，不含思考/工具/场景分析 |

构建：`pnpm typecheck` ✅；`pnpm lint` ✅（0 error / 17 warning，全部是既存 react-hooks/exhaustive-deps）；`pnpm build` ✅（7.72s，产物 dist/）；cargo 未跑（本批无 Rust 改动）。

## 回归清单

- ✅ 常驻控件只剩「+」、输入框、发送/停止：桌面与 390px 截图均确认，没有多余按钮
- ✅ 第 7.1 节原有控件能在新位置找到：返回→顶栏左；重命名→⋯；故事设定→顶栏按钮；换模型/导出/设置/删除→⋯；思考开关已按规范从对话页移除
- ✅ 推荐行动点击直接发送；重写、编辑重发、分支、删除撤销均可用（删除撤销实测"先隐藏→撤销恢复"）
- 需人工 生成中点"停止"：代码路径同经典实现（stopStreaming），本轮未在真流上截停
- ✅ 故事默认不联网、聊天默认联网：故事底栏无联网提示，自由聊天底栏显示"已开启联网查资料"；开关写入 DB，重载保留
- ✅ 故事设定切文风：选"稳定输出"后写库、重载保留、下一段生效（走会话 stylePresetId）；"跟随全局"清空回全局
- ✅ 卷切换：第 3 卷 → 第 1 卷（锁定的旧卷）显示只读提示与"去最新一卷继续写"，点按回到第 3 卷
- 部分 整理成新卷：确认弹窗与菜单入口可用，点击后能走到"没有可整理的内容（已全部在最近保留范围内）"的正常拒绝分支（测试库消息量小）；3 卷→第 4 卷的完整新建 + 自动进入未跑成（见未解决问题 2）
- 部分 思考模型显示秒数：内存计时逻辑在，实机未跑出带 thinking 的响应（mock 未返回思考字段）
- ✅ 错误卡片样式与文案；长故事提示条样式改了但未触发（见未解决问题 1）
- 需人工 3 卷导出为一个 TXT：保存对话框无法自动化；文本拼装函数已实现
- ✅ 迁移 v3 与老数据升级；备份/WebDAV 字段保留只做了列清单同步，未跑真实恢复/同步
- ✅ 经典模式完全不变：切 `uiMode=classic` 后仍是原红色标注气泡 + FunctionBar（截图 24-classic）
- ✅ 390px：设定面板底部 72%、长按菜单、无横向滚动（scrollWidth=390）

## 截图

docs/ui/screens/batch4/：
- 顶栏与正文：01-chat.png、02-chat.png、13-send.png、20-header-menu.png
- 故事设定：03-storypanel.png、04-panel-style.png、05-style-selected.png、18-390-storypanel.png
- 「+」菜单与联网：06-plus-menu.png、07-websearch-on.png
- 卷切换与只读：08-volpop.png、09-readonly.png、10-readonly.png
- 消息菜单与删除撤销：11-msgmenu.png、12-msgdel-undo.png、19-390-longpress.png
- 自由聊天：14-freechat.png、15-freechat-send.png
- 错误卡片：16-errcard.png
- 390px 对话：17-390-chat.png
- 整理成新卷确认：21-compress.png
- 换模型弹窗：23-modelsheet.png
- 经典模式对照：24-classic.png

## 未解决或新发现的问题

1. 【未触发】长故事提示条（85%–95%）样式改了，但测试库消息量远不到阈值，且把 mock 模型的 contextWindow 调到 3000 也没稳定命中提示区间（估算口径与字符数关系没摸清），需要人工用一个真正很长的故事确认一次
2. 【未跑通】"整理成新卷"从 3 卷新建第 4 卷并自动进入：本批只验证到确认弹窗与"没有可整理的内容"拒绝分支。要跑完整流程需要一个上下文真的接近上限的会话，mock 环境造不出来
3. 【需人工】导出故事的保存对话框与写文件（Tauri dialog 无法脚本化）；文本拼装函数已实现，建议人工点一次并检查 TXT 的卷序与章节
4. 【需人工】生成中点"停止"、带 thinking 的模型显示"AI 构思了 N 秒"：都需要真实模型流，mock 覆盖不到
5. 【部分】备份恢复 / WebDAV 同步保留 `webSearchOn`、`stylePresetId`：只按规范同步了列清单与 defaults，未跑真实恢复与同步
6. 【需人工】Android 返回键在对话页、设定面板、消息菜单的逐层返回：桌面无法触发系统返回事件
7. 【测试数据】为测只读卷，曾把"青云问道"第 1 卷 `locked=1`；为测整理流程又插入过 16 条测试消息。收尾已用 `narra-snap-airp.db` 快照恢复 dev 库（恢复后重载自动迁到 v3，11 个可见会话），截图里的测试痕迹不影响代码
8. 【提交粒度说明】UI4-8 是空提交，UI4-7 的提交里含整套对话页外壳与样式；如果要每个提交都能独立编译，需要把 SimpleChat 与 CSS 再拆一轮，本批没有做

## 测试中修掉的 bug

1. 消息删除的"撤销"无效：`setHiddenIds` 的回调里读的是已经被置空的 `undoRef`，回调真正执行时拿不到 id。改成先把 id 取出来再更新状态，撤销恢复正常
2. `uiStore.notify` 全项目没有渲染落点：整理失败/进度这类提示一直静默丢失。补了 `.nx-globaltoast`，并挂到简洁模式的根节点
3. 窄屏长按菜单跑出屏幕左边界：菜单原来贴着按钮向左展开，390px 下直接出屏。改为 fixed 定位 + 按实际宽高夹在视口内
4. 390px 设定面板两侧各留 16px 缝：`max-width: 92vw` 在小屏生效，补了 `max-width: 100%`
5. 390px 输入框占位文字被裁：改为窄屏用短句，桌面保持规范原文
6. 换模型弹窗把 `BAAI/bge-m3` 当成对话模型并标"推荐"：`isNonChatModel` 补了 bge/gte-/e5- 关键词
7. 顶栏第二行多余分隔符导致换行错位：改为单个 `nx-chat-sub-meta` span
8. 正文末尾多出一个"完成规划"占位：改为只在没有 AI 正文时显示"规则书生成中..."
