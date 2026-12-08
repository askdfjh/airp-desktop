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
      initialFocus={initialFocus}
      onExited={onExited}
    >
      {children}
    </Overlay>
  );
}
