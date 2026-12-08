import type { CSSProperties, ReactNode } from "react";
import { Overlay } from "./Overlay";

export interface SheetProps {
  open: boolean;
  onClose: () => void;
  /** sheet-top：从屏幕顶部下来（安卓顶栏菜单） */
  top?: boolean;
  dismissible?: boolean;
  className?: string;
  maskClassName?: string;
  maskStyle?: CSSProperties;
  role?: string;
  labelledBy?: string;
  contentStyle?: CSSProperties;
  /** 外层只是定位容器、里面才是面板时传 false（M5-1） */
  surface?: boolean;
  initialFocus?: React.RefObject<HTMLElement | null>;
  onExited?: () => void;
  children: ReactNode;
}

/** 底部 / 顶部动作面板 */
export function Sheet({
  open,
  onClose,
  top,
  dismissible = true,
  className,
  maskClassName = "nx-sheetmask",
  maskStyle,
  role = "dialog",
  labelledBy,
  contentStyle,
  surface = true,
  initialFocus,
  onExited,
  children,
}: SheetProps) {
  return (
    <Overlay
      open={open}
      onClose={onClose}
      mo={top ? "sheet-top" : "sheet"}
      dismissible={dismissible}
      className={className}
      maskClassName={maskClassName}
      maskStyle={maskStyle}
      role={role}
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
