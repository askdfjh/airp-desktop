# 灵叙 Narra 动效规范（Motion Spec）

> 版本：0.1 草案（2026-12-08）
> 适用：桌面端（Tauri Windows / WebView2）+ 安卓端（Tauri Android / WebView）
> 载体：`src/styles/narra.css` 单文件体系，**不引入 Framer Motion / GSAP**
> 状态：待确认（确认后才进入实施与打包）

---

## 0. 这份规范要解决什么

不是教怎么加动画，而是**约束什么时候不加、加多少、用什么曲线**。灵叙是阅读与写作工具，界面气质是"安静、克制、温润"，动效的目标只有三个：

1. 让状态变化不突兀（出现/消失有交代）
2. 让操作有确认感（按下、成功、失败）
3. 让空间关系可理解（从哪来、回哪去）

**不做的事**：不炫技、不做背景常驻动效、不给高频操作加动画、不在正文阅读区加任何动效。

---

## 1. 三条总原则

**原则一：每个动画必须能回答"为什么动"。**
答不出"空间连续性 / 状态提示 / 操作反馈 / 解释关系 / 避免跳变"中的任意一条，就不该存在。为好看而加的动效，删。

**原则二：宁少勿多，宁短勿长。**
NN/G 的结论：动画**过长比过短常见得多**，500ms 已开始像卡顿。灵叙绝大多数交互动效应落在 **120–260ms**。

**原则三：跟随平台惯例，不为了"独特"牺牲可用性。**
Hacker News 上对 AI 设计 Skill 最有力的批评是：UI 动画是可供性（affordance），不是表演；系统字体、原生控件、平台手势不该被"个性化"取代。灵叙的独特性应体现在排版与配色，**不是动效**。

---

## 2. 时长 Token

### 2.1 现状（`narra.css` 实测）

| 时长 | 出现次数 | 说明 |
|---|---|---|
| 150ms | 13 | 占比最高，多为过渡默认值 |
| 140ms | 7 | 与 150ms 并存，语义重复 |
| 200ms | 5 | 页面/覆盖层入场 |
| 160ms | 2 | 零星 |
| 120ms | 2 | 右键菜单 |

问题：**120/140/150/160/200/220/260/280/300 九档混用**，同样语义的页面入场出现 160/200/220/260 四种时长，无法形成节奏。

### 2.2 收敛为 5 档（唯一合法取值）

| Token | 值 | 用途 | 典型对象 |
|---|---|---|---|
| `--motion-1` | **100ms** | 瞬时反馈 | 按钮按下、开关、勾选、颜色/描边变化 |
| `--motion-2` | **140ms** | 小元素进出 | 图标切换、菜单项展开、tooltip、滚动条淡入 |
| `--motion-3` | **200ms** | 标准容器 | 右键菜单、下拉、toast、卡片、对话框 |
| `--motion-4` | **260ms** | 结构级转场 | 页面切换、设置页、侧边面板 |
| `--motion-5` | **300ms** | 大面积覆层 | 底部动作面板、全屏 sheet（仅此一类） |

**安卓端**：同 token 体系，`--motion-4`、`--motion-5` 各降一档（260→200，300→240），其余不变。不另建一套 token，避免双份维护。

### 2.3 进出不对称（硬规则）

**退出比进入快 20%–30%**。用户在意"出现的东西"，离场应迅速让位。

| 场景 | 进入 | 退出 |
|---|---|---|
| 页面切换 | 260 | 200 |
| 底部面板 | 300 | 240 |
| 菜单 / 弹窗 | 200 | 160 |
| toast | 200 | 160 |

### 2.4 禁止

- 任何交互动效 > **300ms**（加载/进度除外）
- 任何交互动效 < **80ms**（低于感知阈值，等于没做）
- 用 `transition: all`（会带上布局属性，必然掉帧）

---

## 3. 缓动 Token

### 3.1 四选一，不许裸写 `ease`

| Token | 值 | 用途 |
|---|---|---|
| `--ease-out` | `cubic-bezier(0.16, 1, 0.3, 1)` | **入场**（快起、软落） |
| `--ease-in` | `cubic-bezier(0.4, 0, 1, 1)` | **退场**（慢起、快走） |
| `--ease-in-out` | `cubic-bezier(0.65, 0, 0.35, 1)` | **屏幕上位移**（A 点到 B 点） |
| `--ease-drawer` | `cubic-bezier(0.32, 0.72, 0, 1)` | 抽屉 / 底部面板（项目已在用） |

### 3.2 现状问题（重要）

`narra.css` 里有大量 `animation: nr-screen-in 200ms ease both`。**`ease` 是 `cubic-bezier(0.25,0.1,0.25,1)`，起步偏慢**——用在入场动画上，前 30ms 几乎不动，观感是"迟疑"。这正是 AI 生成动效最典型的手感问题（Emil Kowalski 反复点名的 `ease-in` 误用于入场）。

→ 所有入场统一改 `--ease-out`；所有 `nr-screen-out` 统一 `--ease-in`。

### 3.3 禁止

- **线性缓动**用于任何空间移动（唯一例外：spinner、进度条、呼吸循环）
- `ease-in` 用于入场
- 无 token 的手写 `cubic-bezier` 新值（新增曲线必须先加 token 并写入本节）

---

## 4. 属性白名单

**首选（GPU 合成，不掉帧）**：`transform`（translate / scale / rotate）、`opacity`
**可用但谨慎**：`filter`、`backdrop-filter`（贵，且会创建包含块，见 §6）
**禁止动画**：`width` / `height` / `top` / `left` / `right` / `bottom` / `margin` / `padding` / `box-shadow`（用 `transform` + 伪元素替代）

**状态变化不能只改透明度**：重要状态（成功、错误、选中）必须是 `opacity` + 位移或缩放组合，纯淡入淡出读不出"变化了什么"。

---

## 5. 三条编排硬规则

1. **三分之一规则**：任何元素不得在无中间关键帧的情况下横跨超过 1/3 屏幕；同时处于运动中的元素不超过总数的 1/3。
2. **错峰预算**：多元素依次入场，单次错峰间隔 50–75ms，**整串总延迟 ≤ 400ms**（超过用户就会觉得"在等"）。
3. **频率门**：每天触发 100 次以上的操作**不做动画**——输入框每次击键、列表每次滚动、阅读器翻页、快捷键触发的动作，全部立即响应。灵叙尤其要守住"正文阅读区零动画"。

---

## 6. 架构陷阱：`fill-mode: both` 会让 `position: fixed` 的子元素跑掉

> 这是本项目**已经踩在边上**的问题，也是外部动效 Skill 完全没有覆盖的一条。

**机理**：动画只要让容器产生非 `none` 的 `transform`（`translateY(8px)`、`scale(0.995)` 都算），容器就成为 `fixed` 子元素的**包含块**。配合 `animation-fill-mode: both/forwards`，动画结束后 transform 会**残留在 `matrix(1,0,0,1,0,0)`**——视觉上是"没位移"，但包含块已经换了，于是内部的悬浮按钮、输入区、toast 会**跟着内容滚动**。

**同样触发**：`filter`、`backdrop-filter`、`will-change: transform`、`contain: paint/layout`。

**实测数据**（同类项目 Playwright 复现）：`fill-mode: both` 时 FAB 的 `top` 从 4326 滚到 1326；改 `backwards` 后 680 稳定在 680。

### 6.1 项目审计清单（`narra.css` 当前状态）

带 `animation: ... both` 的位置共 **19 处**：

- 页面/容器入场：L165、L176、L641、L848、L1270、L1527、L1738、L1797、L1871、L1932、L1969、L2258
- 覆盖层/面板：L177（退场）、L1256、L1728、L1882、L1883、L2352、L2398

`position: fixed` 的元素共 **7 处**：`.nx-setmodal-mask`(L1247)、`.nx-panel-mask`(L1728)、`.nx-toast`(L1917)、`.nx-globaltoast`(L1954)、`.nx-connectbanner`(L2245)、`.nx-ctx`(L2339)、`.nx-ctx-mask`(L2382)。

`backdrop-filter` 共 **12 处**：L189、L190、L879、L880、L1255、L1395、L1396、L1605、L1606、L2167、L2256、L2257。

### 6.2 处置规则

1. 入场动画结束态就是元素默认状态时，**用 `backwards` 或 `none`，不用 `both`**。退出需要留在终态才用 `forwards`，且退出后应移除节点。
2. **凡是 `fixed` 元素（toast、右键菜单、连接提示、浮动按钮、底部 composer），一律挂在 body 级容器或 portal 层，绝不嵌在任何带 transform / filter / backdrop-filter 的动画容器内。**
3. 需要给长列表容器做入场，改用内层包裹元素做动画，外层保持"干净"（无 transform）。
4. `backdrop-filter` 的卡片不要包 `fixed` 下拉，改用 portal。

### 6.3 验证方法（每次改完转场跑一次）

DevTools Console（桌面端 WebView2 可直接开 `--remote-debugging-port=9222`）：

```js
// 1) 记录 fixed 元素当前位置
const el = document.querySelector('.nx-ctx'); // 换成要查的元素
const before = el.getBoundingClientRect().top;
// 2) 滚动内容 3000px 后再取
const after = el.getBoundingClientRect().top;
console.log(before, after); // 必须相等
```

再检查动画结束后容器的 `transform` 是否为 `none`：

```js
getComputedStyle(document.querySelector('.nr-page')).transform
```

---

## 7. 灵叙专项规则（按模块）

| 模块 | 动效策略 |
|---|---|
| **正文 / 阅读区** | **零动画**。流式文本不做逐字动画，只做整体追加；不淡入、不位移 |
| **打字机光标** | 最多一个 900ms–1.2s 的 `opacity` 呼吸循环；禁用 `ease-in-out` 之外的曲线 |
| **顶栏（ChatHeader）** | 只允许 `background` / `border` 颜色过渡（100ms）；标题不做位移动画 |
| **底部 composer / 输入框** | 焦点只亮描边（100ms）；不缩放、不位移、不加阴影动画 |
| **书架卡片** | 入场 200ms `--ease-out` + 8px 上移；错峰 50ms，整串 ≤ 400ms；hover 只改描边与阴影，不放大 |
| **页面切换（书架/新故事/素材/我的）** | 统一 260ms `--ease-drawer`，退 200ms `--ease-in`；**不得四页四种时长** |
| **底部动作面板 / sheet** | 进 300ms `--ease-drawer`，退 240ms `--ease-in`；遮罩 180ms 纯 opacity |
| **右键菜单 / 上下文菜单** | 120–140ms `--ease-out`，`transform-origin` 必须跟随触发点（不是固定 center） |
| **toast** | 进 200ms、退 160ms；同时最多 1 条；不做弹跳 |
| **加载 / 生成中** | 允许 `linear` 循环（`nx-spin`、`nx-pulse`），不做进度条以外的位移动画 |
| **错误 / 成功反馈** | opacity + 轻微位移；**不用左右抖动**（廉价且引人不适） |

---

## 8. 安卓端（Tauri WebView）专项

外部 `mobile-native` 类 Skill 总结的"网页套壳"通病，逐条对照处理：

- **粘滞 hover**：所有 `:hover` 规则包进 `@media (hover: hover)`，触屏设备不得残留高亮
- **点击高亮闪烁**：`-webkit-tap-highlight-color: transparent`，改用 `:active` 的 100ms 反馈
- **100vh 抖动**：改用 `100dvh`，避免地址栏/键盘收起时跳变
- **输入框缩放页面**：输入框 `font-size` ≥ 16px
- **安全区**：底部 composer、顶栏用 `env(safe-area-inset-*)`，不与手势条打架
- **性能**：安卓 WebView 上 `backdrop-filter` 成本高，同类面板优先用半透明纯色（`--seed-glass`）替代

---

## 9. reduced-motion（现状需补强）

现有规则是全局一刀切：

```css
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
  }
}
```

**保留，但要补三条**：

1. **不要改成 `animation: none`**——会丢掉 `fill-mode` 的终态，元素可能停在不可见状态。用 0.01ms 保留终态是对的。
2. 结构性转场（页面切换、面板）在 reduced-motion 下应**直接切换**，不得留半透明残影。
3. 依赖 `transitionend` / `animationend` 回调的逻辑（如"动画结束后关闭遮罩"），需确认 0.01ms 下回调仍触发；否则改为不依赖动画事件。

---

## 10. 验收清单（每批次收尾勾一次）

- [ ] 每个新增动画都能说出"为什么动"
- [ ] 时长只用了 `--motion-1..5` 五档，无 150/180/220/280 等野值
- [ ] 入场用 `--ease-out`，退场用 `--ease-in`，无裸写 `ease`
- [ ] 退出比进入快 20%–30%
- [ ] 只用 `transform` / `opacity`，无布局属性动画
- [ ] 交错总延迟 ≤ 400ms
- [ ] 高频操作（击键、滚动、翻页、快捷键）无动画
- [ ] 带 `both` 的动画容器内**没有** `fixed` 子元素；toast/菜单已 portal
- [ ] 动画结束后容器 `transform` 为 `none`（或已用 `backwards`）
- [ ] 安卓真机：无粘滞 hover、无点击高亮闪、键盘弹起不跳版
- [ ] reduced-motion 下功能完整、无残影

**执行方式**：按大类批量改完，**统一跑一次清单与一次真机验证**，不逐项编译；改完先交你确认，确认后才 `npm run build` / 打包。

---

## 11. 与外部 AI Skill 的对应关系

| 外部 Skill | 本规范中的作用 | 对应章节 |
|---|---|---|
| `animate`（emilkowalski/skills） | 新增动画时的决策流程 | §1、§3、§4 |
| `review-animations` | 收尾逐条挑刺（默认 flag、通过要"赢得"） | §10 |
| `remove-animations` | 清理 AI 味动效 | §1、§5.3 |
| `mobile-native` | 安卓 WebView 通病 | §8 |
| `learn-taste` | 把每次修正沉淀回本文档 | 全文 |

安装（Claude Code / Cursor / Codex 等外部工具，**豆包内不能直接装**）：

```
npx skills@latest add emilkowalski/skills
/plugin marketplace add emilkowalski/skills
```

后续若要我在豆包内直接按本规范执行，可把上述 Skill 的规则副本落到本地技能目录，作为本规范的执行器。**规范本身以本文档为准**。

---

## 12. 参考来源

- TDesign 动效：桌面 200–600ms、移动 100–400ms，桌面峰值 ≈ 移动 × 2 — https://static.tdesign.tencent.com/design/motion
- 阿里 Clarity：100ms 起、以 100ms 递增，小型 0.25s / 大型 0.3s — https://at-design.alibaba-inc.com/doc/animation
- 腾讯 ISUX：微动效 ≤500ms，小元素 200–300ms，大位移 400–500ms — https://www.woshipm.com/ucd/709475.html
- NN/G：多数动画 100–500ms，**过长比过短常见**，500ms 起像拖沓 — https://www.nngroup.com/articles/animation-duration/
- Emil Kowalski（前 Vercel/Linear）：`emilkowalski/skills`，review 标准含 <300ms、仅 transform/opacity、transform-origin、可打断、reduced-motion — https://github.com/emilkowalski/skills
- `fill-mode` 陷阱实测（Playwright，FAB top 4326→1326 vs 680→680）— https://github.com/LottieFiles/motion-design-skill/issues/5
- HN 对 "high-impact animations" 的批评（动画即可供性）— http://www.shturl.cc/5c9a7b77f34c00e93b0ca00430135f4d
- ExodeUI：AI 能写第一版，弱在时序/打断/全状态/reduced-motion — https://www.exodeui.com/questions/can-ai-agents-write-production-ui-animations/
- UXperiment 实测：默认进出都 300ms、弹簧过弹 — https://uxperiment.io/article/prompting-for-motion-ai-microinteractions
- Snyk E004（同类 Skill 的推广导流风险，供参考）— https://github.com/LottieFiles/motion-design-skill/pull/12

---

## 13. 待你确认的 3 个决策点

1. **是否接受 5 档 token**（100/140/200/260/300），并把现有 150/180/220/280 全部归并？
2. **页面切换统一到 260ms** 后，四页（书架/新故事/素材/我的）当前分别是 160/200/220/260，是否一次性统一？
3. **toast / 右键菜单是否已 portal 到 body**？如果现在是挂在页面容器内，需要一并调整（这属于结构改动，不在纯样式范围）。
