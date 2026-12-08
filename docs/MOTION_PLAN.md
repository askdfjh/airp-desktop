# 灵叙动效改造计划（MOTION PLAN）

> 版本：v1（2026-12-08）
> 关联规范：`docs/MOTION_SPEC.md`
> 目标仓库：`C:\Users\OOTD\airp-desktop`
> 执行原则：按批次整批推进 → 整批自检 → 你确认 → 统一编译与验证；**不逐项编译、不逐项截图**

---

## 一、背景：现状数据（实测，非估计）

`src/styles/narra.css`（78KB）当前状态：

| 指标 | 实测值 | 问题 |
|---|---|---|
| `animation:` 使用 | 24 处 | 分散、语义重复 |
| `animation ... both` | 19 处 | fill 终态残留 transform，威胁 fixed 子元素 |
| `@keyframes` | 12 个 | 数量合理，但复用混乱 |
| 过渡时长取值 | 9 档（120/140/150/160/180/200/220/260/280/300） | 同语义四种时长并存 |
| 裸写 `ease` | 大量（多为入场） | `ease` 起步慢，入场手感"迟疑" |
| `cubic-bezier` 手写 | 10 处 | 缺少命名，无法统一演进 |
| `backdrop-filter` | 12 处 | WebView2/安卓性能与包含块风险 |
| `position: fixed` | 7 处 | 5 类浮层，需确认挂载层 |
| `prefers-reduced-motion` | 1 处（全局 0.01ms 一刀切） | 缺结构性替代方案 |

浮层 portal 现状（已核查 `src/` 全部 tsx）：

- 已 portal：`FunctionBar`（菜单/toast/三处面板）、`ReadingSheet`、`UndoToast`、`DataPanel` 导入弹窗、`ProtagonistSelect`、`SimpleSettings`
- 已在根挂载：`ContextMenuHost` 在 `AppShell` 挂载一次（全局唯一宿主，非页面内）
- **仍内联（需处理）**：`SimpleChat.tsx:795` 的 `.nx-toast`、`Bookshelf.tsx:467` 的 `.nx-toast`

结论：**结构改造量远小于预估，只有 2 处 toast 需要 portal 化。**

---

## 二、目标与非目标

**目标**

1. 全站动效收敛到 5 档时长 + 4 条曲线，语义一致、节奏统一
2. 消除 `fill-mode` 导致 fixed 元素错位的隐性 bug
3. 浮层全部挂在安全的渲染层，不再受动画容器影响
4. 清掉 AI 味动效；正文阅读区零动画
5. 安卓端达到"像原生"的基本线（hover / 高亮 / dvh / 安全区 / 输入缩放）
6. 建立可复用的验收清单，后续每次 UI 改动都过一遍

**非目标**

- 不引入 Framer Motion / GSAP / 任何动效库
- 不重做视觉设计（配色、排版、圆角、图标均不动）
- 不加"为了好看"的新动效（本计划以**减法与统一**为主）
- 不改动业务逻辑与数据结构

---

## 三、批次划分

### 批次 0：基线快照（不改代码）

| 步骤 | 内容 | 产出 |
|---|---|---|
| 0.1 | 确认工作区干净、当前分支与最近提交 | 记录 commit 短哈希 |
| 0.2 | 截四个页面（书架 / 新故事 / 素材 / 我的）桌面端现状 | `.screenshots/motion-baseline/` |
| 0.3 | 用 §6.3 脚本记录 fixed 元素滚动位移基线 | 一份数值表 |

**目的**：改造后用同一组截图与数值对比，避免"感觉变快了"这类无法验收的描述。

---

### 批次 A：动效 token 化（纯样式，不改行为）

**范围**：仅 `src/styles/narra.css`

| 任务 | 具体动作 |
|---|---|
| A1 | 在 `:root` 增加 5 个时长 token：`--motion-1:100ms`、`--motion-2:140ms`、`--motion-3:200ms`、`--motion-4:260ms`、`--motion-5:300ms` |
| A2 | 增加 4 个曲线 token：`--ease-out:cubic-bezier(0.16,1,0.3,1)`、`--ease-in:cubic-bezier(0.4,0,1,1)`、`--ease-in-out:cubic-bezier(0.65,0,0.35,1)`、`--ease-drawer:cubic-bezier(0.32,0.72,0,1)`（drawer 已有，保留原值） |
| A3 | 13 处 `150ms` → 按语义归并：小元素 `--motion-2`、标准容器 `--motion-3` |
| A4 | 7 处 `140ms` 与 2 处 `160ms` → 统一 `--motion-2`；2 处 `120ms` 保留为 `--motion-1`/`--motion-2` 按语义 |
| A5 | 5 处 `200ms`、220ms、260ms、280ms、300ms → 归并到 `--motion-3` / `--motion-4` / `--motion-5` |
| A6 | 所有入场 `ease` → `var(--ease-out)`；`nr-screen-out` 等退场 → `var(--ease-in)`；`ease-in-out` 仅用于屏幕内位移 |
| A7 | 修正 `transition: ... .s` 这类无效值（1 处） |

**风险**：低。只改变量与取值，不改变触发时机与结构。
**验收**：`grep` 时长取值只剩 5 个 token；四页截图与基线对比，骨架位置无位移。

---

### 批次 B：`fill-mode` 安全修复

**范围**：`narra.css` 的 19 处 `animation ... both`

| 任务 | 具体动作 |
|---|---|
| B1 | 入场动画（结束态 = 默认态）→ `both` 改 `backwards`：L165、L176、L641、L848、L1270、L1527、L1738、L1797、L1871、L1932、L1969、L2258 |
| B2 | 退场动画保留终态 → 保留 `forwards`（L177、L1882、L1883 等），并确认结束后节点被卸载或移除动画类 |
| B3 | 覆盖层：L1256、L1728、L2352、L2398 逐条判定"默认态 vs 终态"，按同一规则处理 |
| B4 | 给所有带 `backdrop-filter` 的卡片确认内部无 `fixed` 子元素（12 处：L189/190/879/880/1255/1395/1396/1605/1606/2167/2256/2257） |

**风险**：中低。若某处依赖 `both` 保持起始状态（例如 `from` 里才有的样式），改 `backwards` 后首帧可能闪现。**逐条改，改完看首帧**。
**验收**：动画结束后容器 `getComputedStyle().transform === "none"`；fixed 元素滚动 3000px 后 `top` 不变。

---

### 批次 C：浮层收口（唯一涉及结构）

**范围**：`SimpleChat.tsx`、`Bookshelf.tsx`

| 任务 | 具体动作 |
|---|---|
| C1 | `SimpleChat.tsx:795` 的 `.nx-toast` 用 `createPortal(..., document.body)` 包裹 |
| C2 | `Bookshelf.tsx:467` 的 `.nx-toast` 同样 portal 化 |
| C3 | 统一 toast 的 `bottom` 计算：桌面 `24px`、安卓 `calc(16px + env(safe-area-inset-bottom))` |
| C4 | 校验 z-index 层级：toast 需高于 `.nx-ctx`(240)、`.nx-panel-mask`(240)，建议 260 起 |
| C5 | 顺手确认 `ContextMenuHost` 的挂载父节点无 `transform`（AppShell 根层应保持"干净"） |

**风险**：中。portal 后 toast 不再继承父级作用域样式，需确保挂在 `body` 上仍能取到主题 CSS 变量（项目已在 `AppShell.tsx:237` 注释确认主题类挂 `html`，所以安全）。
**验收**：删除撤销 toast、书架撤销 toast 正常显示与点击；滚动列表时 toast 不跟动。

---

### 批次 D：减法与平台专项

**范围**：`narra.css` + 少量组件

| 任务 | 具体动作 |
|---|---|
| D1 | 删除 AI 味动效：hover 缩放、卡片悬停位移、每个区块淡入、多元素错峰 spam |
| D2 | 正文阅读区：确认零动画（`NovelText` / `StreamingText` 无逐字动画） |
| D3 | 高频操作去动画：击键、滚动、翻页、快捷键 |
| D4 | 安卓：所有 `:hover` 包进 `@media (hover: hover)` |
| D5 | 安卓：`-webkit-tap-highlight-color: transparent` + `:active` 100ms 反馈 |
| D6 | 安卓：`100vh` → `100dvh`（含 composer 与全屏面板） |
| D7 | 安卓：输入框 `font-size` ≥ 16px；底部安全区 `env(safe-area-inset-bottom)` |
| D8 | reduced-motion 补强：`animation: none` 不得使用；结构性转场直接切换；核对 `animationend` 依赖 |

**风险**：中。删除动效可能影响依赖动画结束回调关闭浮层的逻辑，需逐条确认。
**验收**：安卓真机走一遍主流程（首页→新建→对话→书架→设置），无粘滞 hover、无高亮闪、键盘弹起不跳版。

---

## 四、验证策略

**每批次内部**（不编译）

1. 静态自检：`grep` 关键模式（野值时长、裸 `ease`、`both`、`transition: all`）
2. 生成"改动清单"：改了哪些行、前后取值、共计多少处

**每批次收尾**（你确认后执行一次）

1. `npm run build`（tsc + vite）
2. 桌面端跑 debug 包，用 `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222` 配 CDP 脚本
3. 四页截图对比基线
4. 安卓：仅在涉及平台专项的批次（D）执行一次真机验证
5. 全过 → 提交一次 commit

---

## 五、提交与回滚

- 每批次一个独立 commit，message 形如 `style(motion): A 批次 token 化`
- 任一批次出问题，单独 `git revert` 该 commit，不影响其他批次
- 不 force push、不改写历史
- 不修改用户既有文件（除 `narra.css` 与两处 toast 组件），不移动目录

---

## 六、工作量与顺序

| 顺序 | 批次 | 预估 | 依赖 |
|---|---|---|---|
| 1 | 批次 0 基线 | 0.5 轮 | 无 |
| 2 | 批次 A token 化 | 1 轮 | 0 |
| 3 | 批次 B fill-mode | 1 轮 | A |
| 4 | 批次 C 浮层收口 | 1 轮 | 无（可并行） |
| 5 | 批次 D 减法 + 安卓 | 1.5 轮 | A、B、C |

**建议先做 A → B**：这两批决定"基础节奏"和"隐性 bug"，且不碰结构；C 紧随其后收口；D 放最后做减法与移动端。

---

## 七、已定的决策（默认采纳推荐值）

1. **接受五档 token**：100 / 140 / 200 / 260 / 300；野值全归并
2. **四页统一 260ms**（书架/新故事/素材/我的），退场 200ms
3. **只 portal 两处 toast**（其余浮层已安全），C 批次范围据此缩小
4. **正文阅读区零动画**，作为不可回退的硬约束
5. **不引入任何动效库**

---

## 八、完成定义（DoD）

- [ ] 时长取值只剩 5 个 token，无 150/180/220/280 等野值
- [ ] 入场上屏无"迟疑感"，退场明显快于入场
- [ ] 19 处 `both` 全部按"默认态/终态"重新判定完毕
- [ ] 动画结束后容器 `transform` 为 `none`
- [ ] 两处 toast 已 portal，滚动内容时不跟随
- [ ] 正文区无动画
- [ ] 安卓真机主流程无异常
- [ ] `docs/MOTION_SPEC.md` 的验收清单可整条勾完
- [ ] 每批次均有独立 commit，可单独回滚

---

## 九、需要你现在回复的

- 是否按 **A → B → C → D** 顺序执行？
- 批次 0 的基线截图要不要一起做（约多 10 分钟）？
- 确认后我从批次 A 开始，改完只给清单与摘要，不打包。
