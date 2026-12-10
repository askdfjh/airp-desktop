import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { animationMsOf } from "@/lib/motion/animDuration";
import { navDirection, type NavDir, type ScreenKey } from "@/lib/motion/navDirection";
import { takeNextRouteInstant } from "@/lib/motion/instantRoute";

/** M2b 兼容导出：标记“下一次切换直接切”，实现在 lib/motion/instantRoute */
export { setNextRouteInstant } from "@/lib/motion/instantRoute";

type Role = "enter" | "exit" | "active" | "hidden";

interface ViewState {
  cur: string;
  exit: string | null;
  dir: NavDir;
  running: boolean;
  /** 离开后仍保留挂载的页面（隐藏起来） */
  kept: string[];
  /** 每次转场自增，用于区分「这一轮」的结束回调 */
  version: number;
}

export interface RouteTransitionProps {
  /** 当前页面 key */
  screenKey: string;
  /** 按 key 渲染页面内容 */
  render: (key: string) => ReactNode;
  /** 离开后不卸载、改为隐藏的页面 */
  keepMounted?: string[];
  /** 不传则自动推算；"none" 表示这一次直接切换（M2b 预留给共享元素） */
  direction?: NavDir | "none";
  /** 首次挂载是否播一次同级进场（应用启动用；嵌套实例传 false） */
  introOnMount?: boolean;
  className?: string;
}

/**
 * 页面转场：最多两层（旧页面 exit + 新页面 enter）叠在同一个舞台上，
 * 方向由 navDirection 推算（也可外部指定），互相打断时立刻收尾再开始新一轮。
 * 规划：M2a-3
 */
export function RouteTransition({
  screenKey,
  render,
  keepMounted,
  direction,
  introOnMount = true,
  className,
}: RouteTransitionProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const stackRef = useRef<ScreenKey[]>([screenKey as ScreenKey]);
  const keepRef = useRef<Set<string>>(new Set(keepMounted ?? []));
  keepRef.current = new Set(keepMounted ?? []);
  const focusInsideRef = useRef(false);

  const [view, setView] = useState<ViewState>(() => ({
    cur: screenKey,
    exit: null,
    dir: "lateral",
    running: introOnMount,
    kept: (keepMounted ?? []).includes(screenKey) ? [screenKey] : [],
    version: 0,
  }));
  const viewRef = useRef(view);
  viewRef.current = view;

  /** 收尾：旧页面该卸的卸、该藏的藏，running 归位 */
  const settle = useCallback((version?: number) => {
    const v = viewRef.current;
    if (!v.running) return;
    if (version !== undefined && v.version !== version) return;
    const keepExit = v.exit !== null && keepRef.current.has(v.exit);
    const kept =
      keepExit && v.exit
        ? v.kept.includes(v.exit)
          ? v.kept
          : [...v.kept, v.exit]
        : v.kept;
    if (focusInsideRef.current) {
      const el = stageRef.current?.querySelector<HTMLElement>(`.nr-screen[data-screen="${v.cur}"]`);
      el?.focus({ preventScroll: true });
    }
    setView({ ...v, running: false, exit: null, kept });
  }, []);

  const start = useCallback(
    (next: string, dirProp?: NavDir | "none") => {
      const prev = viewRef.current;
      // 打断：上一轮直接跳到结束，避免同时存在三层
      const aborted: ViewState = {
        ...prev,
        running: false,
        exit: null,
        kept:
          prev.exit && keepRef.current.has(prev.exit) && !prev.kept.includes(prev.exit)
            ? [...prev.kept, prev.exit]
            : prev.kept,
      };
      const r = navDirection(stackRef.current, next as ScreenKey);
      stackRef.current = r.stack;
      const instant = dirProp === "none" || takeNextRouteInstant();
      const dir = dirProp && dirProp !== "none" ? dirProp : r.dir;
      const kept =
        keepRef.current.has(aborted.cur) && !aborted.kept.includes(aborted.cur)
          ? [...aborted.kept, aborted.cur]
          : aborted.kept;
      const keptNext = keepRef.current.has(next) && !kept.includes(next) ? [...kept, next] : kept;
      const stage = stageRef.current;
      focusInsideRef.current = !!stage && stage.contains(document.activeElement);
      setView({
        cur: next,
        exit: instant ? null : aborted.cur,
        dir,
        running: !instant,
        kept: keptNext,
        version: aborted.version + 1,
      });
    },
    [],
  );

  // screenKey 变了就开一轮转场（"该不该播"由 screenKey 自己决定）
  // 用 layout effect：M2b 的共享元素过渡在 flushSync 里换页，必须同步换 DOM 才能截到新画面
  useLayoutEffect(() => {
    if (screenKey !== viewRef.current.cur) start(screenKey, direction);
  }, [screenKey, direction, start]);

  // 结束判定：读 CSS 时长 + 监听两层自身的 animationend + 兜底计时
  useEffect(() => {
    if (!view.running) return;
    const stage = stageRef.current;
    if (!stage) {
      settle(view.version);
      return;
    }
    const els = Array.from(
      stage.querySelectorAll<HTMLElement>(
        ':scope > .nr-screen[data-role="enter"], :scope > .nr-screen[data-role="exit"]',
      ),
    );
    if (els.length === 0) {
      const t = window.setTimeout(() => settle(view.version), 0);
      return () => window.clearTimeout(t);
    }
    // 只等真的在播动画的那层：同级切页时旧页不播动画（原地当底），等它就白等一帧没意义
    const animated = els.filter((el) => animationMsOf(el) > 0);
    if (animated.length === 0) {
      const t = window.setTimeout(() => settle(view.version), 0);
      return () => window.clearTimeout(t);
    }
    const done = new Set<HTMLElement>();
    let ms = 0;
    for (const el of animated) ms = Math.max(ms, animationMsOf(el));
    const onEnd = (e: Event) => {
      // 伪元素（::after 变暗层）的动画也走这里，不能算页面本身结束
      if ((e as AnimationEvent).pseudoElement) return;
      const t = e.target as HTMLElement;
      if (!animated.includes(t)) return;
      done.add(t);
      if (done.size >= animated.length) settle(view.version);
    };
    stage.addEventListener("animationend", onEnd, true);
    const timer = window.setTimeout(() => settle(view.version), ms + 50);
    return () => {
      stage.removeEventListener("animationend", onEnd, true);
      window.clearTimeout(timer);
    };
  }, [view.running, view.version, settle]);

  const keys: string[] = [view.cur];
  if (view.exit && view.exit !== view.cur) keys.push(view.exit);
  for (const k of view.kept) if (!keys.includes(k)) keys.push(k);

  const roleOf = (k: string): Role => {
    if (k === view.cur) return view.running ? "enter" : "active";
    if (k === view.exit) return "exit";
    return "hidden";
  };

  return (
    <div
      ref={stageRef}
      className={className ? `nr-stage ${className}` : "nr-stage"}
      data-transitioning={view.running ? "true" : undefined}
    >
      {keys.map((k) => {
        const role = roleOf(k);
        return (
          <div
            key={k}
            className="nr-screen"
            data-screen={k}
            data-role={role}
            data-dir={role === "enter" || role === "exit" ? view.dir : undefined}
            tabIndex={k === view.cur ? -1 : undefined}
            inert={role === "hidden" ? true : undefined}
            aria-hidden={role === "hidden" ? true : undefined}
          >
            {render(k)}
          </div>
        );
      })}
    </div>
  );
}
