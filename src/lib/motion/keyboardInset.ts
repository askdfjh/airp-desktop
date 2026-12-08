/**
 * M4-3 键盘占位：把「键盘挡住了多少」统一算一次，写到根节点。
 *
 * Android 上键盘弹出可能是两种情况：
 * - A（resize）：窗口跟着变小，innerHeight 也变小，布局自己让位；
 * - B（overlay）：窗口不变，只有 visualViewport 变小，需要我们自己把底部元素抬起来。
 *
 * 判断用「同一屏幕方向下见过的最大 innerHeight」当基准，两种情况都能算。
 */

const MIN_INSET = 80;

let baselineInner = 0;
let inset = 0;
let mode: "none" | "resize" | "overlay" = "none";
let started = false;
let cleanup: (() => void) | null = null;
const listeners = new Set<() => void>();

/** 被键盘挡住的高度 */
export function insetOf(baseline: number, vvHeight: number, vvOffsetTop: number): number {
  const raw = baseline - vvHeight - vvOffsetTop;
  return raw >= MIN_INSET ? Math.round(raw) : 0;
}

/** A / B 判断：窗口有没有跟着缩小 */
export function modeOf(baselineInnerHeight: number, currentInnerHeight: number, inset: number): "none" | "resize" | "overlay" {
  if (inset <= 0) return "none";
  return currentInnerHeight < baselineInnerHeight - MIN_INSET ? "resize" : "overlay";
}

export function keyboardInset(): number {
  return inset;
}

export function isKeyboardOpen(): boolean {
  return inset > 0;
}

export function subscribeKeyboard(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function apply(nextInset: number, nextMode: "none" | "resize" | "overlay", nextBaseline: number) {
  const changed = nextInset !== inset || nextMode !== mode || nextBaseline !== baselineInner;
  inset = nextInset;
  mode = nextMode;
  baselineInner = nextBaseline;
  if (!changed) return;
  const root = document.documentElement;
  root.style.setProperty("--kbd-inset", `${inset}px`);
  if (inset > 0) root.dataset.kbd = "open";
  else delete root.dataset.kbd;
  if (mode === "overlay") root.dataset.kbdMode = "overlay";
  else delete root.dataset.kbdMode;
  for (const fn of listeners) {
    try {
      fn();
    } catch {
      /* 订阅方自己的问题，不影响其他人 */
    }
  }
}

function measure() {
  if (!started) return;
  const vv = window.visualViewport;
  const inner = window.innerHeight;
  const base = baselineInner || inner;
  if (!vv) {
    apply(0, "none", base);
    return;
  }
  const nextInset = insetOf(base, vv.height, vv.offsetTop);
  const nextMode = modeOf(base, inner, nextInset);
  // 键盘收起时基准要跟着长回来（地址栏/旋转后高度变了）
  const nextBase = nextInset > 0 ? base : Math.max(base, inner);
  apply(nextInset, nextMode, nextBase);
}

/** AppShell 启动时调用一次；只在 Android 上真正工作 */
export function startKeyboardSync(): () => void {
  if (started) return cleanup ?? (() => undefined);
  const isAndroid = typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent);
  if (!isAndroid || typeof window === "undefined") return () => undefined;
  started = true;
  baselineInner = window.innerHeight;
  const vv = window.visualViewport;
  const onChange = () => measure();
  const onOrientation = () => {
    baselineInner = 0;
    measure();
  };
  vv?.addEventListener("resize", onChange);
  vv?.addEventListener("scroll", onChange);
  window.addEventListener("resize", onChange);
  window.addEventListener("orientationchange", onOrientation);
  measure();
  cleanup = () => {
    vv?.removeEventListener("resize", onChange);
    vv?.removeEventListener("scroll", onChange);
    window.removeEventListener("resize", onChange);
    window.removeEventListener("orientationchange", onOrientation);
    started = false;
    baselineInner = 0;
    cleanup = null;
    apply(0, "none", 0);
  };
  return cleanup;
}
