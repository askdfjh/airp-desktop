# 批次 M0 执行回报 · 动效基础统一

**日期**：2026-12-08
**批次**：M0（基建，画面基本不变）
**版本**：v0.3.2
**依据**：`docs/MOTION_PLAN.md`、`BATCH MOTION 0 · 动效基础统一(任务书)`

---

## 一、逐项改动

### M0-1 新建 `src/styles/motion.css`

- 新增 `src/styles/motion.css`：5 档时长（`--dur-instant/fast/base/medium/slow` = 80/140/220/280/360ms）、5 条曲线（`--ease-standard/enter/exit/sheet/spring`）、位移与缩放常量、`--tr-colors` 属性组合，Android 的 `--shift-page-in: 100%` / `--shift-page-out: -30%`。
- `@supports (animation-timing-function: linear(0, 1))` 里把 `--ease-spring` 换成 `linear()` 弹簧曲线；不支持的内核回退到 `--ease-enter`。
- 兼容层把旧变量映射到新 token：`--motion-1..5`、`--ease-out/in/drawer`、`--anim-micro/base/panel`、`--anim-ease-out/in`。
- `src/main.tsx` 改为最后导入 `motion.css`。
- 删除旧定义：`index.css` 的 `:root --anim-*` 五行（改为注释说明迁移），`narra.css` 的 `--motion-1..5`、`--ease-out/in/in-out/drawer` 九行（`--ease-in-out` 全项目无引用，直接不进兼容层）。

**时长变化（本批唯一允许的可见变化）**：`--motion-1` 100→80ms、`--motion-3` 200→220ms、`--motion-4` 260→280ms、`--motion-5` 300→360ms、`--anim-panel` 300→280ms；`--motion-2`、`--anim-micro`、`--anim-base` 不变；`--anim-ease-out` 由 `(0.22,1,0.36,1)` 变为 `(0.16,1,0.3,1)`。

### M0-1.5 退场 CSS 时长 vs JS 卸载计时

| JS 计时 | 位置 | 对应 CSS 退场 | 映射后 | 结论 |
|---|---|---|---|---|
| 300ms | `AppShell.tsx:100` settingsAnim | `.nx-settings--page-out`（`--motion-3`） | 220ms | 通过 |
| 220ms | `AppShell.tsx:128` exitConfirmAnim | `anim-modal-out`/`anim-overlay-out`（`--anim-base`） | 220ms | 通过（未变） |
| 300ms | `AppShell.tsx:129` createAnim | `anim-overlay-out` 等 | 220ms | 通过 |
| 300ms | `AppShell.tsx:130` connectAnim | `anim-modal-out` 等 | 220ms | 通过 |
| 240ms | `AppShell.tsx:131` needConnectAnim | `.nx-sheet-out`（`--motion-3`） | 220ms | 通过 |
| 220/220/140/140ms | `FunctionBar.tsx:34–51` | `anim-pop-out`/`anim-content-out`/`nx-*` | ≤220ms | 通过 |
| `nx-sheet-out` 卸载 | `needConnectAnim` 的 setTimeout | `.nx-sheet-out` | 220ms | 240 > 220，不会被截断 |

结论：映射后没有"CSS 退场比 JS 计时更长"的配对，无需改任何计时。

### M0-2 合并重复 keyframes、删除被覆盖规则

| 原有 | 处理 |
|---|---|
| `nx-spin`（`index.css` 2 处 + `narra.css` 1 处） | 三处删除，引用统一改 `mo-spin` |
| `seed-spin`（`index.css` 2 处） | 两处删除，引用改 `mo-spin` |
| `spin`（`CreateModeView.tsx`、`AppShell.tsx` 内联 `<style>`） | 删除两个 `<style>`，组件内 `animation: "spin …"` 改 `"mo-spin …"` |
| `nx-pulse`（`index.css` + `narra.css`） | 两处删除，引用改 `mo-pulse` |
| `nx-msg-flash`（`index.css` 被 `narra.css` 覆盖的副本） | 删除 `index.css` 那份，保留 `narra.css` |
| `nx-dot`（`index.css` 带位移版、`narra.css` 纯透明度版） | 删除 `index.css` 的 keyframes 与 `.nx-dots i` 三条规则（含 1.2s 计时），保留生效的 `narra.css` 版本 |
| `.nx-sheet-in/out`（`index.css` 被覆盖）+ `nx-sheet-up/down` | 两条规则与两个 keyframes 全部删除 |
| `seed-icon-pulse`、`seed-slide-in-right`、`seed-slide-out-left` | 全项目无引用，删除 |

`@keyframes` 重名检查：`0` 处。

### M0-3 清理 `transition: all`

共替换 24 处（CSS 6 + `narra.css` 4 + TSX 内联 14）：

- CSS 与 TSX 统一改为 `var(--tr-colors)`；凡有按下/悬停位移的元素追加 `transform var(--dur-fast) var(--ease-standard)`。
- `.tr-all` 工具类只改定义，类名与 5 处调用不动。
- `TemplatePicker` 那一处顺带去掉了对 `font-weight` 的过渡。
- 复查命令 `rg -n "transition\s*:\s*\S*all\b" src`：只剩 `motion.css` 的注释。

### M0-4 开关圆点改 transform

- `narra.css`：`.nx-switch-dot` 固定 `left: 3px`，打开态由 `left: calc(100% - 24px)` 改为 `transform: translateX(19px)`（轨道 46 − 圆点 21 − 左右各 3），过渡 `transform var(--dur-base) var(--ease-sheet)`。
- `index.css`：同款处理，轨道 46 / 圆点 20 → `translateX(20px)`。
- 两处都不再对 `left` 做过渡，开关动画不再触发布局。

### M0-5 "减少动态"只留一处

- 删除 `index.css:2603`（针对 `anim-*` 直接 `animation: none`）。
- 删除 `index.css:4086`（全局 0.01ms，未清 delay）。
- 删除 `narra.css` 的同款全局规则。
- 统一保留 `motion.css` 一份：压到 0.01ms、清 `animation-delay`/`transition-delay`、保留动画事件。
- `useAnimatedVisibility.ts` 的 JS 立即卸载逻辑按任务书保留，M1 随 `usePresence` 替换。

### M0-6 回归检查

新增 `tests/motionLint.test.mjs`（`node:test`，被 `pnpm test` 自动收集，共 5 条断言）：

1. 无 `transition: all`（CSS + TSX 内联）；
2. 同名 `@keyframes` 不得定义两次；
3. TSX/TS 中不得出现内联 `@keyframes`；
4. `prefers-reduced-motion` 只允许出现在 `motion.css`（`useAnimatedVisibility.ts` 暂豁免）；
5. 动效参数变量（`--dur-*`/`--ease-*`/`--motion-*`/`--anim-*`）只允许在 `motion.css` 定义。

---

## 二、顺带修的两个线上问题

### 1. 切换正文字体不生效

根因：`narra.css` 顶部把 `--reader-font: var(--nr-serif)` 和 `--font` 写在 `.theme-light, :root {}` 里。`.theme-light` 挂在 `.nr-app` 上，优先级高于 `:root`，把 `AppShell` 写进 `html` 的 inline `--reader-font` 盖掉了，所以选楷体/宋体/系统都回到默认宋体。

修法：这两个字体 token 单独放进纯 `:root` 块，主题类里不再声明。修后在对话页实测：选楷体 `getComputedStyle` 拿到 `"Kaiti SC","KaiTi",…`，选宋体拿到 `"Songti SC","Noto Serif CJK SC",…`。

### 2. 切"我的"页先闪一下书架

根因：覆盖层页面进场用 `nr-screen-in`（含 `opacity 0 → 1`），而覆盖层底下垫着 `Bookshelf`，淡入过程会把书架透出来；首帧还叠加 `anim-init` 的 `opacity: 0`。

修法：`.nx-settings--page-in` 改为纯位移 `nr-cover-in`（`translateY(10px) → none`，不淡入），并给 `.nx-settings.anim-init` 补 `opacity: 1`，首帧就是实心页面。退场仍保留淡出，回到书架时有交代。

---

## 三、验证结果

| 检查 | 结果 |
|---|---|
| `pnpm typecheck`（`tsc --noEmit`） | 通过 |
| `pnpm lint`（`eslint src`） | 通过 |
| `pnpm test`（含新增 `motionLint`） | 225 通过 / 0 失败 |
| `rg -n "transition\s*:\s*\S*all\b" src` | 仅 `motion.css` 注释 |
| keyframes 重名 | 0 |
| `prefers-reduced-motion` | 仅 `motion.css` + `useAnimatedVisibility.ts` |
| 字体切换 | 对话页切楷体/宋体，computed font-family 随之变化 |
| 设置页进场 | 首帧 `opacity: 1`，不再透出书架 |

---

## 四、遗留与下一批

- 兼容层变量仍在（`--motion-*`、`--anim-*`、`--ease-*`），M6 迁移完成后删除。
- `nxSheetUp`（`index.css` 两处使用、一处定义）按任务书未合并，等 M1 统一 `<Sheet>` 时处理。
- 其他"底部弹层上滑"版本（`anim-sheet-in`、`anim-sheet-in-android`、`nr-sheet-up`）同样留给 M1。
- 组件内剩余内联 `transition`/`animation`（约 34 + 17 处）随 M1 组件迁移一起收进 CSS。
