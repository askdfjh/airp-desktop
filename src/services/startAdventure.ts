import { useUIStore } from "@/stores/uiStore";
import { useSessionStore } from "@/stores/sessionStore";
import { useProviderStore } from "@/stores/providerStore";
import { useOnboardingStore } from "@/stores/onboardingStore";
import { useWorldStore } from "@/stores/worldStore";
import { useCharacterStore } from "@/stores/characterStore";
import { useGenerationStore } from "@/stores/generationStore";
import type { WorldBook } from "@/types";
import { PRESET_WORLDS, WORLD_BOOK_MAP } from "@/components/Onboarding/WorldSelect";
import { getWorldOpeningScenario, getCustomBookOpeningScenario, getCustomBookOpeningScenarios } from "@/lib/worldOpeningScenarios";
import { buildHotTropeHint, buildTropeOpeningDirective, buildTropeSystemPrompt, getCompatibleTropes } from "@/lib/popularTropes";
import { getTopicOpeningScenario, getTopicOpeningScenarios } from "@/lib/topicOpenings";
import { pickBalancedBySub, subsForTopic } from "@/lib/topicBases";
import { hookFromTropeId, STORY_HOOKS } from "@/lib/storyHooks";
import { getTopicScheme, getTopicSchemesByAudience, resolveTopicWorldBookId } from "@/lib/topicSchemes";
import { getWorldFoundation, resolveWorldBaseId } from "@/lib/worldFoundations";
import { inferWorldBase } from "@/lib/worldBaseMatch";
import { pickMainEntries, worldviewIdForBase } from "@/components/Onboarding/onboardingHelpers";
import {
  buildProtagonistPrompt,
  defaultPlayerNameForAudience,
  inferWorldBookAudience,
  resolveEffectiveAudience,
  type WorldAudience,
} from "@/lib/worldAudience";
import {
  buildOpeningBrief,
  formatOpeningBrief,
  openingBriefDirective,
  pickRandom,
  randomAudience,
  rememberOpeningBrief,
} from "@/lib/openingRandomizer";
import { drawInfiniteArchetype, formatInfiniteWorldDirective } from "@/lib/randomness/infiniteWorld";
import { loadInfiniteWorldHistory, recordInfiniteArchetype } from "@/lib/randomness/infiniteWorldStore";
import {
  formatOpeningExclusionDirective,
  getExcludedLandedOpenings,
  pickWeightedWithCooldown,
  type OpeningPickKind,
  type StoredOpeningCooldown,
} from "@/lib/randomness/openingCooldown";
import { loadOpeningCooldown, recordOpeningPicks } from "@/lib/randomness/openingCooldownStore";
import { defaultPacing } from "@/lib/pacing";
import { filterEntriesByWorldScopes, getEntryExclusiveScope, resolveActiveWorldScopes } from "@/lib/worldBookEngine";
import {
  formatOpeningPlanPrompt,
  getOpeningFlavorTags,
  getOpeningPlanConfig,
  getOpeningScenePlan,
  getRomanceWeightOption,
  pickScenePlanWithCooldown,
  applyNeutralStageFocusForTopic,
  applySceneStageFocus,
  sanitizeFlavorsForScene,
  summarizeOpeningPlanForCast,
  type RomanceWeightId,
} from "@/lib/openingPlans";
import { getStagePreviewCopy } from "@/lib/stagePreviewCopy";
import { autoGenerateCast, resolveSessionDraw } from "@/lib/randomness/autoCast";
import { resolveCastPackOverride, type CastPackId } from "@/lib/randomness/castPacks";
import { temperForPersona } from "@/lib/randomness/personaPool";
import { resolveStageScope, topicStageScope } from "@/lib/randomness/stageScopes";
import { assignCastOriginLayers, resolveStoryVoiceMode, type NpcOriginLayer } from "@/lib/randomness/npcVoiceLayer";
import type { StoryCardContext } from "@/lib/randomness/cardPrompt";
import type { Audience } from "@/lib/randomness/audience";
import type { RomanceWeight, SessionDraw } from "@/lib/randomness/draw";
import { formatStageBackgroundBrief, formatStageOpeningBrief, seedStageState, stageOpeningDirective } from "@/lib/randomness/stageState";
import { normalizePeople, seedPeopleFromCast } from "@/lib/people";
import { parseCharacterCardContent } from "@/lib/characterExtract";
import { saveStageState } from "@/lib/db";
import { resolveBackgroundTarget, scheduleOnRelay } from "@/services/backgroundModel";

interface PendingCastJob {
  sessionId: string;
  worldBaseId: string;
  worldBookId: string | null;
  storyContext: StoryCardContext;
  castOrigins: ReadonlyArray<NpcOriginLayer | undefined>;
  genericOnly: boolean;
  audience: Audience | undefined;
  customGender: "male" | "female" | undefined;
  draw: SessionDraw;
  preferredStages?: readonly string[];
  castPack?: CastPackId;
  romanceWeight?: RomanceWeight;
  avoidIds?: readonly string[];
  disableMechanics: boolean;
}

const CAST_SYNTHESIS_TIMEOUT_MS = 22_000;
const pendingCastJobs = new Map<string, PendingCastJob>();

export function hasPendingCastJob(sessionId: string): boolean {
  return pendingCastJobs.has(sessionId);
}

async function executeCastJob(job: PendingCastJob, firstTurnBody?: string): Promise<boolean> {
  const target = resolveBackgroundTarget("cast");
  const connection = target
    ? {
        baseUrl: target.provider.baseUrl,
        apiKey: target.provider.apiKey,
        model: target.model,
        type: target.provider.type,
        protocol: target.provider.protocol,
        thinkingParam: target.provider.thinkingParam,
      }
    : null;
  if (!connection) return false;

  const context: StoryCardContext = firstTurnBody?.trim()
    ? { ...job.storyContext, firstTurnBody: firstTurnBody.trim() }
    : job.storyContext;

  const res = await scheduleOnRelay(connection.baseUrl, () =>
    autoGenerateCast({
      connection,
      sessionId: job.sessionId,
      worldBaseId: job.worldBaseId,
      worldBookId: job.worldBookId,
      context,
      genericOnly: job.genericOnly,
      audience: job.audience,
      customGender: job.customGender,
      draw: job.draw,
      preferredStages: job.preferredStages,
      castPack: job.castPack,
      romanceWeight: job.romanceWeight,
      avoidIds: job.avoidIds,
      disableMechanics: job.disableMechanics,
      onPersisted: ({ drafts, draw }) => {
        const ss = useSessionStore.getState();
        const latest = ss.sessions.find((s) => s.id === job.sessionId);
        if (!latest) return;
        const seeded = seedPeopleFromCast(
          normalizePeople(latest.people),
          drafts.map((d, i) => ({
            name: d.name,
            identity: d.identity,
            goal: d.goal,
            redLine: d.redLine,
            refusalStyle: d.refusalStyle,
            slot: draw.cast[i]?.slot,
            temper: temperForPersona(draw.cast[i]?.persona),
            origin: job.castOrigins[i],
          })),
          1,
          draw.castPack,
        );
        ss.setSessionPeople(job.sessionId, seeded);
      },
    }),
  );
  return res.cardCount > 0;
}

/**
 * 首幕正文落地后触发主要角色合成（带超时兜底）：
 * - 让合成器读取首幕正文，直接收编已登场角色进入核心槽位，避免与首幕割裂；
 * - 超时或失败时不阻塞首轮场景分析与推荐展示。
 */
export async function runPendingCastSynthesis(sessionId: string, firstTurnBody?: string): Promise<boolean> {
  const job = pendingCastJobs.get(sessionId);
  if (!job) return false;
  pendingCastJobs.delete(sessionId);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const task = executeCastJob(job, firstTurnBody).catch((e) => {
      console.error("[cast] 首幕后生成主要角色失败:", e);
      return false;
    });
    const timeout = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => {
        console.warn(`[cast] 首幕后角色合成超过 ${CAST_SYNTHESIS_TIMEOUT_MS}ms，先放行首轮推荐展示`);
        resolve(false);
      }, CAST_SYNTHESIS_TIMEOUT_MS);
    });
    return await Promise.race([task, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** 开局参数（规范 UI3-2）：原来由 uiStore 的 selected* 字段读取，改为显式传入 */
export interface StartAdventureOptions {
  /** 世界 / 规矩书 id；"random" = 随便来一个（世界、角色、场景随机，视角固定玩家视角） */
  worldId?: string | "random";
  topicSchemeId?: string | null;
  mainEntryId?: string | null;
  /** 文风预设 id；null = 自动匹配 */
  stylePresetId?: string | null;
  /** 视角；省略 = 默认 "player"（规划 §14）；传 null = 未指定（经典模式用户没选时的原行为） */
  mode?: "player" | "novel" | "custom" | null;
  characterId?: string | null;
  playerName?: string;
  /** 名字是系统骰子生成的：只做称呼，不能反过来决定主角性别 */
  playerNameIsGenerated?: boolean;
  /** 用户显式指定的主角性别；null/undefined 表示跟随频道或随机 */
  protagonistGender?: "male" | "female" | null;
  /** 开局场景；"random" = 从当前题材的开局池随机，"ai" = AI 即兴 */
  scenarioId?: string | "random" | "ai";
  /** 新故事页预览过的抽取结果（"随便来一个"时使用），避免预览与真正生成不一致 */
  draw?: SessionDraw;
  /** 叠加设定（热梗 id：reincarnation / transmigration / system） */
  hookTropeIds?: string[];
  /** 开局规划：选定的场景方向 id（单选，null/undefined 表示随机） */
  openingSceneId?: string | null;
  /** 开局规划：非纯情感女频题材的感情线比重（主线 / 并行 / 点缀） */
  openingRomanceWeight?: RomanceWeightId | null;
  /** 开局规划：选定的口味标签 id 列表（可多选，空表示随机） */
  openingFlavorIds?: string[];
}

/**
 * 开始一个新故事（规范 UI3-2）。
 * 内容原样搬自 OnboardingFlow.handleComplete：组装开局提示词 → 创建会话 → 绑定世界与角色 → 设置开局消息 → 进入对话。
 * 经典模式（OnboardingFlow）与快速开始页共用本函数，保证两条入口的开局结果一致。
 * @returns 新会话 id
 */
export async function startAdventure(opts: StartAdventureOptions): Promise<string> {
  const ui = useUIStore.getState();
  const openingCooldown = loadOpeningCooldown();

  // ===== “随便来一个”：频道、题材、世界、基础规则块随机；第一幕交给 AI 即兴 =====
  const isRandomPreviewStart = opts.worldId === "random" && !!opts.draw;
  let worldId = opts.worldId;
  let topicSchemeId = opts.topicSchemeId ?? null;
  let mainEntryId = opts.mainEntryId ?? null;
  let stylePresetId = opts.stylePresetId ?? null;
  let characterId = opts.characterId ?? null;
  let mode: "player" | "novel" | "custom" | null = opts.mode === undefined ? "player" : opts.mode;
  let scenarioId = opts.scenarioId;
  let audienceFilter = ui.onboardingAudience;

  if (worldId === "random") {
    const resolved = resolveRandomSetup(ui.onboardingAudience, opts.draw, openingCooldown);
    if (!resolved) throw new Error("没有可用的题材，无法随机开局");
    worldId = resolved.worldId;
    topicSchemeId = resolved.topicSchemeId;
    mainEntryId = resolved.mainEntryId;
    stylePresetId = opts.stylePresetId ?? resolved.stylePresetId;
    characterId = resolved.characterId;
    scenarioId = resolved.scenarioId;
    mode = opts.mode === undefined ? "player" : opts.mode;
    // 随机开局会改写频道；重新读 store，避免继续用上面的旧快照
    audienceFilter = useUIStore.getState().onboardingAudience;
  }

  // 视角规则由 modePrompt 独立承担，不再用 player-control 覆盖用户或自动匹配的文风预设。
  const explicitStylePresetId = stylePresetId;

  const worldState = useWorldStore.getState();
  // 规则书激活推迟到这里（最后一步点“开始”才执行）：中途退出开局流程不改变任何世界状态。
  // 规则书解析：默认底座用题材书（优先）→ 底座书兜底；切到扩展底座时用该底座书
  const foundation = getWorldFoundation(worldId);
  const topic = getTopicScheme(topicSchemeId);
  const resolvedBookId =
    resolveTopicWorldBookId(topic, worldId) ||
    worldState.books.find((b) => b.id === worldId || b.theme === worldId)?.id ||
    null;
  const selectedBook = resolvedBookId ? worldState.books.find((b) => b.id === resolvedBookId) || null : null;
  const selectedPresetWorld = PRESET_WORLDS.find((w) => w.id === worldId);
  const isCustomBook = !!selectedBook && !selectedBook.isBuiltin;
  // R47：角色卡按「实际绑定的书」抽，不再用题材默认底座。
  // 自定义书带 worldBaseId 时用它；内置书按书名/主题反推；完全自建的书退回题材底座，
  // 但舞台只从通用类里抽（genericOnly），不抽和题材强绑定的舞台。
  const declaredBookBase = resolveWorldBaseId(selectedBook?.worldBaseId);
  const builtinBookBase = selectedBook?.isBuiltin ? inferWorldBase(selectedBook) : "";
  const castWorldBaseId = declaredBookBase || builtinBookBase || topic?.worldBaseId || foundation.id;
  const castGenericOnly = !!selectedBook && !declaredBookBase && !selectedBook.isBuiltin;
  // 世界观 id：优先从规则书 id 反查 WORLD_BOOK_MAP（题材书/底座书均命中真实世界观），再兜底底座；
  // 自定义规则书走 AI 匹配的底座 → 底座映射世界观
  const worldviewId =
    (resolvedBookId ? Object.entries(WORLD_BOOK_MAP).find(([, v]) => v === resolvedBookId)?.[0] : undefined) ||
    selectedPresetWorld?.id ||
    (isCustomBook ? worldviewIdForBase(inferWorldBase(selectedBook)) : undefined) ||
    selectedBook?.theme ||
    worldviewIdForBase(worldId) ||
    worldId ||
    "custom";
  const selectedAudience: WorldAudience | null = resolveEffectiveAudience({
    uiAudience: audienceFilter,
    topicAudience: topic?.audience,
    worldAudience: selectedPresetWorld?.gender ?? (selectedBook ? inferWorldBookAudience(selectedBook) : null),
  });

  const selectedTropeId = useUIStore.getState().selectedTropeId;

  // 开局规划（情感版：场景单选 + 避雷排除；其余女频题材：感情线比重 + 避雷排除）
  const effectiveAudience = selectedAudience ?? audienceFilter;
  const planConfig = topic ? getOpeningPlanConfig(topic.id, foundation.id, effectiveAudience) : null;
  const requestedScenePlan = planConfig && opts.openingSceneId
    ? getOpeningScenePlan(topic?.id, foundation.id, opts.openingSceneId, effectiveAudience)
    : null;
  const activeRomanceWeight = planConfig?.romanceWeights?.length
    ? getRomanceWeightOption(opts.openingRomanceWeight ?? planConfig.defaultRomanceWeight)
    : null;
  const isNoRomance = activeRomanceWeight?.id === "none";
  const cleanFlavorIds = planConfig && !isNoRomance
    ? sanitizeFlavorsForScene(opts.openingFlavorIds ?? [], requestedScenePlan, planConfig.flavors)
    : [];
  const activeFlavorTags = planConfig && !isNoRomance
    ? getOpeningFlavorTags(topic?.id, foundation.id, cleanFlavorIds, effectiveAudience)
    : [];
  const activeScenePlan =
    requestedScenePlan ??
    (planConfig && planConfig.scenes.length > 0 && (scenarioId === "ai" || scenarioId === "ai-random" || !scenarioId)
      ? pickScenePlanWithCooldown(planConfig, cleanFlavorIds, openingCooldown)
      : null);

  // 开局场景：默认 / 从列表选（显式 id）/ 随机 / AI 即兴
  const scenarioAudience = selectedAudience ?? audienceFilter;
  const rawScenarioPool = resolvedScenarioPool(topicSchemeId, worldId, scenarioAudience, selectedBook);
  const planMatchedScenarios = activeScenePlan?.seedIds?.length
    ? rawScenarioPool.filter((s) =>
        activeScenePlan.seedIds!.some((sid) => s.id === `topic:${topic?.id}:${sid}` || s.id.endsWith(`:${sid}`)),
      )
    : [];
  const scenarioPool = planMatchedScenarios.length > 0 ? planMatchedScenarios : rawScenarioPool;
  if (scenarioId === "random") {
    // 避开最近 6 条刚用过的预设开局，再按细分均衡抽
    const recentScenarios = new Set(
      openingCooldown.picks
        .filter((p) => p.kind === "scenario")
        .slice(-6)
        .map((p) => p.value),
    );
    const freshPool = scenarioPool.filter((s) => !recentScenarios.has(s.id));
    const picked = pickBalancedBySub(freshPool.length > 0 ? freshPool : scenarioPool);
    scenarioId = picked?.id ?? "ai-random";
  } else if (scenarioId === "ai") {
    scenarioId = "ai-random";
  }
  const selectedScenario = scenarioId
    ? getTopicOpeningScenario(topicSchemeId, scenarioId, worldId, scenarioAudience) ||
      useOnboardingStore.getState().getScenarioById(scenarioId) ||
      getWorldOpeningScenario(selectedBook, scenarioId) ||
      getCustomBookOpeningScenario(selectedBook, scenarioId)
    : undefined;
  // 主角卡：优先从 characters 查找完整设定，兜底查 cards；传给主角提示词与背景角色合成
  const charStore = useCharacterStore.getState();
  const selectedCharacter = characterId ? charStore.characters.find((c) => c.id === characterId) : undefined;
  const selectedCharacterCard = !selectedCharacter && characterId ? charStore.cards.find((c) => c.id === characterId) : undefined;
  const characterName = characterId
    ? selectedCharacter?.name ??
      selectedCharacterCard?.name ??
      (ui.selectedCharacterId === characterId ? ui.selectedCharacterName : null)
    : null;
  const characterProfile = selectedCharacter
    ? {
        name: selectedCharacter.name,
        appearance: selectedCharacter.appearance,
        personality: selectedCharacter.personality,
        background: selectedCharacter.background,
        tags: selectedCharacter.tags,
      }
    : selectedCharacterCard
      ? (() => {
          const parsed = parseCharacterCardContent(selectedCharacterCard.systemPrompt);
          const f = parsed.fields;
          return {
            name: selectedCharacterCard.name,
            appearance: f.appearance || "",
            personality: [f.personality || selectedCharacterCard.personality || selectedCharacterCard.description, f.triggers].filter(Boolean).join("；"),
            background: [f.background, f.want || selectedCharacterCard.scenario].filter(Boolean).join("；") || selectedCharacterCard.systemPrompt,
            tags: selectedCharacterCard.tags,
          };
        })()
      : null;
  const selectedMainEntry = mainEntryId
    ? selectedBook?.entries.find((e) => e.id === mainEntryId || e.title === mainEntryId)
    : null;
  const selectedMainEntryName = selectedMainEntry?.title ?? null;
  const selectedStylePresetName = explicitStylePresetId
    ? useGenerationStore.getState().presets.find((p) => p.id === explicitStylePresetId)?.name ?? null
    : null;
  const selectedWorldName = selectedPresetWorld?.name ?? selectedBook?.name ?? null;
  // 热梗/题材提示：经典模式用 uiStore 里记下的题材名与热梗 id；
  // 快速开始页在调用前写入同样的字段，两条入口共用同一份提示词

  // 主角性别：用户显式选择（男主/女主）优先于频道推断
  const explicitProtagonistGender: WorldAudience | null =
    opts.protagonistGender === "male" || opts.protagonistGender === "female"
      ? opts.protagonistGender
      : null;
  const protagonistAudience: WorldAudience | null = explicitProtagonistGender ?? selectedAudience;
  // 主角名：输入框 > 所选角色名 > 兜底。
  // 名字只做称呼；频道与性别已写在提示词里，不能因为名字气质反向改性别。
  const typedPlayerName = (opts.playerName || "").trim();
  const playerName = typedPlayerName || characterName || defaultPlayerNameForAudience(protagonistAudience);
  // 允许无角色/无场景/无模式直接开始：未选时用空 systemPrompt
  const isAIOpening = scenarioId === "ai-random";
  const hasFullSetup = characterId && scenarioId && mode;
  // AI 随机开局：不注入预设场景模板，只带叙事规则，开局由 AI 即兴生成
  const modePrompt = useOnboardingStore.getState().buildModePrompt(mode || "novel");
  const protagonistPrompt = buildProtagonistPrompt({
    playerName,
    typedName: !!typedPlayerName && !opts.playerNameIsGenerated,
    audience: protagonistAudience,
    characterBound: !!characterId && !!characterName,
    characterProfile,
    generatedName: !!opts.playerNameIsGenerated && !characterName,
  });
  // AI 开局只选一次题材引擎：系统提示与开局消息必须引用同一个，不能各自随机
  const effectiveTropeId =
    selectedTropeId ??
    (isAIOpening
      ? pickWeightedWithCooldown(
          getCompatibleTropes({ worldviewId, audience: selectedAudience }),
          (t) => t.id,
          "trope",
          openingCooldown,
        )?.id ?? null
      : null);
  // 每次 AI 开局附加一份全新的具体简报，避免同一提示词反复生成相似的“醒来/穿越”第一幕
  // AI 即兴时再真随机+衰减给一个细分方向（题材路径与「随便来一个」生效；「我的世界」不注入）
  const allSubOptions = topic ? subsForTopic(topic.id, foundation.id) : [];
  // 预览过舞台时，优先抽与预览舞台一致的细分方向，避免细分把预览舞台挤出池子
  const previewStageId = opts.draw?.stage.id;
  const previewSubs = previewStageId ? allSubOptions.filter((s) => s.stages?.includes(previewStageId)) : [];
  const subOptions = previewSubs.length > 0 ? previewSubs : allSubOptions;
  const openingSub =
    subOptions.length > 0
      ? pickWeightedWithCooldown(subOptions, (s) => s.id, "sub", openingCooldown)
      : undefined;
  // 叠加设定：选了重生/穿越/系统（或随机预览已带对应机制）就把对应项从「禁止模板开局」里放开
  const activeHookTropeIds = (opts.hookTropeIds ?? []).filter((id) => id && id !== effectiveTropeId);
  const drawHookIds = (opts.draw?.mechanics ?? [])
    .map((m) => (m.id === "rebirth" || m.id === "transmigration" || m.id === "system" ? m.id : undefined))
    .filter((id): id is "rebirth" | "transmigration" | "system" => !!id);
  const allowedHooks = [
    ...new Set(
      [
        ...activeHookTropeIds.map((id) => hookFromTropeId(id)?.id),
        hookFromTropeId(topic?.tropeId)?.id,
        ...drawHookIds,
      ].filter((id): id is "rebirth" | "transmigration" | "system" => !!id),
    ),
  ];
  // 舞台池：副本方向 > 开局规划场景 > 题材×背景 > 规则书 > 细分方向；提前解析 castPack 供开局简报分流生活化异动池
  const resolvedScopeBookId = resolvedBookId ?? (worldId ? WORLD_BOOK_MAP[worldId] : null);
  const castPackOverride = resolveCastPackOverride({
    topicId: topic?.id,
    bookId: resolvedScopeBookId,
  });
  // 无限流跨媒介副本方向：只有题材或热梗本身是无限流，或未选题材直接选无限底座时触发；规则怪谈/苟道流切无限底座不误劫持
  const isInfiniteFlow =
    effectiveTropeId === "infinite" || topic?.tropeId === "infinite" || (!topic && foundation.id === "infinite");
  const infiniteDraw = isInfiniteFlow
    ? drawInfiniteArchetype({ history: loadInfiniteWorldHistory() })
    : null;
  if (infiniteDraw) recordInfiniteArchetype(infiniteDraw.archetype.id);
  const infiniteArchetype = infiniteDraw?.archetype ?? null;
  const infiniteDirective = infiniteDraw
    ? formatInfiniteWorldDirective(infiniteDraw.archetype, infiniteDraw.excludedWorks)
    : "";
  // 非无限流题材：按同题材 14 天冷却记录排除近期用过的开局地点与主题（只做负向排除）
  const exclusionScope = topic?.label ?? selectedPresetWorld?.name ?? selectedBook?.name ?? foundation.id;
  const exclusionDirective = !isInfiniteFlow
    ? formatOpeningExclusionDirective(getExcludedLandedOpenings(openingCooldown, exclusionScope))
    : "";
  // 统一解析本次会话的随机舞台抽签：预览复用，普通开局现场抽一套（且与副本方向/开局规划场景/细分方向语义对齐）
  const preferredStages =
    infiniteArchetype?.stages ??
    (activeScenePlan?.stageId ? [activeScenePlan.stageId] : undefined) ??
    resolveStageScope({
      topicId: topic?.id,
      base: foundation.id,
      bookId: resolvedScopeBookId,
      subStages: openingSub?.stages,
      audience: effectiveAudience,
    });
  const rawSessionDraw =
    isRandomPreviewStart && opts.draw
      ? explicitProtagonistGender && opts.draw.protagonistGender !== explicitProtagonistGender
        ? { ...opts.draw, protagonistGender: explicitProtagonistGender }
        : opts.draw
      : resolveSessionDraw({
          worldBaseId: castWorldBaseId,
          audience: effectiveAudience,
          customGender: explicitProtagonistGender ?? undefined,
          genericOnly: castGenericOnly,
          draw: opts.draw,
          preferredStages,
          castPack: castPackOverride,
          romanceWeight: activeRomanceWeight?.id,
          avoidIds: cleanFlavorIds,
          // 非随机预览路径（用户定向选题材/规则书开局）不额外抽随机机制，避免后台 NPC 卡与主线割裂
          disableMechanics: !opts.draw,
        });
  // 场景专属舞台气质：如古代市井 / 书院不再沿用宅斗舞台的嫡庶、名声压力；古代日常/经营同理隔离宅斗压力
  const sessionDraw = activeScenePlan
    ? applySceneStageFocus(rawSessionDraw, activeScenePlan)
    : applyNeutralStageFocusForTopic(rawSessionDraw, topic?.id);
  const initialStageState = seedStageState(sessionDraw);
  const effectiveBriefCastPack =
    activeRomanceWeight?.id === "main"
      ? "romance"
      : activeRomanceWeight?.id === "none"
        ? (castPackOverride === "romance" ? null : (castPackOverride ?? (sessionDraw.castPack === "romance" ? null : sessionDraw.castPack)))
        : (castPackOverride ?? sessionDraw.castPack);
  const openingBrief = isAIOpening
    ? buildOpeningBrief({
        worldBaseId: foundation.id,
        audience: selectedAudience ?? null,
        cooldown: openingCooldown,
        sub: activeScenePlan ? undefined : openingSub,
        topicId: topic?.id ?? null,
        stageId: activeScenePlan?.stageId ?? sessionDraw.stage.id,
        scenePool: activeScenePlan?.briefPool ?? null,
        castPack: effectiveBriefCastPack,
        romanceWeight: activeRomanceWeight?.id ?? null,
        avoidIds: cleanFlavorIds,
      })
    : null;
  const openingPlanPrompt = formatOpeningPlanPrompt(activeScenePlan, activeFlavorTags, activeRomanceWeight);
  // 记进最近 8 条防重复记忆：下次开局不会给出同一份场景/处境/异动/关系组合
  if (openingBrief) rememberOpeningBrief(openingBrief);
  const tropeCheckIds = [effectiveTropeId, topic?.tropeId].filter((id): id is NonNullable<typeof id> => !!id);
  const allowBreakoff = tropeCheckIds.some((id) => id === "upgrade" || id === "comeback" || id === "palace");
  const allowExistingRelations = tropeCheckIds.some((id) =>
    ["romance", "marriage", "sweet", "palace", "era", "upgrade", "comeback", "power", "entertainment"].includes(id),
  );
  const openingBriefPrompt = openingBrief
    ? formatOpeningBrief(openingBrief, allowedHooks, { allowBreakoff, allowExistingRelations })
    : "";
  // 叠加设定提示：挂在题材引擎提示词后面，强调第一幕带出、但不喧宾夺主
  const hookLabelText = activeHookTropeIds
    .map((id) => STORY_HOOKS.find((hook) => hook.tropeId === id)?.label)
    .filter((label): label is string => !!label)
    .join("、");
  const hookPrompt =
    activeHookTropeIds.length > 0
      ? `【叠加设定】本故事在「${topic?.label ?? selectedWorldName ?? "这个故事"}」之外叠加以下设定，第一幕内必须出现，但不得喧宾夺主：\n` +
        activeHookTropeIds
          .map((id) => buildTropeSystemPrompt({ tropeId: id, worldviewId }))
          .filter(Boolean)
          .join("\n")
      : "";
  const tropePrompt = effectiveTropeId
    ? buildTropeSystemPrompt({
        tropeId: effectiveTropeId,
        worldviewId,
      })
    : isAIOpening
      ? buildHotTropeHint({
          audience: selectedAudience,
          worldName: selectedWorldName || "未知世界",
          worldviewId,
        })
      : "";
  const mainEntryPrompt = selectedMainEntry
    ? `【基础规则块·世界层】本次开局优先围绕「${selectedMainEntry.title}」展开。该条目仅定义世界基础规则与舞台，不要把它误当成题材；若与题材规则冲突，以题材规则为准。条目内容：${selectedMainEntry.content}`
    : selectedMainEntryName
      ? `【基础规则块·世界层】本次开局优先围绕「${selectedMainEntryName}」展开。该条目仅定义世界基础规则与舞台；若与题材规则冲突，以题材规则为准。`
      : "";
  const stylePrompt = selectedStylePresetName
    ? `【风格修饰】整体气质参考「${selectedStylePresetName}」，但不得覆盖世界规则、基础规则块和题材引擎。`
    : "";
  const systemPrompt = isAIOpening
    ? [mainEntryPrompt, modePrompt, protagonistPrompt, tropePrompt, hookPrompt, openingBriefPrompt, stylePrompt].filter(Boolean).join("\n\n")
    : selectedScenario && mode
      ? selectedScenario.systemPromptTemplate.replace("{characterName}", playerName) +
        (mainEntryPrompt ? "\n\n" + mainEntryPrompt : "") +
        (modePrompt ? "\n\n" + modePrompt : "") +
        "\n\n" + protagonistPrompt +
        (tropePrompt ? "\n\n" + tropePrompt : "") +
        (hookPrompt ? "\n\n" + hookPrompt : "") +
        (stylePrompt ? "\n\n" + stylePrompt : "")
      : hasFullSetup
        ? useOnboardingStore.getState().buildSystemPrompt(scenarioId as string, playerName, mode as "novel" | "player" | "custom")
        : "";
  // 自动匹配时 stylePresetId 保持为 null，发送链路会结合 stageState + genre + worldBase 动态解析预设与【题材文风】；
  // 这样后续切换预设或设成「文风空白」不会在 systemPrompt 里留下删不掉的旧文风。
  const storyStylePresetId: string | null = explicitStylePresetId;
  stylePresetId = storyStylePresetId;
  // 随机预览开局（opts.draw）把舞台当硬约束；普通开局提供轻量、按套系匹配且已洗牌的背景参照
  const stageBriefPrompt = opts.draw
    ? formatStageOpeningBrief(sessionDraw)
    : formatStageBackgroundBrief(sessionDraw, initialStageState);
  const finalSystemPrompt = [systemPrompt, openingPlanPrompt, infiniteDirective, exclusionDirective, stageBriefPrompt]
    .filter(Boolean)
    .join("\n\n");
  // 开局开场消息：选中开局场景时，按场景设定自动发送给 AI 作为第一条消息
  const mainEntryOpeningDirective = selectedMainEntryName
    ? `\n\n【基础规则块】第一幕优先从「${selectedMainEntryName}」切入。`
    : "";
  const styleOpeningDirective = selectedStylePresetName
    ? `\n\n【风格】以「${selectedStylePresetName}」作为气质修饰。`
    : "";
  const tropeOpeningDirective = buildTropeOpeningDirective({ tropeId: effectiveTropeId, worldviewId });
  const hookOpeningTail = hookLabelText ? `\n\n本次叠加设定：${hookLabelText}，第一幕内自然带出。` : "";
  const stageOpeningTail = opts.draw ? stageOpeningDirective(sessionDraw, initialStageState) : "";
  const openingMessage = isAIOpening
    ? useOnboardingStore.getState().buildAIOpeningMessage(selectedWorldName || "未知世界", playerName, mode || "novel", selectedAudience, effectiveTropeId, worldviewId, !!tropePrompt)
      + (openingBrief ? openingBriefDirective(openingBrief) : "")
      + mainEntryOpeningDirective + styleOpeningDirective + hookOpeningTail + stageOpeningTail
    : selectedScenario
      ? selectedScenario.openingMessage.replace("{characterName}", playerName) + mainEntryOpeningDirective + tropeOpeningDirective + styleOpeningDirective + hookOpeningTail + stageOpeningTail
      : scenarioId
        ? useOnboardingStore.getState().buildOpeningMessage(scenarioId, playerName) + mainEntryOpeningDirective + tropeOpeningDirective + styleOpeningDirective + hookOpeningTail + stageOpeningTail
        : "";

  const now = Date.now();
  const defaultThinking = useUIStore.getState().defaultThinkingLevel;
  const session = {
    id: crypto.randomUUID(),
    title: playerName ? playerName + "的冒险" : "新冒险",
    systemPrompt: finalSystemPrompt,
    providerId: useProviderStore.getState().activeProviderId || "",
    model: useProviderStore.getState().activeModel || "",
    thinkingEnabled: defaultThinking !== "off",
    thinkingLevel: defaultThinking,
    kind: "adventure" as const,
    // 文风/视角随故事保存（简洁与经典一致）；自动匹配已解析为具体预设
    stylePresetId: storyStylePresetId,
    // 底座随故事写死：开了 B 故事再回 A 故事不会串用 B 的规则书；没有规则书就是空白
    worldBookId: resolvedBookId ?? "blank",
    // 排版（0.3.5）：新故事默认开
    formatEnabled: true,
    // 规范 UR5：写入本次实际题材名（"随便来一个"时就是抽中的那个）
    genre: topic?.label ?? selectedPresetWorld?.name ?? null,
    // 叙事节奏（0.3.6）：第 1 卷从「熟悉」开始，叠加设定（重生 / 穿越 / 系统）记在 hooks 里
    pacing: defaultPacing(1, allowedHooks),
    createdAt: now,
    updatedAt: now,
  };

  // 开局全部设置完成后才激活所选规则书
  if (resolvedBookId) {
    await worldState.setActiveBook(resolvedBookId);
  } else {
    await worldState.deactivateAllBooks();
  }

  useSessionStore.getState().add(session);
  // 记录本局实际抽选的开局维度到持久化冷却历史（跨刷新/新开话题生效）
  const picksToRecord: Array<{ kind: OpeningPickKind; value: string }> = [];
  if (topic?.id) picksToRecord.push({ kind: "topic", value: topic.id });
  if (activeScenePlan?.id) picksToRecord.push({ kind: "sub", value: `plan:${activeScenePlan.id}` });
  else if (openingSub?.id) picksToRecord.push({ kind: "sub", value: openingSub.id });
  if (effectiveTropeId) picksToRecord.push({ kind: "trope", value: effectiveTropeId });
  if (selectedScenario?.id) picksToRecord.push({ kind: "scenario", value: selectedScenario.id });
  if (openingBrief?.scene) picksToRecord.push({ kind: "scene", value: openingBrief.scene });
  if (openingBrief?.situation) picksToRecord.push({ kind: "situation", value: openingBrief.situation });
  if (openingBrief?.incident) picksToRecord.push({ kind: "incident", value: openingBrief.incident });
  if (openingBrief?.relation) picksToRecord.push({ kind: "relation", value: openingBrief.relation });
  if (openingBrief?.plotGene?.id) picksToRecord.push({ kind: "plotGene", value: openingBrief.plotGene.id });
  if (picksToRecord.length > 0) recordOpeningPicks(picksToRecord);
  // 抽到的舞台落成会话级局势/氛围：后续每轮由锚点注入
  try {
    await saveStageState(session.id, initialStageState);
  } catch (e) {
    console.error("[stage] 局势落库失败:", e);
  }
  // 激活新创建的会话，让 DialogueNovel/useChat 能正确加载
  useSessionStore.getState().setActive(session.id);
  const activeHookLabels = hookLabelText ? hookLabelText.split("、").filter(Boolean) : [];
  const voiceMode = resolveStoryVoiceMode({
    genre: topic?.label ?? selectedPresetWorld?.name ?? foundation.label,
    worldBaseId: foundation.id,
    hooks: [
      ...activeHookLabels,
      ...(effectiveTropeId === "transmigration" ? ["穿越"] : effectiveTropeId === "system" ? ["系统"] : []),
    ],
    isInfinite: isInfiniteFlow,
  });
  const castOrigins = assignCastOriginLayers(voiceMode, sessionDraw.cast);
  const heroIdentityPart = characterProfile?.background || characterProfile?.personality || openingBrief?.situation || "";
  const heroLocationPart = openingBrief?.scene
    ? infiniteArchetype
      ? `${infiniteArchetype.label}副本 · ${openingBrief.scene}`
      : openingBrief.scene
    : infiniteArchetype
      ? `${infiniteArchetype.label}副本`
      : "";
  const openingGoalOrIncident = openingBrief?.incident || (openingBrief?.situation && openingBrief.situation !== heroIdentityPart ? openingBrief.situation : "");
  const structuredBriefPremise = [
    heroIdentityPart ? `身份处境：${heroIdentityPart}` : "",
    heroLocationPart ? `所在位置：${heroLocationPart}` : "",
    openingGoalOrIncident ? `眼前异动：${openingGoalOrIncident}` : "",
  ]
    .filter(Boolean)
    .join("；");
  const rawHeroPremise =
    structuredBriefPremise ||
    selectedScenario?.description ||
    getStagePreviewCopy(sessionDraw.stage.id).intro ||
    topic?.description ||
    foundation.description;
  const heroPremiseClean = rawHeroPremise.replace(/\s+/g, " ").trim();
  const heroPremise = heroPremiseClean.length > 130 ? `${heroPremiseClean.slice(0, 130).trimEnd()}…` : heroPremiseClean;
  ui.setPendingHeroIntro({
    sessionId: session.id,
    name: playerName,
    genderLabel: protagonistAudience === "female" ? "女主" : protagonistAudience === "male" ? "男主" : "主角",
    worldLabel: foundation.label,
    genreLabel: topic?.label ?? sessionDraw.stage.label ?? selectedPresetWorld?.name ?? selectedBook?.name ?? "新故事",
    perspectiveLabel: mode === "player" ? "亲历视角" : "小说视角",
    premise: heroPremise,
  });
  ui.resetOnboarding();
  ui.setAppPhase("dialogue");
  if (openingMessage) {
    ui.setPendingOpeningMessage(openingMessage);
  }
  const selectedBookScopes = selectedBook
    ? resolveActiveWorldScopes(selectedBook, { systemPrompt: finalSystemPrompt })
    : {};
  const activeBookEntries = selectedBook
    ? filterEntriesByWorldScopes(selectedBook.entries, selectedBookScopes, { excludeUnresolvedExclusive: true })
    : [];
  const coreBookEntries = activeBookEntries.filter((e) => {
    if (e.constant) return true;
    const scope = getEntryExclusiveScope(e);
    return Boolean(scope && selectedBookScopes[scope.group] === scope.tag);
  });
  const summaryEntries = (coreBookEntries.length > 0 ? coreBookEntries : activeBookEntries).slice(0, 4);
  const worldSummary = summaryEntries
    .map((e) => `${e.title}：${e.content.replace(/\s+/g, " ").trim().slice(0, 80)}`)
    .join("；")
    .slice(0, 400);
  const openingPlanSummary = summarizeOpeningPlanForCast(activeScenePlan, activeFlavorTags, activeRomanceWeight);
  const openingSummary = [
    openingPlanSummary,
    selectedScenario
      ? `${selectedScenario.name}：${selectedScenario.description}`
      : openingBrief
        ? `${openingBrief.scene}；${openingBrief.situation}；${openingBrief.incident}`
        : "",
    infiniteArchetype ? `副本方向：${infiniteArchetype.label}` : "",
  ]
    .filter(Boolean)
    .join("；") || undefined;
  const protagonistSummary = [
    `主角名「${playerName}」`,
    characterProfile?.personality ? `性格：${characterProfile.personality.slice(0, 50)}` : "",
    characterProfile?.background ? `背景：${characterProfile.background.slice(0, 70)}` : "",
  ]
    .filter(Boolean)
    .join("；")
    .slice(0, 180);
  const storyContext: StoryCardContext = {
    worldName: selectedBook?.name ?? selectedWorldName ?? undefined,
    worldSummary: worldSummary || undefined,
    genre: topic?.label ?? selectedPresetWorld?.name ?? undefined,
    hooks: activeHookLabels.length > 0 ? activeHookLabels : undefined,
    openingSummary,
    protagonist: protagonistSummary || undefined,
    voiceMode: voiceMode ?? undefined,
    castOrigins,
  };
  const castJob: PendingCastJob = {
    sessionId: session.id,
    worldBaseId: castWorldBaseId,
    worldBookId: resolvedBookId ?? null,
    storyContext,
    castOrigins,
    genericOnly: castGenericOnly,
    // 频道决定抽取池：女频题材即使页面上选的是「全部」，也按题材自身频道抽
    audience: effectiveAudience,
    customGender: explicitProtagonistGender ?? undefined,
    draw: sessionDraw,
    preferredStages: isRandomPreviewStart ? [sessionDraw.stage.id] : preferredStages,
    castPack: isRandomPreviewStart ? sessionDraw.castPack : castPackOverride,
    romanceWeight: isRandomPreviewStart ? sessionDraw.romanceWeight : activeRomanceWeight?.id,
    avoidIds: isRandomPreviewStart ? undefined : cleanFlavorIds,
    disableMechanics: !opts.draw,
  };
  if (openingMessage) {
    // 有首幕自动发送时，等首幕正文落地后再收编首幕人物并合成角色池，首轮推荐也等合成完成后再显示
    pendingCastJobs.set(session.id, castJob);
  } else {
    void executeCastJob(castJob).catch((e) => console.error("[cast] 后台生成主要角色失败:", e));
  }
  return session.id;
}

/** 当前题材/世界对应的开局场景池（随机与“从列表选”共用） */
function resolvedScenarioPool(
  topicSchemeId: string | null,
  worldId: string | undefined,
  audience: "all" | "male" | "female",
  book: WorldBook | null,
) {
  if (book && !book.isBuiltin) {
    const custom = getCustomBookOpeningScenarios(book);
    if (custom.length > 0) return custom;
  }
  return getTopicOpeningScenarios(topicSchemeId, worldId, audience);
}

/** “随便来一个”：频道、题材、世界、基础规则块全部随机，开局交给 AI 即兴（不再抽预设场景冒充随机） */
function resolveRandomSetup(
  filter: "all" | "male" | "female",
  draw?: SessionDraw,
  cooldown?: StoredOpeningCooldown,
) {
  const worldStore = useWorldStore.getState();
  const books = worldStore.books;
  const topicPool = getTopicSchemesByAudience(filter);
  // 新故事页已预览过舞台：优先选同一底座的题材，避免"预览修仙、开局现代"
  const previewBase: string | undefined = draw ? draw.stage.base : undefined;
  const topicBases = (t: (typeof topicPool)[number]): string[] => [t.worldBaseId, ...t.expandableWorldBaseIds];
  // 先找「某个背景的舞台池里含预览舞台」且配角套系不与预览冲突的题材，
  // 避免预览「古代宅门（权谋/幕后流）」却配到「情感婚恋（覆写 romance）」导致开局被静默重抽
  const stageMatched = draw
    ? topicPool.filter((t) => topicBases(t).some((base) => topicStageScope(t.id, base)?.includes(draw.stage.id)))
    : [];
  const packMatched = draw
    ? stageMatched.filter((t) => {
        const override = resolveCastPackOverride({ topicId: t.id });
        return !override || override === draw.castPack;
      })
    : [];
  const baseMatched = previewBase ? topicPool.filter((t) => topicBases(t).includes(previewBase)) : [];
  const topicCandidates =
    packMatched.length > 0
      ? packMatched
      : stageMatched.length > 0
        ? stageMatched
        : baseMatched.length > 0
          ? baseMatched
          : topicPool;
  const topic = cooldown
    ? pickWeightedWithCooldown(topicCandidates, (t) => t.id, "topic", cooldown)
    : pickRandom(topicCandidates);
  if (!topic) return null;

  // 通用题材在“全部”下随机定频道；专属题材强制使用自己的频道，避免女频题材生成男主
  let audience: "male" | "female" =
    filter === "male" || filter === "female" ? filter : randomAudience();
  if (topic.audience === "male" || topic.audience === "female") audience = topic.audience;
  // 预览过的主角性别优先，保证看到的和开局一致
  if (draw) audience = draw.protagonistGender === "female" ? "female" : "male";

  const allBases = [topic.worldBaseId, ...topic.expandableWorldBaseIds];
  // 预览的舞台底座可用时锁定它，让规则书/世界观与预览一致
  // 锁定背景：预览舞台自身底座可用且池子收得下它时优先；否则找「舞台池含预览舞台」的背景
  // （如末世舞台挂在末世题材的「现代」背景下）；都没有时退回预览底座
  const scopeAccepts = (base: string) => {
    const scope = topicStageScope(topic.id, base);
    return !scope || (!!draw && scope.includes(draw.stage.id));
  };
  const ownBaseOk = !!previewBase && allBases.includes(previewBase as (typeof allBases)[number]);
  const scopedBase = draw ? allBases.find((base) => topicStageScope(topic.id, base)?.includes(draw.stage.id)) : undefined;
  const lockedBase =
    (ownBaseOk && scopeAccepts(previewBase!) ? (previewBase as (typeof allBases)[number]) : undefined) ??
    scopedBase ??
    (ownBaseOk ? (previewBase as (typeof allBases)[number]) : undefined);
  const worldBaseId = lockedBase ?? pickRandom(allBases) ?? topic.worldBaseId;
  const foundation = getWorldFoundation(worldBaseId);
  const bookId =
    resolveTopicWorldBookId(topic, worldBaseId) ||
    books.find((b) => b.id === worldBaseId || b.theme === worldBaseId)?.id;

  const ui = useUIStore.getState();
  ui.setSelectedTopicScheme(topic.id, topic.label);
  ui.setSelectedWorld(worldBaseId, foundation.label);
  ui.setSelectedTrope(topic.tropeId, topic.label);
  ui.setOnboardingAudience(audience);

  // 随机开局不偷偷绑定角色卡：避免用户已填名字却被塞进另一张卡的性别/背景
  ui.setSelectedCharacter(null, null);

  const selectedWorldBook = bookId ? books.find((b) => b.id === bookId) || null : null;
  const mainEntries = pickMainEntries(selectedWorldBook);
  const pickedMainEntry = pickRandom(mainEntries);
  ui.setSelectedMainEntry(pickedMainEntry?.id ?? null, pickedMainEntry?.title ?? null);

  // 文风留空 → startAdventure 按题材做真正的自动匹配；不再 Math.random 抽一个
  ui.setSelectedStylePreset(null, null);
  // “随便来一个”就是 AI 即兴第一幕；预设“随机场景”只属于“开局场景”里的单独选项
  ui.setSelectedScenario("ai-random", "AI 随机开局");

  return {
    worldId: worldBaseId,
    topicSchemeId: topic.id,
    mainEntryId: pickedMainEntry?.id ?? null,
    stylePresetId: null,
    characterId: null,
    scenarioId: "ai-random" as const,
  };
}
