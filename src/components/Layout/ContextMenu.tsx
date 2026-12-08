import { useEffect, useRef } from "react";
import { useContextMenuStore } from "@/stores/contextMenuStore";
import { isTouchDevice } from "@/hooks/useLongPress";
import { Popover, Sheet } from "@/components/motion";

/**
 * 全局唯一的上下文菜单宿主（在 AppShell 挂载一次）。
 * - 桌面：跟随鼠标的气泡菜单，贴边翻转、视口内夹取
 * - 触屏：底部弹层（长按触发），带把手、可下滑关闭
 * - Esc / 返回键 / 点击外部 关闭：统一由浮层原语处理
 */
export function ContextMenuHost() {
  const { open, x, y, items, source, preview, hide } = useContextMenuStore();
  const sheetRef = useRef<HTMLDivElement>(null);
  const dragY = useRef<number | null>(null);
  const sheetMode = isTouchDevice || source === "longpress";

  // 滚动时直接关掉（菜单会脱锚）
  useEffect(() => {
    if (!open) return;
    const onScroll = () => hide();
    window.addEventListener("scroll", onScroll, true);
    return () => window.removeEventListener("scroll", onScroll, true);
  }, [open, hide]);

  const nodes = items.map((it) => (
    <div key={`${it.label}`}>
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
      <Sheet
        open={open}
        onClose={hide}
        className="nx-ctx nx-ctx--sheet"
        maskClassName="nx-ctx-mask"
        role="menu"
        initialFocus={sheetRef}
      >
        <div
          ref={sheetRef}
          tabIndex={-1}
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
          {preview && (
            <div className="nx-sheet-preview">
              <span className="nx-sheet-preview-label">这一段</span>
              <p className="nx-sheet-preview-text">{preview}</p>
            </div>
          )}
          {nodes}
        </div>
      </Sheet>
    );
  }

  return (
    <Popover
      open={open}
      onClose={hide}
      anchor={new DOMRect(x, y, 0, 0)}
      maxWidth={260}
      contentStyle={{ padding: 0, background: "var(--seed-surface)", border: "1px solid var(--seed-border)", borderRadius: 10 }}
    >
      {preview && <div className="nx-ctx-preview">{preview}</div>}
      {nodes}
    </Popover>
  );
}
