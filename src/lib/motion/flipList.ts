/**
 * M3-1 列表增删重排：在操作前 capture 一次位置，提交后播放（FLIP）。
 *
 * 只动 transform / opacity：
 * - 位移用 translate，缩放用 scale；
 * - 被删掉的行拿它原来的 DOM 节点做“残影”，绝对定位后淡出，不改数据结构。
 * 减少动态时 capture 直接空转，什么都不播。
 */

export interface FlipRect {
  key: string;
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface FlipDiff {
  moved: { key: string; dx: number; dy: number }[];
  added: string[];
  removed: string[];
}

/** 位移小于这个值不算“移动”（避免亚像素抖动也播动画） */
const MOVE_EPSILON = 1;

/** 屏幕外留一屏余量，超出的不参与动画 */
export function filterVisible(rects: FlipRect[], viewport: { top: number; bottom: number }, margin: number): FlipRect[] {
  return rects.filter((r) => r.top + r.height >= viewport.top - margin && r.top <= viewport.bottom + margin);
}

/** 新旧两次位置求差：moved / added / removed */
export function diffRects(before: FlipRect[], after: FlipRect[]): FlipDiff {
  const beforeMap = new Map(before.map((r) => [r.key, r]));
  const afterMap = new Map(after.map((r) => [r.key, r]));
  const moved: FlipDiff["moved"] = [];
  const added: string[] = [];
  const removed: string[] = [];

  for (const now of after) {
    const prev = beforeMap.get(now.key);
    if (!prev) {
      added.push(now.key);
      continue;
    }
    const dx = prev.left - now.left;
    const dy = prev.top - now.top;
    if (Math.abs(dx) >= MOVE_EPSILON || Math.abs(dy) >= MOVE_EPSILON) {
      moved.push({ key: now.key, dx, dy });
    }
  }
  for (const prev of before) {
    if (!afterMap.has(prev.key)) removed.push(prev.key);
  }
  return { moved, added, removed };
}

/** 超过上限时按离屏幕中心的距离排序，优先播近的，其余的按“直接到终点”处理 */
export function pickAnimated<T extends { left: number; top: number }>(
  items: T[],
  center: { left: number; top: number },
  max: number,
): { play: T[]; skip: T[] } {
  if (items.length <= max) return { play: items, skip: [] };
  const dist = (item: T) => {
    const dx = item.left - center.left;
    const dy = item.top - center.top;
    return dx * dx + dy * dy;
  };
  const sorted = [...items].sort((a, b) => dist(a) - dist(b));
  return { play: sorted.slice(0, max), skip: sorted.slice(max) };
}

// ---------------- DOM 部分（浏览器里跑，单测不覆盖） ----------------

export interface FlipCapture {
  container: HTMLElement;
  /** 容器坐标系下的旧位置 */
  rects: FlipRect[];
  /** 旧节点引用：被删掉的那些要靠它做残影 */
  els: Map<string, HTMLElement>;
  margin: number;
}

/**
 * 屏幕范围（窗口上下沿）换算到容器坐标：行的 rect 都是相对容器算的，
 * 直接拿窗口坐标去比会把整个列表都当成"在屏幕附近"（R1）。
 */
export function viewportInContainer(base: Pick<DOMRect, "top">): { top: number; bottom: number } {
  return { top: -base.top, bottom: window.innerHeight - base.top };
}

/** 屏幕中心换算到容器坐标（挑"优先播哪些行"用） */
export function screenCenterInContainer(base: Pick<DOMRect, "left" | "top">): { left: number; top: number } {
  return { left: window.innerWidth / 2 - base.left, top: window.innerHeight / 2 - base.top };
}

function containerRect(el: HTMLElement): DOMRect {
  return el.getBoundingClientRect();
}

function rectInContainer(el: HTMLElement, base: DOMRect): FlipRect {
  const r = el.getBoundingClientRect();
  return {
    key: el.dataset.flipKey ?? "",
    left: r.left - base.left,
    top: r.top - base.top,
    width: r.width,
    height: r.height,
  };
}

/** 容器内所有带 data-flip-key 的子元素（一层即可，浮层残影不会被重复采集） */
export function readFlipEls(container: HTMLElement): HTMLElement[] {
  const nodes = container.querySelectorAll<HTMLElement>("[data-flip-key]");
  return [...nodes].filter((n) => n.dataset.flipKey);
}

/** 记一次位置；容器不是 relative 时顺手补上，残影需要一个定位父级 */
export function captureList(container: HTMLElement): FlipCapture {
  const base = containerRect(container);
  const margin = window.innerHeight;
  const viewport = viewportInContainer(base);
  if (getComputedStyle(container).position === "static") {
    container.style.position = "relative";
  }
  const els = new Map<string, HTMLElement>();
  const all: FlipRect[] = [];
  for (const el of readFlipEls(container)) {
    const rect = rectInContainer(el, base);
    els.set(rect.key, el);
    all.push(rect);
  }
  const rects = filterVisible(all, viewport, margin);
  return { container, rects, els, margin };
}

function cssMs(name: string, fallbackMs: number): number {
  const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const n = parseFloat(raw);
  if (Number.isNaN(n)) return fallbackMs;
  return raw.endsWith("ms") ? n : n * 1000;
}

function cssEase(): string {
  const raw = getComputedStyle(document.documentElement).getPropertyValue("--ease-sheet").trim();
  return raw || "cubic-bezier(0.32, 0.72, 0, 1)";
}

interface Running {
  animations: Animation[];
  ghosts: HTMLElement[];
}

/** 同一个列表的进行中动画：再 capture 时先全部收尾 */
const running = new WeakMap<HTMLElement, Running>();

export function cancelRunning(container: HTMLElement): void {
  const r = running.get(container);
  if (!r) return;
  for (const a of r.animations) {
    try {
      a.cancel();
    } catch {
      /* 已结束 */
    }
  }
  for (const g of r.ghosts) g.remove();
  running.delete(container);
}

function makeGhost(capture: FlipCapture, key: string, ghostRect: FlipRect): HTMLElement | null {
  const el = capture.els.get(key);
  if (!el) return null;
  const clone = el.cloneNode(true) as HTMLElement;
  // 原本的节点已经被 React 卸载，clone 只为了保留样式；位置按 capture 时的坐标
  clone.removeAttribute("data-flip-key");
  clone.setAttribute("aria-hidden", "true");
  clone.setAttribute("inert", "");
  clone.style.position = "absolute";
  clone.style.left = `${ghostRect.left}px`;
  clone.style.top = `${ghostRect.top}px`;
  clone.style.width = `${ghostRect.width}px`;
  clone.style.margin = "0";
  clone.style.pointerEvents = "none";
  clone.style.zIndex = "1";
  capture.container.appendChild(clone);
  return clone;
}

/**
 * 提交后播放一次。返回是否真的播了（单测/诊断用）。
 * - moved：先移回旧位置，再动画回原位
 * - added：淡入 + scale(0.96)，延迟 60ms
 * - removed：残影淡出 + 缩到 0.96
 */
export function playFlip(capture: FlipCapture, opts?: { max?: number }): boolean {
  if (typeof window === "undefined" || typeof Element === "undefined") return false;
  const max = opts?.max ?? 30;
  const container = capture.container;
  cancelRunning(container);

  const base = containerRect(container);
  const after: FlipRect[] = [];
  for (const el of readFlipEls(container)) {
    after.push(rectInContainer(el, base));
  }
  const visibleAfter = filterVisible(after, viewportInContainer(base), capture.margin);
  const diff = diffRects(capture.rects, visibleAfter);
  if (diff.moved.length + diff.added.length + diff.removed.length === 0) return false;

  const center = screenCenterInContainer(base);
  const baseMs = cssMs("--dur-base", 220);
  const fastMs = cssMs("--dur-fast", 140);
  const ease = cssEase();

  const animations: Animation[] = [];
  const ghosts: HTMLElement[] = [];

  const animate = (el: HTMLElement, frames: Keyframe[], duration: number, easing: string, delay = 0) => {
    const a = el.animate(frames, { duration, easing, delay, fill: "both" });
    animations.push(a);
    return a;
  };

  // 位移过的
  const afterMap = new Map(visibleAfter.map((r) => [r.key, r]));
  const movedItems = diff.moved
    .map((m) => ({ ...m, ...(afterMap.get(m.key) ?? { left: 0, top: 0 }) }))
    .filter((m) => afterMap.has(m.key));
  const movePick = pickAnimated(movedItems, center, max);
  for (const m of movePick.play) {
    const el = container.querySelector<HTMLElement>(`[data-flip-key="${CSS.escape(m.key)}"]`);
    if (!el) continue;
    animate(el, [{ transform: `translate(${m.dx}px, ${m.dy}px)` }, { transform: "none" }], baseMs, ease);
  }

  // 减少动态理论上不会走到这里（capture 已经空转），但残留的旧记录也要能直接收尾
  const addedItems = diff.added
    .map((key) => ({ ...(afterMap.get(key) ?? { left: 0, top: 0 }), key }))
    .filter((i) => afterMap.has(i.key));
  const addPick = pickAnimated(addedItems, center, Math.max(1, max - movePick.play.length));
  for (const item of addPick.play) {
    const el = container.querySelector<HTMLElement>(`[data-flip-key="${CSS.escape(item.key)}"]`);
    if (!el) continue;
    animate(
      el,
      [
        { opacity: 0, transform: "scale(0.96)" },
        { opacity: 1, transform: "none" },
      ],
      baseMs,
      "cubic-bezier(0.16, 1, 0.3, 1)",
      60,
    );
  }

  // 被删掉的行：残影淡出
  const removedRects = capture.rects.filter((r) => diff.removed.includes(r.key));
  const removePick = pickAnimated(removedRects, center, Math.max(1, max - movePick.play.length - addPick.play.length));
  for (const r of removePick.play) {
    const ghost = makeGhost(capture, r.key, r);
    if (!ghost) continue;
    ghosts.push(ghost);
    const a = animate(
      ghost,
      [
        { opacity: 1, transform: "scale(1)" },
        { opacity: 0, transform: "scale(0.96)" },
      ],
      fastMs,
      "cubic-bezier(0.4, 0, 1, 1)",
    );
    void a.finished.catch(() => undefined).then(() => ghost.remove());
  }

  container.dataset.flipping = "1";
  running.set(container, { animations, ghosts });

  const longest = Math.max(
    baseMs,
    animations.length ? baseMs : 0,
    removedRects.length ? fastMs : 0,
  );
  window.setTimeout(() => {
    const still = running.get(container);
    if (!still) return;
    for (const a of still.animations) {
      try {
        a.cancel();
      } catch {
        /* 已结束 */
      }
    }
    for (const g of still.ghosts) g.remove();
    running.delete(container);
    delete container.dataset.flipping;
  }, longest + 120);

  return true;
}

/** 是否正在播（调试用） */
export function isFlipping(container: HTMLElement): boolean {
  return !!container.dataset.flipping;
}
