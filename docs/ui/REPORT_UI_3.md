# REPORT_UI_3（界面改版第 3 批：书架与快速开始）

批次：UI 第 3 批
分支 / 提交：master，4443905（UI3-1）/ 6a11362（UI3-2）/ 4221758（UI3-3）/ 5736b4f（UI3-4）/ ff1c6ef（UI3-5）/ e9340c9（UI3-7）/ 30152d4（UI3-6）/ 5fd00d8（fix UI3-5 手机两列）/ 5c44f80（fix UI3-4 收藏提示）+ docs 提交，tag：ui-batch-3
（提交顺序按依赖：素材库外壳先于自动标题；任务编号与提交信息一一对应）

| 编号 | 状态 | 改动文件 | 实机验证结果 | 备注 |
|---|---|---|---|---|
| UI3-1 | 完成 | src/stores/uiStore.ts、src/components/Layout/AppShell.tsx、src/index.css | 实机 ✅：清数据启动落 connect（书架作为底层）→ 先逛逛回书架；连接完成回快速开始；书架/快速开始/素材库三个页面按 simpleRoute 切换；对话层常驻不重载；对话页"书架"返回可用 | simpleRoute 与 classic 的 appPhase 互不影响、不持久化；连接取消/需要 AI/返回键的落点都按 simpleRoute 收敛 |
| UI3-2 | 完成 | src/lib/startAdventure.ts（新增）、src/components/Onboarding/OnboardingFlow.tsx | 实机 ✅：经典模式三步开局与快速开始走同一函数；经典开局产出系统提示词与改动前逐字一致（见回归②）；随机开局、"玩家控制"预设切换在快速开始里生效 | 规则书解析、场景查找链、三档提示词拼装、规则书激活时序全部原样搬入，OnboardingFlow 只剩取值与调用 |
| UI3-3 | 完成 | src/lib/storyGroups.ts（新增）、src/stores/sessionStore.ts、tests/storyGroups.test.mjs（新增） | 单元测试 ✅ 7/7（`node --test tests/storyGroups.test.mjs`）；实机 ✅：同 chainId 的 3 卷折叠为一本标"3 卷"，点进去打开第 3 卷 | 同卷号分支的 latest 用"卷号最大，同卷号取 updatedAt 更新"；删除整组前先自动取消收藏以绕过现有单卷删除拦截 |
| UI3-4 | 部分 | src/components/Home/Bookshelf.tsx（新增）、src/lib/chapterInfo.ts（新增）、src/components/Chat/DialogueNovel.tsx | 实机 ✅：继续阅读卡（书名/第 N 卷 · 第 N 章/相对时间/最后一段正文）、开始新故事与自由聊天、我的故事列表与行菜单、重命名整组、收藏置顶、删除撤销、最近删除恢复、书名过滤与正文检索跳转、未连接 AI 提示条 | 未做：列表"题材"字段——`Session` 里没有题材字段，规范要求显示题材需先做 DB 迁移，本批未动，列表只显示卷数与时间（需另开任务） |
| UI3-5 | 完成 | src/components/Home/QuickStart.tsx（新增）、src/lib/randomNames.ts（新增）、src/index.css | 实机 ✅：23 张题材卡（含"随便来一个""我的世界"）、全部/男频/女频、名字输入与随机、更多选项（视角/文风/开局场景/主角）、底部摘要与开始；点开始直接读到开局；无 AI 时不建会话走统一连接引导；390px 题材两列、开始按钮贴底可见 | "我的世界"在有自建规则书时弹出选择（已实测 3 本），没有时跳素材库（代码路径在，未实测空态） |
| UI3-6 | 完成（可选项） | src/lib/sceneAnalyzer.ts、src/hooks/useChat.ts、docs/ui/tools/mock-openai.mjs | 实机 ✅：快速开始开新故事后标题由"XX 的冒险"变为"重门夜行"；经典模式同样生效 | 只在会话标题仍是默认值时请求标题；拿到后若标题未被用户改过才重命名；失败保持默认不重试；storyTitle 从结果里移除不入库 |
| UI3-7 | 部分 | src/components/Library/Library.tsx（新增）、src/index.css | 实机 ✅：两个标签"我的角色""我的世界"分别渲染原 CharacterPanel / WorldPanel（角色 5 预设+2 张提取卡、世界 14 本内置规则书）；"让 AI 帮我写一个世界"打开 CreateModeView 并正常发起提问；返回书架 | "导入"按钮当前只提示"暂未支持"，仓库里没有导入实现，留待后续批次（如实标注，不做假入口） |

构建：pnpm typecheck ✅；pnpm lint ✅（0 error / 17 warning，与 UI1/UI2 基线一致，均为既存 react-hooks/exhaustive-deps）；pnpm build ✅；单元测试 ✅ 7/7；cargo check 未跑（本批无 Rust 改动）

## 回归清单

- ✅ 清空数据并连接 AI 后进入快速开始，直接点"开始"读到开局：清数据启动先落连接页（第 2 批已定的前置），连接完成后回到快速开始，点 1 次"开始"即开局。若把连接算进点击次数会超过 4 次，按"连接 AI 后"的语义计为通过
- ✅ 经典模式开局提示词与改动前一致：同一组参数（重生·现代 / 平衡叙事 / 小说视角 / 回到关键节点 / 林晚）分别在改动前（git stash 回 HEAD）与改动后跑完三步开局，导出两库的 systemPrompt 与开局消息逐字比对——systemPrompt 670 字符完全相同、开局消息 275 字符完全相同。唯一差异是标题：改动前"林晚的冒险"，改动后"重门夜行"（UI3-6 的预期行为）
- ✅ 3 卷续集在书架显示为一本书并标注"3 卷"，点进去打开最新一卷（第 3 卷）
- ✅ 继续阅读卡显示最近的故事、第 N 卷 · 第 N 章、相对时间与最后一段正文摘要；最近一条是空白的自由聊天会话时，卡片切换为"继续聊天"变体
- ✅ 删除一本书后点撤销完整恢复；不撤销则进入"最近删除 · 30 天内可以恢复"，恢复按钮可用
- ✅ 收藏的书排在最前并带星标；删除已收藏的书时自动取消收藏，提示写明"（已取消收藏）"，撤销时收藏一并恢复
- ✅ 搜索：按书名过滤只留下匹配行；正文检索显示"在故事内容中找到 N 处"，点击结果跳到对应消息
- ✅ "我的世界"：有自建规则书时弹出选择列表（实测 3 本）；没有自建规则书时跳素材库的代码路径已接（空态未实测，见未解决问题）
- ✅ 素材库中角色与世界的展示与原组件一致（外壳替换，内部逻辑未改）；增删改写操作未逐个点，需人工确认
- ✅ 390px：题材卡片两列（每列 172px），scrollWidth=390 无横向滚动，底部开始栏固定在视口内（按钮 bottom=832 < 844）
- 需人工 Android 返回键逐层返回：桌面环境无法触发 onBackButtonPress；代码侧已实现 settings→home、chat/library/quickstart→home、connect→关闭并落回，需真机确认

## 截图

docs/ui/screens/batch3/：
- 启动与连接：00-start.png、01-a.png、04-connected.png
- 快速开始：02-quickstart.png、06-quick-more.png、36-1200-quickstart.png、35-390-quickstart-2col.png、39-myworld-sheet.png
- 书架：05-first-story.png、08-shelf-list.png、09-row-menu.png、10-fav-top.png、11-deleted-undo.png、12-trash.png、34-shelf-final.png、37-toast-unfav.png、38-undo-fav.png
- 搜索与跳转：13-search-title.png、14-search-body.png、15-jump.png
- 自由聊天与素材库：16-freechat.png、17-library.png、18-library-world.png、19-library-back.png
- 390px：20-390-shelf.png、21-390-shelf.png、22-390-quickstart.png、23-390-library.png、35-390-quickstart-2col.png
- 设置与经典模式对照：24-settings.png、26-settings-top.png、27-classic.png、28-classic-dialogue.png、31-ab-new-step1.png、32-ab-old-step1.png、33-ab-old-dialogue.png

## 未解决或新发现的问题

1. 【规范空白·未做】"我的故事"列表要显示题材，但 `Session` 没有题材字段，需要 DB 迁移或在会话创建时落库题材。本批按"不迁移"处理，列表只显示卷数与时间，待确认后单独排期
2. 【未实测】"我的世界"空态（没有自建规则书时直接跳素材库）：当前开发库有 3 本自建规则书，无法在不破坏数据的前提下验证，需人工在干净库上点一次
3. 【未实测】素材库内角色/世界的增、删、改：本批只换了外壳，内部仍为原组件，写操作未逐个点击验证，需人工确认
4. 【占位】素材库"导入"按钮目前只提示暂未支持（仓库没有导入实现），按规范先留入口，后续批次补
5. 【需人工】Android 返回键逐层返回，桌面无法触发系统返回事件
6. 【测试环境说明】经典模式提示词 A/B 对比期间，用 dev 库快照 + 临时 reload 切 classic（localStorage `airp-ui-v3` 的 uiMode），对比完成后已恢复库快照与工作区，dev 数据回到测试前状态
7. 【已知小问题】两处测试数据里出现了重复的"重门夜行 1 卷"（连续开两个故事时的测试残留），属于测试数据不是代码问题；真实使用中每本书有独立 chainId

## 测试中修掉的两个真 bug

1. 页面顶部点击被桌面自绘标题栏吃掉：`.seed-titlebar` 高 40px、z-index 5000 覆盖页面顶栏，"书架"按钮点不动。已在 UI3-1 里让 `.nx-page` 与 `.nx-chatback` 让开，修复后返回按钮正常
2. 快速开始连续开第二个故事时首条 AI 回复丢失：useChat 的加载 effect 只在首次挂载时置 loading，切会话时占位消息被随后的 `setMessages([])` 清掉。改为每次 activeSession 变化都重置加载态，第三个故事开局正常
