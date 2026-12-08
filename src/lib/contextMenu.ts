import type { MouseEvent as ReactMouseEvent } from "react";
import { openContextMenu, type CtxMenuItem } from "@/stores/contextMenuStore";

/** 可编辑控件：输入框、文本域、contenteditable */
const EDITABLE_SELECTOR = 'input, textarea, [contenteditable="true"], [contenteditable=""]';
const TEXT_INPUT_TYPES = new Set(["text", "search", "url", "tel", "password", "email"]);

type TextField = HTMLInputElement | HTMLTextAreaElement;

function isTextField(el: HTMLElement): el is TextField {
  return el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement;
}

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

function selectedText(el: HTMLElement): string {
  if (isTextField(el)) {
    return el.value.slice(el.selectionStart ?? 0, el.selectionEnd ?? 0);
  }
  return window.getSelection()?.toString() ?? "";
}

async function pasteInto(el: HTMLElement, notify?: (msg: string) => void): Promise<void> {
  let text = "";
  try {
    text = await navigator.clipboard.readText();
  } catch {
    notify?.("无法读取剪贴板，请检查系统权限");
    return;
  }
  if (!text) return;
  if (isTextField(el)) {
    const start = el.selectionStart ?? el.value.length;
    const end = el.selectionEnd ?? start;
    const next = el.value.slice(0, start) + text + el.value.slice(end);
    // 走原型上的原生 setter，确保 React 受控组件能收到变更
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    if (setter) setter.call(el, next);
    else el.value = next;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    const caret = start + text.length;
    try {
      el.setSelectionRange(caret, caret);
    } catch {
      // number 等类型不支持选区操作，忽略
    }
  } else {
    el.focus();
    document.execCommand("insertText", false, text);
  }
}

function editMenu(el: HTMLElement, notify?: (msg: string) => void): CtxMenuItem[] {
  const hasSelection = !!selectedText(el);
  return [
    {
      label: "剪切",
      disabled: !hasSelection,
      onClick: () => {
        el.focus();
        document.execCommand("cut");
      },
    },
    {
      label: "复制",
      disabled: !hasSelection,
      onClick: () => {
        el.focus();
        document.execCommand("copy");
      },
    },
    { label: "粘贴", onClick: () => void pasteInto(el, notify) },
    {
      label: "全选",
      onClick: () => {
        el.focus();
        if (isTextField(el)) el.select();
        else document.execCommand("selectAll");
      },
    },
  ];
}

/**
 * 全应用右键守卫：任何位置都禁用 WebView 原生菜单。
 * 输入框/文本域弹出精简编辑菜单；其他区域由各组件自己的 onContextMenu 接管，
 * 没有接管的区域右键无反应（不会回退到网页菜单）。
 */
export function installContextMenuGuard(opts: { notify?: (msg: string) => void } = {}): () => void {
  const handler = (e: MouseEvent) => {
    e.preventDefault();
    const el = editableOf(e.target);
    if (!el) return;
    openContextMenu(e, editMenu(el, opts.notify));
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
