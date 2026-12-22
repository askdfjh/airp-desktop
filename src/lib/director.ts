/**
 * 叙事导演（N1）：每轮给模型一张「节拍卡」，并推进节奏状态。
 *
 * 原则（计划 0）：节奏只由程序决定。程序每轮最多给一句话，具体、只针对这一轮；
 * 没有需要说的就不给。模型只负责写，并在场景分析里如实报告紧张度与出场人物。
 */

import {
  actualTension,
  nextPhase,
  normalizePacing,
  PHASE_LABEL,
  targetTension,
  type PacingState,
  type Phase,
} from "@/lib/pacing";
import { castVerdict } from "@/lib/castWatch";
import type { VolumePlan } from "@/types";

const MAX_ROUNDS = 40;

/** 没有需要说话时的默认理由 */
export type DirectorReason = "太激烈" | "人物过多" | "原地打转" | "太平淡" | "熟悉阶段" | "顺从" | "卷纲" | "合适";

export interface DirectorWorldEntry {
  id: string;
  title: string;
  content?: string;
}

export interface DirectorCastCandidate {
  name: string;
  identity?: string;
  want?: string;
}

export interface DirectorStageSummary {
  label: string;
  currency: string;
  tightestPressure?: string;
}

export interface BeginTurnInput {
  /** 本卷已用 token / V */
  p: number;
  /** 本轮是第几轮（玩家消息数，从 1 开始） */
  turn: number;
  /** 本卷预算（模型窗口算出） */
  budget: number;
  /** 上一条回复被判复读：原地打转的附加条件 */
  antiRepeat?: boolean;
  /** 规则书条目（熟悉阶段铺世界用） */
  worldEntries?: DirectorWorldEntry[];
  /** 上一段场景分析的人数（判断同屏过多） */
  lastCastCount?: number;
  /** 当前在场的有名字角色 */
  castNames?: string[];
  /** 已建立但尚未出场的主要角色（合成角色卡 / 人物表预置） */
  castCandidates?: DirectorCastCandidate[];
  /** 当前舞台局势摘要 */
  stageSummary?: DirectorStageSummary;
  /** N2 第 3 节：这一轮被判定「一直顺着」的那个人（由调用方按概率挑好） */
  compliance?: { name: string; card: string };
  /** N4c：本卷卷纲（没有就按原来的节拍走） */
  plan?: VolumePlan;
}

export interface BeginTurnResult {
  state: PacingState;
  /** 本轮节拍卡；没有就是 undefined */
  card?: string;
  reason: DirectorReason;
  phase: Phase;
  target: number;
  actual: number;
  /** 这一段是否「太激烈」（不管节拍卡有没有因为冷却没出）——世界事件据此当轮不出 */
  hot: boolean;
}

/** 节拍卡种类：同一种卡出过之后 3 轮内不再出（R9）；卷纲卡用带卷/段的 key */
type CardKind = string;

const CARD_COOLDOWN = 3;

/** 这张卡现在能不能出（冷却中就不出，让位给下一优先级） */
function cardAllowed(state: PacingState, kind: CardKind, turn: number): boolean {
  const last = state.lastCardTurns[kind] ?? 0;
  return !last || turn - last > CARD_COOLDOWN;
}

function markCard(state: PacingState, kind: CardKind, turn: number): void {
  state.lastCardTurns = { ...state.lastCardTurns, [kind]: turn };
}

/** 重生 / 穿越（hook id = rebirth / transmigration）：前世记忆或原身既有关系不强行按纯陌生人处理 */
function strangerLine(state: PacingState): string {
  if (state.hooks.includes("rebirth")) {
    return "主角认得的人，对方未必认得主角。";
  }
  if (state.hooks.includes("transmigration")) {
    return "原身认识的人（亲友、同门、熟人等）会认得主角这具身体，主角需凭观察试探应对；其余无渊源的新人物按初次见面写。";
  }
  return "出现的人如果主角不认识，就按初次见面写，不要表现得早就认识主角。";
}

/**
 * R31：这一段算不算「太平淡」。
 * 紧张度最低就是 1，上行前段目标只有 2.x 时 `target − 2` 永远够不着，
 * 改成「差一档」或「实际就是 1」（实打实的什么都没发生）。
 * 但实际紧张度已经 ≥ 6（明确高危/生死冲突）时绝不再判「太平淡」，防止高潮期 7～8 分反被继续加压。
 */
export function isFlat(actual: number, target: number): boolean {
  if (actual >= 6) return false;
  return actual <= target - 1 || actual <= 1;
}

/**
 * 开一轮：先把阶段/目标算出来，再决定这一轮给不给节拍卡。
 *
 * 优先级（一轮最多一张）：太激烈 → 人物过多 → 原地打转 → 太平淡 → 熟悉阶段铺世界。
 * 「人物过多」「太激烈」排在前面，是计划 1.5 与 N2 第 3 节的约定。
 */
export function beginTurn(prev: PacingState, input: BeginTurnInput): BeginTurnResult {
  const state = normalizePacing(prev, { volume: prev?.volume ?? 1, hooks: prev?.hooks ?? [] });
  const turn = Math.max(1, Math.round(input.turn));
  const p = Number.isFinite(input.p) ? input.p : 0;
  state.budget = Math.max(0, Math.round(input.budget));

  // 1. 阶段只往前（N4c：有卷纲时上行→高潮还要看节拍用量 / 玩家是否撞上主线）
  // 只有真的确认过在主线上（lastOnArc === true）才算撞主线，避免未分析前的 undefined 被误判为 true
  const prevActual = actualTension(state.tensions, 3);
  const phase = nextPhase(state, {
    p,
    turn,
    hasPlan: !!input.plan,
    onArc: state.lastOnArc === true,
    actual: prevActual,
  });
  if (phase !== state.phase) {
    state.phase = phase;
    state.phaseStartTurn = turn;
  }

  // 2. 目标 vs 实际
  const target = targetTension(state, { p, turn });
  const actual = actualTension(state.tensions, target);
  const cast = castVerdict(state.recentNewCast, input.lastCastCount ?? 0);
  const stuck = state.stuckRounds >= 4 && !!input.antiRepeat;

  let card: string | undefined;
  let reason: DirectorReason = "合适";

  // N4c/C2：卷纲节拍卡。偏离主线 6 轮后暂停，不再推卷纲节拍。
  const planCard = (): string | undefined => {
    const plan = input.plan;
    // 玩家已经偏出去（上一段 onArc=false 或偏离计数>0）就先不推卷纲卡，让正文跟玩家走；
    // 连续 6 轮后彻底暂停节拍，12 轮重排卷纲（C3）。
    if (!plan || state.offArcRounds > 0 || state.lastOnArc === false) return undefined;
    const elapsed = Math.max(0, turn - state.phaseStartTurn);
    if (state.phase === "familiar") {
      if (turn % 2 !== 0 || !plan.beats.familiar) return undefined;
      const key = `plan-familiar-${state.volume}`;
      if (state.lastCardTurns[key]) return undefined;
      markCard(state, key, turn);
      return `${plan.beats.familiar}${plan.newPlace ? ` 这一段让主角接触到：${plan.newPlace}。` : ""}`;
    }
    if (state.phase === "rise") {
      if (elapsed % 8 !== 0) return undefined;
      const beat = plan.beats.rise[state.riseBeatsUsed];
      if (!beat) return undefined;
      state.riseBeatsUsed += 1;
      // R48：上行节的拍子是可选口气，玩家在做别的事时只露苗头，不把主角拉回主线。
      return `${beat}（如果主角眼下在做别的事，这一段可以只露个苗头，不必展开）`;
    }
    if (state.phase === "climax" || state.phase === "resolve") {
      const beat = state.phase === "climax" ? plan.beats.climax : plan.beats.resolve;
      if (elapsed !== 0 || !beat) return undefined;
      const key = `plan-${state.phase}-${state.phaseStartTurn}`;
      if (state.lastCardTurns[key]) return undefined;
      markCard(state, key, turn);
      return beat;
    }
    return undefined;
  };

  // 熟悉阶段的「太激烈」只在明确冲突（≥5）时出：日常探索被模型打到 2～4 是常态，
  // 按「目标 +2」压会把熟悉阶段锁死，还挡住「连续两轮 ≥4 提前进上行」的出口。
  // 上行（R9）：模型给有冲突的段落打 4～5 是正常的，只有 ≥ max(目标 + 2, 6) 才算「太激烈」。
  // 连续高压兜底：无论处于哪个阶段（含高潮与末世高危题材），只要连续 3 轮紧张度 ≥ 7，
  // 都强制触发喘息收口，防止剧情一直高强度连打、完全没有落定与休整空间。
  const sustainedHigh =
    state.tensions.length >= 3 && state.tensions.slice(-3).every((t) => t >= 7);
  const hot =
    sustainedHigh ||
    (state.phase === "familiar"
      ? actual >= 5
      : state.phase === "rise"
        ? actual >= Math.max(target + 2, 6)
        : actual >= target + 2);

  if (hot && cardAllowed(state, "hot", turn)) {
    reason = "太激烈";
    card = sustainedHigh
      ? "前面已经连续多段高压冲突，这一段务必把眼前的危机先收个尾，让人物真正喘口气（休整、包扎、分物资或平缓交谈），结尾不要再突然空降新怪物、突发伏击或强制悬崖。"
      : "这一段把眼前的事收个尾，给人物喘口气，结尾不要再突然塞入新的突发危机。";
    markCard(state, "hot", turn);
    state.flatRounds = 0;
  } else if (cast.overload && cardAllowed(state, "cast", turn)) {
    reason = "人物过多";
    const castHint =
      input.castNames && input.castNames.length > 0
        ? `，把戏份留在${input.castNames.slice(0, 3).join("、")}身上。`
        : "。";
    card = `这一段先不要再引入新人物${castHint}`;
    markCard(state, "cast", turn);
  } else if (stuck && cardAllowed(state, "stuck", turn)) {
    reason = "原地打转";
    const pushers = [
      input.stageSummary?.tightestPressure ? `「${input.stageSummary.tightestPressure}」` : "",
      input.castNames?.[0] ? `${input.castNames[0]}的动向` : "",
    ].filter(Boolean);
    card =
      pushers.length > 0
        ? `让时间往后跳一点，或者换个地方，让${pushers.join("或")}逼出新变化。`
        : "让时间往后跳一点，或者换个地方。";
    markCard(state, "stuck", turn);
  } else if (input.compliance && input.compliance.card) {
    // N2 第 3 节：有人最近 5 次里 4 次都顺着主角 → 点他一次「按自己的打算行事」。
    // 和 1.5 的节拍卡冲突时让位给「太激烈 / 人物过多 / 原地打转」。
    reason = "顺从";
    card = input.compliance.card;
    state.flatRounds = 0;
  } else if (
    (() => {
      const planned = planCard();
      if (!planned) return false;
      card = planned;
      reason = "卷纲";
      state.flatRounds = 0;
      return true;
    })()
  ) {
    // 卷纲卡已写在上面
  } else if (isFlat(actual, target)) {
    // 这一档本来就不出节拍卡，只累计平淡轮数（N3 起按概率出世界事件）。
    reason = "太平淡";
    state.flatRounds += 1;
  } else {
    state.flatRounds = 0;
  }

  // 3. 熟悉阶段（R10）：「按陌生人写」只在前 3 轮、或上一轮真的出现了新人才说；
  //    规则书条目照旧每 2 轮铺一条。两样都没有且还有未出场主要角色时，可自然带出一人。
  if (!card && state.phase === "familiar") {
    const freshCast = (state.recentNewCast[state.recentNewCast.length - 1] ?? 0) > 0;
    const parts: string[] = [];
    if (turn <= 3 || freshCast) parts.push(strangerLine(state));
    if (turn % 2 === 0 && input.worldEntries && input.worldEntries.length > 0) {
      const unused = input.worldEntries.find((e) => !state.usedWorldEntryIds.includes(e.id));
      if (unused) {
        const snippet = (unused.content ?? "").replace(/\s+/g, " ").trim().slice(0, 45);
        parts.push(
          snippet
            ? `这一段让主角接触到：${unused.title}（${snippet}）。`
            : `这一段让主角接触到：${unused.title}。`,
        );
        state.usedWorldEntryIds = [...state.usedWorldEntryIds, unused.id].slice(-200);
      }
    }
    if (parts.length === 0 && turn >= 2 && input.castCandidates && input.castCandidates.length > 0 && cardAllowed(state, "cast-intro", turn)) {
      const seen = new Set(state.seenNames);
      const cand = input.castCandidates.find((c) => c.name && !seen.has(c.name));
      if (cand) {
        const desc = [cand.identity, cand.want ? `盘算：${cand.want}` : ""].filter(Boolean).join("，");
        parts.push(
          `这一段可以自然带出「${cand.name}」${desc ? `（${desc}）` : ""}，${strangerLine(state)}`,
        );
        markCard(state, "cast-intro", turn);
      }
    }
    if (parts.length > 0) {
      reason = "熟悉阶段";
      card = parts.join("");
    }
  }

  // 4. 记录本轮（实际紧张度等场景分析回来再补）
  state.rounds = [
    ...state.rounds,
    { turn, phase: state.phase, target, actual, card, reason },
  ].slice(-MAX_ROUNDS);

  return { state, card, reason, phase: state.phase, target, actual, hot };
}

export interface FinishTurnInput {
  /** 这一段场景分析报告的紧张度（0～10），缺失时按上一轮值 */
  tension?: number;
  /** 这一段是不是把本卷主线解决了 */
  arcResolved?: boolean;
  /** 当前地点（判断原地打转） */
  location?: string;
  /** 这一段出场的人名（已清洗） */
  castNames?: string[];
  /** N4c/C3：这一段和本卷主线有没有关系（没有卷纲时不传） */
  onArc?: boolean;
  /** N4d/R50：模型对 onArc 的初判，仅写进调试记录 */
  onArcModel?: boolean;
  /** N4d/R50：地点 / 玩家输入 / 对手本人三项命中情况，仅写进调试记录 */
  arcHits?: { location: boolean; input: boolean; antagonist: boolean };
}

/**
 * 收一轮：把这一段的报告写进状态（最近紧张度、地点、新增人物、阶段推进）。
 * 只在这里改状态，写库由调用方在后台做。
 */
export function finishTurn(prev: PacingState | undefined, input: FinishTurnInput): PacingState {
  const state = normalizePacing(prev, { volume: prev?.volume ?? 1, hooks: prev?.hooks ?? [] });
  const last = state.rounds[state.rounds.length - 1];

  if (typeof input.tension === "number" && Number.isFinite(input.tension)) {
    const t = Math.min(10, Math.max(0, Math.round(input.tension)));
    state.tensions = [...state.tensions, t].slice(-4);
    if (last) {
      last.tension = t;
      last.actual = t;
    }
  }

  const loc = (input.location ?? "").trim();
  if (loc) {
    const prevLoc = state.recentLocations[state.recentLocations.length - 1];
    state.stuckRounds = prevLoc && prevLoc === loc ? state.stuckRounds + 1 : 0;
    state.recentLocations = [...state.recentLocations, loc].slice(-4);
  }

  const names = (input.castNames ?? []).filter(Boolean);
  if (names.length > 0) {
    const seen = new Set(state.seenNames);
    const fresh = names.filter((n) => !seen.has(n)).length;
    state.recentNewCast = [...state.recentNewCast, fresh].slice(-4);
    const merged = [...state.seenNames];
    for (const n of names) if (!merged.includes(n)) merged.push(n);
    state.seenNames = merged.slice(-60);
  }

  if (last && (typeof input.onArcModel === "boolean" || input.arcHits)) {
    if (typeof input.onArcModel === "boolean") last.onArcModel = input.onArcModel;
    if (input.arcHits) last.arcHits = { ...input.arcHits };
  }

  if (typeof input.onArc === "boolean") {
    state.lastOnArc = input.onArc;
    if (last) last.onArc = input.onArc;
    if (input.onArc) {
      // R51：连续 2 轮 true 才清零；只夹了 1 轮 true 时计数原地不动
      state.onArcStreak += 1;
      if (state.onArcStreak >= 2) {
        state.offArcRounds = 0;
        state.onArcStreak = 0;
      }
    } else {
      state.offArcRounds += 1;
      state.onArcStreak = 0;
    }
  }

  if (state.phase === "climax" && input.arcResolved) {
    const curTurn = state.rounds[state.rounds.length - 1]?.turn ?? state.phaseStartTurn;
    // 防轻量模型刚进高潮就误判收束：至少在高潮阶段写满 3 轮（无 rounds 记录时保留兜底）
    if (state.rounds.length === 0 || curTurn - state.phaseStartTurn >= 3) {
      state.phase = "resolve";
      state.phaseStartTurn = curTurn;
    }
  }

  return state;
}

/** 调试导出 / 回执里用的一行文字 */
export function describeRound(state: PacingState, turn: number): string {
  const r = state.rounds.find((x) => x.turn === turn);
  if (!r) return `第 ${turn} 轮：没有记录`;
  return `第 ${turn} 轮 · ${PHASE_LABEL[r.phase]} · 目标 ${r.target} / 实际 ${r.actual} · ${
    r.card ? `节拍卡「${r.card}」` : "无节拍卡"
  }（${r.reason}）`;
}
