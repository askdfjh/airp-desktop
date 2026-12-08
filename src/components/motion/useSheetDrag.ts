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

/** 缓动曲线也走 CSS 变量（`--ease-spring` 在支持 linear() 时是弹簧曲线） */
function cssEase(name: string, fallback: string): string {
  const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return raw || fallback;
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
  /** 重新进场时清除上一次拖动留下的起点/时长，避免退场从旧位置开始 */
  reset: () => void;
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

  const api = useRef<SheetDragApi>({ beforeClose: () => undefined, reset: () => undefined });

  /** R5：清掉「从拖动位置开始退场」留下的起点与缩短后的时长 */
  api.current.reset = () => {
    const el = getEl();
    if (!el) return;
    el.style.removeProperty("--mo-from-y");
    el.style.removeProperty("animation-duration");
    el.style.removeProperty("transform");
    const scrim = el.parentElement;
    if (scrim) {
      scrim.style.removeProperty("--mo-from-opacity");
      scrim.style.removeProperty("animation-duration");
      scrim.style.removeProperty("opacity");
    }
  };

  api.current.beforeClose = () => {
    const el = getEl();
    const drag = dragRef.current;
    if (!el || !drag || drag.offset <= 0) return;
    applyFromPosition(el, side, drag.offset, 1 - (0.6 * drag.offset) / Math.max(1, drag.height));
    // R3：不再清行内 transform，退场动画会盖过它，避免中间一帧跳回原位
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

      if (decision === "snap") {
        // R2：先判决策，再判要不要播放弹回动画；减少动态时直接归位，但关闭阈值仍然有效
        if (isReducedMotion()) {
          resetStyles();
          dragRef.current = null;
          return;
        }
        const from = shiftOf(offset, side);
        const dur = cssMs("--dur-base", 220);
        const ease = cssEase("--ease-spring", "cubic-bezier(0.16, 1, 0.3, 1)");
        el.style.transition = "";
        const anim = el.animate(
          [{ transform: `translate3d(0, ${from}px, 0)` }, { transform: "none" }],
          { duration: dur, easing: ease, fill: "forwards" },
        );
        const scrimAnim = scrim
          ? scrim.animate([{ opacity: scrim.style.opacity || "1" }, { opacity: "1" }], {
              duration: dur,
              easing: ease,
              fill: "forwards",
            })
          : null;
        // R1：结束后既清行内样式、又把动画 cancel 掉，不留任何保持着终态的 Animation
        anim.finished
          .catch(() => undefined)
          .then(() => {
            resetStyles();
            anim.cancel();
            scrimAnim?.cancel();
          });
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
      // R3：两种情况都不清行内 transform；CSS 退场动画优先级更高，会从这里接着滑走。
      // 元素卸载时才由清理函数 resetStyles() 收尾。
      el.style.transition = "";
      dragRef.current = null;
      onCloseRef.current();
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
      dragRef.current = null;

      // 退场中不清行内样式：减少动态下退场只淡出、不控制位置，清掉 transform 会先跳回原位。
      // 退场结束会卸载（卸载时的这一次调用里 data-state 仍是 exiting，同样跳过）；
      // 退场途中重新打开时由 Overlay 在 entering 调用 reset() 清理。
      if (el.dataset.state !== "exiting") resetStyles();

    };
    // onClose 只通过 onCloseRef 取最新值，故意不进依赖（否则每次渲染都会重挂监听，拖动会断）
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
