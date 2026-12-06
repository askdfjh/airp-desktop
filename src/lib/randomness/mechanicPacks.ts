// 机制包：写法/流派层，不再当世界观使用。
// 模型要点：白名单（默认拒绝）、机制互斥、依赖、剂量、敌意度、男女频。
// 生命周期 1~2 年，全部数据化，禁止写进 if-else。

import { audienceFits, type Audience } from "./audience.ts";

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
    effect: "给角色一个只发任务与代价、不解释来历的面板；奖励必须绑定可见代价，不能替角色做决定，也不得替代舞台原有资源体系。",
    allowedStages: ["modern", "workplace", "school", "entertainment", "esports", "cultivation", "fantasy", "apocalypse", "infinite", "scifi", "cyber", "western", "steampunk"],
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
    effect: "角色带着一段记忆回到当下，只提供信息差；开局必须出现他这次一定要拦下的那件事。",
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
    effect: "角色带着错位身份进入现成关系网，开局就撞上这个身份的债务或仇人；不引用任何具体作品。",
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
    effect: "同一角色在多个舞台间切换身份，每段开头必须先交代本次身份的一条硬约束。",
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
    effect: "角色是原叙事的配角，只知道部分剧情；改命必须靠当下行动，不能靠预知一路平推。",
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
    effect: "角色身边有几个愿意让利的保护者，但每个保护者都要回报；不允许无条件付出。",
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
    effect: "角色优先保命与藏拙，遇事先算退路；冲突由他被迫出手触发，而不是主动挑衅。",
    allowedStages: ["cultivation", "fantasy", "scifi", "apocalypse", "infinite", "history", "wuxia", "cyber", "workplace"],
    excludes: ["invincible", "mastermind"],
    weight: 0.8,
    worldHostility: 0,
  },
  {
    id: "invincible",
    label: "无敌流",
    audience: "male",
    klass: "additive",
    effect: "角色实力高于当前环境一档，真正的冲突来自「不能动手」的理由，而不是打不过。",
    allowedStages: ["cultivation", "fantasy", "apocalypse", "infinite", "wuxia", "scifi"],
    excludes: ["cautious"],
    weight: 0.9,
    worldHostility: 0,
  },
  {
    id: "mastermind",
    label: "幕后流",
    audience: "all",
    klass: "additive",
    effect: "角色不直接出场，通过代理人行动；每次出手必须留下一个可被追查的痕迹。",
    allowedStages: ["fantasy", "history", "palace", "zhaidou", "workplace", "mystery", "scifi", "wuxia", "rulehorror", "mythos", "esports"],
    excludes: ["pet", "cautious"],
    weight: 0.7,
    worldHostility: 0,
  },
  {
    id: "farming",
    label: "种田经营",
    audience: "all",
    klass: "additive",
    effect: "把冲突落在产能、账目与分配上；每次危机必须能用一个具体决定化解或恶化，不得改写舞台主轴。",
    allowedStages: ["rural", "retro", "history", "cultivation", "fantasy", "apocalypse", "western", "cyber", "silver", "steampunk"],
    weight: 1.1,
    worldHostility: 0,
  },
  {
    id: "clan",
    label: "家族流",
    audience: "all",
    klass: "relationship",
    effect: "以家族为单位行动，个人目标必须与家族决策冲突一次；族老会有权否决主角。",
    allowedStages: ["cultivation", "fantasy", "palace", "zhaidou", "history", "wuxia", "western", "apocalypse", "rural", "retro", "folklore"],
    weight: 0.9,
    worldHostility: 0,
  },
  {
    id: "capitalcultivation",
    label: "修仙资本流",
    audience: "male",
    klass: "additive",
    effect: "把修炼资源写成债务与利息：突破要背贷、飞升要报税，越强越欠。",
    allowedStages: ["cultivation", "fantasy", "modern", "cyber"],
    weight: 0.8,
    worldHostility: 0,
    from: 2024,
  },
  {
    id: "madness",
    label: "发疯文学",
    audience: "all",
    klass: "additive",
    effect: "角色用不合社交常规的方式回应压力，行为越界但逻辑自洽；不解释自己为什么这样。",
    allowedStages: ["modern", "workplace", "school", "entertainment", "esports", "romance", "cyber", "scifi", "steampunk"],
    excludes: ["rulegame"],
    weight: 0.9,
    worldHostility: 0,
    from: 2024,
  },
  {
    id: "spiritualrevival",
    label: "灵异复苏",
    audience: "all",
    klass: "additive",
    effect: "超自然现象逐日变多，且被当权者或地方势力压着不许声张；知情者之间互不信任，公开谈论会被当作把柄。",
    allowedStages: ["mystery", "folklore", "rulehorror", "mythos", "modern", "rural", "history"],
    weight: 1.0,
    worldHostility: 0,
  },
  {
    id: "rulegame",
    label: "规则博弈",
    audience: "all",
    klass: "additive",
    effect: "每一轮公布一条新规则，角色必须先验证真伪再行动；说谎者不会被立刻揭穿。",
    allowedStages: ["infinite", "rulehorror", "apocalypse", "mythos", "cyber", "scifi", "mystery"],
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
    effect: "主角对某个在场角色欠着一笔明确的债（钱、命或人情），债主可以随时提出一次不合时宜的索取。",
    allowedStages: ["modern", "workplace", "rural", "cyber", "history", "palace", "silver", "retro", "western", "esports", "mythos", "folklore"],
    weight: 1.0,
    worldHostility: 0,
  },
  {
    id: "countdown",
    label: "限期",
    audience: "all",
    klass: "pressure",
    effect: "给出一个可见的倒计时（药效、船期、审批日），每轮都要显示它推进了多少；到期必须结算。",
    allowedStages: ["mystery", "workplace", "infinite", "rulehorror", "apocalypse", "esports", "history", "silver", "rural", "retro", "steampunk", "mythos", "folklore"],
    weight: 1.0,
    worldHostility: 0,
  },
  {
    id: "oldgrudge",
    label: "旧仇",
    audience: "all",
    klass: "relationship",
    effect: "主角与某个在场角色有一段没算完的旧账，双方都记得，但都假装忘了。",
    allowedStages: ["wuxia", "palace", "zhaidou", "modern", "workplace", "mythos", "folklore", "rural", "silver", "esports", "rulehorror"],
    weight: 1.0,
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

/** 舞台 × 受众 → 可选机制（白名单，默认拒绝） */
export function compatibleMechanics(stageId: string, audience: Audience): MechanicPack[] {
  return MECHANIC_PACKS.filter(
    (pack) => !pack.pending && pack.allowedStages.includes(stageId) && audienceFits(pack.audience, audience),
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
