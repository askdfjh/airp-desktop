# 灵叙 Narra 界面右键（上下文菜单）

**更新**：2026-12-08
**状态**：第一批已实施并通过本地验证（书架 / 会话列表 / 两类对话消息 / 输入框）

---

## 一、最终决策

1. **原生菜单全部抛弃**：所有区域（含输入框、文本域）一律 `preventDefault`，不再出现 WebView2 的「重新加载 / 检查 / 打印 / 全选网页」等网页项。
2. **菜单精简**：每处只保留 2–4 个高频动作，单列、无分组、无快捷键提示、无子菜单。
3. **触屏同一套菜单**：长按 500ms 触发（移动 10px 内取消），渲染为底部 sheet（带把手、可下滑关闭），Android 返回键关闭。
4. **不做"点哪都出菜单"**：只有明确对象（书、会话、消息、输入框）才有菜单；空白处右键无反应，但同样不弹原生菜单——保持桌面应用的观感，而不是网页。

---

## 二、已实施清单

| 区域 | 触发 | 菜单项 | 代码位置 |
|---|---|---|---|
| 书架列表行 | 右键 / 长按 | 打开、重命名、收藏（✓）、删除 | `Home/Bookshelf.tsx` → `contextItems(g)` |
| 侧栏会话项 | 右键 / 长按 | 打开、重命名、收藏（✓）、删除 | `Sidebar/SessionList.tsx` → `contextItems()` |
| 经典模式用户消息 | 右键 / 长按 | 复制、编辑、创建分支 | `Chat/DialogueNovel.tsx`（`visibleMessages.map` 用户分支） |
| 经典模式助手消息 | 右键 / 长按 | 复制、重新回答、创建分支 | `Chat/DialogueNovel.tsx`（助手分支） |
| 简洁模式消息 | 右键 / 长按 | 复用「⋯」菜单 `menuItemsFor(m)` | `Chat/SimpleChat.tsx` |
| 输入框 / 文本域 / 可编辑区 | 右键 | 剪切、复制、粘贴、全选 | `lib/contextMenu.ts` → `editMenu()` |

删除类仍走各自的原有确认 / 5 秒撤销逻辑，右键只是把入口提前，不改变业务语义。

---

## 三、输入框编辑菜单

原生编辑菜单一并去掉，改为自绘四项：

- **剪切 / 复制**：无选中文本时禁用（读 `selectionStart/End` 或 `window.getSelection()`）。
- **粘贴**：`navigator.clipboard.readText()` 读取后，用原型上的原生 `value` setter 写入再派发 `input` 事件——这样 React 受控组件能收到变更；`contenteditable` 走 `execCommand("insertText")`。读取失败时给通知提示，不会静默。
- **全选**：文本框 `select()`，可编辑区 `execCommand("selectAll")`。
- 菜单项 `onMouseDown` 阻止默认，保证点菜单时输入框不失焦，粘贴作用在原光标位置。

---

## 四、交互细节

- 桌面气泡：`fixed` 定位在鼠标 (x+2, y+2)；右侧/底部放不下时向反方向翻转，最终夹在视口 8px 内。
- 触屏：`isTouchDevice` 或来源为 `longpress` 时走底部 sheet，遮罩点击 / 下滑 56px 关闭。
- 关闭方式：点菜单外（`mousedown` / `touchstart` 捕获）、滚动、`resize`、`Esc`、Android 返回键。
- 唯一性：全局单例 store（`stores/contextMenuStore.ts`），同一时刻只有一个菜单；`items` 为空时不打开。
- 无接管区域的右键：被全局守卫 `preventDefault` 吃掉，什么都不发生。

---

## 五、未接入菜单的区域

当前右键无反应（也不会弹原生菜单）：世界设定、角色、模板、供应商、MCP、运行日志、云备份、素材库、创建页、宽屏书架侧栏、会话标题栏、各空白区域。

这些面板的常用动作（编辑 / 删除 / 复制 / 导出）已有按钮入口，右键补充价值不高。若后续要加，沿用同一套 `ctxHandler` + `longPressHandlers` 即可，每处控制在 4 项内。

---

## 六、验证记录（2026-12-08）

- `tsc --noEmit`：0 error
- `eslint src`：0 error / 0 warning
- `npm test`：220 / 220
- `npm run build`：成功；`cargo build`：成功（前端资源编译期嵌入，改前端必须重编 Rust）
- 运行时（WebView2 调试端口 CDP 实测）：
  - 书架行右键 → 菜单「打开 / 重命名 / 收藏 / 删除」，气泡定位正确
  - 输入框右键 → 菜单「剪切 / 复制 / 粘贴 / 全选」，有选中文本时剪切/复制可用
  - 页面任意位置右键不再出现原生网页菜单

仍待在真机（Android）验证：长按后是否会被随后的 `click` 顺带打开条目、`clipboard.readText` 在系统 WebView 的可用性、底部 sheet 下滑关闭手感。

---

## 七、已知取舍

- 消息右键复制整条消息，不读取选中文字；若选中一段再右键，仍复制整条。
- 经典模式流式生成中，「编辑 / 重新回答 / 创建分支」在桌面右键菜单里禁用（长按菜单不区分，靠业务自身拦）。
- 右键长按不改变双击重命名：`onDoubleClick` 仍然是重命名入口。
