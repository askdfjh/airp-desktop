/** 动画时长的读取（浮层与页面转场共用） 规划：M2a-3 */

/** 读元素当前动画最长时长（含 delay），毫秒 */
export function animationMsOf(el: HTMLElement | null | undefined): number {
  if (!el) return 0;
  const cs = getComputedStyle(el);
  const toMs = (v: string) => {
    const n = parseFloat(v || "0");
    if (Number.isNaN(n)) return 0;
    return v.includes("ms") ? n : n * 1000;
  };
  const maxOf = (v: string) =>
    Math.max(
      ...(v || "0s").split(",").map((s) => toMs(s.trim())),
      0,
    );
  return maxOf(cs.animationDuration) + maxOf(cs.animationDelay);
}
