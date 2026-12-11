// 关系记账（N2 第 2 节）：模型只提议，程序按规则决定收不收。
// 分数 score = Σ mods.delta（−100～+100，基线 0），对外只给档位和最近的理由，不给分数。

import { pickArray, pickKey } from "./jsonPick.ts";
import { TIERS, personScore, tierFromScore, tierOf } from "@/lib/people";
import type { PeopleState, Person, PersonTier } from "@/types";

export const POSITIVE_CAP = 5;
export const EASY_CAP = 8;
export const HARD_CAP = 2;
export const WORDS_CAP = 1;
export const NEGATIVE_CAP = -25;
export const SEVERE_CAP = -40;
export const RISE_COOLDOWN = 6;
export const POSITIVE_TTL = 20;
export const NEGATIVE_TTL = 40;
export const TRUST_SLOTS = 3;

const WORDS_RE = /夸|称赞|恭维|好话|赞美|感谢|说好话/;
const SEVERE_RE = /背叛|出卖|欺骗|伤害|羞辱|当众|下毒|陷害|背信/;
/** 关键事：只认真正的分量（R14：去掉「帮」「救」这种单字，免得提桶水也算） */
const KEY_MOMENT_RE = /秘密|坦白|救命|救了|挡刀|挡下|代受|作证|替他(?:扛|担|顶)|替她(?:扛|担|顶)|推进了.*(?:心愿|打算|目标)/;

export interface BondProposal {
  name: string;
  delta: number;
  reason: string;
  quote: string;
  /** words = 只是好话 / 恭维（最多 +1） */
  kind?: string;
  /** 模型显式标注：这一段算「关键事」（程序还要复核 reason 与 quote） */
  key?: boolean;
}

export function cleanQuote(text: string): string {
  return String(text ?? "")
    .replace(/[\s，。、；：！？""''（）()《》〈〉…—·,.!?;:"'`~]/g, "")
    .trim();
}

/** quote 必须在最近几轮正文里找得到（去标点后子串匹配） */
export function quoteFound(quote: string, recentText: string): boolean {
  const q = cleanQuote(quote);
  if (q.length < 4) return false;
  return cleanQuote(recentText).includes(q);
}

export interface ParseBondResult {
  proposals: BondProposal[];
  errors: string[];
}

/** 解析模型的提议：只认已知人物的名字；字段缺失 / 越界直接丢 */
export function parseBondProposals(raw: string, knownNames: readonly string[]): ParseBondResult {
  const proposals: BondProposal[] = [];
  const errors: string[] = [];
  if (!raw) return { proposals, errors: ["空结果"] };
  const cleaned = raw.replace(/```(?:json)?/gi, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end <= start) return { proposals, errors: ["没有找到 JSON 对象"] };
  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned.slice(start, end + 1));
  } catch (error) {
    return { proposals, errors: [`JSON 解析失败：${(error as Error).message}`] };
  }
  if (!parsed || typeof parsed !== "object") return { proposals, errors: ["结果不是对象"] };
  const list = pickArray(parsed, ["bonds", "关系变化", "关系", "好感变化", "bond"]);
  if (!list) return { proposals, errors: ["缺少 bonds 数组"] };
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    const name = typeof pickKey(r, ["name", "名字", "人物"]) === "string" ? String(pickKey(r, ["name", "名字", "人物"])).trim() : "";
    const rawDelta = pickKey(r, ["delta", "变化", "分数"]);
    const delta = typeof rawDelta === "number" ? rawDelta : Number(rawDelta);
    const rawReason = pickKey(r, ["reason", "理由", "原因"]);
    const reason = typeof rawReason === "string" ? rawReason.trim().slice(0, 40) : "";
    const rawQuote = pickKey(r, ["quote", "原句", "引用"]);
    const quote = typeof rawQuote === "string" ? rawQuote.trim().slice(0, 120) : "";
    if (!name) continue;
    if (!knownNames.includes(name)) {
      errors.push(`未知人物：${name}`);
      continue;
    }
    if (!Number.isFinite(delta) || delta === 0) {
      errors.push(`${name} 的 delta 无效`);
      continue;
    }
    if (!reason) {
      errors.push(`${name} 缺 reason`);
      continue;
    }
    const rawKind = pickKey(r, ["kind", "类型"]);
    const rawKey = pickKey(r, ["key", "关键事"]);
    proposals.push({
      name,
      delta,
      reason,
      quote,
      kind: typeof rawKind === "string" ? rawKind : undefined,
      key: rawKey === true,
    });
  }
  return { proposals, errors };
}

export interface BondContext {
  /** 本轮轮次（玩家消息数） */
  turn: number;
  /** 最近 6 轮正文（校验 quote 用） */
  recentText: string;
  /** 全部人物（名额统计用） */
  people: readonly Person[];
  /**
   * R26：玩家本轮亲口替某人扛了事（程序判定过）。
   * 命中时这个人拿到正向 +2 及以上就记一条关键事，不再要求模型标 key。
   */
  keyDeed?: { names: readonly string[]; deed: string };
}

export interface BondDecision {
  person: Person;
  accepted: boolean;
  /** 实际入账的幅度（被拒时为 0） */
  delta: number;
  why: string;
}

function upperBoundOf(tier: PersonTier): number {
  switch (tier) {
    case "敌对":
      return -61;
    case "厌恶":
      return -31;
    case "戒备":
      return -11;
    case "中立":
      return 9;
    case "松动":
      return 29;
    case "信任":
      return 59;
    default:
      return 100;
  }
}

function clampScore(score: number): number {
  return Math.max(-100, Math.min(100, Math.round(score)));
}

/**
 * 收一条提议（N2 第 2 节校验表）：
 * 幅度（hard 减半 / easy +8 / 好话 +1 / 降 −25、背叛类 −40）→ 证据（quote 找得到）→
 * 频率（升 6 轮冷却、同一 reason 只计一次）→ 跨档（要有新的关键事）→ 名额（信任以上最多 3 人）。
 */
export function acceptBondProposal(person: Person, proposal: BondProposal, ctx: BondContext): BondDecision {
  const reject = (why: string): BondDecision => ({ person, accepted: false, delta: 0, why });
  if (person.locked?.includes("tier")) return reject("玩家锁定档位");
  if (!proposal.quote || !quoteFound(proposal.quote, ctx.recentText)) return reject("quote 在最近正文里找不到");

  const before = personScore(person);
  const tierBefore = tierOf(person);
  const positive = proposal.delta > 0;
  const words = positive && (proposal.kind === "words" || WORDS_RE.test(proposal.reason));
  const severe = !positive && SEVERE_RE.test(proposal.reason);

  let cap: number;
  if (positive) {
    if (words) cap = WORDS_CAP;
    else if (person.temper === "easy") cap = EASY_CAP;
    else if (person.temper === "hard") cap = HARD_CAP;
    else cap = POSITIVE_CAP;
  } else {
    cap = severe ? SEVERE_CAP : NEGATIVE_CAP;
  }
  let delta = positive ? Math.min(cap, Math.round(proposal.delta)) : Math.max(cap, Math.round(proposal.delta));
  if (delta === 0) return reject("幅度为 0");

  // 关键事（R14）：模型标了 key、reason 命中关键事、引句够长（≥10 字）三条都满足才记；
  // R26 追加第二条路：玩家本轮亲口替这个人扛事（程序判定），这次评估给到 +2 及以上就记。
  // R30：被记成关键事的提议不受 6 轮升档冷却限制（冷却防的是小事刷分，不该挡住最重的事）。
  const modelKey =
    positive &&
    proposal.delta >= 3 &&
    proposal.key === true &&
    KEY_MOMENT_RE.test(proposal.reason) &&
    cleanQuote(proposal.quote).length >= 10;
  const deedKey =
    positive &&
    proposal.delta >= 2 &&
    !!ctx.keyDeed &&
    ctx.keyDeed.names.includes(person.name);
  const keyMoment = modelKey || deedKey;

  if (positive) {
    // 频率：升距上次至少 6 轮（关键事除外）；同一个 reason 本卷只计一次
    if (!keyMoment && person.lastRiseTurn > 0 && ctx.turn - person.lastRiseTurn < RISE_COOLDOWN) {
      return reject(`升档冷却中（距上次 ${ctx.turn - person.lastRiseTurn} 轮）`);
    }
    if (person.mods.some((m) => m.delta > 0 && m.reason === proposal.reason)) {
      return reject("同一个理由本卷已记过");
    }
  }

  let nextScore = clampScore(before + delta);
  let nextTier = tierFromScore(nextScore);
  let crossings = person.crossings ?? 0;

  // 跨档：从「松动」进「信任」、从「信任」进「亲密」要有新的关键事
  const crossing =
    (tierBefore === "松动" && TIERS.indexOf(nextTier) >= TIERS.indexOf("信任")) ||
    (tierBefore === "信任" && nextTier === "亲密");
  if (crossing && person.keyMoments.length <= crossings) {
    nextScore = Math.min(nextScore, upperBoundOf(tierBefore) - 1);
    nextTier = tierFromScore(nextScore);
  } else if (crossing) {
    crossings += 1;
  }

  // 名额：同时「信任 / 亲密」最多 3 人，满了只能升到「松动」上限
  if (TIERS.indexOf(nextTier) >= TIERS.indexOf("信任")) {
    const trustedOthers = ctx.people.filter(
      (p) => p.name !== person.name && TIERS.indexOf(tierOf(p)) >= TIERS.indexOf("信任"),
    ).length;
    if (trustedOthers >= TRUST_SLOTS) {
      nextScore = Math.min(nextScore, upperBoundOf("松动"));
      nextTier = tierFromScore(nextScore);
    }
  }

  delta = nextScore - before;
  if (delta === 0) return reject("已到档位上限");

  // 关键事已经在上面的冷却判定前算好（R30）；这里只把它写进人物
  const withDeed = deedKey && !modelKey && ctx.keyDeed ? ctx.keyDeed.deed : undefined;
  const mod = {
    turn: ctx.turn,
    delta,
    reason: proposal.reason,
    // R26：程序判定的扛事，引句用玩家原话（模型摘的正文原句留给非扛事的情形）
    quote: deedKey && ctx.keyDeed ? ctx.keyDeed.deed : proposal.quote,
    expireTurn: positive ? ctx.turn + POSITIVE_TTL : ctx.turn + NEGATIVE_TTL,
  };
  const keyed = keyMoment ? withKeyMoment(person, ctx.turn, proposal.reason, withDeed) : person;

  return {
    person: {
      ...keyed,
      mods: [...person.mods, mod],
      lastRiseTurn: positive ? ctx.turn : person.lastRiseTurn,
      keyMoments: keyed.keyMoments,
      crossings,
    },
    accepted: true,
    delta,
    why: "收",
  };
}

/**
 * R26：记一条关键事（同一轮只记一次）。
 * 即便这次提议被升档冷却 / 名额挡住（分数没入账），扛事本身也要记住——
 * 它只影响后面跨档的资格，不改分数。
 */
function withKeyMoment(person: Person, turn: number, reason: string, deed?: string): Person {
  const stamp = `第 ${turn} 轮：`;
  if (person.keyMoments.some((m) => m.startsWith(stamp))) return person;
  const line = deed ? `${stamp}${reason}（主角原话：${deed.slice(0, 40)}）` : `${stamp}${reason}`;
  return { ...person, keyMoments: [...person.keyMoments, line].slice(-6) };
}

export interface ApplyBondResult {
  state: PeopleState;
  accepted: Array<{ name: string; delta: number; reason: string }>;
  rejected: Array<{ name: string; delta: number; reason: string; why: string }>;
}

/** 一批提议：逐条校验、逐条入账；不合格的记进调试导出（rejected） */
export function applyBondProposals(
  state: PeopleState,
  proposals: readonly BondProposal[],
  ctx: Omit<BondContext, "people">,
): ApplyBondResult {
  let people = state.people;
  const accepted: ApplyBondResult["accepted"] = [];
  const rejected: ApplyBondResult["rejected"] = [];
  for (const proposal of proposals) {
    const cur = people.find((p) => p.name === proposal.name);
    if (!cur) {
      rejected.push({ name: proposal.name, delta: proposal.delta, reason: proposal.reason, why: "不在人物表" });
      continue;
    }
    const decision = acceptBondProposal(cur, proposal, { ...ctx, people });
    if (decision.accepted) {
      people = people.map((p) => (p.name === cur.name ? decision.person : p));
      accepted.push({ name: cur.name, delta: decision.delta, reason: proposal.reason });
    } else {
      // R26：扛事那轮的提议就算被冷却 / 名额挡住，关键事照样记
      if (
        proposal.delta >= 2 &&
        ctx.keyDeed &&
        ctx.keyDeed.names.includes(cur.name)
      ) {
        const marked = withKeyMoment(cur, ctx.turn, proposal.reason, ctx.keyDeed.deed);
        if (marked !== cur) people = people.map((p) => (p.name === cur.name ? marked : p));
      }
      rejected.push({ name: proposal.name, delta: proposal.delta, reason: proposal.reason, why: decision.why });
    }
  }
  const log = [
    ...state.log,
    ...accepted.map((a) => ({ turn: ctx.turn, volume: 0, who: a.name, what: `${a.delta > 0 ? "+" : ""}${a.delta} ${a.reason}` })),
  ].slice(-40);
  const history = [
    ...(state.rejected ?? []),
    ...rejected.map((r) => ({ turn: ctx.turn, ...r })),
  ].slice(-40);
  return { state: { ...state, people, log, rejected: history }, accepted, rejected };
}

/** 衰减：正面 mod 20 轮过期、负面 40 轮过期；已在「信任」以上不落回「松动」以下 */
export function decayBonds(state: PeopleState, turn: number): PeopleState {
  let changed = false;
  const people = state.people.map((p) => {
    const beforeTier = tierFromScore(p.mods.reduce((t, m) => t + m.delta, 0));
    const keep = p.mods.filter((m) => (m.delta > 0 ? turn <= m.turn + POSITIVE_TTL : turn <= m.turn + NEGATIVE_TTL));
    if (keep.length === p.mods.length) return p;
    changed = true;
    let score = keep.reduce((t, m) => t + m.delta, 0);
    if (TIERS.indexOf(beforeTier) >= TIERS.indexOf("信任") && score < 10) score = 10;
    // 用一条「修正」mod 记录衰减结果，避免分数与 mods 不一致
    const fix = score - keep.reduce((t, m) => t + m.delta, 0);
    const mods = fix === 0 ? keep : [...keep, { turn, delta: fix, reason: "关系自然淡化", quote: "" }];
    return { ...p, mods };
  });
  return changed ? { ...state, people } : state;
}

export interface BondPrompt {
  system: string;
  user: string;
}

/** 提议请求：只问这一轮在场的人，要求 quote 能在最近正文里找到 */
export function buildBondPrompt(people: readonly Person[], castNames: readonly string[], recentText: string): BondPrompt {
  const roster = people
    .filter((p) => castNames.includes(p.name))
    .slice(0, 5)
    .map((p) => {
      const bits = [`名字=${p.name}`, `档位=${tierOf(p)}`];
      if (p.want) bits.push(`想要=${p.want}`);
      if (p.redLine) bits.push(`底线=${p.redLine}`);
      if (p.refusal) bits.push(`拒绝方式=${p.refusal}`);
      return `- ${bits.join("；")}`;
    })
    .join("\n");
  const system = `你是人物关系记录器。只输出一个 JSON 对象，不要任何解释。
规则：
1. 输出 {"bonds":[{"name":"…","delta":整数,"reason":"不超过 12 字","quote":"正文原句","kind":"act/words","key":false}]}
2. 只评给定名单里、这一段真的和 {{user}} 有来往的人；没来往就不要写。
3. delta 为 −25～+8 的整数：明确帮忙 / 让步 / 交底记 +2～+5；只是说好话、恭维记 +1 并标 kind="words"；被冒犯 / 被拒绝 / 被欺骗记 −5～−25。
4. 只有替对方扛下罪名、救命、挡刀、交底秘密这类分量足够的事才标 key=true；指路、递水、说句好话都不算。
5. quote 必须从下面正文里原样摘一句（能对得上，且不短于 10 个字），不许改写或编造。
6. 只记这一段发生的变化，不重复上一段已经记过的事。
7. 键名必须原样使用英文：bonds、name、delta、reason、quote、kind、key，不要翻译，不要加 Markdown 代码块。`;
  const user = `【人物名单】\n${roster || "（无）"}\n\n【这一段正文】\n${recentText}\n\n只输出 JSON。`;
  return { system, user };
}
