/**
 * 页面方向推算（纯函数，不依赖 React，可单测）
 * 规划：M2a-1
 */
import type { SimpleRoute } from "@/stores/uiStore";

export type ScreenKey = "home" | "quickstart" | "library" | "settings" | "chat";

/** 从 uiStore 状态得到当前应显示的页面 */
export function screenKeyOf(s: { simpleRoute: SimpleRoute; settingsOpen: boolean }): ScreenKey {
  if (s.settingsOpen) return "settings";
  switch (s.simpleRoute) {
    case "chat":
      return "chat";
    case "quickstart":
      return "quickstart";
    case "library":
      return "library";
    default:
      // home / connect / settings（未打开时 AppShell 会改回 home）都显示书架
      return "home";
  }
}

const DEPTH: Record<ScreenKey, number> = {
  home: 0,
  quickstart: 0,
  library: 0,
  settings: 0,
  chat: 1,
};

const PARENT: Partial<Record<ScreenKey, ScreenKey>> = { chat: "home" };

export type NavDir = "forward" | "back" | "lateral";

const MAX_STACK = 20;

function push(stack: ScreenKey[], next: ScreenKey): ScreenKey[] {
  const s = [...stack, next];
  return s.length > MAX_STACK ? s.slice(s.length - MAX_STACK) : s;
}

/** 返回时出栈，直到栈顶等于 next */
function popTo(stack: ScreenKey[], next: ScreenKey): ScreenKey[] {
  let s = [...stack];
  while (s.length > 1 && s[s.length - 1] !== next) s.pop();
  if (s[s.length - 1] !== next) s = [next];
  return s;
}

/**
 * 算出这次切换的方向，并返回更新后的页面历史栈（栈顶是当前页面）
 * 规则见任务书 M2a-1.2，按顺序命中即停。
 */
export function navDirection(
  stack: ScreenKey[],
  next: ScreenKey,
): { dir: NavDir; stack: ScreenKey[] } {
  const cur = stack[stack.length - 1];
  // 1. 同一页面：调用方不会走到这里，保守返回同层
  if (!cur || cur === next) return { dir: "lateral", stack };
  const curDepth = DEPTH[cur];
  const nextDepth = DEPTH[next];

  // 2. 同级：底栏 / 侧栏切换、书架 → 新故事
  if (nextDepth === curDepth) return { dir: "lateral", stack: push(stack, next) };

  // 3. 返回：回到上一个页面，或者回到父级
  if (stack[stack.length - 2] === next || (nextDepth < curDepth && PARENT[cur] === next)) {
    return { dir: "back", stack: popTo(stack, next) };
  }

  // 4. 更深：进入下一层
  if (nextDepth > curDepth) return { dir: "forward", stack: push(stack, next) };

  // 5. 更浅但不是返回（例如从对话页直接去素材库）
  return { dir: "lateral", stack: push(stack, next) };
}
