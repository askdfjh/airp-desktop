import { useEffect, useMemo, useRef, useState } from "react";
import { presenceReducer, type PresenceState } from "@/lib/motion/presence";

/**
 * 显隐 + 进出场动画（替代 useAnimatedVisibility）
 * 时长从 CSS 读取（data-state 选中的动画），调用方不再传毫秒数。
 * 规划：M1-2
 */
export function usePresence<T extends HTMLElement>(open: boolean): {
  mounted: boolean;
  state: PresenceState;
  ref: React.RefCallback<T>;
} {
  const [state, setState] = useState<PresenceState>(open ? "pre" : "unmounted");
  const elRef = useRef<T | null>(null);
  const rafRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);
  const cleanupRef = useRef<(() => void) | null>(null);

  const send = (type: Parameters<typeof presenceReducer>[1]["type"]) =>
    setState((s) => presenceReducer(s, { type } as Parameters<typeof presenceReducer>[1]));

  const mounted = state !== "unmounted";

  // open/close 驱动状态机
  useEffect(() => {
    if (open) {
      setState((s) => presenceReducer(s, { type: "open" }));
    } else {
      setState((s) => presenceReducer(s, { type: "close" }));
    }
  }, [open]);

  // pre → 双 rAF 后进入 entering
  useEffect(() => {
    if (state !== "pre") return;
    let inner = 0;
    rafRef.current = requestAnimationFrame(() => {
      inner = requestAnimationFrame(() => send("framesReady"));
    });
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      if (inner) cancelAnimationFrame(inner);
    };
  }, [state]);

  const clearWatch = () => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    cleanupRef.current?.();
    cleanupRef.current = null;
  };

  // entering / exiting：读 CSS 时长，监听自身 animationend，另设兜底计时
  useEffect(() => {
    if (state !== "entering" && state !== "exiting") return;
    const el = elRef.current;
    if (!el) {
      send(state === "exiting" ? "noAnimation" : "animDone");
      return;
    }

    const readMs = () => {
      const cs = getComputedStyle(el);
      const first = (v: string) => (v || "0s").split(",")[0].trim();
      const toMs = (v: string) => {
        const n = parseFloat(v);
        if (Number.isNaN(n)) return 0;
        return v.includes("ms") ? n : n * 1000;
      };
      return Math.max(...(cs.animationDuration || "0s").split(",").map((d) => toMs(first(d))), 0)
        + Math.max(...(cs.animationDelay || "0s").split(",").map((d) => toMs(first(d))), 0);
    };

    const duration = readMs();
    if (duration <= 1) {
      // 减少动态：CSS 已压到 0.01ms，等一帧再卸载，保证不闪
      rafRef.current = requestAnimationFrame(() => {
        send(state === "exiting" ? "noAnimation" : "animDone");
      });
      return () => {
        if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      };
    }

    const onEnd = (e: AnimationEvent) => {
      // 只认本元素自身的动画，子元素冒泡上来的不算
      if (e.target !== el) return;
      clearWatch();
      send("animDone");
    };
    el.addEventListener("animationend", onEnd);
    cleanupRef.current = () => el.removeEventListener("animationend", onEnd);

    timerRef.current = window.setTimeout(() => {
      clearWatch();
      send("animDone");
    }, duration + 50);

    return clearWatch;
  }, [state]);

  // 卸载时清干净
  useEffect(() => () => clearWatch(), []);

  const ref = useMemo<React.RefCallback<T>>(
    () => (node: T | null) => {
      elRef.current = node;
    },
    [],
  );

  return { mounted, state, ref };
}
