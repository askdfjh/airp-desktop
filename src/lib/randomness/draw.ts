// 抽取器：舞台 → 机制（剂量） → 角色（功能位 × 性格基因 × 怪癖） → 签名
// 所有随机都来自代码；大模型只负责把抽到的硬参数写成角色卡与开场。

import { STAGES, type Stage } from "./stagePool.ts";
import {
  compatibleMechanics,
  validateCombo,
  DOSE_TABLE,
  type MechanicPack,
} from "./mechanicPacks.ts";
import {
  stageAudience,
  stageFitsChannel,
  resolveProtagonistGender,
  type Audience,
  type ProtagonistGender,
} from "./audience.ts";
import { PERSONA_POOL, type PersonaGene } from "./personaPool.ts";
import { QUIRK_POOL, type Quirk } from "./wildcardPool.ts";
import { deriveRng, hashSeed, type Rng } from "./rng.ts";
import { weightedSampleWithoutReplacement, decayWeight, overlapRatio } from "./sampler.ts";
import { getStageProfile, type Era, type StageProfile, type Tone } from "./stageProfile.ts";
import { getPersonaTag } from "./personaTags.ts";
import { ROLE_RULES, affinityAllows, categoryOf } from "./affinity.ts";

export type SlotId = "order" | "resource" | "intel" | "crisis" | "anchor" | "daily";

export const SLOT_LABELS: Readonly<Record<SlotId, string>> = {
  order: "秩序掌权者",
  resource: "资源交易枢纽",
  intel: "情报操盘手",
  crisis: "危机冲突制造者",
  anchor: "隐世上限锚点",
  daily: "日常烟火连接者",
};

/** 仅用于给大模型解释人物在故事里的职责，避免把内部代号词直接喂给模型抄写 */
export const SLOT_PROMPT_HINTS: Readonly<Record<SlotId, string>> = {
  order: "本地握有管辖、规矩或审批权的人（按当前世界观落成真实职业/身份，如警官、堂主、街道办主管、部门总监等）",
  resource: "掌握稀缺物资、钱粮、渠道或交易门路的人（落成真实职业/身份，如掌柜、货站老板、采购经理、黑市中间人等）",
  intel: "消息灵通、善于打听或掌握隐秘线索的人（落成真实职业/身份，如茶楼伙计、记者、中介、线人等）",
  crisis: "会制造麻烦、施压或与主角利益迎面相撞的对手/变数（落成真实职业/身份）",
  anchor: "深藏不露、见识或实力远高于表象的隐世人物（落成真实职业/身份）",
  daily: "扎根日常烟火、与主角有寻常交集的身边人（落成真实职业/身份，如店员、邻居、同门、司机等）",
};

const BASE_SLOTS: readonly SlotId[] = ["order", "resource", "intel", "crisis"];
const EXTRA_SLOTS: readonly SlotId[] = ["anchor", "daily"];

export interface CastMember {
  slot: SlotId;
  slotLabel: string;
  persona: PersonaGene;
  quirk: Quirk;
}

export interface SessionDraw {
  seed: string;
  stage: Stage;
  profile: StageProfile;
  /** 本次抽取实际生效的受众：由频道决定，未指定频道时回落到舞台自身受众 */
  channel: Audience;
  audience: Audience;
  protagonistGender: ProtagonistGender;
  mechanics: MechanicPack[];
  cast: CastMember[];
  /** 各层 id 的稳定 hash，用于冷却与组合去重 */
  signature: string;
  /** 参与相似度计算的分层 id */
  layers: string[];
  log: {
    dose: number;
    rejectedMechanics: Array<{ id: string; reason: string }>;
    stageWeight: number;
    attempts: number;
    /** 为抽满角色而放宽过滤的条件：1=放宽基调，2=再放宽时代，3=再放宽亲和，4=再放宽同类上限 */
    castFallbacks: Array<{ slot: SlotId; level: number }>;
  };
}

export interface DrawHistory {
  stageCounts?: Record<string, number>;
  mechanicCounts?: Record<string, number>;
  personaCounts?: Record<string, number>;
  quirkCounts?: Record<string, number>;
  /** 近期抽取的分层 id，用 Jaccard 做组合去重 */
  recentLayers?: string[][];
}

export interface DrawOptions {
  seed?: string;
  /** 指定舞台时不再抽舞台（用户手动选择的情况） */
  stageId?: string;
  /**
   * 频道池：全部 / 男频 / 女频。
   * 三个池子不是同一个池子：男频=男频+通吃，女频=女频+通吃，全部=全收。
   * 未指定时按舞台自身受众处理（兼容旧调用与定向测试）。
   */
  channel?: Audience;
  /** 用户自定义主角性别，优先级最高 */
  customGender?: ProtagonistGender;
  history?: DrawHistory;
}

function randomSeed(): string {
  const c = globalThis.crypto;
  if (c && typeof c.getRandomValues === "function") {
    const arr = new Uint32Array(2);
    c.getRandomValues(arr);
    return `${arr[0].toString(36)}${arr[1].toString(36)}`;
  }
  return `${Date.now().toString(36)}${Math.floor(Math.random() * 1e9).toString(36)}`;
}

/** 覆盖越广的机制越容易被抽到，用覆盖面开方归一，压住"万能卡" */
function mechanicWeight(pack: MechanicPack, history?: DrawHistory): number {
  const breadth = Math.sqrt(Math.max(1, pack.allowedStages.length));
  const recent = history?.mechanicCounts?.[pack.id] ?? 0;
  return decayWeight(pack.weight / breadth, recent);
}

function rollDose(rng: Rng): number {
  const roll = rng.next();
  let acc = 0;
  for (const row of DOSE_TABLE) {
    acc += row.p;
    if (roll < acc) return row.count;
  }
  return 0;
}

function pickMechanics(
  seed: string,
  stage: Stage,
  audience: Audience,
  history: DrawHistory | undefined,
  log: SessionDraw["log"],
): MechanicPack[] {
  const dose = rollDose(deriveRng(seed, "dose"));
  log.dose = dose;
  if (dose === 0) return [];

  const candidates = compatibleMechanics(stage.id, audience);
  if (candidates.length === 0) return [];
  const weightOf = (pack: MechanicPack) => mechanicWeight(pack, history);

  if (dose === 1) {
    const valid = candidates.filter((pack) => validateCombo([pack.id]).ok);
    for (const pack of candidates) {
      if (!valid.includes(pack)) log.rejectedMechanics.push({ id: pack.id, reason: "缺少前置依赖" });
    }
    return weightedSampleWithoutReplacement(deriveRng(seed, "mech"), valid, 1, weightOf);
  }

  // dose 2：枚举组合，只保留能通过校验的，再按权重抽一组
  const pairs: MechanicPack[][] = [];
  for (let i = 0; i < candidates.length; i++) {
    for (let j = i + 1; j < candidates.length; j++) {
      const pair = [candidates[i], candidates[j]];
      const check = validateCombo(pair.map((p) => p.id));
      if (check.ok) pairs.push(pair);
      else log.rejectedMechanics.push({ id: `${pair[0].id}+${pair[1].id}`, reason: check.reason ?? "互斥" });
    }
  }
  if (pairs.length === 0) {
    const single = weightedSampleWithoutReplacement(deriveRng(seed, "mech"), candidates, 1, weightOf);
    return single;
  }
  const picked = weightedSampleWithoutReplacement(
    deriveRng(seed, "mech"),
    pairs,
    1,
    (pair) => weightOf(pair[0]) * weightOf(pair[1]),
  );
  return picked[0] ?? [];
}

function eraMatches(geneEra: readonly Era[], stageEra: readonly Era[]): boolean {
  if (stageEra.includes("universal") || geneEra.includes("universal")) return true;
  return geneEra.some((era) => stageEra.includes(era));
}

function toneMatches(geneTone: Tone, stageTone: Tone): boolean {
  if (stageTone === "all") return true;
  return geneTone === "all" || geneTone === stageTone;
}

function pickCast(
  seed: string,
  profile: StageProfile,
  channel: Audience,
  history: DrawHistory | undefined,
  log: SessionDraw["log"],
): CastMember[] {
  const rng = deriveRng(seed, "cast");
  const extraCount = rng.int(3); // 0~2，总共 4~6 人
  const slots = [...BASE_SLOTS, ...rng.shuffle(EXTRA_SLOTS).slice(0, extraCount)];

  const usedPersona = new Set<string>();
  const categoryCount = new Map<number, number>();
  const usedQuirk = new Set<string>();
  const cast: CastMember[] = [];

  for (const slot of slots) {
    const rule = ROLE_RULES[slot];

    // level 0 严格；依次放宽基调、时代、亲和与类别上限，并记录放宽级别
    const tryPersona = (level: number): PersonaGene | undefined => {
      const candidates = PERSONA_POOL.filter((gene) => {
        if (usedPersona.has(gene.id)) return false;
        const tag = getPersonaTag(gene.id);
        if (level < 1 && !toneMatches(tag.tone, profile.tone)) return false;
        if (level < 2 && !eraMatches(tag.era, profile.era)) return false;
        // 性别倾向：男频池不抽女性向基因，女频池不抽男性向基因；"全部"频道不做约束
        if (level < 3 && channel !== "all" && tag.genderHint && tag.genderHint !== channel) return false;
        if (level < 3 && !affinityAllows(slot, gene.id)) return false;
        if (level >= 3 && rule.excludeIds.includes(gene.id)) return false;
        if (level < 4 && (categoryCount.get(categoryOf(gene.id)) ?? 0) >= rule.maxPerCategory) return false;
        return true;
      });
      if (candidates.length === 0) return undefined;
      const weightOf = (gene: PersonaGene) => decayWeight(1, history?.personaCounts?.[gene.id] ?? 0);
      return weightedSampleWithoutReplacement(rng, candidates, 1, weightOf)[0];
    };

    let persona: PersonaGene | undefined;
    let level = 0;
    for (; level <= 4; level++) {
      persona = tryPersona(level);
      if (persona) break;
    }
    if (!persona) persona = PERSONA_POOL.find((gene) => !usedPersona.has(gene.id));
    if (!persona) break;
    if (level > 0) log.castFallbacks.push({ slot, level });
    usedPersona.add(persona.id);
    const category = categoryOf(persona.id);
    categoryCount.set(category, (categoryCount.get(category) ?? 0) + 1);

    const tryQuirk = (strict: boolean): Quirk | undefined => {
      const pool = QUIRK_POOL.filter((quirk) => {
        if (usedQuirk.has(quirk.id)) return false;
        if (!strict) return true;
        return toneMatches(quirk.tone, profile.tone) && eraMatches(quirk.era, profile.era);
      });
      if (pool.length === 0) return undefined;
      return weightedSampleWithoutReplacement(rng, pool, 1, (quirk) =>
        decayWeight(1, history?.quirkCounts?.[quirk.id] ?? 0),
      )[0];
    };
    const quirk = tryQuirk(true) ?? tryQuirk(false);
    if (!quirk) break;
    usedQuirk.add(quirk.id);

    cast.push({ slot, slotLabel: SLOT_LABELS[slot], persona, quirk });
  }
  return cast;
}

function pickStage(
  seed: string,
  stageId: string | undefined,
  channel: Audience,
  history?: DrawHistory,
): { stage: Stage; weight: number } {
  if (stageId) {
    const fixed = STAGES.find((s) => s.id === stageId);
    if (!fixed) throw new Error(`未知舞台：${stageId}`);
    return { stage: fixed, weight: 1 };
  }
  // 频道先筛舞台池：男频抽不到宅斗/言情，女频抽不到修仙/武侠
  const pool = STAGES.filter((stage) => stageFitsChannel(stage.id, channel));
  const candidates = pool.length > 0 ? pool : STAGES;
  const rng = deriveRng(seed, "stage");
  const weightOf = (stage: Stage) => decayWeight(1, history?.stageCounts?.[stage.id] ?? 0);
  const [stage] = weightedSampleWithoutReplacement(rng, candidates, 1, weightOf);
  return { stage, weight: weightOf(stage) };
}

function buildDraw(seed: string, options: DrawOptions, attempt: number): SessionDraw {
  const history = options.history;
  // 频道决定舞台池（男频/女频/全部三个池子不同）；未指定时不做筛选，行为与旧版一致
  const channel: Audience = options.channel ?? "all";
  const { stage, weight: stageWeight } = pickStage(seed, options.stageId, channel, history);
  // 机制过滤用的受众：频道明确时以频道为准；"全部"频道回落到舞台自身受众
  const audience: Audience =
    options.channel && options.channel !== "all" ? options.channel : stageAudience(stage.id);
  const protagonistGender = resolveProtagonistGender({
    stageId: stage.id,
    customGender: options.customGender,
    channel,
  });

  const log: SessionDraw["log"] = {
    dose: 0,
    rejectedMechanics: [],
    stageWeight,
    attempts: attempt,
    castFallbacks: [],
  };
  const profile = getStageProfile(stage.id);
  const mechanics = pickMechanics(seed, stage, audience, history, log);
  const cast = pickCast(seed, profile, channel, history, log);

  const layers = [
    `stage:${stage.id}`,
    ...mechanics.map((m) => `mech:${m.id}`),
    ...cast.map((c) => `persona:${c.persona.id}`),
    ...cast.map((c) => `quirk:${c.quirk.id}`),
  ];
  const signature = hashSeed(layers.join("|")).toString(36);

  return { seed, stage, profile, channel, audience, protagonistGender, mechanics, cast, signature, layers, log };
}

/** 同质化阈值：与最近一局有 40% 的层重合（舞台 + 机制 + 若干基因）就换 seed 重抽 */
const SIMILARITY_LIMIT = 0.4;
const MAX_ATTEMPTS = 4;

export function drawSession(options: DrawOptions = {}): SessionDraw {
  const seed = options.seed ?? randomSeed();
  const recent = options.history?.recentLayers ?? [];

  let best: SessionDraw | null = null;
  let bestScore = Number.POSITIVE_INFINITY;

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const attemptSeed = attempt === 0 ? seed : `${seed}#${attempt}`;
    const draw = buildDraw(attemptSeed, options, attempt + 1);
    const score = recent.reduce((max, layers) => Math.max(max, overlapRatio(draw.layers, layers)), 0);
    if (score < bestScore) {
      bestScore = score;
      best = draw;
    }
    if (score < SIMILARITY_LIMIT) break;
  }

  return best as SessionDraw;
}

/** 把一次抽取变成可直接进 Meta-Prompt 的硬参数块（不含任何占位符） */
export function formatDrawBrief(draw: SessionDraw): string {
  const lines: string[] = [];
  const genderLabel = draw.protagonistGender === "female" ? "女性" : draw.protagonistGender === "male" ? "男性" : "未指定";

  lines.push(`【舞台】${draw.stage.label}（核心资源：${draw.stage.currency}）`);
  lines.push(`生存压力：${draw.stage.pressures.join("；")}`);
  lines.push(`交易筹码：${draw.stage.chips.join("；")}`);
  lines.push(`主角性别：${genderLabel}`);

  if (draw.mechanics.length > 0) {
    lines.push("【机制】");
    for (const pack of draw.mechanics) lines.push(`- ${pack.label}：${pack.effect}`);
  }

  lines.push("【角色】");
  draw.cast.forEach((member, index) => {
    lines.push(
      `${index + 1}号角色（${SLOT_PROMPT_HINTS[member.slot]}）｜${member.persona.flavor}\n` +
        `   核心逻辑：${member.persona.logic}\n` +
        `   怪癖：${member.quirk.item}（${member.quirk.action}）`,
    );
  });

  return lines.join("\n");
}
