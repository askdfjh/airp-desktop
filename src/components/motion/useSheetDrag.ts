import { useEffect, useRef } from "react";
import { dragOffset, releaseDecision, shouldStartDrag, velocityOf, type DragSample } from "@/lib/motion/sheetDrag";
import { isReducedMotion } from "@/lib/motion/motionPref";

/** 朝关闭方向为正的位移 → 写到 transform 上的像素（底部向下、顶部向上） */
function shiftOf(offset: number, side: "bottom" | "top"): number {
  return side === "bottom" ? offset : -offset;
}

function cssMs(name: string, fallback: number): number {
  const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const n = parseFloat(raw);
  if (Number.isNaN(n)) return fallback;
  return raw.endsWith("ms") ? n : n * 1000;
}

/** 从触点往上找第一个能纵向滚动的祖先，读它的 scrollTop */
function scrollEdge(el: HTMLElement, side: "bottom" | "top"): boolean {
  let node: HTMLElement | null = el;
  while (node) {
    const style = getComputedStyle(node);
    const scrollable =
      (style.overflowY === "auto" || style.overflowY === "scroll") && node.scrollHeight > node.clientHeight + 1;
    if (scrollable) {
      if (side === "bottom") return node.scrollTop <= 0;
      return node.scrollTop + node.clientHeight >= node.scrollHeight - 1;
    }
    node = node.parentElement;
  }
  return true;
}

export interface SheetDragApi {
  /** 关闭前调用：正在拖动时把当前位置交给退场动画，避免先跳回原位 */
  beforeClose: () => void;
}

export function useSheetDrag(opts: {
  enabled: boolean;
  side: "bottom" | "top";
  getEl: () => HTMLElement | null;
  onClose: () => void;
}): SheetDragApi {
  const { enabled, side, getEl, onClose } = opts;
  // onClose 每次渲染都可能是新箭头函数：只留最新的一份，避免拖动中途重挂监听
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const dragRef = useRef<{ offset: number; samples: DragSample[]; height: number } | null>(null);

  const api = useRef<SheetDragApi>({ beforeClose: () => undefined });

  api.current.beforeClose = () => {
    const el = getEl();
    const drag = dragRef.current;
    if (!el || !drag || drag.offset <= 0) return;
    applyFromPosition(el, side, drag.offset, 1 - (0.6 * drag.offset) / Math.max(1, drag.height));
    el.style.transform = "";
    dragRef.current = null;
  };

  useEffect(() => {
    if (!enabled) return;
    const el = getEl();
    if (!el) return;
    const scrim = el.parentElement;

    let startX = 0;
    let startY = 0;
    let startTarget: HTMLElement | null = null;
    let active = false;
    let decided: "drag" | "scroll" | null = null;
    let dragging = false;
    let samples: DragSample[] = [];
    let offset = 0;

    const applyOffset = (next: number) => {
      offset = next;
      el.style.transition = "none";
      el.style.transform = `translate3d(0, ${shiftOf(next, side)}px, 0)`;
      if (scrim) {
        const h = el.offsetHeight || 1;
        scrim.style.opacity = String(1 - (0.6 * next) / h);
      }
    };

    const resetStyles = () => {
      el.style.transition = "";
      el.style.transform = "";
      delete el.dataset.dragging;
      if (scrim) scrim.style.opacity = "";
    };

    const onStart = (e: TouchEvent) => {
      if (e.touches.length > 1) return;
      const t = e.touches[0];
      active = true;
      decided = null;
      dragging = false;
      offset = 0;
      samples = [];
      startX = t.clientX;
      startY = t.clientY;
      startTarget = (e.target as HTMLElement | null) ?? null;
    };

    const onMove = (e: TouchEvent) => {
      if (!active) return;
      const t = e.touches[0];
      if (!t) return;
      const dy = t.clientY - startY;
      const dx = t.clientX - startX;
      if (!decided) {
        const onHandle = !!startTarget?.closest("[data-sheet-handle]");
        const ae = document.activeElement as HTMLElement | null;
        const inputFocused =
          !!ae && (ae.tagName === "INPUT" || ae.tagName === "TEXTAREA" || ae.isContentEditable) && el.contains(ae);
        const atEdge = scrollEdge(startTarget ?? el, side);
        const result = shouldStartDrag({ dx, dy, side, onHandle, contentAtEdge: atEdge, inputFocused });
        if (result === "undecided") return;
        decided = result;
        dragging = result === "drag";
        if (!dragging) return;
        el.dataset.dragging = "1";
      }
      if (!dragging) return;
      e.preventDefault();
      const raw = (t.clientY - startY) * (side === "bottom" ? 1 : -1);
      applyOffset(dragOffset(raw, side));
      samples.push({ t: performance.now(), y: t.clientY });
      if (samples.length > 12) samples = samples.slice(-12);
      dragRef.current = { offset, samples, height: el.offsetHeight || 1 };
    };

    const finish = (samplesOverride?: DragSample[]) => {
      if (!active) return;
      active = false;
      if (!dragging) {
        resetStyles();
        return;
      }
      dragging = false;
      delete el.dataset.dragging;
      const height = el.offsetHeight || 1;
      const used = samplesOverride ?? samples;
      const velocity = velocityOf(used) * (side === "bottom" ? 1 : -1);
      const decision = releaseDecision({ offset, height, velocity });

      if (decision === "snap" || isReducedMotion()) {
        if (isReducedMotion()) {
          resetStyles();
          dragRef.current = null;
          if (decided === "drag") offset = 0;
          return;
        }
        const from = shiftOf(offset, side);
        el.style.transition = "";
        const anim = el.animate(
          [{ transform: `translate3d(0, ${from}px, 0)` }, { transform: "none" }],
          { duration: cssMs("--dur-base", 220), easing: "cubic-bezier(0.16, 1, 0.3, 1)", fill: "both" },
        );
        if (scrim) {
          const op = scrim.style.opacity || "1";
          scrim.animate([{ opacity: op }, { opacity: "1" }], { duration: cssMs("--dur-base", 220), fill: "both" });
        }
        anim.finished.catch(() => undefined).then(() => resetStyles());
        dragRef.current = null;
        return;
      }

      // close：从当前位置继续滑走
      const remaining = Math.max(0, height - offset);
      const dur = Math.min(cssMs("--dur-base", 220), Math.max(120, remaining / Math.max(velocity, 0.8)));
      const opacity = 1 - (0.6 * offset) / height;
      applyFromPosition(el, side, offset, opacity);
      el.style.animationDuration = `${Math.round(dur)}ms`;
      if (scrim) scrim.style.animationDuration = `${Math.round(dur)}ms`;
      if (isReducedMotion()) {
        // 减少动态：保留行内 transform，M5 规则会把退场换成原地淡出，不会跳回原位
        el.style.transition = "";
      } else {
        el.style.transition = "";
        el.style.transform = "";
      }
      dragRef.current = null;
      onClose();
    };

    const onEnd = () => finish();
    const onCancel = () => finish();

    el.addEventListener("touchstart", onStart, { passive: true });
    el.addEventListener("touchmove", onMove, { passive: false });
    el.addEventListener("touchend", onEnd);
    el.addEventListener("touchcancel", onCancel);

    return () => {

      el.removeEventListener("touchstart", onStart);
      el.removeEventListener("touchmove", onMove);
      el.removeEventListener("touchend", onEnd);
      el.removeEventListener("touchcancel", onCancel);
      resetStyles();
      dragRef.current = null;

    };
    // onClose 只通过 onCloseRef 取最新值，故意不进依赖（否则每次渲染都会重挂监听，拖动会断）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, side, getEl]);

  return api.current;
}

/** 把「从当前位置继续滑走」需要的起点写进 CSS 变量，退场关键帧会读它 */
function applyFromPosition(el: HTMLElement, side: "bottom" | "top", offset: number, opacity: number) {
  void side;
  // 统一存「朝关闭方向为正」的距离，顶部弹层的方向由关键帧里的 -1 * 处理
  el.style.setProperty("--mo-from-y", `${offset}px`);
  const scrim = el.parentElement;
  if (scrim) scrim.style.setProperty("--mo-from-opacity", String(opacity));
}
