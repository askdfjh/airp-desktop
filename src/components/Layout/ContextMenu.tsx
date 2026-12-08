import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useContextMenuStore } from "@/stores/contextMenuStore";
import { registerBackHandler } from "@/lib/androidBack";
import { isTouchDevice } from "@/hooks/useLongPress";

/**
 * 全局唯一的上下文菜单宿主（在 AppShell 挂载一次）。
 * - 桌面：跟随鼠标的气泡菜单，贴边翻转、视口内夹取
 * - 触屏：底部弹层（长按触发），带把手、可下滑关闭
 * - Esc / 点击外部 / 滚动 / 失焦 关闭
 */
export function ContextMenuHost() {
  const { open, x, y, items, source, hide } = useContextMenuStore();
  const menuRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const dragY = useRef<number | null>(null);
  const sheetMode = isTouchDevice || source === "longpress";

  useLayoutEffect(() => {
    if (!open) {
      setPos(null);
      return;
    }
    if (sheetMode) return;
    const el = menuRef.current;
    if (!el) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let left = x + 2;
    let top = y + 2;
    if (left + w > vw - 8) left = Math.max(8, x - w - 2);
    if (top + h > vh - 8) top = Math.max(8, y - h - 2);
    setPos({ left: Math.round(left), top: Math.round(top) });
  }, [open, x, y, items, sheetMode]);

  useEffect(() => {
    if (!open) return;
    const outside = (e: MouseEvent | TouchEvent) => {
      if (menuRef.current?.contains(e.target as Node)) return;
      if (sheetRef.current?.contains(e.target as Node)) return;
      // 遮罩层单独处理，避免点一下就闪两次
      hide();
    };
    const onScroll = () => hide();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") hide();
    };
    document.addEventListener("mousedown", outside, true);
    document.addEventListener("touchstart", outside, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onScroll);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", outside, true);
      document.removeEventListener("touchstart", outside, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onScroll);
      window.removeEventListener("keydown", onKey);
    };
  }, [open, hide]);

  useEffect(() => {
    if (!open || !isTouchDevice) return;
    return registerBackHandler(() => {
      hide();
      return true;
    });
  }, [open, hide]);

  if (!open) return null;

  const nodes = items.map((it, i) => (
    <div key={`${it.label}-${i}`}>
      {it.danger && i > 0 && <div className="nx-ctx-sep" />}
      <button
        type="button"
        role="menuitem"
        className={
          "nx-ctx-item" +
          (it.danger ? " nx-ctx-item--danger" : "") +
          (it.disabled ? " nx-ctx-item--disabled" : "")
        }
        disabled={it.disabled}
        // 保住输入框焦点：点菜单不让当前编辑控件失焦，粘贴/剪切才能作用在原位置
        onMouseDown={(e) => e.preventDefault()}
        onClick={(e) => {
          e.stopPropagation();
          if (it.disabled) return;
          hide();
          void it.onClick?.();
        }}
      >
        <span className="nx-ctx-label">{it.label}</span>
        {it.checked && <span className="nx-ctx-check">✓</span>}
      </button>
    </div>
  ));

  if (sheetMode) {
    return (
      <div className="nx-ctx-mask anim-overlay-in" onClick={hide}>
        <div
          ref={sheetRef}
          role="menu"
          className="nx-ctx nx-ctx--sheet nx-sheet-in"
          onClick={(e) => e.stopPropagation()}
          onTouchStart={(e) => {
            dragY.current = e.touches[0]?.clientY ?? null;
          }}
          onTouchMove={(e) => {
            if (dragY.current == null || !sheetRef.current) return;
            const dy = Math.max(0, (e.touches[0]?.clientY ?? dragY.current) - dragY.current);
            sheetRef.current.style.transform = dy > 0 ? `translateY(${dy}px)` : "";
          }}
          onTouchEnd={(e) => {
            const start = dragY.current;
            dragY.current = null;
            if (!sheetRef.current) return;
            sheetRef.current.style.transform = "";
            const dy = start == null ? 0 : (e.changedTouches[0]?.clientY ?? start) - start;
            if (dy > 56) hide();
          }}
        >
          <div className="nx-sheet-handle" />
          {nodes}
        </div>
      </div>
    );
  }

  return (
    <div
      ref={menuRef}
      role="menu"
      className="nx-ctx"
      style={{
        left: pos?.left ?? 0,
        top: pos?.top ?? 0,
        visibility: pos ? "visible" : "hidden",
      }}
    >
      {nodes}
    </div>
  );
}
