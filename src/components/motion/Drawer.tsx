import type { CSSProperties, ReactNode } from "react";
import { Overlay } from "./Overlay";

export interface DrawerProps {
  open: boolean;
  onClose: () => void;
  side: "left" | "right";
  className?: string;
  maskClassName?: string;
  maskStyle?: CSSProperties;
  labelledBy?: string;
  contentStyle?: CSSProperties;
  /** 外层只是定位容器、里面才是面板时传 false（M5-1） */
  surface?: boolean;
  initialFocus?: React.RefObject<HTMLElement | null>;
  onExited?: () => void;
  children: ReactNode;
}

/** 侧边抽屉：从屏幕左右边滑入 */
export function Drawer({
  open,
  onClose,
  side,
  className,
  maskClassName = "nr-mo-mask",
  maskStyle,
  labelledBy,
  contentStyle,
  surface = true,
  initialFocus,
  onExited,
  children,
}: DrawerProps) {
  return (
    <Overlay
      open={open}
      onClose={onClose}
      mo={side === "right" ? "drawer-right" : "drawer-left"}
      className={className}
      maskClassName={maskClassName}
      maskStyle={maskStyle}
      role="dialog"
      ariaModal
      labelledBy={labelledBy}
      contentStyle={contentStyle}
      surface={surface}
      initialFocus={initialFocus}
      onExited={onExited}
    >
      {children}
    </Overlay>
  );
}
