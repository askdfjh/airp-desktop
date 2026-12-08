import type { MouseEvent as ReactMouseEvent } from "react";
import { openContextMenu, type CtxMenuItem } from "@/stores/contextMenuStore";

/** 可编辑控件：输入框、文本域、contenteditable */
const EDITABLE_SELECTOR = 'input, textarea, [contenteditable="true"], [contenteditable=""]';
const TEXT_INPUT_TYPES = new Set(["text", "search", "url", "tel", "password", "email"]);

/** 命中可编辑控件则返回它；只读/禁用/非文本输入返回 null */
export function editableOf(target: EventTarget | null): HTMLElement | null {
  const el = target instanceof HTMLElement ? target : null;
  if (!el) return null;
  const hit = el.closest(EDITABLE_SELECTOR) as HTMLElement | null;
  if (!hit) return null;
  if (hit instanceof HTMLInputElement) {
    if (!TEXT_INPUT_TYPES.has(hit.type)) return null;
    if (hit.readOnly || hit.disabled) return null;
  } else if (hit instanceof HTMLTextAreaElement) {
    if (hit.readOnly || hit.disabled) return null;
  }
  return hit;
}

/**
 * 全应用右键守卫：非编辑区域禁用 WebView 原生菜单，由各组件自己的 onContextMenu 接管
 * （没有接管的区域右键无反应，不会回退到网页菜单）。
 * 输入框 / 文本域 / contenteditable 一律放行：文本编辑（剪切/复制/粘贴/全选）走
 * 系统或 WebView 自带的选择菜单，长按不再与我们自绘的菜单叠在一起。
 */
export function installContextMenuGuard(): () => void {
  const handler = (e: MouseEvent) => {
    if (editableOf(e.target)) return;
    e.preventDefault();
  };
  document.addEventListener("contextmenu", handler, true);
  return () => document.removeEventListener("contextmenu", handler, true);
}

/**
 * 组件接线助手：给列表项/卡片/消息加右键。
 * 目标是输入框时直接放行（编辑菜单已由全局守卫处理，避免两层菜单互相覆盖）。
 */
export function ctxHandler(factory: () => CtxMenuItem[]) {
  return (e: ReactMouseEvent) => {
    if (editableOf(e.target)) return;
    e.preventDefault();
    openContextMenu(e, factory());
  };
}
