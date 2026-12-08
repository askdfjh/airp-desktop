import { useRef } from "react";
import { MoreHorizontal } from "lucide-react";
import { Popover, Sheet } from "@/components/motion";

export interface MsgMenuItem {
  label: string;
  onClick: () => void;
  danger?: boolean;
  disabled?: boolean;
  /** 危险操作前的一句话说明（分支时用） */
  note?: string;
}

/** 把正文压成一行摘要，作为菜单顶部的"正在处理这一段" */
export function previewSnippet(text: string, max = 80): string {
  const s = (text || "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/[*_`>#~\-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return s.length > max ? s.slice(0, max) + "…" : s;
}

/**
 * 消息操作菜单（规范 UI4-5）：每个气泡右上角一个「⋯」，
 * 桌面悬停显示、Android 长按弹出（长按由父组件计时后调 open）。
 */
export function MessageActions({
  items,
  open,
  onOpenChange,
  preview,
}: {
  items: MsgMenuItem[];
  open: boolean;
  onOpenChange: (v: boolean) => void;
  /** 被操作内容的摘要：让用户知道正在改的是哪一段 */
  preview?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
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

  const itemNodes = items.map((it) => (
    <div key={it.label}>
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
        ref={btnRef}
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
      {isAndroid ? (
        <Sheet
          open={open}
          onClose={() => onOpenChange(false)}
          className="nx-msg-menu nx-msg-menu--sheet"
          maskClassName="nx-sheetmask"
          role="menu"
          initialFocus={sheetRef}
        >
          <div
            ref={sheetRef}
            tabIndex={-1}
            onTouchStart={onSheetTouchStart}
            onTouchMove={onSheetTouchMove}
            onTouchEnd={onSheetTouchEnd}
          >
            <div className="nx-sheet-handle" />
            {preview && (
              <div className="nx-sheet-preview">
                <p className="nx-sheet-preview-text">{preview}</p>
              </div>
            )}
            {itemNodes}
          </div>
        </Sheet>
      ) : (
        <Popover
          open={open}
          onClose={() => onOpenChange(false)}
          anchor={btnRef.current}
          maxWidth={236}
          className="nx-msg-menu"
          contentStyle={{ right: "auto" }}
        >
          {itemNodes}
        </Popover>
      )}
    </div>
  );
}
