# UI 第 3 批：书架首页 + 一屏开新故事 + 素材库

> 来源：规划第 4 节、第 5.2、5.3、5.8 节和第 11 节 P3；原型中的"书架""新故事""素材库"页面。本文件可以单独交给执行 AI。
> **前置条件**：第 1、2 批已合并。
> **目标**：启动后，最多点 4 次就能读到第一段故事；续集合并显示成"一本书、多卷"。
> **涉及文件**：新增 `src/components/Home/Bookshelf.tsx`、`src/components/Home/QuickStart.tsx`、`src/components/Library/Library.tsx`、`src/lib/startAdventure.ts`、`src/lib/storyGroups.ts`、`src/lib/randomNames.ts`；修改 `uiStore.ts`、`AppShell.tsx`、`OnboardingFlow.tsx`（抽出开局逻辑）、`sessionStore.ts`（只新增按"书"操作的方法）、`sceneAnalyzer.ts`（可选，UI3-6）、`index.css`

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

- [ ] UI3-1 简洁模式的路由
- [ ] UI3-2 把开局逻辑抽成 `startAdventure()`
- [ ] UI3-3 续集分组 `storyGroups`
- [ ] UI3-4 书架首页
- [ ] UI3-5 一屏开新故事
- [ ] UI3-6（可选）开局后自动生成故事标题
- [ ] UI3-7 素材库外壳

**建议顺序**：UI3-2 → UI3-3 → UI3-1 → UI3-5 → UI3-4 → UI3-7 → UI3-6

---

## 任务详情

### UI3-1 简洁模式的路由

- `uiStore` 新增 `simpleRoute: "connect" | "home" | "quickstart" | "chat" | "settings" | "library"`，**不持久化**。经典模式继续使用原来的 `appPhase`，两者互不影响。
- 启动时的判断顺序：
  1. 没有可用的服务商，并且 `connectSkipped` 为 false → `connect`；
  2. 没有任何故事或聊天 → `quickstart`；
  3. 其他情况 → `home`。
- 进入 `chat` 时调用 `setActive(id)`。从 `chat` 返回 `home` 时**不要清空**消息缓存，避免再次进入时重新加载闪烁。
- Android 返回键的分层：弹层或菜单 → 当前页面的子状态（例如快速开始页的"更多选项"）→ 返回上一个路由 → 在 `home` 时，沿用现有的"两次返回退出"。
- **验收**：三种启动情况分别进入正确的页面；Android 返回键逐层返回。

### UI3-2 把开局逻辑抽成 `startAdventure()`

- 把 `OnboardingFlow.tsx` 中 `handleComplete` 的逻辑（组装开局提示词、创建会话、绑定世界和角色、设置 `pendingOpeningMessage`、切换到对话）原样抽到 `src/lib/startAdventure.ts`：
  ```ts
  startAdventure(opts: {
    worldId?: string | "random";
    topicSchemeId?: string;
    mainEntryId?: string;
    stylePresetId?: string | null;          // null 表示自动匹配
    mode?: "player" | "novel" | "custom";    // 默认 "player"
    characterId?: string;
    playerName: string;
    scenarioId?: string | "random" | "ai";
  }): Promise<string /* sessionId */>
  ```
- `OnboardingFlow` 改为调用这个函数，**经典模式下的开局效果必须和之前完全一样**。改动前后各开一个同样参数的故事，对比诊断导出中的开局提示词，应该一致。
- 原来从 uiStore 的 `selected*` 字段读取的参数，改为通过 `opts` 传入；`OnboardingFlow` 在调用前自己从 store 里读出来再传。
- "随便来一个"：复用现有"随机开局"的逻辑（世界、视角、角色、场景全部随机），但视角固定为默认的玩家视角。

### UI3-3 续集分组 `storyGroups`

- **新建** `src/lib/storyGroups.ts`：
  ```ts
  interface StoryGroup {
    key: string;              // chainId ?? id
    kind: "story" | "chat";   // 对应 kind 为 adventure 或 blank
    latest: Session;          // 该组中 chainIndex 最大的会话
    volumes: Session[];       // 按 chainIndex 升序
    title: string;            // 第一卷的标题（用户重命名过就用重命名后的）
    updatedAt: number;        // 组内最大的 updatedAt
    favorite: boolean;        // 组内任意一卷被收藏
  }
  groupSessions(sessions: Session[], favorites: Favorite[]): StoryGroup[]
  // 排序：收藏在前，然后按 updatedAt 倒序
  ```
- `sessionStore` 新增按"书"操作的方法，内部逐卷调用现有方法：
  - `renameGroup(key, title)`：所有卷一起改名；
  - `favoriteGroup(key, on)`：收藏挂在最新的一卷上；
  - `removeGroup(key)`：每一卷都软删除，返回被删除的 id 列表，供撤销使用；
  - `restoreGroup(ids)`。
- 删除时，组内任何一卷被收藏都会被现有的 `remove` 拦截。在 `removeGroup` 中先自动取消收藏再删除，并在提示中写明。
- 为 `groupSessions` 写单元测试，覆盖：普通故事、3 卷续集、从续集分出的分支（`parentId` 存在但 `chainId` 不同）、聊天。

### UI3-4 书架首页

- **新建** `src/components/Home/Bookshelf.tsx`，照原型的"书架"页面实现：
  - **顶栏**：左边"灵叙"，右边搜索和设置两个按钮。
  - **未连接 AI 时**的提示条（第 2 批 UI2-4）。
  - **"继续阅读"大卡片**：取 `updatedAt` 最新的一组，显示书名、"第 N 卷 · 第 N 章"（章节号的推导逻辑放在 `src/lib/chapterInfo.ts`，从 `DialogueNovel.tsx` 中抽出来，供第 4 批复用）、最近时间、最后一段 AI 正文的前两行。点击进入这一组的最新一卷。
  - **两个按钮**：主按钮"开始新故事"、次要按钮"自由聊天"（新建 `kind: "blank"` 会话后进入对话）。
  - **"我的故事"列表**：图标区分故事和聊天，显示书名、题材、卷数、时间；收藏的显示星标并排在前面。每行的"⋯"菜单：重命名、收藏或取消收藏、删除。
  - 删除后显示提示"已删除「书名」[撤销]"，5 秒内可以撤销，**不再弹确认框**。
  - **"最近删除 · 30 天内可以恢复"**：来自现有回收站，点"恢复"调用 `restoreGroup`；彻底删除放在高级设置里。
  - **搜索**：点搜索按钮后展开输入框，先按书名过滤；输入 2 个字以上时，再调用现有的 `searchMessages`，显示"在故事内容中找到 N 处"，点击后通过 `jumpToMessage` 跳转。
  - **空状态**：一句话加"开始我的第一个故事"大按钮，下面是文字链接"或者，先随便聊聊"。
- 列表项的标题和摘要都要截断，不能撑破布局。
- 列表在 200 本以上时不能卡顿（列表项保持轻量；需要的话再做简单的分段渲染）。

### UI3-5 一屏开新故事

- **新建** `src/components/Home/QuickStart.tsx`，照原型的"新故事"页面实现：
  - **题材卡片墙**：数据来自现有 `WorldSelect.tsx` 和 `TopicSelect.tsx` 使用的数据源，**不要自己重新写一份**；分类标签为全部、男频、女频。
    - 第一张卡片固定为"随便来一个"，**默认选中**；
    - 最后一张为"我的世界"：用户有自建规则书时列出来供选择，没有时跳转到素材库。
  - **"你在故事里的名字"**：输入框加一个随机按钮。名字池放在 `src/lib/randomNames.ts`（准备 60 个以上常见风格的名字），页面打开时自动随机填好。
  - **"更多选项"**：默认收起，展开后有：
    - 视角：玩家视角（默认）/ 小说视角，选中时下方显示一句说明；
    - 文风：自动匹配（默认）/ 各个风格预设；
    - 开局场景：随机（默认）/ AI 即兴 / 从列表选（选择后展开现有的开局场景列表）；
    - 主角：直接起名（默认）/ 选我的角色（列出已有角色卡）。
  - **底部固定栏**：左边是当前选择的摘要（例如"随便来一个 · 主角 林晚秋"），右边是主按钮"开始"。
  - 点"开始"：没有连接 AI 时，走第 2 批的统一引导；已连接时调用 `startAdventure`，然后进入对话页，AI 立即开始写开局。
- **验收**：在快速开始页**什么都不改，直接点"开始"**，就能进入对话并看到 AI 写出开局。

### UI3-6（可选）开局后自动生成故事标题

- 新故事的默认标题现在是"XX 的冒险"。改为在第一次场景分析时一起请求一个 `storyTitle`：在 `buildAnalyzePrompt` 中增加可选参数 `withTitle`，只在会话标题仍是默认值时传 true，要求 4–8 个字。
- 拿到标题后，如果用户这期间没有手动改过名，就更新会话标题。
- 失败时保持默认标题，不重试。

### UI3-7 素材库外壳

- **新建** `src/components/Library/Library.tsx`：两个标签页"我的角色"和"我的世界"，分别嵌入现有的 `CharacterPanel` 和 `WorldPanel`。本批只换外壳，里面的内容不改。
- 顶部有两个按钮：主按钮"让 AI 帮我写一个"（打开现有的 `CreateModeView`）、次要按钮"导入"。
- 从书架的"素材库"链接和快速开始页的"我的世界"卡片进入。

---

## 回归清单

- [ ] 清空数据并连接 AI 后进入快速开始；直接点"开始"就能读到开局（点击次数：启动后最多 4 次）
- [ ] 经典模式开局：和改动前的开局提示词一致（对比诊断导出）
- [ ] 有 3 卷续集的故事：在书架上显示为一本书，标注"3 卷"；点进去打开最新一卷
- [ ] 继续阅读卡片：显示最近的故事和最后一段正文摘要
- [ ] 删除一本书后点撤销：完整恢复；不撤销的话，会出现在"最近删除"里，恢复后正常
- [ ] 收藏的书排在最前面；删除已收藏的书时自动取消收藏，并有提示
- [ ] 搜索：按书名能过滤；搜索正文内容时能跳转到对应消息
- [ ] "我的世界"：有自建规则书时可以选择，没有时跳转到素材库
- [ ] 素材库中角色和世界的增删改查和之前一样
- [ ] 390px 宽度下：题材卡片两列显示，底部的"开始"按钮始终可见
- [ ] Android 返回键：逐层返回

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
