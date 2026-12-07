import { useEffect, useRef, useState } from "react";
import { MoreHorizontal } from "lucide-react";
import { registerBackHandler } from "@/lib/androidBack";

export interface MsgMenuItem {
  label: string;
  onClick: () => void;
  danger?: boolean;
  disabled?: boolean;
  /** 危险操作前的一句话说明（分支时用） */
  note?: string;
}

/**
 * 消息操作菜单（规范 UI4-5）：每个气泡右上角一个「⋯」，
 * 桌面悬停显示、Android 长按弹出（长按由父组件计时后调 open）。
 */
export function MessageActions({
  items,
  open,
  onOpenChange,
}: {
  items: MsgMenuItem[];
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  // UI6-5：Android 上消息菜单改成底部弹层，支持下滑关闭
  const isAndroid = typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent);
  const sheetRef = useRef<HTMLDivElement>(null);
  const dragY = useRef<number | null>(null);
  const onSheetTouchStart = (e: React.TouchEvent) => {
    dragY.current = e.touches[0]?.clientY ?? null;
  };
  const onSheetTouchMove = (e: React.TouchEvent) => {
    if (dragY.current == null || !sheetRef.current) return;
    const dy = Math.max(0, (e.touches[0]?.clientY ?? dragY.current) - dragY.current);
    sheetRef.current.style.transform = dy > 0 ? `translateY(${dy}px)` : "";
  };
  const onSheetTouchEnd = (e: React.TouchEvent) => {
    const start = dragY.current;
    dragY.current = null;
    if (!sheetRef.current) return;
    sheetRef.current.style.transform = "";
    const dy = start == null ? 0 : (e.changedTouches[0]?.clientY ?? start) - start;
    if (dy > 56) onOpenChange(false);
  };

  // 菜单落点：贴着「⋯」按钮，水平/垂直方向都夹在视口内（窄屏长按菜单不再跑出屏幕）
  useEffect(() => {
    if (!open) {
      setPos(null);
      return;
    }
    const raf = requestAnimationFrame(() => {
      const btn = ref.current?.querySelector(".nx-msg-morebtn");
      const anchor = btn?.getBoundingClientRect();
      const menu = menuRef.current;
      if (!anchor || !menu) return;
      const w = menu.offsetWidth;
      const h = menu.offsetHeight;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      let left = anchor.right - w;
      left = Math.max(8, Math.min(left, vw - w - 8));
      let top = anchor.bottom + 6;
      if (top + h > vh - 8) top = Math.max(8, anchor.top - h - 6);
      setPos({ left, top });
    });
    return () => cancelAnimationFrame(raf);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent | TouchEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onOpenChange(false);
    };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("touchstart", onDoc);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("touchstart", onDoc);
    };
  }, [open, onOpenChange]);

  useEffect(() => {
    if (!open || !isAndroid) return;
    return registerBackHandler(() => {
      onOpenChange(false);
      return true;
    });
  }, [open, isAndroid, onOpenChange]);

  const itemNodes = items.map((it, i) => (
    <div key={it.label}>
      {it.danger && i > 0 && <div className="nx-msg-menu-sep" />}
      <button
        type="button"
        className={
          "nx-msg-menu-item" +
          (it.note ? " nx-msg-menu-item--stacked" : "") +
          (it.danger ? " nx-msg-menu-item--danger" : "")
        }
        disabled={it.disabled}
        onClick={(e) => {
          e.stopPropagation();
          if (it.disabled) return;
          onOpenChange(false);
          it.onClick();
        }}
      >
        <span>{it.label}</span>
        {it.note && <span className="nx-msg-menu-note">{it.note}</span>}
      </button>
    </div>
  ));

  return (
    <div className="nx-msg-more" ref={ref}>
      <button
        type="button"
        className="nx-msg-morebtn"
        aria-label="更多操作"
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          onOpenChange(!open);
        }}
      >
        <MoreHorizontal size={15} />
      </button>
      {open && isAndroid && (
        <div className="nx-sheetmask anim-overlay-in" onClick={() => onOpenChange(false)}>
          <div className="nx-msg-menu nx-msg-menu--sheet nx-sheet-in" ref={sheetRef} onClick={(e) => e.stopPropagation()} onTouchStart={onSheetTouchStart} onTouchMove={onSheetTouchMove} onTouchEnd={onSheetTouchEnd}>
            <div className="nx-sheet-handle" />
            {itemNodes}
          </div>
        </div>
      )}
      {open && !isAndroid && (
        <div
          ref={menuRef}
          className="nx-msg-menu"
          style={{ position: "fixed", left: pos?.left ?? 0, top: pos?.top ?? 0, right: "auto", visibility: pos ? "visible" : "hidden" }}
        >
          {itemNodes}
        </div>
      )}
    </div>
  );
}
