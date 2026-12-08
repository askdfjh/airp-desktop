/**
 * 书架卡片 ↔ 对话页的共享元素过渡（M2b）
 * 规划：BATCH MOTION 2b · 书架卡片展开成对话页
 *
 * 只依赖纯逻辑模块（navDirection / chatReady / instantRoute），
 * React 的 flushSync 由 configureHero 注入，方便单测直接加载本文件。
 * View Transition API 是浏览器能力，入口处做特性检测，失败一律退回 M2a。
 */
import { screenKeyOf, type ScreenKey } from "./navDirection";
import { expectChat, isChatBusy, waitChatReady, currentChatKey } from "./chatReady";
import { setNextRouteInstant } from "./instantRoute";
import { isAndroid } from "@/lib/androidBack";
import { logInfo, logWarn } from "@/lib/appLog";
import type { SimpleRoute } from "@/stores/uiStore";

export const HERO_SURFACE = "nr-hero-surface";
export const HERO_TITLE = "nr-hero-title";
/** 超过这个时长算一次“慢过渡”；同一次启动内累计 2 次自动停用（M2b-5.2） */
export const HERO_SLOW_MS = 120;

const LOG = "[motion-2b]";

export type HeroUse = "hero-forward" | "hero-back" | "fallback";
export type HeroSourceState = "found" | "missing" | "offscreen";

export interface HeroDecisionInput {
  from: ScreenKey;
  to: ScreenKey;
  /** document.startViewTransition 是否存在 */
  supported: boolean;
  /** 用户开关 + 本次启动未被自动停用 */
  enabled: boolean;
  reducedMotion: boolean;
  /** 正在生成回复 */
  sessionBusy: boolean;
  /** 软键盘打开（visualViewport 高度异常） */
  keyboardOpen: boolean;
  documentHidden: boolean;
  /** 展开：被点的元素；收回：书架上对应的那一项 */
  source: HeroSourceState;
  uiMode: "simple" | "classic";
}

/**
 * 该不该用共享元素过渡（纯函数，逐条对应任务书 3.2 的表格）。
 * 多个条件同时命中时，返回表格里顺序最靠前的那个 reason。
 */
export function heroDecision(input: HeroDecisionInput): { use: HeroUse; reason?: string } {
  if (input.from === "home" && input.to === "chat") {
    if (!input.supported) return { use: "fallback", reason: "unsupported" };
    if (!input.enabled) return { use: "fallback", reason: "disabled" };
    if (input.reducedMotion) return { use: "fallback", reason: "reduced-motion" };
    if (input.documentHidden) return { use: "fallback", reason: "document-hidden" };
    if (input.uiMode === "classic") return { use: "fallback", reason: "classic-ui" };
    if (input.sessionBusy) return { use: "fallback", reason: "session-busy" };
    if (input.keyboardOpen) return { use: "fallback", reason: "keyboard-open" };
    if (input.source !== "found") return { use: "fallback", reason: `source-${input.source}` };
    return { use: "hero-forward" };
  }
  if (input.from === "chat" && input.to === "home") {
    if (!input.supported) return { use: "fallback", reason: "unsupported" };
    if (!input.enabled) return { use: "fallback", reason: "disabled" };
    if (input.reducedMotion) return { use: "fallback", reason: "reduced-motion" };
    if (input.documentHidden) return { use: "fallback", reason: "document-hidden" };
    if (input.uiMode === "classic") return { use: "fallback", reason: "classic-ui" };
    if (input.sessionBusy) return { use: "fallback", reason: "session-busy" };
    if (input.keyboardOpen) return { use: "fallback", reason: "keyboard-open" };
    // 收回时书架目标在 DOM 更新后才找（3.7）；这里只排除“连书都没选”的情况
    if (input.source === "missing") return { use: "fallback", reason: "no-active-book" };
    return { use: "hero-back" };
  }
  return { use: "fallback", reason: "not-shelf-chat" };
}

// ---------------- 收回时找目标（3.7） ----------------

export interface HeroRect {
  top: number;
  bottom: number;
  left: number;
  right: number;
  width: number;
  height: number;
}

/**
 * 在候选元素里挑第一个“在屏幕可见范围内”的。
 * 候选顺序由调用方决定：继续阅读卡片 → 列表行 → 侧栏最近按钮。
 */
export function pickHeroTarget<T extends { rect: HeroRect }>(
  candidates: T[],
  view: { width: number; height: number },
): T | null {
  for (const c of candidates) {
    const r = c.rect;
    if (r.width <= 0 || r.height <= 0) continue;
    if (r.bottom <= 0 || r.top >= view.height) continue;
    if (r.right <= 0 || r.left >= view.width) continue;
    return c;
  }
  return null;
}

// ---------------- 慢过渡计数（5.2） ----------------

let slowHits = 0;
let slowRecent: number[] = [];
let autoDisabled = false;

/**
 * 上报给慢过渡统计的耗时 = 过渡开始到 ready，**减去故意等消息加载的时间**。
 * 打开没加载过的书时那段等待最多 150ms，不扣掉的话任何设备都会“变慢”。
 */
export function heroElapsed(startedAt: number, readyAt: number, waitedMs: number): number {
  return Math.max(0, readyAt - startedAt - waitedMs);
}

/**
 * 记一次过渡耗时。
 * - `autoDisable` 只对 Android 传 true（桌面截图开销小，不参与自动停用）；
 * - 桌面超过阈值仍然记日志，但不累计。
 * 正式包的 console 会被构建抹掉，所以走 appLog（日志面板/日志文件可查）。
 */
export function noteHeroDuration(ms: number, opts: { autoDisable: boolean }) {
  const rounded = Math.round(ms);
  if (ms <= HERO_SLOW_MS) return;
  slowRecent.push(rounded);
  if (slowRecent.length > 3) slowRecent = slowRecent.slice(-3);
  if (!opts.autoDisable) {
    logInfo(LOG, "慢过渡", { ms: rounded, platform: "desktop", autoDisable: false });
    console.debug(LOG, `慢过渡 ${rounded}ms（桌面，不参与自动停用）`);
    return;
  }
  slowHits += 1;
  logInfo(LOG, "慢过渡", { ms: rounded, hit: slowHits, recent: slowRecent, platform: "android" });
  console.debug(LOG, `慢过渡 ${rounded}ms（第 ${slowHits} 次）`);
  if (slowHits >= 2 && !autoDisabled) {
    autoDisabled = true;
    logWarn(LOG, "本次启动停用展开动画", {
      slowHits,
      recent: slowRecent,
      webview: webviewTag(),
    });
    console.debug(LOG, "本次启动停用展开动画", {
      slowHits,
      webview: webviewTag(),
    });
  }
}

export function heroAutoDisabled() {
  return autoDisabled;
}

export function __resetHeroStats() {
  slowHits = 0;
  slowRecent = [];
  autoDisabled = false;
  loggedReasons.clear();
}

/** 启动日志：WebView / Chrome 版本 + 是否支持（5.3） */
export function webviewTag(): string {
  if (typeof navigator === "undefined") return "unknown";
  const m = /Chrome\/(\d+)/.exec(navigator.userAgent);
  return m ? `Chrome/${m[1]}` : "unknown";
}

export function logHeroCapability() {
  if (typeof document === "undefined") return;
  const supported =
    typeof (document as Document & { startViewTransition?: unknown }).startViewTransition === "function";
  logInfo(LOG, "启动", {
    webview: webviewTag(),
    supported,
    platform: isAndroid ? "android" : "desktop",
    disabledThisRun: autoDisabled,
  });
  console.debug(LOG, "启动", { webview: webviewTag(), supported });
}

// ---------------- 退回原因去重（5.3：同一原因一次启动只记一次） ----------------

const loggedReasons = new Set<string>();

function logFallbackOnce(reason: string, meta: Record<string, unknown>) {
  if (loggedReasons.has(reason)) return;
  loggedReasons.add(reason);
  logInfo(LOG, "退回普通转场", { reason, ...meta });
  console.debug(LOG, "退回普通转场", reason);
}

export function __resetFallbackLog() {
  loggedReasons.clear();
}

// ---------------- 名字管理 ----------------

type Flush = (fn: () => void) => void;
let hooks: { flush: Flush } = { flush: (fn) => fn() };

/** AppShell 注入 React 的 flushSync；单测不注入，直接同步执行 */
export function configureHero(h: Partial<{ flush: Flush }>) {
  hooks = { ...hooks, ...h };
}

let sourceEl: HTMLElement | null = null;
let sourceKey: string | null = null;

/** 展开入口：记下被点的卡片和它属于哪本书 */
export function markHeroSource(el: HTMLElement | null, key: string) {
  sourceEl = el;
  sourceKey = key;
}

const named = new Set<HTMLElement>();
const widened = new Map<HTMLElement, { w: string; mw: string; display: string }>();

function nameOne(el: HTMLElement | null, name: string, hugText = false) {
  if (!el) return;
  el.style.setProperty("view-transition-name", name);
  named.add(el);
  if (name === HERO_SURFACE) {
    // 圆角从“卡片自己的圆角”过渡到 0（收回时反过来）
    document.documentElement.style.setProperty("--hero-radius", radiusOf(el));
  }
  if (hugText) {
    widened.set(el, { w: el.style.width, mw: el.style.maxWidth, display: el.style.display });
    // 标题过渡组只包住文字，否则两边宽度差太大会把字横向压扁
    // （inline 元素不认 width，临时改成 inline-block）
    el.style.display = "inline-block";
    el.style.width = "fit-content";
    el.style.maxWidth = "100%";
  }
}

function radiusOf(el: HTMLElement): string {
  const v = getComputedStyle(el).borderTopLeftRadius;
  return v && v !== "0px" ? v : "0px";
}

/** 清掉所有临时名字（先清旧画面、再更新 DOM、最后给新画面加，顺序不能反） */
export function clearHeroNames() {
  for (const el of named) el.style.removeProperty("view-transition-name");
  named.clear();
  for (const [el, prev] of widened) {
    el.style.width = prev.w;
    el.style.maxWidth = prev.mw;
    el.style.display = prev.display;
  }
  widened.clear();
}

function titleOf(root: HTMLElement | null): HTMLElement | null {
  if (!root) return null;
  return root.querySelector<HTMLElement>('[data-vt-part="title"]');
}

function chatSurface(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-vt-chat="surface"]');
}

function chatTitle(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-vt-chat="title"]');
}

function isOnScreen(el: HTMLElement | null): boolean {
  if (!el || !el.isConnected) return false;
  const r = el.getBoundingClientRect();
  return pickHeroTarget([{ el, rect: toRect(r) }], viewport()) !== null;
}

function toRect(r: DOMRect): HeroRect {
  return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height };
}

function viewport() {
  return { width: window.innerWidth, height: window.innerHeight };
}

/** 收回时在新画面（书架）里按顺序找这本书：继续阅读卡片 → 列表行 → 侧栏按钮 */
function findShelfTarget(key: string): HTMLElement | null {
  const nodes = Array.from(document.querySelectorAll<HTMLElement>(`[data-vt-group="${cssEscape(key)}"]`));
  const candidates = nodes.map((el) => ({ el, rect: toRect(el.getBoundingClientRect()) }));
  return pickHeroTarget(candidates, viewport())?.el ?? null;
}

/** 等一帧事件循环，让 React 的普通 effect 先执行完 */
function nextTick(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function cssEscape(v: string): string {
  if (typeof CSS !== "undefined" && typeof CSS.escape === "function") return CSS.escape(v);
  return v.replace(/["\\]/g, "\\$&");
}

// ---------------- 过渡控制（3.3） ----------------

interface ViewTransitionLike {
  ready: Promise<void>;
  finished: Promise<void>;
  skipTransition?: () => void;
}

type DocWithVT = Document & {
  startViewTransition?: (cb: () => void | Promise<void>) => ViewTransitionLike;
};

export interface HeroRouteState {
  simpleRoute: SimpleRoute;
  settingsOpen: boolean;
  uiMode: "simple" | "classic";
  motionHero: boolean;
}


let current: ViewTransitionLike | null = null;

/**
 * 递增 token：每次路由生成一个，回调执行时已不是最新就直接放弃。
 * 单独抽出来是为了能在单测里复现“旧回调晚于新路由执行”的情况。
 */
export function createRouteGate() {
  let n = 0;
  return {
    next: () => ++n,
    isCurrent: (t: number) => t === n,
    peek: () => n,
  };
}

const gate = createRouteGate();

function reducedMotionNow(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function keyboardOpenNow(): boolean {
  if (typeof window === "undefined" || !window.visualViewport) return false;
  return window.visualViewport.height < window.innerHeight * 0.8;
}

/**
 * 走一次路由；能用共享元素过渡就用，否则就是原来的 apply()。
 * 返回 promise 只是为了方便测试，调用方不用等。
 */
export async function routeWithHero(
  get: () => HeroRouteState,
  next: SimpleRoute,
  apply: () => void,
): Promise<void> {
  const state = get();
  const doc = document as DocWithVT;
  const supported = typeof doc.startViewTransition === "function";
  const from = screenKeyOf({ simpleRoute: state.simpleRoute, settingsOpen: state.settingsOpen });
  const to = screenKeyOf({ simpleRoute: next, settingsOpen: state.settingsOpen });

  const forward = from === "home" && to === "chat";
  const back = from === "chat" && to === "home";
  const bookKey = forward ? sourceKey : currentChatKey();
  const source: HeroSourceState = forward
    ? isOnScreen(sourceEl)
      ? "found"
      : sourceEl && sourceEl.isConnected
        ? "offscreen"
        : "missing"
    : bookKey
      ? "found"
      : "missing";

  const decision = heroDecision({
    from,
    to,
    supported,
    enabled: state.motionHero && !autoDisabled,
    reducedMotion: reducedMotionNow(),
    sessionBusy: isChatBusy(),
    keyboardOpen: keyboardOpenNow(),
    documentHidden: typeof document !== "undefined" && document.hidden,
    source,
    uiMode: state.uiMode,
  });

  if (decision.use === "fallback") {
    if (forward || back) logFallbackOnce(decision.reason ?? "unknown", { from, to });
    // 上一次过渡还在跑：先跳过动画 + 让它的回调失效，否则它会把路由改回对话页
    if (current) {
      try {
        current.skipTransition?.();
      } catch {
        /* 忽略 */
      }
      gate.next();
      current = null;
    }
    // 上一次过渡可能被跳过、也可能被更晚的调用顶掉，这里顺手收尾，避免残留名字
    clearHeroNames();
    delete document.documentElement.dataset.vt;
    apply();
    return;
  }

  // 连续操作：上一次过渡先跳过动画（它的回调仍会执行，用 token 挡掉）
  if (current?.skipTransition) {
    try {
      current.skipTransition();
    } catch {
      /* 已经结束的过渡会抛，忽略 */
    }
  }
  const token = gate.next();

  const mode = decision.use;
  if (mode === "hero-forward" && bookKey) expectChat(bookKey);

  // 1) 给旧画面加名字（先把上一次可能残留的名字清掉，否则同名会撞，浏览器直接放弃动画）
  clearHeroNames();
  if (mode === "hero-forward") {
    nameOne(sourceEl, HERO_SURFACE);
    nameOne(titleOf(sourceEl), HERO_TITLE, true);
  } else {
    nameOne(chatSurface(), HERO_SURFACE);
    nameOne(chatTitle(), HERO_TITLE, true);
  }

  document.documentElement.dataset.vt = mode;

  const startedAt = performance.now();
  // 等消息加载的时间要扣掉，不能算进“过渡慢”（R1）
  let waitedMs = 0;
  const t = doc.startViewTransition!(async () => {
    if (!gate.isCurrent(token)) return;
    // 2) 先清旧画面的名字，再更新 DOM，否则同一名字会出现在两个元素上
    clearHeroNames();
    setNextRouteInstant();
    hooks.flush(apply);
    if (mode === "hero-forward") {
      // 让 useChat 的“开始加载消息”先跑起来，否则可能截到一个“还没开始加载”的空页面
      const w0 = performance.now();
      await nextTick();
      await waitChatReady(bookKey, 150);
      waitedMs = performance.now() - w0;
    }
    if (!gate.isCurrent(token)) return;
    // 3) 给新画面加名字（找不到就不加，浏览器让它整体淡入淡出）
    if (mode === "hero-forward") {
      nameOne(chatSurface(), HERO_SURFACE);
      nameOne(chatTitle(), HERO_TITLE, true);
    } else {
      const target = bookKey ? findShelfTarget(bookKey) : null;
      if (target) {
        nameOne(target, HERO_SURFACE);
        nameOne(titleOf(target), HERO_TITLE, true);
      } else {
        logInfo(LOG, "收回时书架上找不到这本书，改为整体淡出", { bookKey });
        console.debug(LOG, "收回时书架上找不到这本书，改为整体淡出", { bookKey });
      }
    }
  });
  current = t;

  t.ready.then(
    () => noteHeroDuration(heroElapsed(startedAt, performance.now(), waitedMs), { autoDisable: isAndroid }),
    (e: unknown) => {
      logWarn(LOG, "过渡失败", {
        from,
        to,
        mode,
        error: e instanceof Error ? `${e.name}: ${e.message}` : String(e),
      });
      console.debug(LOG, "过渡失败", e);
    },
  );
  void t.finished
    .catch(() => undefined)
    .finally(() => {
      if (!gate.isCurrent(token)) return;
      clearHeroNames();
      delete document.documentElement.dataset.vt;
      current = null;
    });
}

/** 仅测试用/诊断用：当前 token */
export function __heroSeq() {
  return gate.peek();
}
