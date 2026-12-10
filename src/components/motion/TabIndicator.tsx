import { useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import { isReducedMotion } from "@/lib/motion/motionPref";

export type TabIndicatorVariant = "pill" | "underline";

export interface TabIndicatorProps {
  /** 标签栏容器（必须是定位父级；不是的话组件会补上 relative） */
  listRef: RefObject<HTMLElement | null>;
  /** 当前选中的标签 key，会去找 `[data-tab-key="…"]` */
  activeKey: string | null | undefined;
  /** pill = 一块底色滑过去；underline = 一条下划线滑过去 */
  variant?: TabIndicatorVariant;
  /** vertical：侧栏那种上下排列 */
  orientation?: "horizontal" | "vertical";
  className?: string;
}

interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * M3-3 选中指示：一块底色/下划线滑到新标签下面。
 * 只有 transform 在动：先直接把 left/width 设到新位置，再用 FLIP 从旧位置播过去。
 * 首次渲染、容器尺寸变化、标签栏滚动时直接放到位（不播）。
 */
export function TabIndicator({
  listRef,
  activeKey,
  variant = "pill",
  orientation = "horizontal",
  className,
}: TabIndicatorProps) {
  const indRef = useRef<HTMLElement | null>(null);
  const prevRef = useRef<Box | null>(null);
  const skipRef = useRef(true);
  const [box, setBox] = useState<Box | null>(null);
  const [tick, force] = useState(0);

  useLayoutEffect(() => {
    const list = listRef.current;
    const ind = indRef.current;
    if (!list || !ind) return;
    if (getComputedStyle(list).position === "static") list.style.position = "relative";

    const measure = (): Box | null => {
      if (!activeKey) return null;
      const target = list.querySelector<HTMLElement>(`[data-tab-key="${CSS.escape(activeKey)}"]`);
      if (!target) return null;
      if (orientation === "vertical") {
        return { left: 0, top: target.offsetTop, width: list.clientWidth, height: target.offsetHeight };
      }
      return { left: target.offsetLeft, top: target.offsetTop, width: target.offsetWidth, height: target.offsetHeight };
    };

    const next = measure();
    setBox(next);
    if (!next) {
      prevRef.current = null;
      skipRef.current = true;
      return;
    }

    const prev = prevRef.current;
    prevRef.current = next;

    // 首次、尺寸变化、减少动态：直接放到位
    if (skipRef.current || !prev || isReducedMotion() || typeof ind.animate !== "function") {
      skipRef.current = false;
      return;
    }

    const dx = prev.left - next.left;
    const dy = prev.top - next.top;
    const sx = next.width > 0 ? prev.width / next.width : 1;
    const sy = next.height > 0 ? prev.height / next.height : 1;
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1 && Math.abs(sx - 1) < 0.01 && Math.abs(sy - 1) < 0.01) return;

    const frames: Keyframe[] =
      orientation === "vertical"
        ? [{ transform: `translateY(${dy}px) scaleY(${sy})` }, { transform: "none" }]
        : [{ transform: `translateX(${dx}px) scaleX(${sx})` }, { transform: "none" }];
    const raw = getComputedStyle(document.documentElement).getPropertyValue("--dur-base").trim();
    const n = parseFloat(raw);
    const duration = Number.isNaN(n) ? 220 : raw.endsWith("ms") ? n : n * 1000;
    const easingRaw = getComputedStyle(document.documentElement).getPropertyValue("--ease-sheet").trim();
    ind.animate(frames, { duration, easing: easingRaw || "cubic-bezier(0.32, 0.72, 0, 1)", fill: "both" });
  }, [activeKey, listRef, orientation, tick]);

  // 容器尺寸变化：直接放到位，不播动画
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      skipRef.current = true;
      force((n) => n + 1);
    });
    ro.observe(list);
    return () => ro.disconnect();
  }, [listRef]);

  // 下划线型只有 2px，贴在标签底边；pill 型铺满整个标签
  const UNDERLINE_H = 2;
  const style: CSSProperties = box
    ? variant === "underline"
      ? { left: box.left, top: box.top + box.height - UNDERLINE_H, width: box.width, height: UNDERLINE_H }
      : { left: box.left, top: box.top, width: box.width, height: box.height }
    : { opacity: 0 };

  return (
    <span
      ref={indRef}
      className={["nx-tab-ind", `nx-tab-ind--${variant}`, className].filter(Boolean).join(" ")}
      data-orientation={orientation}
      aria-hidden="true"
      style={{
        ...style,
        transformOrigin: orientation === "vertical" ? "center top" : "left center",
      }}
    />
  );
}
