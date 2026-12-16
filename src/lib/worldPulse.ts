/**
 * 世界事件（N3）：出不出、出哪一条，全由程序算。
 *
 * 原来的「每 4 条 user 消息抽一次规则书条目」已经在 N3 收掉，随机只剩这一处：
 *   - 熟悉阶段：只出日常 / 信息类，概率从 0.15 起，空档越久越稳（第 3 轮起每轮 +0.15，上限 0.75），至少隔 4 轮；
 *   - 上行、高潮：只有「太平淡」才考虑，平淡计数 n≥2 时 P = min(0.8, 0.2 + 0.15×(n−2))，
 *     永远不到 100%；出中后计数清零，至少隔 3 轮；
 *   - 收束：不出新事件；
 *   - 出中的事件持续 2 轮，第二轮写「仍在发酵」。
 *
 * 来源优先级：浮出台面的幕后议程 → 局势模板 / 规则书条目轮流。
 * 事件写成「一个合理的小麻烦或消息」，不写天降大祸。
 */

import { normalizePacing, type PacingState, type Phase } from "@/lib/pacing";
import { resolveStatePack, type StageState } from "@/lib/randomness/stageState";
import { secureFloat } from "@/lib/randomness/openingCooldown";
import type { WorldBookEntry } from "@/types";

export type WorldEventSource = "agenda" | "stage" | "book";
export type WorldEventKind = "daily" | "trouble";

/** 熟悉阶段的固定概率与最少间隔 */
export const FAMILIAR_PROB = 0.15;
/** 熟悉阶段空档保底：每多空 1 轮加 0.15，上限 0.75 */
export const FAMILIAR_STEP = 0.15;
export const FAMILIAR_MAX_PROB = 0.75;
export const FAMILIAR_GAP = 4;
/** 空档前 2 轮保持基础概率 */
export const FAMILIAR_HOLD_ROUNDS = 2;
/** 上行 / 高潮的最少间隔 */
export const ACTIVE_GAP = 3;
/** 概率上限：永远不是 100% */
export const MAX_PROB = 0.8;
/** 出中之后持续几轮（含出中那一轮） */
export const ACTIVE_ROUNDS = 2;

/** 这条事件的概率门槛（收束与「不够平淡」都是 0） */
/**
 * 这条事件的概率门槛（收束与「不够平淡」都是 0）。
 * `gapRounds`：距上次事件（或开局）已经过了几轮。熟悉阶段用它做温和保底：
 * 前 2 轮仍 0.15，第 3 轮起每多空 1 轮 +0.15，封顶 0.75（间隔冷却仍由 FAMILIAR_GAP 管）。
 */
export function eventProbability(phase: Phase, flatRounds: number, gapRounds = 0): number {
  if (phase === "familiar") {
    const idle = Math.max(0, Math.round(gapRounds));
    if (idle <= FAMILIAR_HOLD_ROUNDS) return FAMILIAR_PROB;
    return Math.round(
      Math.min(FAMILIAR_MAX_PROB, FAMILIAR_PROB + FAMILIAR_STEP * (idle - FAMILIAR_HOLD_ROUNDS)) * 100,
    ) / 100;
  }
  if (phase !== "rise" && phase !== "climax") return 0;
  const n = Math.max(0, Math.round(flatRounds));
  if (n < 2) return 0;
  return Math.round(Math.min(MAX_PROB, 0.2 + 0.15 * (n - 2)) * 100) / 100;
}

export function minEventGap(phase: Phase): number {
  return phase === "familiar" ? FAMILIAR_GAP : ACTIVE_GAP;
}

const SUFFIX = "（本段内自然带出这个苗头或风声，不需强行打断主角当前动作）";

/** 洗牌：固定 rng 下结果稳定 */
export function shuffle<T>(items: readonly T[], rng: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.max(0, Math.min(0.999999, rng())) * (i + 1));
    const tmp = out[i];
    out[i] = out[j];
    out[j] = tmp;
  }
  return out;
}

const normalizeText = (s: string) => (s ?? "").toLowerCase().replace(/\s+/g, "");

function keywordHit(text: string, keys: readonly string[] | undefined): boolean {
  const haystack = normalizeText(text);
  if (!haystack) return false;
  return (keys ?? []).some((k) => {
    const kw = normalizeText(k);
    return kw.length >= 2 && haystack.includes(kw);
  });
}

/** 日常 / 信息类条目：按分类判断（规则书现在还没有这个标签） */
const DAILY_CATEGORIES = ["地点", "风俗", "物产", "称谓", "饮食", "节庆", "建筑", "礼仪", "语言", "习俗"];
/** 信息类：给世界常识、不抬风险的条目（熟悉阶段也能出） */
const INFO_CATEGORIES = ["世界观", "势力", "人物设定", "历史", "组织", "制度", "背景", "地理", "常识"];
const DAILY_TITLE_RE = /地理|风物|习俗|节庆|集市|物产|传闻|见闻|典故|称谓|称呼|规矩|行话|常识/;
export const DAILY_CATEGORY_RULE = `日常类：分类含「${DAILY_CATEGORIES.join("/")}」之一；信息类：分类含「${INFO_CATEGORIES.join("/")}」之一；或标题含「地理/风物/习俗/节庆/集市/物产/传闻/见闻/典故/称谓/称呼/规矩/行话/常识」`;

export function isDailyEntry(entry: Pick<WorldBookEntry, "category" | "title">): boolean {
  const category = (entry.category ?? "").trim();
  if (DAILY_CATEGORIES.some((c) => category.includes(c))) return true;
  if (INFO_CATEGORIES.some((c) => category.includes(c))) return true;
  return DAILY_TITLE_RE.test(entry.title ?? "");
}

export interface StageEventTemplate {
  id: string;
  kind: WorldEventKind;
  label: string;
  build: (ctx: { currency: string; tightest: string; chip: string; actor?: string }) => string;
}

/**
 * 局势模板 12 句（资源 / 压力 / 筹码各 4 句），每句标「日常 / 麻烦」。
 * 数据不全（没有核心资源名 / 压力条 / 筹码）时 build 返回空串，由调用方跳过。
 * 有 actor（人物表 / 角色卡人名）时绑定到具体人物，适配所有题材。
 */
export const STAGE_TEMPLATES: StageEventTemplate[] = [
  {
    id: "r1",
    kind: "daily",
    label: "局势·资源",
    build: ({ currency, actor }) =>
      currency
        ? `「${currency}」的价码松了一档，原先谈不拢的事，${actor ? `${actor}那边` : "有人"}愿意再听一句。`
        : "",
  },
  {
    id: "r2",
    kind: "trouble",
    label: "局势·资源",
    build: ({ currency, actor }) =>
      currency
        ? `「${currency}」忽然紧俏，${actor ? `${actor}开始改口风` : "手里有货的人开始改口风"}，先前谈妥的事被往后拖了一手。`
        : "",
  },
  {
    id: "r3",
    kind: "daily",
    label: "局势·资源",
    build: ({ currency, actor }) =>
      currency
        ? `${actor ? `${actor}托人带话` : "有人托人带话"}，问「${currency}」还有没有富余，愿意拿手里的东西换。`
        : "",
  },
  {
    id: "r4",
    kind: "trouble",
    label: "局势·资源",
    build: ({ currency, actor }) =>
      currency
        ? `「${currency}」走了新的门路，${actor ? `${actor}那头` : "经手这件事的人"}换了一种算法，老规矩不再算数。`
        : "",
  },
  {
    id: "p1",
    kind: "daily",
    label: "局势·压力",
    build: ({ tightest, actor }) =>
      tightest
        ? `「${tightest}」这条压力缓了一点，${actor ? `${actor}趁机多做了半步打算` : "靠它吃饭的人敢多做半步打算"}。`
        : "",
  },
  {
    id: "p2",
    kind: "trouble",
    label: "局势·压力",
    build: ({ tightest, actor }) =>
      tightest
        ? `「${tightest}」又压紧一层，最先受影响的不是主角，而是${actor ? `${actor}` : "牵连其中的几个人"}。`
        : "",
  },
  {
    id: "p3",
    kind: "daily",
    label: "局势·压力",
    build: ({ tightest, actor }) =>
      tightest
        ? `一阵风声把「${tightest}」推到台面上，${actor ? `${actor}只是试探了一句` : "大家只是议论"}，还没人真的动手。`
        : "",
  },
  {
    id: "p4",
    kind: "trouble",
    label: "局势·压力",
    build: ({ tightest, actor }) =>
      tightest
        ? `「${tightest}」的风声传到了不该听的人耳朵里，${actor ? `${actor}开始` : "有人开始"}打听是谁先走漏的。`
        : "",
  },
  {
    id: "c1",
    kind: "daily",
    label: "局势·筹码",
    build: ({ chip, actor }) =>
      chip ? `「${chip}」被摆上了台面，${actor ? `${actor}随口问了一句价` : "有人随口问了一句价"}。` : "",
  },
  {
    id: "c2",
    kind: "trouble",
    label: "局势·筹码",
    build: ({ chip, actor }) =>
      chip
        ? `「${chip}」被摆上了台面，${actor ? `${actor}在试探` : "有人在试探"}谁愿意接——接的人要付出代价，不接的人会被记一笔。`
        : "",
  },
  {
    id: "c3",
    kind: "daily",
    label: "局势·筹码",
    build: ({ chip, actor }) =>
      chip
        ? `「${chip}」有了第二个说法，${actor ? `${actor}和旁人各说各的` : "两边各说各的"}，旁观的人只当传闻听。`
        : "",
  },
  {
    id: "c4",
    kind: "trouble",
    label: "局势·筹码",
    build: ({ chip, actor }) =>
      chip
        ? `「${chip}」的消息走漏了，${actor ? `原本护着它的${actor}` : "原本护着它的一方"}，现在要提防别人先动手。`
        : "",
  },
];

/** 情感关系向（romance）12 条氛围模板（日常 6 + 波动 6），去掉商战/谍战口吻 */
export const ROMANCE_STAGE_TEMPLATES: StageEventTemplate[] = [
  {
    id: "rr1",
    kind: "daily",
    label: "氛围·相处",
    build: ({ currency, actor }) =>
      currency
        ? `围绕「${currency}」的气氛松了半分，${actor ? `${actor}那边` : "彼此之间"}多了个自然搭话的由头。`
        : "",
  },
  {
    id: "rr2",
    kind: "trouble",
    label: "氛围·相处",
    build: ({ currency, actor }) =>
      currency
        ? `一件小事碰到了「${currency}」的微妙边界，${actor ? `${actor}一时没接话` : "气氛一时静了下来"}，态度变得有些耐人寻味。`
        : "",
  },
  {
    id: "rr3",
    kind: "daily",
    label: "氛围·相处",
    build: ({ currency, actor }) =>
      currency
        ? `${actor ? `${actor}顺手留了个话头` : "身边熟人顺口提了一句"}，聊起近来关于「${currency}」的看法，语气比先前柔和了些。`
        : "",
  },
  {
    id: "rr4",
    kind: "trouble",
    label: "氛围·相处",
    build: ({ currency, actor }) =>
      currency
        ? `旁人一句无心的玩笑撞上了「${currency}」，${actor ? `${actor}神色微顿` : "空气微妙地凝了一瞬"}，原本轻松的节奏被打乱。`
        : "",
  },
  {
    id: "rp1",
    kind: "daily",
    label: "氛围·顾虑",
    build: ({ tightest, actor }) =>
      tightest
        ? `关于「${tightest}」的顾虑暂时缓了下来，${actor ? `${actor}难得显出几分松弛` : "眼下的相处比之前自在不少"}。`
        : "",
  },
  {
    id: "rp2",
    kind: "trouble",
    label: "氛围·顾虑",
    build: ({ tightest, actor }) =>
      tightest
        ? `「${tightest}」重新冒了出来，${actor ? `${actor}明显顾忌着什么` : "几个人之间多了几分说不清的犹豫"}，话到嘴边又收回去半句。`
        : "",
  },
  {
    id: "rp3",
    kind: "daily",
    label: "氛围·顾虑",
    build: ({ tightest, actor }) =>
      tightest
        ? `闲聊间轻描淡写带过「${tightest}」，${actor ? `${actor}只是淡淡听着` : "没人急着表态"}，气氛却悄悄起了波澜。`
        : "",
  },
  {
    id: "rp4",
    kind: "trouble",
    label: "氛围·顾虑",
    build: ({ tightest, actor }) =>
      tightest
        ? `原本各自回避的「${tightest}」被熟人无意点破，${actor ? `${actor}只好顺势给出一点回应` : "眼看不好再装作没听见"}。`
        : "",
  },
  {
    id: "rc1",
    kind: "daily",
    label: "氛围·牵动",
    build: ({ chip, actor }) =>
      chip ? `「${chip}」在闲谈里被顺口提起，${actor ? `${actor}多看了一眼` : "有人跟着停顿了半拍"}，勾起一点没说完的余味。` : "",
  },
  {
    id: "rc2",
    kind: "trouble",
    label: "氛围·牵动",
    build: ({ chip, actor }) =>
      chip
        ? `围绕「${chip}」生出一点小误会，${actor ? `${actor}嘴上没明说` : "两边都没先挑破"}，却明显在等对方的态度。`
        : "",
  },
  {
    id: "rc3",
    kind: "daily",
    label: "氛围·牵动",
    build: ({ chip, actor }) =>
      chip
        ? `「${chip}」正好成了眼下一起露面的契机，${actor ? `${actor}自然地接过了话头` : "几个人顺势又有了交集"}。`
        : "",
  },
  {
    id: "rc4",
    kind: "trouble",
    label: "氛围·牵动",
    build: ({ chip, actor }) =>
      chip
        ? `「${chip}」临近原本定好的节点，${actor ? `${actor}的态度忽然有些摇摆` : "先前模糊带过的事眼看绕不过去了"}。`
        : "",
  },
];

/** 日常成长向（life）12 条处境模板（日常 6 + 波动 6） */
export const LIFE_STAGE_TEMPLATES: StageEventTemplate[] = [
  {
    id: "lr1",
    kind: "daily",
    label: "处境·机会",
    build: ({ currency, actor }) =>
      currency
        ? `「${currency}」这边传出一点松动的消息，${actor ? `${actor}那边` : "圈里"}隐约有了可以谈一谈的空间。`
        : "",
  },
  {
    id: "lr2",
    kind: "trouble",
    label: "处境·机会",
    build: ({ currency, actor }) =>
      currency
        ? `「${currency}」的标准忽然收紧，${actor ? `${actor}临时改了口径` : "原本顺当的安排被往后搁了一下"}。`
        : "",
  },
  {
    id: "lr3",
    kind: "daily",
    label: "处境·机会",
    build: ({ currency, actor }) =>
      currency
        ? `${actor ? `${actor}顺口带了个话` : "熟人顺口带了个话"}，问起「${currency}」近来的进展，像是有意搭个线。`
        : "",
  },
  {
    id: "lr4",
    kind: "trouble",
    label: "处境·机会",
    build: ({ currency, actor }) =>
      currency
        ? `「${currency}」的分配方式传出要调整的风声，${actor ? `${actor}已经先一步去打听细则` : "圈里几拨人都在重新盘算"}。`
        : "",
  },
  {
    id: "lp1",
    kind: "daily",
    label: "处境·压力",
    build: ({ tightest, actor }) =>
      tightest
        ? `「${tightest}」这条压力暂时缓了口气，${actor ? `${actor}趁着空档多做了点准备` : "手头总算有了点回旋余地"}。`
        : "",
  },
  {
    id: "lp2",
    kind: "trouble",
    label: "处境·压力",
    build: ({ tightest, actor }) =>
      tightest
        ? `「${tightest}」又紧了一截，最先受牵连的不是主角，而是${actor ? `${actor}` : "同圈的几个人"}。`
        : "",
  },
  {
    id: "lp3",
    kind: "daily",
    label: "处境·压力",
    build: ({ tightest, actor }) =>
      tightest
        ? `茶余饭后的闲话把「${tightest}」推上了台面，${actor ? `${actor}只是淡淡应了一句` : "大家各自留着三分话"}。`
        : "",
  },
  {
    id: "lp4",
    kind: "trouble",
    label: "处境·压力",
    build: ({ tightest, actor }) =>
      tightest
        ? `关于「${tightest}」的新通知或传闻提前传开了，${actor ? `${actor}脸色明显沉了一点` : "原本按部就班的计划被打乱"}。`
        : "",
  },
  {
    id: "lc1",
    kind: "daily",
    label: "处境·抓手",
    build: ({ chip, actor }) =>
      chip ? `「${chip}」成了眼下圈里谈得最多的话题，${actor ? `${actor}顺口问了句进度` : "不少人都在留意它的归属"}。` : "",
  },
  {
    id: "lc2",
    kind: "trouble",
    label: "处境·抓手",
    build: ({ chip, actor }) =>
      chip
        ? `「${chip}」临时多出一位竞争者，${actor ? `${actor}态度微妙` : "原本稳妥的安排突然有了变数"}。`
        : "",
  },
  {
    id: "lc3",
    kind: "daily",
    label: "处境·抓手",
    build: ({ chip, actor }) =>
      chip
        ? `关于「${chip}」传出了不同版本的小道消息，${actor ? `${actor}和旁人说法不太一致` : "一时分不清哪头更准"}。`
        : "",
  },
  {
    id: "lc4",
    kind: "trouble",
    label: "处境·抓手",
    build: ({ chip, actor }) =>
      chip
        ? `「${chip}」眼看快到期限，${actor ? `${actor}催着要个准信` : "这边的回旋时间比预想短了不少"}。`
        : "",
  },
];

/** 一条浮出台面的议程（来自人物表） */
export interface WorldAgenda {
  name: string;
  goal?: string;
  move?: string;
  surfaced?: boolean;
}

export interface PickWorldEventInput {
  /** 本轮开始时的节奏状态（含 deck / stageUsed / activeUntilTurn 等） */
  state: PacingState;
  turn: number;
  phase: Phase;
  /** 平淡计数（beginTurn 累加之后的值） */
  flatRounds: number;
  /** 本轮节拍卡是「太激烈」：这一轮不出事件 */
  hot?: boolean;
  /** 设置页「世界事件」开关 */
  enabled?: boolean;
  /** 不能点名的人（让步卡的当事人） */
  avoidNames?: string[];
  /** 本段在场的人名（规则书 requires 用） */
  castNames?: string[];
  /** 当前地点（规则书 requires 用） */
  location?: string;
  /** 最近两轮正文（跳过关键词已命中的条目） */
  recentText?: string;
  /** 人物表里的议程 */
  agenda?: WorldAgenda[];
  /** 可用角色人名池（人物表 / 角色卡），用于把局势和规则书事件落到具体人身上 */
  actors?: string[];
  stage?: StageState | null;
  book?: { name?: string; entries: WorldBookEntry[] } | null;
  rng?: () => number;
}

export interface WorldEventResult {
  state: PacingState;
  /** 要注入【世界事件】的那一行；没有事件就是 undefined */
  line?: string;
  source?: WorldEventSource;
  kind?: WorldEventKind;
  /** 这一轮的概率门槛 */
  probability: number;
  /** 这一轮真的掷出的随机数（发酵 / 不掷时不填） */
  roll?: number;
  fired: boolean;
  /** 这一段是上一段事件的第二轮 */
  fermenting: boolean;
  /** 没出事件的原因 */
  blocked?: "off" | "resolve" | "hot" | "gap" | "calm" | "roll" | "empty";
  /** 用掉的浮出议程人名（调用方据此清 surfaced） */
  surfacedName?: string;
}

const avoid = (name: string | undefined, avoidNames: readonly string[]) => !!name && avoidNames.includes(name);

function stageContext(stage: StageState | null | undefined, rng: () => number, actor?: string) {
  const pressures = (stage?.pressureNotes ?? []).map((s) => s.trim()).filter(Boolean);
  const chips = (stage?.chips ?? []).map((s) => s.trim()).filter(Boolean);
  const pickOne = (list: string[]) => (list.length === 0 ? "" : list[Math.min(list.length - 1, Math.floor(rng() * list.length))]);
  return {
    currency: (stage?.currency ?? "").trim(),
    tightest: pickOne(pressures),
    chip: pickOne(chips),
    actor: (actor ?? "").trim() || undefined,
  };
}

function stageTemplatesFor(stage: StageState): StageEventTemplate[] {
  const pack = resolveStatePack(stage);
  if (pack === "romance") return ROMANCE_STAGE_TEMPLATES;
  if (pack === "life") return LIFE_STAGE_TEMPLATES;
  return STAGE_TEMPLATES;
}

function pickStageTemplate(
  state: PacingState,
  phase: Phase,
  stage: StageState,
  rng: () => number,
  actor?: string,
): { template: StageEventTemplate; text: string } | null {
  const bank = stageTemplatesFor(stage);
  const allowed = bank.filter((t) => (phase === "familiar" ? t.kind === "daily" : true));
  let unused = allowed.filter((t) => !state.stageUsed.includes(t.id));
  if (unused.length === 0) {
    // 抽完重洗
    state.stageUsed = [];
    unused = allowed;
  }
  const ctx = stageContext(stage, rng, actor);
  for (const template of shuffle(unused, rng)) {
    const text = template.build(ctx);
    if (text) return { template, text };
  }
  return null;
}

function eligibleEntries(book: { entries: WorldBookEntry[] } | null | undefined): WorldBookEntry[] {
  return (book?.entries ?? []).filter(
    // R40：境界类条目是升级情报，不是「身边的小麻烦」，所有阶段都不当事件用
    //（熟悉阶段节拍卡铺设定走的是另一条路径，不受影响）
    (e) => e && !e.disable && !e.constant && !(e.category ?? "").includes("境界"),
  );
}

/**
 * requires 由分类推导：人物 / 门派 / 地点 / 势力 / 家族类条目，
 * 它的 key 就是「地点 · 在场人物关键词」，不在当前地点或 cast 里就放回牌底；
 * 其余分类（物产、风俗、信息…）没有 requires。
 */
const REQUIRES_CATEGORIES = ["人物", "角色", "门派", "势力", "家族", "宗门", "地点", "场所", "组织"];
function requiresKeys(entry: WorldBookEntry): string[] {
  const category = entry.category ?? "";
  if (!REQUIRES_CATEGORIES.some((c) => category.includes(c))) return [];
  return (entry.key ?? []).filter((k) => normalizeText(k).length >= 2);
}

/** 这一卷已经当事件用过的规则书条目标签（从轮次记录里取，防 id 失效 / 条目重建后重复） */
function usedBookLabels(state: PacingState): string[] {
  const out: string[] = [];
  for (const r of state.rounds) {
    const m = /【规则书·([^】]+)】/.exec(r.event ?? "");
    if (m) out.push(m[1]);
  }
  return out;
}

function bookLabel(entry: WorldBookEntry): string {
  return `${entry.category ? `${entry.category}·` : ""}${entry.title}`;
}

/**
 * 规则书抽一条：牌序在 state.deck 里，抽完重洗。
 * - 熟悉阶段只抽日常 / 信息类（其余放回牌底）；
 * - 本轮关键词已经命中的条目跳过（正文里已经有了，再当事件就重复）；
 * - 熟悉阶段的节拍卡已经铺过的条目（usedWorldEntryIds）跳过，抽中的也记进去（R35）；
 * - requires 不满足就放回牌底。
 */
function pickBookEntry(
  state: PacingState,
  phase: Phase,
  entries: WorldBookEntry[],
  ctx: { placeText: string; recentText: string },
  rng: () => number,
): WorldBookEntry | null {
  if (entries.length === 0) return null;
  const byId = new Map(entries.map((e) => [e.id, e]));
  // 规则书条目全被熟悉阶段的卡铺过时，不再拿「用过」当跳过理由（否则牌序永远抽空）
  const skipCardUsed = entries.some((e) => !state.usedWorldEntryIds.includes(e.id));
  const usedLabels = usedBookLabels(state);
  // 旧牌序里有已被删掉的条目 / 首次进来是空牌 → 重洗（抽完重洗）
  let deck = state.deck.filter((id) => byId.has(id));
  if (deck.length === 0) deck = shuffle(entries.map((e) => e.id), rng);
  state.deck = [...deck];
  const skipped: string[] = [];
  let picked: WorldBookEntry | null = null;
  for (let i = 0; i < deck.length; i++) {
    const id = deck[i];
    const entry = byId.get(id);
    if (!entry) continue;
    const daily = isDailyEntry(entry);
    const keyHit = keywordHit(ctx.recentText, entry.key);
    const requires = requiresKeys(entry);
    const requiresOk = requires.length === 0 || keywordHit(ctx.placeText, requires);
    // 熟悉阶段的卡铺过（还有没用过的条目时才算）/ 这一卷已经当过事件 → 都跳过
    const cardUsed = (skipCardUsed && state.usedWorldEntryIds.includes(id)) || usedLabels.includes(bookLabel(entry));
    if ((phase === "familiar" && !daily) || keyHit || !requiresOk || cardUsed) {
      skipped.push(id);
      continue;
    }
    picked = entry;
    skipped.push(...deck.slice(i + 1));
    break;
  }
  // 被跳过的放回牌底，抽中的移出牌序
  state.deck = skipped;
  return picked;
}

/** 渲染一条来源文本（不带【世界事件】前缀，builder 自己加） */
function renderAgenda(item: WorldAgenda): string {
  const move = (item.move ?? "").trim();
  const goal = (item.goal ?? "").trim();
  // R41：带上「一直在办的事」，否则只有最后一步，读者看不出和主角的关系
  if (move && goal) {
    return `【${item.name}那边】${item.name}一直在办的事（${goal}）这一段撞到主角面前：${move}`;
  }
  const what = move || goal || "先前的打算";
  return `【${item.name}那边】这件事这一段撞到主角面前：${what}`;
}

/**
 * 挑这一轮的世界事件。
 *
 * 纯函数：不读 store、不写库；返回新的 state 与要注入的那一行，
 * 调用方负责把 state 写回 sessions.pacing（以及清掉人物的 surfaced）。
 */
export function pickWorldEvent(input: PickWorldEventInput): WorldEventResult {
  const result = decideWorldEvent(input);
  // 把这一轮的判定写进轮次记录（调试导出 / 回执的表格直接用）
  const round = result.state.rounds[result.state.rounds.length - 1];
  if (round) {
    round.flat = Math.max(0, Math.round(input.flatRounds));
    round.prob = result.probability;
    if (typeof result.roll === "number") round.roll = result.roll;
    if (result.line) {
      round.event = result.line;
      round.eventSource = result.fermenting ? "ferment" : result.source;
    } else if (result.blocked) {
      round.eventBlocked = result.blocked;
    }
  }
  return result;
}

function decideWorldEvent(input: PickWorldEventInput): WorldEventResult {
  const turn = Math.max(1, Math.round(input.turn));
  const phase = input.phase;
  const rng = input.rng ?? secureFloat;
  const state = normalizePacing(input.state, { volume: input.state?.volume ?? 1, hooks: input.state?.hooks ?? [] });
  // 熟悉阶段的空档：距上次事件（没有事件就按开局算起）已经过了几轮
  const idle = state.lastEventTurn > 0 ? Math.max(0, turn - state.lastEventTurn) : turn;
  const probability = eventProbability(phase, input.flatRounds, idle);

  // 开关关掉：顺手清掉没发酵完的那一段，别在关掉之后还冒出来
  if (input.enabled === false) {
    state.activeUntilTurn = 0;
    state.activeLine = "";
    return { state, probability, fired: false, fermenting: false, blocked: "off" };
  }

  // 上一段还在发酵：第二轮注入「仍在发酵」，不再掷新的
  if (state.activeUntilTurn >= turn && state.activeLine) {
    state.activeUntilTurn = 0;
    const line = `仍在发酵：${state.activeLine}（这一段接着写它的后果，或者把它收掉）`;
    return {
      state,
      line,
      source: (state.lastSource || undefined) as WorldEventSource | undefined,
      probability,
      fired: false,
      fermenting: true,
    };
  }
  state.activeUntilTurn = 0;
  state.activeLine = "";

  if (phase === "resolve") return { state, probability: 0, fired: false, fermenting: false, blocked: "resolve" };
  // 太激烈当轮不出（directTurn 那时也不会累计平淡，这里是第二道保险）
  if (input.hot) return { state, probability, fired: false, fermenting: false, blocked: "hot" };
  // 上行 / 高潮只在「太平淡」时考虑
  if ((phase === "rise" || phase === "climax") && Math.round(input.flatRounds) < 2) {
    return { state, probability: 0, fired: false, fermenting: false, blocked: "calm" };
  }
  const gap = minEventGap(phase);
  if (state.lastEventTurn > 0 && turn - state.lastEventTurn < gap) {
    return { state, probability, fired: false, fermenting: false, blocked: "gap" };
  }
  const roll = Math.max(0, Math.min(0.999999, rng()));
  if (roll >= probability) return { state, probability, roll, fired: false, fermenting: false, blocked: "roll" };

  const avoidNames = input.avoidNames ?? [];
  let line = "";
  let source: WorldEventSource | undefined;
  let kind: WorldEventKind | undefined;
  let surfacedName: string | undefined;

  // 1. 浮出台面的议程优先
  const surfaced = (input.agenda ?? []).filter(
    (a) => a.surfaced && a.name && !avoid(a.name, avoidNames),
  );
  if (surfaced.length > 0) {
    const item = surfaced[0];
    line = renderAgenda(item);
    source = "agenda";
    surfacedName = item.name;
  }

  // 2. 局势 / 规则书轮流：优先用上一次没用过的那个来源
  if (!source) {
    const stage = input.stage ?? null;
    const entries = eligibleEntries(input.book);
    const actorPool = (input.actors ?? [])
      .map((n) => n.trim())
      .filter((n) => n && !avoid(n, avoidNames));
    const actor = actorPool.length > 0 ? shuffle(actorPool, rng)[0] : undefined;
    const stageFirst = state.lastSource !== "stage";
    const tryStage = () => {
      if (!stage) return false;
      const hit = pickStageTemplate(state, phase, stage, rng, actor);
      if (!hit) return false;
      kind = hit.template.kind;
      line = `【${hit.template.label}】${hit.text}`;
      source = "stage";
      state.stageUsed = [...state.stageUsed, hit.template.id].slice(-24);
      return true;
    };
    const tryBook = () => {
      if (entries.length === 0) return false;
      const recentText = input.recentText ?? "";
      const placeText = [input.location ?? "", ...(input.castNames ?? [])].join(" ");
      const entry = pickBookEntry(state, phase, entries, { placeText, recentText }, rng);
      if (!entry) return false;
      // R35：写成「身边冒出一件和它有关的小事」，不把设定原文当事件；
      // 抽中的条目也记进「熟悉阶段铺过」的名单，两边不再撞车。
      const content = (entry.content ?? "").trim().replace(/\s+/g, " ").slice(0, 120);
      const actorHook =
        actor && !entry.title.includes(actor) ? `可由${actor}带出或牵涉其中。` : "";
      line =
        `【规则书·${entry.category ? `${entry.category}·` : ""}${entry.title}】这一段身边冒出一件和它有关的小事` +
        `（一个消息、一点麻烦，或者有人来问）。${actorHook}相关设定：${content}`;
      state.usedWorldEntryIds = [...state.usedWorldEntryIds, entry.id].slice(-200);
      source = "book";
      return true;
    };
    if (stageFirst ? !tryStage() && !tryBook() : !tryBook() && !tryStage()) {
      return { state, probability, roll, fired: false, fermenting: false, blocked: "empty" };
    }
  }

  // 3. 出中：清零平淡计数，记间隔与来源，下一轮写「仍在发酵」
  const escaped = escapeLeak(line);
  state.flatRounds = 0;
  state.lastEventTurn = turn;
  state.lastSource = source ?? "";
  state.activeUntilTurn = turn + ACTIVE_ROUNDS - 1;
  state.activeLine = escaped;
  return {
    state,
    line: `${escaped}${SUFFIX}`,
    source,
    kind,
    probability,
    roll,
    fired: true,
    fermenting: false,
    surfacedName,
  };
}

/** 事件原文里的方括号已经用于【来源·标题】，正文不再出现别的标签，保持一行 */
function escapeLeak(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}
