/**
 * 动画强度：系统设置 + 应用内开关的唯一判断处。
 *
 * 以前 CSS 用 `@media (prefers-reduced-motion: reduce)`、JS 自己再 `matchMedia`，
 * 两条路各判各的，容易出现「CSS 认为要减少、JS 认为不用」。
 * 现在统一：启动时 `startMotionPrefSync` 把结果写到根节点 `data-motion="reduced"`，
 * CSS 只认这个属性，JS 只调 `isReducedMotion()`。
 */

export type MotionPref = "system" | "reduced" | "full";

const MQ = "(prefers-reduced-motion: reduce)";
/** CSS 只认这个属性值；不减少时属性直接删掉 */
const ROOT_ATTR = "motion";
const REDUCED = "reduced";

/** 纯函数：偏好 + 系统设置 → 是否减少动态 */
export function effectiveReduced(pref: MotionPref, systemReduced: boolean): boolean {
  if (pref === "reduced") return true;
  if (pref === "full") return false;
  return systemReduced;
}

function systemReducedNow(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  try {
    return window.matchMedia(MQ).matches;
  } catch {
    return false;
  }
}

/** 系统「减少动态」当前是否为开（设置界面要用它显示实际状态） */
export function isSystemReduced(): boolean {
  return systemReducedNow();
}

/** 订阅系统「减少动态」的变化（跨平台都是同一个媒体查询） */
export function subscribeSystemMotion(fn: () => void): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return () => {};
  const mq = window.matchMedia(MQ);
  mq.addEventListener?.("change", fn);
  return () => mq.removeEventListener?.("change", fn);
}

/** 当前是否减少动态（给 heroTransition 等 JS 逻辑用）；以根节点属性为准 */
export function isReducedMotion(): boolean {
  if (typeof document === "undefined") return false;
  return document.documentElement.dataset[ROOT_ATTR] === REDUCED;
}

/**
 * AppShell 启动时调用一次：
 * - 立刻按当前偏好 + 系统设置写根节点；
 * - 系统「减少动态」开关变化时立即跟上（不用重启）；
 * - 偏好变化时立即跟上。
 * 返回清理函数（注销 matchMedia 监听与 store 订阅）。
 */
export function startMotionPrefSync(
  getPref: () => MotionPref,
  subscribe: (fn: () => void) => () => void,
): () => void {
  const apply = () => {
    if (typeof document === "undefined") return;
    const reduced = effectiveReduced(getPref(), systemReducedNow());
    const root = document.documentElement;
    if (reduced) root.dataset[ROOT_ATTR] = REDUCED;
    else delete root.dataset[ROOT_ATTR];
  };

  apply();

  let mq: MediaQueryList | null = null;
  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    mq = window.matchMedia(MQ);
    mq.addEventListener?.("change", apply);
  }
  const unsubscribe = subscribe(apply);

  let stopped = false;
  return () => {
    if (stopped) return;
    stopped = true;
    mq?.removeEventListener?.("change", apply);
    unsubscribe();
  };
}
