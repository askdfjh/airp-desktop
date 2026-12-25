/**
 * 叙事节奏（0.3.6 N1）：卷长预算、阶段、目标紧张度。
 *
 * 全部是纯函数：同一状态、同一进度必须算出一模一样的结果，方便测试。
 * 不做随机数；随机只出现在 N3 的世界事件里（由调用方传入 rng）。
 */

export type Phase = "familiar" | "rise" | "climax" | "resolve";

export const PHASE_ORDER: Phase[] = ["familiar", "rise", "climax", "resolve"];

export const PHASE_LABEL: Record<Phase, string> = {
  familiar: "熟悉",
  rise: "上行",
  climax: "高潮",
  resolve: "收束",
};

/** 每卷预期长度上限（规划用；不是硬节点） */
export const VOLUME_BUDGET_CAP = 300_000;

/** 一轮的调试记录（导出诊断用） */
export interface PacingRoundRecord {
  turn: number;
  phase: Phase;
  target: number;
  /** 本轮规划时看到的实际紧张度（上一轮报告值；分析回来后改成这一段的报告值） */
  actual: number;
  /** 这一段场景分析报告的紧张度（还没回来时没有） */
  tension?: number;
  card?: string;
  reason: string;
  /** N3 世界事件：本轮的平淡计数 / 概率门槛 / 掷出的随机数（调试导出与回执用） */
  flat?: number;
  prob?: number;
  roll?: number;
  /** 本轮注入的事件原文（含「仍在发酵」那句） */
  event?: string;
  /** 事件来源：agenda / stage / book / ferment */
  eventSource?: string;
  /** 没出事件的原因 */
  eventBlocked?: string;
  /** N4d/R50：模型对 onArc 的初判（解析缺失时没有） */
  onArcModel?: boolean;
  /** N4d/R50：模型初判 + 地点/输入/对手三项证据后的最终判定 */
  onArc?: boolean;
  /** N4d/R50：三项本地证据的命中情况 */
  arcHits?: { location: boolean; input: boolean; antagonist: boolean };
}

export interface PacingState {
  /** 第几卷（续集从 1 开始累加） */
  volume: number;
  phase: Phase;
  /** 本卷预算 V */
  budget: number;
  /** 连续平淡轮数 */
  flatRounds: number;
  lastEventTurn: number;
  /** 最近 4 轮实际紧张度 */
  tensions: number[];
  /** 开局叠加设定（重生 / 穿越 / 系统），续集继承 */
  hooks: string[];
  /** 熟悉阶段用过的规则书条目 */
  usedWorldEntryIds: string[];
  /** 进入当前阶段时的轮数 */
  phaseStartTurn: number;
  /** 连续偏离主线的轮数（1.7，N4 起生效） */
  offArcRounds: number;
  /** N4d/R51：连续判定在主线的轮数（要连续 2 轮才清零偏离计数） */
  onArcStreak: number;
  /** 上一轮场景分析报告的是否还在主线上（没卷纲 / 没问时 undefined） */
  lastOnArc?: boolean;
  /** 本卷卷纲重排次数（N4） */
  replans: number;
  /** 本卷已经用掉的上行节拍数（N4c，用到 2 条才能进高潮） */
  riseBeatsUsed: number;
  /** 本卷被玩家拒绝过的整理提示（N4） */
  hintsDeclined: string[];
  // —— 下面几个是实现 1.5 的两条节拍卡、以及调试导出需要的小字段（不在原接口里，N1 新增） ——
  /** 地点和出场人物连续没变的轮数 */
  stuckRounds: number;
  /** 最近 4 轮的地点 */
  recentLocations: string[];
  /** 最近 4 轮各新增了几个人名 */
  recentNewCast: number[];
  /** 已经见过的人名（判断「新增」用） */
  seenNames: string[];
  /** 各类节拍卡上次出现的轮数（同一种卡 3 轮内不重复，R9） */
  lastCardTurns: Record<string, number>;
  /** 最近的每轮记录，最多 40 条 */
  rounds: PacingRoundRecord[];
  // —— N3 世界事件（lib/worldPulse）——
  /** 规则书条目的牌序（洗牌后的 id 列表，抽完重洗） */
  deck: string[];
  /** 已经用过的局势模板 id（12 句抽完重洗） */
  stageUsed: string[];
  /** 这一段事件「仍在发酵」到第几轮（含）；0 表示没有 */
  activeUntilTurn: number;
  /** 上一段事件的原文（下一轮写成「仍在发酵」） */
  activeLine: string;
  /** 上一次事件的来源：agenda / stage / book */
  lastSource: string;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const round1 = (v: number) => Math.round(v * 10) / 10;

/**
 * 卷长预算：`min(300k, 模型窗口 × 0.75)`。
 * 注意这里不吃 `MAX_CONTEXT_WINDOW` 的 300K 封顶：1M 窗口的模型应该能写到 225k；
 * 封顶只继续用于压缩请求本身的安全检查（见 lib/contextBudget）。
 */
export function volumeBudget(windowTokens: number): number {
  const win = Number.isFinite(windowTokens) && windowTokens > 0 ? windowTokens : 32_000;
  return Math.round(Math.min(VOLUME_BUDGET_CAP, win * 0.75));
}

/**
 * 本卷进度 p = 本卷正文 token / 预算 V。
 * 只吃正文：规则书、档案、摘要这些注入内容随卷数变多，算进来会让新卷开局就虚高（R3）。
 */
export function volumeProgress(historyTokens: number, budget: number): number {
  const used = Number.isFinite(historyTokens) && historyTokens > 0 ? historyTokens : 0;
  return budget > 0 ? used / budget : 0;
}

export function defaultPacing(volume = 1, hooks: string[] = []): PacingState {
  return {
    volume,
    phase: "familiar",
    budget: 0,
    flatRounds: 0,
    lastEventTurn: 0,
    tensions: [],
    hooks: [...hooks],
    usedWorldEntryIds: [],
    phaseStartTurn: 1,
    offArcRounds: 0,
    onArcStreak: 0,
    lastOnArc: undefined,
    replans: 0,
    riseBeatsUsed: 0,
    hintsDeclined: [],
    stuckRounds: 0,
    recentLocations: [],
    recentNewCast: [],
    seenNames: [],
    lastCardTurns: {},
    rounds: [],
    deck: [],
    stageUsed: [],
    activeUntilTurn: 0,
    activeLine: "",
    lastSource: "",
  };
}

/** 读库 / 备份导入的容错：缺字段、坏类型一律回落默认值（旧会话没有这一列） */
export function normalizePacing(raw: unknown, fallback?: { volume?: number; hooks?: string[] }): PacingState {
  const base = defaultPacing(fallback?.volume ?? 1, fallback?.hooks ?? []);
  if (!raw || typeof raw !== "object") return base;
  const d = raw as Record<string, unknown>;
  const num = (v: unknown, dv: number) => (typeof v === "number" && Number.isFinite(v) ? v : dv);
  const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
  const strs = (v: unknown): string[] => arr(v).filter((x): x is string => typeof x === "string");
  const nums = (v: unknown): number[] => arr(v).filter((x): x is number => typeof x === "number" && Number.isFinite(x));
  const phase = PHASE_ORDER.includes(d.phase as Phase) ? (d.phase as Phase) : base.phase;
  const rounds: PacingRoundRecord[] = arr(d.rounds)
    .filter((r): r is Record<string, unknown> => !!r && typeof r === "object")
    .map((r) => ({
      turn: num(r.turn, 0),
      phase: PHASE_ORDER.includes(r.phase as Phase) ? (r.phase as Phase) : base.phase,
      target: num(r.target, 0),
      actual: num(r.actual, 0),
      tension: typeof r.tension === "number" ? r.tension : undefined,
      card: typeof r.card === "string" && r.card ? r.card : undefined,
      reason: typeof r.reason === "string" ? r.reason : "",
      flat: typeof r.flat === "number" && Number.isFinite(r.flat) ? r.flat : undefined,
      prob: typeof r.prob === "number" && Number.isFinite(r.prob) ? r.prob : undefined,
      roll: typeof r.roll === "number" && Number.isFinite(r.roll) ? r.roll : undefined,
      event: typeof r.event === "string" && r.event ? r.event : undefined,
      eventSource: typeof r.eventSource === "string" && r.eventSource ? r.eventSource : undefined,
      eventBlocked: typeof r.eventBlocked === "string" && r.eventBlocked ? r.eventBlocked : undefined,
      onArcModel: typeof r.onArcModel === "boolean" ? r.onArcModel : undefined,
      onArc: typeof r.onArc === "boolean" ? r.onArc : undefined,
      arcHits:
        r.arcHits && typeof r.arcHits === "object"
          ? {
              location: (r.arcHits as Record<string, unknown>).location === true,
              input: (r.arcHits as Record<string, unknown>).input === true,
              antagonist: (r.arcHits as Record<string, unknown>).antagonist === true,
            }
          : undefined,
    }))
    .slice(-40);
  return {
    volume: Math.max(1, Math.round(num(d.volume, fallback?.volume ?? 1))),
    phase,
    budget: Math.max(0, num(d.budget, 0)),
    flatRounds: Math.max(0, Math.round(num(d.flatRounds, 0))),
    lastEventTurn: Math.max(0, Math.round(num(d.lastEventTurn, 0))),
    tensions: nums(d.tensions).slice(-4),
    hooks: d.hooks !== undefined ? strs(d.hooks) : base.hooks,
    usedWorldEntryIds: strs(d.usedWorldEntryIds),
    phaseStartTurn: Math.max(1, Math.round(num(d.phaseStartTurn, 1))),
    offArcRounds: Math.max(0, Math.round(num(d.offArcRounds, 0))),
    onArcStreak: Math.max(0, Math.round(num(d.onArcStreak, 0))),
    lastOnArc: typeof d.lastOnArc === "boolean" ? d.lastOnArc : undefined,
    replans: Math.max(0, Math.round(num(d.replans, 0))),
    riseBeatsUsed: Math.max(0, Math.round(num(d.riseBeatsUsed, 0))),
    hintsDeclined: strs(d.hintsDeclined),
    stuckRounds: Math.max(0, Math.round(num(d.stuckRounds, 0))),
    recentLocations: strs(d.recentLocations).slice(-4),
    recentNewCast: nums(d.recentNewCast).slice(-4),
    seenNames: strs(d.seenNames).slice(-60),
    lastCardTurns: Object.fromEntries(
      Object.entries(
        d.lastCardTurns && typeof d.lastCardTurns === "object" ? (d.lastCardTurns as Record<string, unknown>) : {},
      )
        .map(([k, v]) => [k, num(v, 0)] as const)
        .filter(([, v]) => v > 0),
    ),
    rounds,
    deck: strs(d.deck).slice(-400),
    stageUsed: strs(d.stageUsed),
    activeUntilTurn: Math.max(0, Math.round(num(d.activeUntilTurn, 0))),
    activeLine: typeof d.activeLine === "string" ? d.activeLine : "",
    lastSource: typeof d.lastSource === "string" ? d.lastSource : "",
  };
}

/** 每卷基线抬高：第 2 卷 +0.5，第 3 卷 +1，第 4 卷起 +1.5（封顶） */
export function tensionBaseline(volume: number): number {
  return Math.min(Math.max(volume - 1, 0), 3) * 0.5;
}

/**
 * 阶段只往前走，不回退。
 * 判定条件见计划 1.2：熟悉 → 上行 → 高潮 → 收束。
 * 情感套系（romance）熟悉阶段缩短（4～6 轮，或满 3 轮且已有主要角色进入接话/上心即可进入上行），
 * 避免低冲突情感局被锁死在熟悉阶段 15 轮导致卷纲与主线关系迟迟不启动。
 */
export function nextPhase(
  state: PacingState,
  ctx: {
    p: number;
    turn: number;
    arcResolved?: boolean;
    hasPlan?: boolean;
    onArc?: boolean;
    actual?: number;
    castPack?: "romance" | "life" | "power" | "thriller";
    engaged?: boolean;
  },
): Phase {
  const { p, turn } = ctx;
  if (state.phase === "familiar") {
    const isRomance = ctx.castPack === "romance";
    const minTurns = isRomance ? (state.volume <= 1 ? 4 : 3) : state.volume <= 1 ? 8 : 4;
    const needP = isRomance ? (state.volume <= 1 ? 0.06 : 0.04) : state.volume <= 1 ? 0.10 : 0.05;
    // 最终兜底：轮数够了就结束熟悉阶段，不能因为 p 走不满（300k 预算下十几轮只到 0.02）一直熟悉
    const maxTurns = isRomance ? (state.volume <= 1 ? 6 : 4) : state.volume <= 1 ? 15 : 8;
    // 玩家主动卷进冲突：门槛与熟悉阶段「太激烈」一致（≥5），4 分是模型对日常的常见打分，不算冲突；
    // 还要至少过 3 轮（后续卷 2 轮），第 2 轮就「提前」等于没有熟悉段。
    const rushMinTurns = state.volume <= 1 ? 3 : 2;
    const rushing =
      turn >= rushMinTurns &&
      state.tensions.length >= 2 &&
      state.tensions.slice(-2).every((t) => t >= 5);
    const romanceEngaged = isRomance && turn >= 3 && ctx.engaged === true;
    if ((turn >= minTurns && (p >= needP || turn >= maxTurns)) || rushing || romanceEngaged) return "rise";
    return "familiar";
  }
  if (state.phase === "rise") {
    // N4c：有卷纲时要走满 2 条上行节拍才进高潮；玩家主动撞上主线可提前，但至少在上行待满 8 轮
    // 且已有一定进展（p≥0.20 / 已触发 ≥1 条上行节拍 / 上行满 16 轮），防止高压题材（如丧尸末世）开局几轮秒进高潮；p ≥ 0.9 直接进
    if (p >= 0.90) return "climax";
    if (ctx.hasPlan) {
      if (p >= 0.70 && state.riseBeatsUsed >= 2) return "climax";
      const riseElapsed = Math.max(0, turn - state.phaseStartTurn);
      if (
        ctx.onArc &&
        (ctx.actual ?? 0) >= 6 &&
        riseElapsed >= 8 &&
        (p >= 0.20 || state.riseBeatsUsed >= 1 || riseElapsed >= 16)
      ) {
        return "climax";
      }
      return "rise";
    }
    if (p >= 0.70) return "climax";
    return "rise";
  }
  if (state.phase === "climax") {
    // 对手议程走完最后一步（N2）/ 场景分析报告 arcResolved / p ≥ 1.0 兜底
    if (ctx.arcResolved || p >= 1.0) return "resolve";
    return "climax";
  }
  return "resolve";
}

/**
 * 目标紧张度（0～10）：上行按进度 2→6（每 8 轮第 7、8 轮回落 1.5），
 * 高潮每轮 +0.5 到 9，收束每轮 −0.5 到 4；再叠每卷基线，p ≥ 1 后停在平稳段。
 */
export function targetTension(state: PacingState, ctx: { p: number; turn: number }): number {
  const { p, turn } = ctx;
  const elapsed = Math.max(0, turn - state.phaseStartTurn);
  let t: number;
  if (p >= 1.0) {
    t = state.phase === "rise" ? 6 : state.phase === "climax" ? 9 : state.phase === "resolve" ? 4 : 3;
  } else if (state.phase === "familiar") {
    // 2 → 3：模型对「日常 / 小麻烦」通常给 2～3，目标贴着这个区间，才不会一直判「太激烈」
    t = 2 + Math.min(1, elapsed / 8);
  } else if (state.phase === "rise") {
    const enter = state.volume <= 1 ? 0.10 : 0.05;
    const byProgress = clamp((p - enter) / Math.max(0.01, 0.70 - enter), 0, 1);
    // R9：光看 p 会让目标长期贴在 2（300k 预算下 p 涨得极慢），轮数也要能把目标推上去
    const byTurns = clamp(elapsed / 60, 0, 1);
    const ratio = Math.max(byProgress, byTurns);
    t = 2 + 4 * ratio;
    // R8：回落按「进入上行后的轮数」算，且不低于上行起点 2
    const slot = (elapsed % 8) + 1;
    if (slot === 7 || slot === 8) t = Math.max(2, t - 1.5);
  } else if (state.phase === "climax") {
    t = Math.min(9, 7 + 0.5 * elapsed);
  } else {
    t = Math.max(4, 9 - 0.5 * elapsed);
  }
  return round1(clamp(t + tensionBaseline(state.volume), 0, 10));
}

/** 实际紧张度：最近 2 轮平均（减少快速模型打分的抖动） */
export function actualTension(tensions: number[], fallback: number): number {
  const recent = tensions.slice(-2);
  if (recent.length === 0) return round1(fallback);
  return round1(recent.reduce((a, b) => a + b, 0) / recent.length);
}
