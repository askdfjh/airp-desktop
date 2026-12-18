// 抽取器：舞台 → 机制（剂量） → 角色（岗位 × 性格基因） → 签名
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
import { deriveRng, hashSeed, type Rng } from "./rng.ts";
import { weightedSampleWithoutReplacement, decayWeight, overlapRatio } from "./sampler.ts";
import { getStageProfile, type Era, type StageProfile, type Tone } from "./stageProfile.ts";
import { getPersonaTag } from "./personaTags.ts";
import { ROLE_RULES, affinityAllows, categoryOf } from "./affinity.ts";
import {
  CAST_PACKS,
  SLOT_LABELS,
  SLOT_PROMPT_HINTS,
  defaultCastPackForStage,
  type CastPackId,
  type SlotId,
} from "./castPacks.ts";

export type RomanceWeight = "main" | "accent" | "none";

export { CAST_PACKS, SLOT_LABELS, SLOT_PROMPT_HINTS, type CastPackId, type SlotId };

export interface CastMember {
  slot: SlotId;
  slotLabel: string;
  /** 喂给大模型的自然职责说明（贴合当前套系，不含抽象内部标签） */
  slotHint: string;
  persona: PersonaGene;
}

export interface SessionDraw {
  seed: string;
  stage: Stage;
  profile: StageProfile;
  /** 本次抽取实际使用的配角岗位套系（情感 / 日常 / 权谋超凡 / 悬疑生存） */
  castPack: CastPackId;
  /** 可选：女频共用感情线比重（控制情感位与原题材背景位的配角混编） */
  romanceWeight?: RomanceWeight;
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
  slotCounts?: Record<string, number>;
  personaCounts?: Record<string, number>;
  skeletonCounts?: Record<string, number>;
  /** 近期抽取的分层 id，用 Jaccard 做组合去重 */
  recentLayers?: string[][];
}

export interface DrawOptions {
  seed?: string;
  /** 指定舞台时不再抽舞台（用户手动选择的情况） */
  stageId?: string;
  /** 显式指定配角岗位套系（如古言/仙侠的情感婚恋覆写为 romance）；省略时按舞台默认套系 */
  castPack?: CastPackId;
  /**
   * 女频感情线比重（仅非纯情感女频题材传入）：
   * - main（默认）：情感为主体 + 借 1 个原题材背景位；
   * - accent：原题材为主 + 保证 1 个核心关系人（love_lead）；
   * - none：无感情线，完全按原题材背景套系生成配角。
   */
  romanceWeight?: RomanceWeight;
  /** 用户勾选的避雷项 id（用于过滤冲突的情感可选槽位，如避雷多人修罗场时不抽 love_rival） */
  avoidIds?: readonly string[];
  /**
   * 频道池：全部 / 男频 / 女频。
   * 三个池子不是同一个池子：男频=男频+通吃，女频=女频+通吃，全部=全收。
   * 未指定时按舞台自身受众处理（兼容旧调用与定向测试）。
   */
  channel?: Audience;
  /** 用户自定义主角性别，优先级最高 */
  customGender?: ProtagonistGender;
  /** 禁用随机机制抽取（用户已手动选题材/叠加设定时，避免后台 NPC 卡与主线割裂） */
  disableMechanics?: boolean;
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
  castPack: CastPackId,
  history: DrawHistory | undefined,
  log: SessionDraw["log"],
): MechanicPack[] {
  const dose = rollDose(deriveRng(seed, "dose"));
  log.dose = dose;
  if (dose === 0) return [];

  const candidates = compatibleMechanics(stage.id, audience, castPack);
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
    const valid = candidates.filter((pack) => validateCombo([pack.id]).ok);
    return weightedSampleWithoutReplacement(deriveRng(seed, "mech"), valid, 1, weightOf);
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

function filterRomanceOptionalSlots(slots: readonly SlotId[], avoidIds?: readonly string[]): SlotId[] {
  if (!avoidIds || avoidIds.length === 0) return [...slots];
  const avoids = new Set(avoidIds);
  const filtered = slots.filter((s) => {
    if (avoids.has("no-multi-spark") && s === "love_rival") return false;
    if (avoids.has("no-reunion") && s === "old_tie") return false;
    if (avoids.has("no-older") && s === "elder_guide") return false;
    return true;
  });
  return filtered.length > 0 ? filtered : [...slots];
}

function pickBlendedSlots(
  rng: Rng,
  bgPackId: CastPackId,
  romanceWeight: RomanceWeight,
  history: DrawHistory | undefined,
  avoidIds?: readonly string[],
): SlotId[] {
  const rom = CAST_PACKS.romance;
  const bg = CAST_PACKS[bgPackId];
  // 悬疑/末世/无限流背景混编情感位时跳过「家门长辈」，并按避雷项过滤冲突的情感可选槽位
  const baseOptional: SlotId[] =
    bgPackId === "thriller" ? rom.optional.filter((s) => s !== "family_bar") : [...rom.optional];
  const romOptional = filterRomanceOptionalSlots(baseOptional, avoidIds);
  const weightOf = (slot: SlotId) => decayWeight(1, history?.slotCounts?.[slot] ?? 0);

  if (romanceWeight === "main") {
    // 情感为主体（核心关系人 + 身边熟人 + 1~2 情感可选位）+ 借 1 个原题材背景主事位 = 4~5 人
    const extraCount = Math.min(romOptional.length, 1 + rng.int(2));
    const romExtra = weightedSampleWithoutReplacement(rng, romOptional, extraCount, weightOf);
    return ["love_lead", "confidant", bg.required[0], ...romExtra];
  }
  // accent：原题材为主（2 必出 + 1~2 可选）+ 额外保证 1 个核心关系人（love_lead）= 4~5 人
  const bgExtraCount = 1 + rng.int(2);
  const bgExtra = weightedSampleWithoutReplacement(rng, bg.optional, bgExtraCount, weightOf);
  return ["love_lead", ...bg.required, ...bgExtra];
}

function pickCast(
  seed: string,
  profile: StageProfile,
  castPack: CastPackId,
  channel: Audience,
  history: DrawHistory | undefined,
  log: SessionDraw["log"],
  blend?: { romanceWeight?: RomanceWeight; bgPack: CastPackId; avoidIds?: readonly string[] },
): CastMember[] {
  const rng = deriveRng(seed, "cast");
  const pack = CAST_PACKS[castPack];
  let slots: SlotId[];
  if (blend?.romanceWeight && blend.romanceWeight !== "none" && blend.bgPack !== "romance") {
    slots = pickBlendedSlots(rng, blend.bgPack, blend.romanceWeight, history, blend.avoidIds);
  } else {
    // 2 必出 + 2~3 可选 = 4~5 人；情感套系按避雷项过滤可选岗位，其余共用 0.55^n 随机冷却
    const optionalPool = castPack === "romance" ? filterRomanceOptionalSlots(pack.optional, blend?.avoidIds) : pack.optional;
    const extraCount = Math.min(optionalPool.length, 2 + rng.int(2));
    const optionalPicked = weightedSampleWithoutReplacement(
      rng,
      optionalPool,
      extraCount,
      (slot) => decayWeight(1, history?.slotCounts?.[slot] ?? 0),
    );
    slots = [...pack.required, ...optionalPicked];
  }

  const usedPersona = new Set<string>();
  const categoryCount = new Map<number, number>();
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

    cast.push({ slot, slotLabel: SLOT_LABELS[slot], slotHint: SLOT_PROMPT_HINTS[slot], persona });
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
  const stagePack = defaultCastPackForStage(stage.id);
  const romanceWeight = options.romanceWeight;
  // 混编时的背景岗位池：优先用非情感覆写套系（如古代女事业线用 life 而非 power），否则用舞台原生套系（如宅斗/宫廷借 power 背景位）
  const bgPack: CastPackId =
    options.castPack && options.castPack !== "romance" ? options.castPack : stagePack;
  const castPack: CastPackId =
    romanceWeight === "main"
      ? "romance"
      : romanceWeight === "none"
        ? bgPack
        : (options.castPack ?? stagePack);
  // 情感 / 日常套系跨到高危舞台（如古言婚恋、女频宅斗、古代轻松日常）时，按日常烈度过滤基因
  const castProfile: StageProfile =
    castPack === "romance" || castPack === "life"
      ? { era: profile.era, tone: "slice_of_life" }
      : profile;
  const mechanics = options.disableMechanics
    ? []
    : pickMechanics(seed, stage, audience, castPack, history, log);
  const cast = pickCast(seed, castProfile, castPack, channel, history, log, {
    romanceWeight,
    bgPack,
    avoidIds: options.avoidIds,
  });

  const requiredSlots = new Set<SlotId>(CAST_PACKS[castPack].required);
  const layers = [
    `stage:${stage.id}`,
    ...mechanics.map((m) => `mech:${m.id}`),
    ...cast.filter((c) => !requiredSlots.has(c.slot)).map((c) => `slot:${c.slot}`),
    ...cast.map((c) => `persona:${c.persona.id}`),
  ];
  const signature = hashSeed(layers.join("|")).toString(36);

  return {
    seed,
    stage,
    profile,
    castPack,
    ...(romanceWeight ? { romanceWeight } : {}),
    channel,
    audience,
    protagonistGender,
    mechanics,
    cast,
    signature,
    layers,
    log,
  };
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

export interface StageFocus {
  /** 按本局 seed 洗牌后的压力列表（最多 3 条；首条为本局主压力/主顾虑） */
  pressures: string[];
  /** 按本局 seed 洗牌后的焦点/筹码（最多 2 条） */
  chips: string[];
}

/** 按本局 seed 选出本局聚焦的压力与焦点，保证发卡、骨架、开局背景与每轮锚点一致 */
export function selectStageFocus(draw: Pick<SessionDraw, "seed" | "stage">): StageFocus {
  const rng = deriveRng(draw.seed, "stage-state");
  return {
    pressures: rng.shuffle(draw.stage.pressures).slice(0, 3),
    chips: rng.shuffle(draw.stage.chips).slice(0, 2),
  };
}

const BRIEF_LABELS: Readonly<Record<CastPackId, { currency: string; pressure: string; chips: string }>> = {
  romance: { currency: "核心牵绊", pressure: "现实顾虑", chips: "关系焦点" },
  life: { currency: "核心关注", pressure: "现实压力", chips: "常见抓手" },
  power: { currency: "核心资源", pressure: "生存压力", chips: "交易筹码" },
  thriller: { currency: "核心资源", pressure: "生存压力", chips: "交易筹码" },
};

/** 把一次抽取变成可直接进 Meta-Prompt 的硬参数块（不含任何占位符，舞台压力与焦点聚焦本局洗牌子集） */
export function formatDrawBrief(draw: SessionDraw): string {
  const lines: string[] = [];
  const genderLabel = draw.protagonistGender === "female" ? "女性" : draw.protagonistGender === "male" ? "男性" : "未指定";
  const labels = BRIEF_LABELS[draw.castPack] ?? BRIEF_LABELS.power;
  const focus = selectStageFocus(draw);
  const briefPressures = focus.pressures.slice(0, 2);

  lines.push(`【舞台】${draw.stage.label}（${labels.currency}：${draw.stage.currency}）`);
  lines.push(`${labels.pressure}：${briefPressures.join("；")}`);
  lines.push(`${labels.chips}：${focus.chips.join("；")}`);
  lines.push(`主角性别：${genderLabel}`);

  if (draw.mechanics.length > 0) {
    lines.push("【机制】");
    for (const pack of draw.mechanics) lines.push(`- ${pack.label}：${pack.effect}`);
  }

  lines.push("【角色】");
  draw.cast.forEach((member, index) => {
    lines.push(
      `${index + 1}号角色（${member.slotHint}）｜${member.persona.flavor}\n` +
        `   核心逻辑：${member.persona.logic}`,
    );
  });

  return lines.join("\n");
}
