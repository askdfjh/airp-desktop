import { useCallback, useEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { usePresence } from "@/hooks/usePresence";
import { registerBackHandler } from "@/lib/androidBack";
import {
  isTopLayer,
  pushLayer,
  removeLayer,
  updateLayerDismissible,
} from "@/lib/motion/layers";
import { OVERLAY_ROOT_ID } from "./OverlayHost";
import { useSheetDrag } from "./useSheetDrag";

export type MotionKind =
  | "sheet"
  | "sheet-top"
  | "modal"
  | "pop"
  | "drawer-right"
  | "drawer-left"
  | "screen-up";

export interface OverlayProps {
  open: boolean;
  onClose: () => void;
  /** data-mo，决定用哪条动画 */
  mo: MotionKind;
  dismissible?: boolean;
  initialFocus?: React.RefObject<HTMLElement | null>;
  labelledBy?: string;
  onExited?: () => void;
  className?: string;
  maskClassName?: string;
  contentStyle?: CSSProperties;
  maskStyle?: CSSProperties;
  /**
   * 内容元素本身是否就是“面板”（M5-1：Android 下刷实色底、去毛玻璃）。
   * 传 false 用于“外层透明容器 + 里面才是面板”的结构，别把整块底板刷成实色。
   * 默认 true。
   */
  surface?: boolean;
  role?: string;
  ariaModal?: boolean;
  /** 遮罩层 z-index（默认沿用 className 里的值） */
  zIndex?: number;
  /** 是否把 Tab 焦点限制在浮层内（对话框用） */
  trapFocus?: boolean;
  /** M4-2：底部/顶部弹层可拖动关闭（只在 Android 开启） */
  draggable?: boolean;
  children: ReactNode;
}

let seq = 0;

function hostNode(): HTMLElement {
  const root = document.getElementById(OVERLAY_ROOT_ID);
  if (root) return root;
  if (import.meta.env.DEV) {
    console.warn("[motion] 未找到 #nr-overlay-root，浮层退回 body（会丢失暗色主题变量）");
  }
  return document.body;
}

const FOCUSABLE =
  'a[href], button:not([disabled]), textarea, input, select, [tabindex]:not([tabindex="-1"])';

/**
 * 所有浮层的公共层：portal、遮罩、进出场、浮层栈、返回键、Esc、焦点。
 * 业务组件通过 Sheet / Modal / Popover / Drawer 使用，不直接用这个。
 * 规划：M1-4
 */
export function Overlay({
  open,
  onClose,
  mo,
  dismissible = true,
  initialFocus,
  labelledBy,
  onExited,
  className,
  maskClassName,
  contentStyle,
  maskStyle,
  surface = true,
  role,
  ariaModal,
  zIndex,
  trapFocus,
  draggable = false,
  children,
}: OverlayProps) {
  const idRef = useRef<string>("");
  if (!idRef.current) {
    seq += 1;
    idRef.current = `mo-${seq}`;
  }
  const { mounted, state, ref } = usePresence<HTMLDivElement>(open);
  const lastActive = useRef<HTMLElement | null>(null);
  const exitNotified = useRef(false);

  // M4-2：拖动关闭（只在 Android 的 Sheet 上开启）
  const contentElRef = useRef<HTMLDivElement | null>(null);
  const setContentRef = useCallback(
    (node: HTMLDivElement | null) => {
      contentElRef.current = node;
      ref(node);
    },
    [ref],
  );
  const getContentEl = useCallback(() => contentElRef.current, []);
  const dragApi = useSheetDrag({
    enabled: draggable && mounted && state === "entered",
    side: mo === "sheet-top" ? "top" : "bottom",
    getEl: getContentEl,
    onClose,
  });
  const requestClose = useCallback(() => {
    dragApi.beforeClose();
    onClose();
  }, [dragApi, onClose]);

  // R5：退场中途被重新打开（exiting → entering，不卸载）时，清掉上一次拖动留下的起点与时长
  useEffect(() => {
    if (state === "entering") dragApi.reset();
  }, [state, dragApi]);

  // 内容缓存：关闭后父组件常立刻把数据清空，退场期间要还能画出内容
  const contentRef = useRef<ReactNode>(children);
  if (open) contentRef.current = children;

  // 浮层栈
  useEffect(() => {
    const id = idRef.current;
    if (!open) {
      removeLayer(id);
      return;
    }
    pushLayer(id, dismissible);
    return () => removeLayer(id);
  }, [open, dismissible]);

  useEffect(() => {
    if (!open) return;
    updateLayerDismissible(idRef.current, dismissible);
  }, [open, dismissible]);

  // 退场开始即从栈里让位，避免挡住下层
  useEffect(() => {
    if (state === "exiting") {
      removeLayer(idRef.current);
    }
  }, [state]);

  // Android 返回键：只处理栈顶
  useEffect(() => {
    if (!open) return;
    return registerBackHandler(() => {
      if (!isTopLayer(idRef.current)) return false;
      requestClose();
      return true;
    });
  }, [open, requestClose]);

  // Esc：只关栈顶
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (!isTopLayer(idRef.current)) return;
      e.preventDefault();
      requestClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, requestClose]);

  // 焦点：进来自动聚焦，退出去还回原来的元素
  useEffect(() => {
    if (!mounted) return;
    if (!lastActive.current) lastActive.current = document.activeElement as HTMLElement | null;
    if (initialFocus?.current) {
      initialFocus.current.focus({ preventScroll: true });
      return;
    }
    const raf = requestAnimationFrame(() => {
      const node = document.querySelector<HTMLElement>(`[data-owned="${idRef.current}"]`);
      if (!node) return;
      const first = node.querySelector<HTMLElement>(FOCUSABLE);
      (first ?? node).focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(raf);
  }, [mounted, initialFocus]);

  useEffect(() => {
    if (mounted) return;
    const prev = lastActive.current;
    lastActive.current = null;
    if (prev && prev.isConnected) prev.focus({ preventScroll: true });
  }, [mounted]);

  // Tab 循环（对话框）
  useEffect(() => {
    if (!mounted || !trapFocus) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Tab") return;
      const root = document.querySelector<HTMLElement>(`[data-owned="${idRef.current}"]`);
      if (!root) return;
      const items = [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
        (n) => n.offsetParent !== null,
      );
      if (items.length === 0) {
        e.preventDefault();
        root.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement as HTMLElement | null;
      if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      } else if (e.shiftKey && (active === first || active === root)) {
        e.preventDefault();
        last.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mounted, trapFocus]);

  // onExited：只在「确实显示过之后」退场完成时通知一次，首次挂载不算
  const everMounted = useRef(false);
  useEffect(() => {
    if (mounted) {
      everMounted.current = true;
      exitNotified.current = false;
      return;
    }
    if (open || exitNotified.current || !everMounted.current) return;
    exitNotified.current = true;
    onExited?.();
  }, [mounted, open, onExited]);

  if (!mounted) return null;

  const maskHandlers = dismissible
    ? {
        onClick: (e: React.MouseEvent) => {
          if (e.target !== e.currentTarget) return;
          requestClose();
        },
      }
    : {};

  return createPortal(
    <div
      className={maskClassName}
      data-mo="scrim"
      data-state={state}
      style={zIndex ? { ...maskStyle, zIndex } : maskStyle}
      {...maskHandlers}
    >
      <div
        ref={setContentRef}
        className={[className, surface ? "nr-mo-surface" : ""].filter(Boolean).join(" ") || undefined}
        data-mo={mo}
        data-state={state}
        data-owned={idRef.current}
        role={role}
        aria-modal={ariaModal || undefined}
        aria-labelledby={labelledBy}
        tabIndex={-1}
        style={contentStyle}
        onClick={(e) => e.stopPropagation()}
      >
        {contentRef.current}
      </div>
    </div>,
    hostNode(),
  );
}
