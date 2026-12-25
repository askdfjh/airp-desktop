// 交流意愿与敌意记账（重构版）：
// - 对外只记「对主角的交流意愿」（0～100，5 档：回避 / 客套 / 接话 / 上心 / 主动），不代表好感或顺从；
// - 高冷人设（temper="hard"）采用不对称倍率：涨得慢（×0.6）、掉得快（×1.3）；
// - 跌入「回避」（<20）后自动进入 4 轮冷却（awayUntilTurn），到期恢复标准交流意愿（28 客套），保留敌意与过往记忆；
// - 「敌意」（none / wary / hidden_hostile / hostile）独立一列，绝不在 UI 面板展示；
//   笑面虎支持「高交流意愿 + hidden_hostile」，何时撕破脸转 hostile 由大语言模型按剧情自然判断，一旦 hostile 则一坏到底；
// - 过往记录（events）只留客观事实，不做评价，不泄露隐藏敌意。

import { pickArray, pickKey } from "./jsonPick.ts";
import {
  AVOID_THRESHOLD,
  DEFAULT_WILLINGNESS,
  RECOVERY_WILLINGNESS,
  hostilityLabel,
  isValidHostility,
  personScore,
  tierFromScore,
  tierOf,
} from "@/lib/people";
import type { PeopleState, Person, PersonHostility } from "@/types";

export type WillingnessChange = "down_big" | "down" | "same" | "up" | "up_big";

export const CHANGE_DELTAS: Readonly<Record<WillingnessChange, number>> = {
  down_big: -20,
  down: -10,
  same: 0,
  up: 8,
  up_big: 14,
};

export const WORDS_CAP = 3;
export const AVOID_COOLDOWN_TURNS = 4;
const MAX_EVENTS = 12;
const DECAY_IDLE_TURNS = 12;
const DECAY_STEP = 2;

const WORDS_RE = /夸|称赞|恭维|好话|赞美|客套话|说好话/;
/** 过滤可能泄露隐藏敌意或带主观评价的过往记录词，保证面板只显示客观事实 */
const LEAK_OR_EVAL_RE = /暗中敌意|心怀恶意|暗中算计|笑面虎|对主角(?:有好感|心动|很讨厌|厌恶|怀有敌意|充满敌意|爱上)|隐藏敌意/;

export interface BondProposal {
  name: string;
  /** 5 档离散变化（推荐，小模型分类最稳） */
  change: WillingnessChange;
  /** 兼容数值 delta（若未传 change 则自动折算） */
  delta: number;
  /** 简短变化缘由（日志 / 去重用） */
  reason: string;
  /** 客观过往事实（≤24 字，不做评价，不泄露隐藏敌意；展示在角色面板） */
  fact?: string;
  /** 正文原句（程序校验防编造） */
  quote: string;
  /** words = 仅口头恭维 / 客套好话（正向封顶 +3） */
  kind?: string;
  /** 模型判断的真实敌意列（独立于交流意愿，不展示在 UI） */
  hostility?: PersonHostility;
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

const VALID_CHANGES = new Set<string>(["down_big", "down", "same", "up", "up_big"]);

function parseChangeEnum(rawChange: unknown, rawDelta: unknown): WillingnessChange | null {
  if (typeof rawChange === "string") {
    const c = rawChange.trim().toLowerCase();
    if (VALID_CHANGES.has(c)) return c as WillingnessChange;
    if (c === "大降" || c === "明显下降" || c === "大幅下降") return "down_big";
    if (c === "小降" || c === "下降" || c === "略降") return "down";
    if (c === "不变" || c === "持平" || c === "无变化") return "same";
    if (c === "小升" || c === "上升" || c === "略升") return "up";
    if (c === "大升" || c === "明显上升" || c === "大幅上升") return "up_big";
  }
  const n = typeof rawDelta === "number" ? rawDelta : Number(rawDelta);
  if (Number.isFinite(n)) {
    if (n <= -15) return "down_big";
    if (n < 0) return "down";
    if (n === 0) return "same";
    if (n >= 8) return "up_big";
    return "up";
  }
  return null;
}

function parseHostilityValue(raw: unknown): PersonHostility | undefined {
  if (typeof raw !== "string") return undefined;
  const s = raw.trim().toLowerCase();
  if (isValidHostility(s)) return s;
  if (s === "无" || s === "无敌意" || s === "正常") return "none";
  if (s === "戒备" || s === "防备" || s === "存疑") return "wary";
  if (s === "暗中敌意" || s === "暗敌" || s === "笑面虎" || s === "表面附和") return "hidden_hostile";
  if (s === "敌对" || s === "明面敌对" || s === "决裂" || s === "翻脸") return "hostile";
  return undefined;
}

export function sanitizeEventFact(text?: string): string {
  const clean = String(text ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 40);
  if (!clean) return "";
  if (LEAK_OR_EVAL_RE.test(clean)) return "";
  return clean;
}

export interface ParseBondResult {
  proposals: BondProposal[];
  errors: string[];
}

/** 解析模型的交流意愿与敌意提议：支持 5 档离散 change（兼数值 delta 回退），只认已知人物 */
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
  const list = pickArray(parsed, ["bonds", "willingness", "交流意愿", "关系变化", "关系", "好感变化", "bond"]);
  if (!list) return { proposals, errors: ["缺少 bonds 数组"] };
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    const nameRaw = pickKey(r, ["name", "名字", "人物"]);
    const name = typeof nameRaw === "string" ? nameRaw.trim() : "";
    if (!name) continue;
    if (!knownNames.includes(name)) {
      errors.push(`未知人物：${name}`);
      continue;
    }
    const change = parseChangeEnum(
      pickKey(r, ["change", "willingness", "意愿变化", "变化档位"]),
      pickKey(r, ["delta", "变化", "分数"]),
    );
    const hostility = parseHostilityValue(pickKey(r, ["hostility", "敌意", "立场"]));
    const rawReason = pickKey(r, ["reason", "理由", "原因"]);
    const reason = typeof rawReason === "string" ? rawReason.trim().slice(0, 40) : "";
    const rawFact = pickKey(r, ["fact", "过往", "事件", "经过"]);
    const fact = typeof rawFact === "string" ? rawFact.trim().slice(0, 40) : "";
    const rawQuote = pickKey(r, ["quote", "原句", "引用"]);
    const quote = typeof rawQuote === "string" ? rawQuote.trim().slice(0, 120) : "";
    const effectiveChange: WillingnessChange = change ?? "same";
    const delta = CHANGE_DELTAS[effectiveChange];

    if (effectiveChange === "same" && !hostility && !fact) {
      errors.push(`${name} 无实质变化`);
      continue;
    }
    if (!reason && !fact) {
      errors.push(`${name} 缺 reason`);
      continue;
    }
    const rawKind = pickKey(r, ["kind", "类型"]);
    proposals.push({
      name,
      change: effectiveChange,
      delta,
      reason: reason || fact,
      fact: fact || undefined,
      quote,
      kind: typeof rawKind === "string" ? rawKind : undefined,
      hostility,
    });
  }
  return { proposals, errors };
}

export interface BondContext {
  /** 本轮轮次（玩家消息数） */
  turn: number;
  /** 最近几轮正文（校验 quote 用） */
  recentText: string;
  /** 全部人物 */
  people: readonly Person[];
  /** @deprecated 保留字段兼容旧调用 */
  keyDeed?: { names: readonly string[]; deed: string };
}

export interface BondDecision {
  person: Person;
  accepted: boolean;
  /** 实际入账的交流意愿变化（被拒或仅更新敌意/事实时为 0） */
  delta: number;
  /** 本次是否触发了敌意变化 */
  hostilityChanged?: boolean;
  /** 本次是否新跌入回避状态 */
  enteredAvoidance?: boolean;
  why: string;
}

function clampWillingness(score: number): number {
  return Math.max(0, Math.min(100, Math.round(score)));
}

/** 按人设脾气（easy / normal / hard）折算不对称幅度：高冷涨得慢（×0.6）、掉得快（×1.3） */
export function scaleWillingnessDelta(
  baseDelta: number,
  temper: Person["temper"],
  wordsOnly: boolean,
): number {
  if (baseDelta === 0) return 0;
  if (baseDelta > 0) {
    if (wordsOnly) return Math.min(WORDS_CAP, baseDelta);
    if (temper === "hard") return Math.max(1, Math.round(baseDelta * 0.6));
    if (temper === "easy") return Math.round(baseDelta * 1.2);
    return baseDelta;
  }
  if (temper === "hard") return Math.round(baseDelta * 1.3);
  if (temper === "easy") return Math.round(baseDelta * 0.8);
  return baseDelta;
}

/** 敌意状态机：一旦进入明面敌对（hostile），一坏到底，不再轻易退回无敌意 */
export function resolveHostilityTransition(
  current: PersonHostility,
  proposed?: PersonHostility,
): PersonHostility {
  if (!proposed || proposed === current) return current;
  if (current === "hostile") return "hostile";
  return proposed;
}

function appendPersonEvent(person: Person, turn: number, rawFact?: string): Person["events"] {
  const fact = sanitizeEventFact(rawFact);
  const prev = person.events ?? [];
  if (!fact) return prev;
  if (prev.some((e) => e.fact === fact || (e.turn === turn && e.fact === fact))) return prev;
  return [...prev, { turn, fact }].slice(-MAX_EVENTS);
}

/**
 * 校验并入账一条交流意愿 / 敌意提议：
 * - quote 必须能在最近正文里找到（防止模型编造）；
 * - 同一正向 reason 本卷只计一次（防滑动窗口重复计分）；
 * - 按 temper 折算不对称涨跌幅（hard 涨慢掉快）；
 * - 不再有 6 轮冷却、信任名额上限或「救命挡刀」式跨档门禁；
 * - 交流意愿跌破 20（回避）自动挂 4 轮回避冷却；
 * - 敌意列独立流转且 hostile 一坏到底。
 */
export function acceptBondProposal(person: Person, proposal: BondProposal, ctx: BondContext): BondDecision {
  const reject = (why: string): BondDecision => ({ person, accepted: false, delta: 0, why });
  if (!proposal.quote || !quoteFound(proposal.quote, ctx.recentText)) {
    return reject("quote 在最近正文里找不到");
  }

  const before = personScore(person);
  const currentHostility: PersonHostility = person.hostility ?? "none";
  const nextHostility = resolveHostilityTransition(currentHostility, proposal.hostility);
  const hostilityChanged = nextHostility !== currentHostility;

  const baseDelta = CHANGE_DELTAS[proposal.change] ?? proposal.delta;
  const positive = baseDelta > 0;
  const wordsOnly = positive && (proposal.kind === "words" || WORDS_RE.test(proposal.reason));

  if (positive && person.mods.some((m) => m.delta > 0 && m.reason === proposal.reason)) {
    if (!hostilityChanged) return reject("同一个理由本卷已记过");
  }

  let scaled =
    positive && person.mods.some((m) => m.delta > 0 && m.reason === proposal.reason)
      ? 0
      : scaleWillingnessDelta(baseDelta, person.temper, wordsOnly);

  const nextScore = clampWillingness(before + scaled);
  const actualDelta = nextScore - before;

  const factCandidate = proposal.fact ?? (hostilityChanged && actualDelta === 0 ? "" : proposal.reason);
  const nextEvents = appendPersonEvent(person, ctx.turn, factCandidate);
  const eventAdded = (nextEvents?.length ?? 0) > (person.events?.length ?? 0);

  if (actualDelta === 0 && !hostilityChanged && !eventAdded) {
    return reject("交流意愿与状态无实际变化");
  }

  const mods =
    actualDelta !== 0
      ? [
          ...person.mods,
          {
            turn: ctx.turn,
            delta: actualDelta,
            reason: proposal.reason,
            quote: proposal.quote,
          },
        ]
      : person.mods;

  const alreadyAway = typeof person.awayUntilTurn === "number" && person.awayUntilTurn >= ctx.turn;
  const enteredAvoidance = nextScore < AVOID_THRESHOLD && !alreadyAway;
  const awayUntilTurn = enteredAvoidance
    ? ctx.turn + AVOID_COOLDOWN_TURNS
    : nextScore >= AVOID_THRESHOLD
      ? undefined
      : person.awayUntilTurn;
  const awayReason = enteredAvoidance
    ? sanitizeEventFact(proposal.fact || proposal.reason) || proposal.reason.slice(0, 30)
    : person.awayReason;

  return {
    person: {
      ...person,
      mods,
      hostility: nextHostility,
      lastRiseTurn: actualDelta > 0 ? ctx.turn : person.lastRiseTurn,
      awayUntilTurn,
      awayReason,
      events: nextEvents,
    },
    accepted: true,
    delta: actualDelta,
    hostilityChanged,
    enteredAvoidance,
    why: "收",
  };
}

export interface ApplyBondResult {
  state: PeopleState;
  accepted: Array<{ name: string; delta: number; reason: string; hostility?: PersonHostility; enteredAvoidance?: boolean }>;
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
      accepted.push({
        name: cur.name,
        delta: decision.delta,
        reason: proposal.reason,
        hostility: decision.hostilityChanged ? decision.person.hostility : undefined,
        enteredAvoidance: decision.enteredAvoidance,
      });
    } else {
      rejected.push({ name: proposal.name, delta: proposal.delta, reason: proposal.reason, why: decision.why });
    }
  }
  const log = [
    ...state.log,
    ...accepted.map((a) => {
      const bits: string[] = [];
      if (a.delta !== 0) bits.push(`${a.delta > 0 ? "+" : ""}${a.delta}`);
      if (a.hostility) bits.push(`立场→${hostilityLabel(a.hostility) || a.hostility}`);
      if (a.enteredAvoidance) bits.push("进入回避冷却");
      bits.push(a.reason);
      return { turn: ctx.turn, volume: 0, who: a.name, what: bits.join(" ") };
    }),
  ].slice(-60);
  const history = [
    ...(state.rejected ?? []),
    ...rejected.map((r) => ({ turn: ctx.turn, ...r })),
  ].slice(-40);
  return { state: { ...state, people, log, rejected: history }, accepted, rejected };
}

/**
 * 回避冷却到期恢复：
 * - 回避期满（turn > awayUntilTurn）后，恢复到标准交流意愿（28 客套），清掉此前回避拖累；
 * - 完整保留真实敌意（hostility）、过往客观记录（events）与离开缘由（awayReason），防止失忆；
 * - 归来超过 2 轮后自动淡出临时归来提醒（returnedAtTurn）。
 */
export function recoverAwayPeople(
  state: PeopleState,
  turn: number,
): { state: PeopleState; returned: string[] } {
  let changed = false;
  const returned: string[] = [];
  const people = state.people.map((p) => {
    if (typeof p.awayUntilTurn === "number" && turn > p.awayUntilTurn) {
      changed = true;
      returned.push(p.name);
      return {
        ...p,
        baseWillingness: RECOVERY_WILLINGNESS,
        mods: [],
        awayUntilTurn: undefined,
        returnedAtTurn: turn,
      };
    }
    if (typeof p.returnedAtTurn === "number" && turn - p.returnedAtTurn > 2) {
      changed = true;
      return {
        ...p,
        returnedAtTurn: undefined,
        awayReason: undefined,
      };
    }
    return p;
  });
  if (!changed) return { state, returned };
  const log = returned.length
    ? [
        ...state.log,
        ...returned.map((who) => ({ turn, volume: 0, who, what: "回避冷却结束，恢复客套交流意愿" })),
      ].slice(-60)
    : state.log;
  return { state: { ...state, people, log }, returned };
}

/**
 * 温和冷却：不再 20 轮一刀切清零正面关系。
 * 只有长时间未照面（超过 12 轮）且当前意愿明显偏高（>45）的角色，才会极温和地微降 2 分（不低于 40 接话），
 * 绝不清掉过往客观记录或敌意。
 */
export function decayBonds(state: PeopleState, turn: number): PeopleState {
  let changed = false;
  const people = state.people.map((p) => {
    if (p.awayUntilTurn && turn <= p.awayUntilTurn) return p;
    if (p.lastSeenTurn <= 0 || turn - p.lastSeenTurn < DECAY_IDLE_TURNS) return p;
    const score = personScore(p);
    const floor = Math.max(40, p.baseWillingness ?? DEFAULT_WILLINGNESS);
    if (score <= floor + 4) return p;
    const lastDecay = [...p.mods].reverse().find((m) => m.reason === "久未照面自然淡化");
    if (lastDecay && turn - lastDecay.turn < 10) return p;
    changed = true;
    const delta = -Math.min(DECAY_STEP, score - floor);
    return {
      ...p,
      mods: [...p.mods, { turn, delta, reason: "久未照面自然淡化", quote: "" }],
    };
  });
  return changed ? { ...state, people } : state;
}

export interface BondPrompt {
  system: string;
  user: string;
}

/** 独立评估请求（工具/测试用）：评估在场角色的交流意愿变化、真实敌意与客观过往事实 */
export function buildBondPrompt(people: readonly Person[], castNames: readonly string[], recentText: string): BondPrompt {
  const roster = people
    .filter((p) => castNames.includes(p.name))
    .slice(0, 5)
    .map((p) => {
      const bits = [`名字=${p.name}`, `交流意愿=${tierOf(p)}`];
      const h = hostilityLabel(p.hostility);
      if (h) bits.push(`当前立场=${h}`);
      if (p.want) bits.push(`想要=${p.want}`);
      if (p.redLine) bits.push(`底线=${p.redLine}`);
      if (p.refusal) bits.push(`拒绝方式=${p.refusal}`);
      return `- ${bits.join("；")}`;
    })
    .join("\n");
  const system = `你是人物交流意愿与立场记录器。只输出一个 JSON 对象，不要任何解释。
规则：
1. 输出 {"bonds":[{"name":"…","change":"down_big|down|same|up|up_big","hostility":"none|wary|hidden_hostile|hostile","reason":"不超过 12 字","fact":"不超过 22 字的客观经过，不做评价","quote":"正文原句","kind":"act|words"}]}
2. 只评给定名单里、这一段真的和 {{user}} 有互动的人；没来往就不要写。
3. change 只评估表面「交流意愿」（不代表好感或顺从）：
   - up_big：重要私下交心、共同度过难关、主动邀约或关系明显破冰
   - up：聊得投机、互相接梗/拌嘴、帮了实忙、分享私事或顺着话往下聊
   - same：常规公事往来、礼貌寒暄，意愿无明显变化
   - down：敷衍打发、说教、触碰忌讳、明显不耐烦或冷场
   - down_big：正面冒犯、当众难堪、踩中底线、翻脸或明确赶人
   注意：欢喜冤家式的正常斗嘴、嘴硬心软不算下降（可记 same 或 up）；仅口头恭维标 kind="words"。
4. hostility 是独立隐藏列，只记对主角的实质恶意/算计（阵营不同或拌嘴不算敌对）：
   - hidden_hostile：表面客气甚至热络附和，实则暗中算计/设局/使绊子
   - hostile：已实质翻脸或暴露恶意；暗中反派被怀疑时会先狡辩圆谎，只有真正撕破脸或实锤暴露时才转 hostile
   - wary：存有戒备或旧芥蒂；none：无实质敌意
5. fact 必须只写客观发生的事实（如「雨夜顺路送主角回宿舍」「在会议室因方案争执」），绝不写「有好感/讨厌/暗中算计」等评价或剧透词。
6. quote 必须从下面正文里原样摘一句（能对得上，且不少于 6 个字），不许改写或编造。
7. 键名必须原样使用英文：bonds、name、change、hostility、reason、fact、quote、kind，不要加 Markdown 代码块。`;
  const user = `【人物名单】\n${roster || "（无）"}\n\n【这一段正文】\n${recentText}\n\n只输出 JSON。`;
  return { system, user };
}

export { tierFromScore };
