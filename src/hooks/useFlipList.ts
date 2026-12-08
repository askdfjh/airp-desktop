import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { captureList, cancelRunning, playFlip, type FlipCapture } from "@/lib/motion/flipList";
import { isReducedMotion } from "@/lib/motion/motionPref";

/**
 * M3-1：列表 FLIP。
 * 用法：在改动数据的处理函数里先 `list.capture()`，下一次提交后自动播放一次。
 * 没调用 capture 的变化（同步、搜索过滤等）不播动画。
 */
export function useFlipList<T extends HTMLElement>(
  ref: RefObject<T | null>,
  opts?: { max?: number },
) {
  const pending = useRef<FlipCapture | null>(null);

  const capture = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    // 减少动态：不记录，提交后直接显示结果
    if (isReducedMotion()) {
      cancelRunning(el);
      pending.current = null;
      return;
    }
    cancelRunning(el);
    pending.current = captureList(el);
  }, [ref]);

  // 提交后（DOM 已经更新）再量一次，播放
  useLayoutEffect(() => {
    const captured = pending.current;
    if (!captured) return;
    pending.current = null;
    if (!captured.container.isConnected) return;
    playFlip(captured, opts);
  });

  useEffect(() => {
    const el = ref.current;
    return () => {
      pending.current = null;
      if (el) cancelRunning(el);
    };
  }, [ref]);

  return { capture };
}
