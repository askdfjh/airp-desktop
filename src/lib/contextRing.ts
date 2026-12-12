/** 顶栏上下文圆环的取色分档：<65 次要，65~80 主色，>=80 警示 */
export type RingLevel = "muted" | "accent" | "warn";

export function ringLevel(pct: number): RingLevel {
  if (pct >= 80) return "warn";
  if (pct >= 65) return "accent";
  return "muted";
}

/** 占用百分比：整数，上限 100（超出窗口也只在圆环上画满） */
export function ringPct(used: number, total: number): number {
  if (!Number.isFinite(total) || total <= 0 || !Number.isFinite(used)) return 0;
  return Math.max(0, Math.min(100, Math.round((used / total) * 100)));
}
