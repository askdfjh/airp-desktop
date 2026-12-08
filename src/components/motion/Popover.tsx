import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { Overlay } from "./Overlay";

export interface PopoverProps {
  open: boolean;
  onClose: () => void;
  /** 锚点：触发按钮本身或它的一帧矩形 */
  anchor: HTMLElement | DOMRect | null;
  /** 优先朝哪边弹：down 默认，up 用于底部工具栏 */
  prefer?: "down" | "up";
  /** 左缘对齐锚点左缘（默认），或右缘对齐锚点右缘 */
  align?: "left" | "right";
  /** 最大宽度，用于贴边收拢（默认 280） */
  maxWidth?: number;
  /** 与锚点间距 */
  gap?: number;
  className?: string;
  maskClassName?: string;
  contentStyle?: CSSProperties;
  /** 外层只是定位容器、里面才是面板时传 false（M5-1） */
  surface?: boolean;
  labelledBy?: string;
  onExited?: () => void;
  children: ReactNode;
}

function rectOf(anchor: HTMLElement | DOMRect | null): DOMRect | null {
  if (!anchor) return null;
  if (anchor instanceof HTMLElement) return anchor.getBoundingClientRect();
  return anchor;
}

/** 贴着锚点弹出的浮层（下拉菜单、动作菜单） */
export function Popover({
  open,
  onClose,
  anchor,
  prefer = "down",
  align = "left",
  maxWidth = 280,
  gap = 6,
  className,
  maskClassName = "nr-mo-mask nr-mo-mask--bare",
  contentStyle,
  surface = true,
  labelledBy,
  onExited,
  children,
}: PopoverProps) {
  const [tick, force] = useState(0);

  useEffect(() => {
    if (!open) return;
    const onResize = () => force((n) => n + 1);
    window.addEventListener("resize", onResize);
    window.addEventListener("scroll", onResize, true);
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("scroll", onResize, true);
    };
  }, [open]);

  const { style, origin } = useMemo(() => {
    const rect = rectOf(anchor);
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    if (!rect) return { style: {} as CSSProperties, origin: "top center" };

    const below = vh - rect.bottom - gap - 8;
    const above = rect.top - gap - 8;
    const dropUp = prefer === "up" ? above >= 120 || above > below : below < 220 && above > below;

    const width = Math.min(maxWidth, vw - 16);
    const rawLeft = align === "right" ? rect.right - width : rect.left;
    const left = Math.max(8, Math.min(rawLeft, vw - width - 8));
    const s: CSSProperties = {
      position: "fixed",
      left,
      ...(dropUp ? { bottom: vh - rect.top + gap } : { top: rect.bottom + gap }),
      maxWidth: width,
      maxHeight: Math.max(120, dropUp ? above : below),
      overflowY: "auto",
    };
    return { style: s, origin: dropUp ? "bottom center" : "top center" };
    // open / tick 进来是为了每次重开、每次 resize/scroll 都重算落点
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anchor, align, gap, maxWidth, prefer, open, tick]);

  return (
    <Overlay
      open={open}
      onClose={onClose}
      mo="pop"
      className={className}
      maskClassName={maskClassName}
      role="menu"
      labelledBy={labelledBy}
      contentStyle={{ ...style, ...contentStyle, ["--mo-origin" as string]: origin }}
      surface={surface}
      onExited={onExited}
    >
      {children}
    </Overlay>
  );
}
