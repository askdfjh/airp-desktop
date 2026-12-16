// 机制包：写法/流派层，不再当世界观使用。
// 模型要点：白名单（默认拒绝）、机制互斥、依赖、剂量、敌意度、男女频。
// 生命周期 1~2 年，全部数据化，禁止写进 if-else。

import { audienceFits, type Audience } from "./audience.ts";
import type { CastPackId } from "./castPacks.ts";

export type MechanicClass = "additive" | "replacement" | "relationship" | "pressure";

export interface MechanicPack {
  id: string;
  label: string;
  /** 男频 / 女频 / 通吃 */
  audience: Audience;
  /** additive=只加剧情压力；replacement=会改写舞台核心资源；relationship=关系型；pressure=时间/外部压力 */
  klass: MechanicClass;
  /** 叠加规则：只描述如何改变开局压力，不写剧情 */
  effect: string;
  /** 白名单：只有列出的舞台允许叠加 */
  allowedStages: string[];
  /** 不适配的配角套系（如跨底座的情感婚恋/轻松日常不抽幕后流、规则博弈等） */
  blockedPacks?: readonly CastPackId[];
  /** 依赖：必须同时存在其中之一 */
  requires?: string[];
  /** 互斥：不能与之共存 */
  excludes?: string[];
  weight: number;
  /** 世界对主角的友好度：-1 会把世界变成"全员护着主角"，与防附和冲突，组合里最多一个 */
  worldHostility: -1 | 0 | 1;
  /** 流入年份，用于淘汰 */
  from?: number;
  /** 跨舞台结构（快穿），不能与其它机制同抽 */
  multiStage?: boolean;
  /** 引擎尚未支持（如跨舞台切换），暂不参与抽取 */
  pending?: boolean;
}

export const MECHANIC_PACKS: readonly MechanicPack[] = [
  {
    id: "system",
    label: "系统",
    audience: "all",
    klass: "replacement",
    effect: "角色身边多了一个来历不明的任务面板，只抛出条件与回报、很少多作解释；每次兑现往往伴随着相应代价，最终怎么取舍仍落在角色自己手上。",
    allowedStages: ["modern", "workplace", "school", "entertainment", "esports", "cultivation", "fantasy", "apocalypse", "infinite", "scifi", "cyber", "western", "steampunk"],
    blockedPacks: ["romance"],
    excludes: ["rulegame"],
    weight: 1.2,
    worldHostility: 0,
    from: 2018,
  },
  {
    id: "rebirth",
    label: "重生",
    audience: "all",
    klass: "additive",
    effect: "角色带着一段先前的记忆回到眼下节点，手头握着些旁人不知的信息差；开局便隐约碰上那件最想改写或拦下的旧事。",
    allowedStages: ["modern", "workplace", "romance", "palace", "zhaidou", "retro", "cultivation", "fantasy", "apocalypse", "history", "entertainment"],
    excludes: ["transmigration"],
    weight: 1.1,
    worldHostility: 0,
  },
  {
    id: "transmigration",
    label: "穿越 / 穿书",
    audience: "all",
    klass: "additive",
    effect: "角色顶着略带错位的身份落进现成关系网，刚站稳脚跟便要接手这具身份留下的烂摊子与旧纠葛；保持原创背景，不点名具体作品。",
    allowedStages: ["cultivation", "fantasy", "western", "steampunk", "scifi", "cyber", "palace", "zhaidou", "apocalypse", "infinite", "school"],
    excludes: ["rebirth"],
    weight: 1.0,
    worldHostility: 0,
  },
  {
    id: "quickwear",
    label: "快穿",
    audience: "female",
    klass: "additive",
    effect: "同一角色在不同处境间轮换身份，每段旅程开头都先交代眼前这重身份最绕不开的顾忌与处境。",
    allowedStages: ["romance", "palace", "zhaidou", "entertainment", "school"],
    weight: 0.7,
    worldHostility: 0,
    from: 2016,
    multiStage: true,
    pending: true,
  },
  {
    id: "villainess",
    label: "女配翻身",
    audience: "female",
    klass: "additive",
    effect: "角色原本只是旧局里不起眼的一角，对后续走向只知晓零星片段；想要扭转处境仍要靠眼下步步筹谋，单凭先知很难轻松过关。",
    allowedStages: ["palace", "zhaidou", "romance", "school", "entertainment"],
    requires: ["rebirth", "transmigration"],
    weight: 0.9,
    worldHostility: 0,
  },
  {
    id: "pet",
    label: "团宠",
    audience: "female",
    klass: "relationship",
    effect: "角色身边有几位格外偏爱与护短的亲友或长辈，但这份照拂往往带着各自的期许、管束或微妙立场，未必总是轻松顺遂。",
    allowedStages: ["romance", "school", "entertainment", "modern"],
    excludes: ["mastermind"],
    weight: 0.8,
    worldHostility: -1,
  },
  {
    id: "cautious",
    label: "苟道",
    audience: "male",
    klass: "additive",
    effect: "角色习惯藏锋守拙、遇事先留退路，轻易不露底牌；大多只在局势推到眼前、避无可避时才选择出手。",
    allowedStages: ["cultivation", "fantasy", "scifi", "apocalypse", "infinite", "history", "wuxia", "cyber", "workplace"],
    blockedPacks: ["romance"],
    excludes: ["invincible", "mastermind"],
    weight: 0.8,
    worldHostility: 0,
  },
  {
    id: "invincible",
    label: "无敌流",
    audience: "male",
    klass: "additive",
    effect: "角色底气与实力高出当前环境一档，真正的牵绊往往来自「不宜轻动」的顾忌与代价，而非实力不济。",
    allowedStages: ["cultivation", "fantasy", "apocalypse", "infinite", "wuxia", "scifi"],
    blockedPacks: ["romance"],
    excludes: ["cautious"],
    weight: 0.9,
    worldHostility: 0,
  },
  {
    id: "mastermind",
    label: "幕后流",
    audience: "all",
    klass: "additive",
    effect: "角色习惯隐在幕后、借中间人或间接安排推动局势；每次落子往往也会带出可供旁人顺藤摸瓜的线索。",
    allowedStages: ["fantasy", "history", "palace", "zhaidou", "workplace", "mystery", "scifi", "wuxia", "rulehorror", "mythos"],
    blockedPacks: ["romance", "life"],
    excludes: ["pet", "cautious"],
    weight: 0.7,
    worldHostility: 0,
  },
  {
    id: "farming",
    label: "种田经营",
    audience: "all",
    klass: "additive",
    effect: "把日常起伏落在产出、账目、人手与分配等实在事上，每一次取舍都会切实牵动眼前的生计、口碑与人情往来。",
    allowedStages: ["rural", "retro", "history", "cultivation", "fantasy", "apocalypse", "western", "cyber", "silver", "steampunk"],
    weight: 1.1,
    worldHostility: 0,
  },
  {
    id: "clan",
    label: "家族流",
    audience: "all",
    klass: "relationship",
    effect: "以家族或门第为共同体进退，个人心愿常与家中长辈的安排、整体利益产生拉扯，许多重要决定绕不开家门商议。",
    allowedStages: ["cultivation", "fantasy", "palace", "zhaidou", "history", "wuxia", "western", "apocalypse", "rural", "retro", "folklore"],
    weight: 0.9,
    worldHostility: 0,
  },
  {
    id: "capitalcultivation",
    label: "修仙资本流",
    audience: "male",
    klass: "additive",
    effect: "把进阶资源写成债务与利息：突破要背账、晋阶要缴份，走得越远，牵连的账面越深。",
    allowedStages: ["cultivation", "fantasy", "modern", "cyber"],
    blockedPacks: ["romance", "life"],
    weight: 0.8,
    worldHostility: 0,
    from: 2024,
  },
  {
    id: "madness",
    label: "发疯文学",
    audience: "all",
    klass: "additive",
    effect: "角色面对压力与客套时常不按常理出牌，言行直白跳脱却自有一套内在逻辑，懒得迎合旁人的体面规矩。",
    allowedStages: ["modern", "workplace", "school", "entertainment", "esports", "romance", "cyber", "scifi", "steampunk"],
    excludes: ["rulegame"],
    weight: 0.7,
    worldHostility: 0,
    from: 2024,
  },
  {
    id: "spiritualrevival",
    label: "灵异复苏",
    audience: "all",
    klass: "additive",
    effect: "寻常生活表层之下，难以解释的异象近来渐多，各方默契地压着消息不愿声张；知情者彼此留着几分戒心，轻易不肯把话说破。",
    allowedStages: ["mystery", "folklore", "rulehorror", "mythos"],
    blockedPacks: ["romance", "life"],
    weight: 1.0,
    worldHostility: 0,
  },
  {
    id: "rulegame",
    label: "规则博弈",
    audience: "all",
    klass: "additive",
    effect: "局中不时会浮出新的规矩或禁忌，真假往往混在一处，行动前多半要先试探虚实；浑水摸鱼的人也未必会被当场拆穿。",
    allowedStages: ["infinite", "rulehorror", "apocalypse", "mythos", "cyber", "scifi", "mystery"],
    blockedPacks: ["romance", "life"],
    excludes: ["system", "madness"],
    weight: 1.1,
    worldHostility: 0,
    from: 2023,
  },
  {
    id: "debt",
    label: "债务关系",
    audience: "all",
    klass: "relationship",
    effect: "主角与某位在场人物之间有一笔记在明面上的旧账或人情，对方随时有理由在不算顺手的时候开口要个交代或让步。",
    allowedStages: ["modern", "workplace", "rural", "cyber", "history", "palace", "silver", "retro", "western", "esports", "mythos", "folklore"],
    weight: 1.0,
    worldHostility: 0,
  },
  {
    id: "countdown",
    label: "限期",
    audience: "all",
    klass: "pressure",
    effect: "眼前悬着一个看得见的期限（如船期、审批日、考核点或约定之期），随着时间一点点临近，留给众人回旋的余地也越来越窄。",
    allowedStages: ["mystery", "workplace", "infinite", "rulehorror", "apocalypse", "esports", "history", "silver", "rural", "retro", "steampunk", "mythos", "folklore"],
    weight: 1.0,
    worldHostility: 0,
  },
  {
    id: "oldgrudge",
    label: "旧怨未清",
    audience: "all",
    klass: "relationship",
    effect: "主角与某位在场人物之间压着一段没算清的旧怨，两边心里都有数，明面上却都默契地装作早已翻篇。",
    allowedStages: ["wuxia", "palace", "zhaidou", "workplace", "mythos", "folklore", "esports", "rulehorror", "mystery", "history"],
    blockedPacks: ["romance"],
    excludes: ["reunion"],
    weight: 1.0,
    worldHostility: 0,
  },
  {
    id: "contract",
    label: "契约约定",
    audience: "all",
    klass: "relationship",
    effect: "角色与某位在场人物因现实缘由立有明面约定（合作、联姻、暂住或共同项目等），原本说好公私分明，却容易在朝夕相处里渐渐越过最初的界线。",
    allowedStages: ["romance", "modern", "workplace", "entertainment", "palace", "zhaidou", "retro"],
    weight: 1.1,
    worldHostility: 0,
  },
  {
    id: "reunion",
    label: "故人重逢",
    audience: "all",
    klass: "relationship",
    effect: "角色与某位在场人物有过早年交集却因故走散或错过，如今在新的处境里再度碰面，当年没来得及说开的心事仍在两人的分寸之间隐约作响。",
    allowedStages: ["romance", "modern", "school", "entertainment", "retro", "silver", "rural", "zhaidou"],
    excludes: ["oldgrudge"],
    weight: 1.1,
    worldHostility: 0,
  },
];

/** 剂量：多数开局不带机制，避免"每个故事都有系统"。 */
export const DOSE_TABLE = [
  { count: 0, p: 0.55 },
  { count: 1, p: 0.35 },
  { count: 2, p: 0.1 },
] as const;

export const MECHANIC_BY_ID = new Map(MECHANIC_PACKS.map((pack) => [pack.id, pack]));

export function getMechanic(id: string): MechanicPack | undefined {
  return MECHANIC_BY_ID.get(id);
}

/** 舞台 × 受众（× 配角套系） → 可选机制（白名单，默认拒绝） */
export function compatibleMechanics(
  stageId: string,
  audience: Audience,
  castPack?: CastPackId,
): MechanicPack[] {
  return MECHANIC_PACKS.filter(
    (pack) =>
      !pack.pending &&
      pack.allowedStages.includes(stageId) &&
      audienceFits(pack.audience, audience) &&
      (!castPack || !pack.blockedPacks?.includes(castPack)),
  );
}

export function isMechanicCompatible(stageId: string, mechanicId: string): boolean {
  const pack = MECHANIC_BY_ID.get(mechanicId);
  return !!pack && pack.allowedStages.includes(stageId);
}

/** 组合校验：互斥、依赖、替换型上限、跨舞台独占、敌意度总量。 */
export function validateCombo(ids: readonly string[]): { ok: boolean; reason?: string } {
  const packs = ids.map((id) => MECHANIC_BY_ID.get(id)).filter((p): p is MechanicPack => !!p);
  if (packs.length !== ids.length) return { ok: false, reason: "存在未知机制" };
  if (new Set(ids).size !== ids.length) return { ok: false, reason: "机制重复" };

  for (const pack of packs) {
    for (const other of pack.excludes ?? []) {
      if (ids.includes(other)) return { ok: false, reason: `${pack.label} 与 ${other} 互斥` };
    }
    if (pack.requires && pack.requires.length > 0) {
      if (!pack.requires.some((id) => ids.includes(id))) {
        return { ok: false, reason: `${pack.label} 需要 ${pack.requires.join(" / ")} 之一` };
      }
    }
  }

  const replacements = packs.filter((p) => p.klass === "replacement").length;
  if (replacements > 1) return { ok: false, reason: "改写舞台资源的机制最多一个" };

  const multi = packs.filter((p) => p.multiStage).length;
  if (multi > 0 && packs.length > 1) return { ok: false, reason: "跨舞台结构不能与其它机制叠加" };

  const hostility = packs.reduce((sum, p) => sum + p.worldHostility, 0);
  if (hostility < -1) return { ok: false, reason: "敌意过低：世界会变成全员护着主角" };

  return { ok: true };
}

/** 给提示词的机制摘要：只列标题与一条规则，不展开剧情。 */
export function composeMechanicBrief(ids: readonly string[]): string {
  const packs = ids.map((id) => MECHANIC_BY_ID.get(id)).filter((p): p is MechanicPack => !!p);
  if (packs.length === 0) return "";
  return packs.map((p) => `- ${p.label}：${p.effect}`).join("\n");
}
