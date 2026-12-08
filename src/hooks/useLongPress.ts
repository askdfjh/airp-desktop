import type { TouchEvent as ReactTouchEvent } from "react";
import { openContextMenuAt, type CtxMenuItem } from "@/stores/contextMenuStore";
import { editableOf } from "@/lib/contextMenu";

/** 触屏设备判定：与项目其他位置的 Android 判定保持一致 */
export const isTouchDevice =
  typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent);

/**
 * 触屏长按（500ms）触发上下文菜单。移动超过 10px 视为滚动取消。
 * 用法：`{...longPressHandlers(() => items)}`，与 onContextMenu 配成一套。
 * 第三个参数可选：返回被操作内容的摘要，菜单顶部会显示"正在处理这一段"。
 */
export function longPressHandlers(
  getItems: () => CtxMenuItem[],
  delay = 500,
  getPreview?: () => string,
) {
  let start: { x: number; y: number } | null = null;
  let timer: number | null = null;
  let fired = false;

  const clear = () => {
    if (timer !== null) {
      window.clearTimeout(timer);
      timer = null;
    }
  };

  return {
    onTouchStart: (e: ReactTouchEvent) => {
      if (!isTouchDevice) return;
      // 输入框 / 文本域 / contenteditable 交给系统长按（选择、复制、粘贴、全选），
      // 否则自绘菜单会和输入法的选择菜单叠在一起
      if (editableOf(e.target)) return;
      const t = e.touches[0];
      if (!t) return;
      start = { x: t.clientX, y: t.clientY };
      fired = false;
      clear();
      timer = window.setTimeout(() => {
        fired = true;
        if (start) openContextMenuAt(start.x, start.y, getItems(), getPreview?.() ?? "");
        clear();
      }, delay);
    },
    onTouchMove: (e: ReactTouchEvent) => {
      const t = e.touches[0];
      if (!start || !t) return;
      if (Math.abs(t.clientX - start.x) > 10 || Math.abs(t.clientY - start.y) > 10) {
        start = null;
        clear();
      }
    },
    onTouchEnd: (e: ReactTouchEvent) => {
      clear();
      start = null;
      // 长按后拦掉随后的 click，避免"刚弹菜单就把这一项打开了"
      if (fired) {
        fired = false;
        e.preventDefault();
        e.stopPropagation();
      }
    },
    onTouchCancel: () => {
      clear();
      start = null;
    },
  };
}
