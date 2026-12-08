import type { CSSProperties, ReactNode } from "react";
import { Overlay } from "./Overlay";

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  /** 点遮罩是否关闭（危险确认类对话框建议 false，必须先做选择） */
  dismissible?: boolean;
  className?: string;
  maskClassName?: string;
  maskStyle?: CSSProperties;
  labelledBy?: string;
  role?: string;
  contentStyle?: CSSProperties;
  initialFocus?: React.RefObject<HTMLElement | null>;
  onExited?: () => void;
  children: ReactNode;
}

/** 居中对话框：焦点锁在框内 */
export function Modal({
  open,
  onClose,
  dismissible = true,
  className,
  maskClassName = "nr-mo-mask",
  maskStyle,
  labelledBy,
  role = "dialog",
  contentStyle,
  initialFocus,
  onExited,
  children,
}: ModalProps) {
  return (
    <Overlay
      open={open}
      onClose={onClose}
      mo="modal"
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
      trapFocus
    >
      {children}
    </Overlay>
  );
}
