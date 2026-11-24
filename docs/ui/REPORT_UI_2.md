# REPORT_UI_2（界面改版第 2 批：首次连接 AI）

批次：UI 第 2 批
分支 / 提交：master，51d5ed5（UI2-1）/ e284579（UI2-2）/ e2e476b（UI2-3）/ 481e8a4（UI2-4）/ a9ef70e（UI2-5）+ docs 提交，tag：ui-batch-2

| 编号 | 状态 | 改动文件 | 实机验证结果 | 备注 |
|---|---|---|---|---|
| UI2-1 | 完成 | src/stores/uiStore.ts、src/components/Settings/AboutPanel.tsx | 实机 ✅：新装持久化 uiMode=simple/showModeIntro=false；构造 v1 老数据 reload 后 migrate 为 simple+showModeIntro=true（version 2）；关于页临时开关切 simple/classic 双向生效 | 连接流程状态机（connectRequest/needConnectOpen/connectPendingStart/connectSucceededAt/surfaceAiBlocker）同住 uiStore.ts，随本提交入库（消费方在 UI2-3/UI2-4 接线）；升级提示弹窗本批只记字段，第 5 批实现 |
| UI2-2 | 完成 | src/lib/connectProvider.ts（新增）、src/providers/openai.ts | 实机 ✅：mock 连接全程 3 项进度依次打勾；401 在"检查密钥"停止；404 不算失败；断网分类为网络错误；保存后 activeProvider/activeModel/fastModel/contextWindow 全部落库；同类型同地址二次连接只更新密钥（不重复建） | 顺手修了 fetchAvailableModels：Rust http_fetch 的 Err（HTTP {status} / 请求失败）原样透传，不再吞掉后回落浏览器 fetch（跨源被 CORS 拦成 "Failed to fetch"，导致密钥错误被误判成未知错误）。这是连接流程按状态码分类的前提，对 ProviderConfig 测试连接也是改善 |
| UI2-3 | 完成 | src/components/Connect/ConnectAI.tsx（新增）、src/index.css | 实机 ✅：第一屏照原型（4 推荐卡、DeepSeek+硅基流动"推荐"tag、note 文案、"中转/其他服务"展开、"先逛逛"仅首次显示）；第二屏三步、DeepSeek 卡显示官网按钮+keyHint、密码框+粘贴；完成连接 3 项打勾；错误行 title+detail+查看详情（raw 弹窗，无错误码）；成功屏文案+按入口区分按钮；Esc 返回上一屏、Enter 提交 | 打开官网按钮未真实点击（避免测试中弹出外部浏览器）；粘贴按钮走剪贴板 API，CDP 环境下未验证 readText 成功路径（回落逻辑代码在） |
| UI2-4 | 完成 | src/components/Layout/AppShell.tsx、src/hooks/useChat.ts、src/components/Create/CreateModeView.tsx、src/lib/contextCompress.ts | 实机 ✅：先逛逛→connectSkipped=true→开局流程+顶部提示条；选题材→开始故事→底部引导弹出（原型文案）；去连接→连接成功→"继续我的故事"→开局消息自动发出（mock 流式回复出现）；CreateModeView/整理新卷的"未配置"拦截同样改走引导（代码路径同一函数，未逐一实机点） | 首页提示条在开局流程为悬浮条（推开内容起点 116px 避让标题）；书架首页本身是第 3 批内容 |
| UI2-5 | 完成 | src/components/Settings/ProviderConfig.tsx、src/components/Chat/DialogueNovel.tsx | 实机 ✅：设置页"添加自定义"在简洁模式打开连接页（直进第二屏带接口地址）；classic 模式同一按钮直接建空服务商（原行为）；错误卡片"重新填写密钥"→连接页（标题"重新填写密钥"、"重新粘贴一次密钥"说明）→重连成功→"回到故事"回对话 | 服务商列表逐项"点击添加"同样被拦截（同一 onClick 分支），实机验证了自定义入口 |

构建：pnpm typecheck ✅；pnpm lint ✅（0 error / 17 warning，与 UI1 基线一致，均为既存 react-hooks/exhaustive-deps）；pnpm build ✅；cargo check 未跑（本批无 Rust 改动，仅前端）

## 回归清单

- ✅ 清空数据启动 → 连接页自动出现（from=first）→ 选服务 → 第二屏 → 完成连接：3 项进度依次打勾，成功进开局。注：预设服务的"打开官网"与真实密钥连接未实测（无真实密钥），完整连接链路用自定义服务 + 本地 mock（docs/ui/tools/mock-openai.mjs，端口 8710）验证，走的是同一条 connectProvider
- ✅ 错误密钥：第一项"检查密钥"处停止，显示"密钥不对或已失效"（+可能原因），直接再点完成连接重试成功（mock 401→ok 同页重试）
- ✅ 自定义中转地址：带 /v1（http://127.0.0.1:8710/v1）与不带 /v1（http://127.0.0.1:8710，mock 模拟"只暴露 /v1/*"的中转，裸 /models 404 → 自动补 /v1 重试成功）都能连成功
- ⚠️ 不支持 /models 的服务：404 不算失败已验证（进到挑模型步，mock nomodels 场景）；"仍成功、用预设模型继续"完整路径未实测——预设服务需要真实密钥才能连；且自定义服务的预设模型列表为空，404 时会提示"没有挑到能写故事的模型"（按规范实现，规范未定义 custom 的预设模型兜底）
- ✅ 断网（不可达地址 http://127.0.0.1:9/v1）：显示"连不上 AI 服务"
- ✅ "先逛逛" → 选题材 → 开始故事 → 弹出引导 → 连接成功 → 自动开局（开局消息由 useChat 保留并在 connectSucceededAt 变化后自动续发）
- ✅ 老用户升级：构造 v1 持久化数据（无 uiMode 字段）+ 已有服务商，reload 后 uiMode=simple、showModeIntro=true（version 2），已有服务商不受影响，不出现连接页
- ✅ 切换到 classic 模式：欢迎页照常出现（清数据 + uiMode=classic）、设置页/添加行为与之前完全一样（添加自定义直接建空服务商）、无任何新增浮层残留
- ✅ 390px：连接页第一屏/第二屏均无横向滚动（scrollWidth=390），卡片单列；可点元素高度 ≥44px

## 截图

docs/ui/screens/batch2/：01 连接页第一屏（桌面）、02 390px 第一屏、03 先逛逛-首页提示条、04 开始故事-需要AI引导、05 第二屏-自定义服务、06 连接成功屏、07 连接成功自动开局、08 设置-模型服务列表、09 密钥错误-检查密钥停止、10 断网-连不上AI服务、11 错误卡片-重新填写密钥、12 关于-界面模式开关、13 经典模式欢迎页、14 第二屏-DeepSeek、15 390px 第二屏

## 未解决或新发现的问题

1. 【新发现·已在本批修复】fetchAvailableModels 吞掉 Rust http_fetch 的 Err 后回落浏览器 fetch，跨源场景一律 "Failed to fetch"，任何状态码分类都失效。已改为 Err 字符串透传（UI2-2 提交内）。若后续发现该回落有其他依赖场景（纯浏览器环境），再补/env 判断
2. 【规范空白】custom（中转/其他服务）预设模型列表为空：服务不支持 /models 时连接会在"挑选模型"步提示"没有挑到能写故事的模型"。规范只写了"用预设模型继续"，未定义 custom 的兜底。待定方案：第二屏加可选"手动填模型名"，或 custom 预设给常见默认模型——建议第 3 批前定夺
3. 【未实测】"打开官网"按钮（shell.open）与剪贴板粘贴成功路径未真实触发（避免测试弹外部浏览器/剪贴板权限差异），需人工各点一次确认
4. 【未实测】预设服务（DeepSeek 等）真实密钥的完整连接（拉真实模型列表+试写），需人工用真实密钥走一遍；本地验证已覆盖同一代码路径
5. 【第 5 批】升级提示弹窗（showModeIntro 的 UI）本批只写字段不弹窗；界面模式正式设置入口目前是关于页临时开关
6. 【已知·第 4 批范围】对话页消息操作按钮与正文重叠等 390px 布局问题沿用 UI1 报告记录，本批未处理
