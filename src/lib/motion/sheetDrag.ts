/**
 * M4-1 弹层拖动判定（纯函数，方便单测）。
 * 约定：`dy` / `offset` / `velocity` 都按「朝关闭方向为正」处理，
 * 底部弹层关闭方向向下（+y），顶部弹层关闭方向向上（−y）。
 */

export interface DragSample {
  /** 时间 ms（performance.now 或 Date.now 同一基准） */
  t: number;
  /** 手指 y 坐标 */
  y: number;
}

export type DragStartResult = "drag" | "scroll" | "undecided";

/** 起手判定：只有明确朝关闭方向、且内容已经到头（或在把手上）才接管 */
export function shouldStartDrag(input: {
  dx: number;
  dy: number;
  side: "bottom" | "top";
  onHandle: boolean;
  contentAtEdge: boolean;
  inputFocused: boolean;
}): DragStartResult {
  const closeDir = input.side === "bottom" ? 1 : -1;
  const toward = input.dy * closeDir;
  if (Math.hypot(input.dx, input.dy) < 6) return "undecided";
  if (Math.abs(input.dx) > Math.abs(input.dy)) return "scroll";
  if (toward <= 0) return "scroll";
  if (input.onHandle) return "drag";
  if (input.inputFocused) return "scroll";
  if (input.contentAtEdge) return "drag";
  return "scroll";
}

/**
 * 拖动中的位移：朝关闭方向 1:1 跟手；反方向加阻尼，最多 24px。
 * raw 为「朝关闭方向」的位移（正数=正在关闭）。
 */
export function dragOffset(raw: number, _side: "bottom" | "top" = "bottom"): number {
  if (raw >= 0) return raw;
  return -24 * (1 - Math.exp(-Math.abs(raw) / 80));
}

/** 松手后：滑走还是弹回 */
export function releaseDecision(input: { offset: number; height: number; velocity: number }): "close" | "snap" {
  if (input.offset > input.height * 0.3) return "close";
  if (input.velocity > 0.5 && input.offset > 24) return "close";
  return "snap";
}

/** 只用最近 windowMs（默认 80ms）的样本，首尾两点算斜率（px/ms，向下为正） */
export function velocityOf(samples: DragSample[], windowMs = 80): number {
  if (samples.length < 2) return 0;
  const end = samples[samples.length - 1];
  const inWindow = samples.filter((s) => end.t - s.t <= windowMs);
  if (inWindow.length < 2) return 0;
  const first = inWindow[0];
  const dt = end.t - first.t;
  if (dt <= 0) return 0;
  return (end.y - first.y) / dt;
}
