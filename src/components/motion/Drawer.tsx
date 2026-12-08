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
      initialFocus={initialFocus}
      onExited={onExited}
    >
      {children}
    </Overlay>
  );
}
