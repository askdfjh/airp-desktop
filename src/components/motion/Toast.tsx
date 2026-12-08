import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { usePresence } from "@/hooks/usePresence";
import { OVERLAY_ROOT_ID } from "./OverlayHost";

export interface ToastProps {
  open: boolean;
  /** 内容身份：连续两次提示用不同的 key，旧的一条退场、新的一条进场（短暂叠在一起） */
  toastKey?: string | number;
  className?: string;
  style?: CSSProperties;
  role?: "status" | "alert";
  label?: string;
  onExited?: () => void;
  children: ReactNode;
}

interface LayerData {
  id: number;
  key: string | number | undefined;
  node: ReactNode;
  open: boolean;
  className?: string;
  style?: CSSProperties;
  role?: "status" | "alert";
  label?: string;
}

function hostNode(): HTMLElement {
  return document.getElementById(OVERLAY_ROOT_ID) ?? document.body;
}

function ToastLayer({ layer, onGone }: { layer: LayerData; onGone: (id: number) => void }) {
  const { mounted, state, ref } = usePresence<HTMLDivElement>(layer.open);
  useEffect(() => {
    if (!mounted) onGone(layer.id);
  }, [mounted, layer.id, onGone]);
  if (!mounted) return null;
  return createPortal(
    <div
      ref={ref}
      data-mo="toast"
      data-state={state}
      className={layer.className}
      style={layer.style}
      role={layer.role ?? "status"}
      aria-label={layer.label}
    >
      {layer.node}
    </div>,
    hostNode(),
  );
}

/**
 * M3-5 提示条：进场 translateY(12px)+淡入，退场淡出+下移。
 * 内容替换时旧的一条退场、新的一条进场（最多两层，和页面转场一样），不做排队。
 * 减少动态由 motion.css 的 [data-mo][data-state] 规则自动变成短淡入淡出。
 */
export function Toast({ open, toastKey, className, style, role, label, onExited, children }: ToastProps) {
  const seq = useRef(0);
  const [layers, setLayers] = useState<LayerData[]>([]);
  const latest = layers[layers.length - 1];
  const lastKey = latest?.key;
  const wasOpen = useRef(false);
  const exitedOnce = useRef(true);

  // 打开 / 换内容：旧层转退场，新层进场
  useEffect(() => {
    if (!open) {
      if (wasOpen.current) {
        wasOpen.current = false;
        exitedOnce.current = false;
        setLayers((prev) => prev.map((l) => (l.open ? { ...l, open: false } : l)));
      }
      return;
    }
    if (wasOpen.current && lastKey === toastKey) return;
    wasOpen.current = true;
    exitedOnce.current = false;
    seq.current += 1;
    const id = seq.current;
    setLayers((prev) => [
      ...prev.map((l) => (l.open ? { ...l, open: false } : l)).slice(-1),
      { id, key: toastKey, node: children, open: true, className, style, role, label },
    ]);
    // children 只在换 key / 重新打开时取值，退场期间保持旧文字
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, toastKey]);

  const onGone = (id: number) => {
    setLayers((prev) => {
      const next = prev.filter((l) => l.id !== id);
      if (next.length === 0 && !open && !exitedOnce.current) {
        exitedOnce.current = true;
        onExited?.();
      }
      return next;
    });
  };

  if (layers.length === 0) return null;
  return <>{layers.map((l) => <ToastLayer key={l.id} layer={l} onGone={onGone} />)}</>;
}
