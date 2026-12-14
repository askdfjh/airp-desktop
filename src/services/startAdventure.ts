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
import { buildHotTropeHint, buildTropeOpeningDirective, buildTropeSystemPrompt, pickRandomCompatibleTrope } from "@/lib/popularTropes";
import { getTopicOpeningScenario, getTopicOpeningScenarios } from "@/lib/topicOpenings";
import { pickBalancedBySub, subsForTopic } from "@/lib/topicBases";
import { hookFromTropeId, STORY_HOOKS } from "@/lib/storyHooks";
import { getTopicScheme, getTopicSchemesByAudience } from "@/lib/topicSchemes";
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
import { buildOpeningBrief, formatOpeningBrief, openingBriefDirective, pickRandom, randomAudience, rememberOpeningBrief } from "@/lib/openingRandomizer";
import { defaultPacing } from "@/lib/pacing";
import { resolveAutoStylePresetId } from "@/lib/styleMatcher";
import { autoGenerateCast } from "@/lib/randomness/autoCast";
import type { SessionDraw } from "@/lib/randomness/draw";
import { formatStageOpeningBrief, seedStageState, stageOpeningDirective } from "@/lib/randomness/stageState";
import { saveStageState } from "@/lib/db";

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
  /** 开局场景；"random" = 从当前题材的开局池随机，"ai" = AI 即兴 */
  scenarioId?: string | "random" | "ai";
  /** 新故事页预览过的抽取结果（"随便来一个"时使用），避免预览与真正生成不一致 */
  draw?: SessionDraw;
  /** 叠加设定（热梗 id：reincarnation / transmigration / system） */
  hookTropeIds?: string[];
}

/**
 * 开始一个新故事（规范 UI3-2）。
 * 内容原样搬自 OnboardingFlow.handleComplete：组装开局提示词 → 创建会话 → 绑定世界与角色 → 设置开局消息 → 进入对话。
 * 经典模式（OnboardingFlow）与快速开始页共用本函数，保证两条入口的开局结果一致。
 * @returns 新会话 id
 */
export async function startAdventure(opts: StartAdventureOptions): Promise<string> {
  const ui = useUIStore.getState();
  const isSimple = ui.uiMode === "simple";

  // ===== “随便来一个”：频道、题材、世界、基础规则块随机；第一幕交给 AI 即兴 =====
  let worldId = opts.worldId;
  let topicSchemeId = opts.topicSchemeId ?? null;
  let mainEntryId = opts.mainEntryId ?? null;
  let stylePresetId = opts.stylePresetId ?? null;
  let characterId = opts.characterId ?? null;
  let mode: "player" | "novel" | "custom" | null = opts.mode === undefined ? "player" : opts.mode;
  let scenarioId = opts.scenarioId;
  let audienceFilter = ui.onboardingAudience;

  if (worldId === "random") {
    const resolved = resolveRandomSetup(ui.onboardingAudience, opts.draw);
    if (!resolved) throw new Error("没有可用的题材，无法随机开局");
    worldId = resolved.worldId;
    topicSchemeId = resolved.topicSchemeId;
    mainEntryId = resolved.mainEntryId;
    stylePresetId = resolved.stylePresetId;
    characterId = resolved.characterId;
    scenarioId = resolved.scenarioId;
    mode = "player";
    // 随机开局会改写频道；重新读 store，避免继续用上面的旧快照
    audienceFilter = useUIStore.getState().onboardingAudience;
    // 经典界面沿用原行为；简洁界面的视角随故事走，不在这里改全局文风
    if (!isSimple) useGenerationStore.getState().setActivePreset("player-control");
  }

  // 视角为玩家视角时：经典模式沿用原行为切到 player-control；简洁模式稍后写入会话
  if (!isSimple && mode === "player" && useGenerationStore.getState().activePresetId !== "player-control") {
    useGenerationStore.getState().setActivePreset("player-control");
  }

  // V2：简洁界面的文风/视角跟着故事走；文风解析在频道确定后进行（自动匹配需要题材/频道）

  const worldState = useWorldStore.getState();
  // 规则书激活推迟到这里（最后一步点“开始”才执行）：中途退出开局流程不改变任何世界状态。
  // 规则书解析：默认底座用题材书（优先）→ 底座书兜底；切到扩展底座时用该底座书
  const foundation = getWorldFoundation(worldId);
  const topic = getTopicScheme(topicSchemeId);
  const baseBookId = foundation.builtinBookId;
  const resolvedBookId =
    (worldId === topic?.worldBaseId ? topic?.worldBookId ?? baseBookId : baseBookId) ||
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

  // 文风：玩家视角固定 player-control；其余“自动匹配”按题材精确映射，不再随机抽预设。
  // 用户显式选的文风优先，两套界面都写入故事，正文提示词与采样参数同源。
  const storyStylePresetId: string | null =
    mode === "player"
      ? "player-control"
      : stylePresetId ||
        resolveAutoStylePresetId({
          topicSchemeId,
          tropeId: selectedTropeId,
          genre: topic?.label ?? selectedPresetWorld?.name ?? selectedBook?.name,
          worldId,
          mode,
        });
  stylePresetId = storyStylePresetId;

  // 开局场景：默认 / 从列表选（显式 id）/ 随机 / AI 即兴
  const scenarioAudience = selectedAudience ?? audienceFilter;
  const scenarioPool = resolvedScenarioPool(topicSchemeId, worldId, scenarioAudience, selectedBook);
  if (scenarioId === "random") {
    // 按细分均衡抽：某个细分的条目再多，也不会把「随机一个」全占掉
    const picked = pickBalancedBySub(scenarioPool);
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
  // 主角卡名：按 id 从角色库反查（经典模式此前由选择时写入 uiStore，改名后以库内最新名称为准）
  const characterName = characterId
    ? useCharacterStore.getState().characters.find((c) => c.id === characterId)?.name ??
      (ui.selectedCharacterId === characterId ? ui.selectedCharacterName : null)
    : null;
  const selectedMainEntry = mainEntryId
    ? selectedBook?.entries.find((e) => e.id === mainEntryId || e.title === mainEntryId)
    : null;
  const selectedMainEntryName = selectedMainEntry?.title ?? null;
  const selectedStylePresetName = stylePresetId
    ? useGenerationStore.getState().presets.find((p) => p.id === stylePresetId)?.name ?? null
    : null;
  const selectedWorldName = selectedPresetWorld?.name ?? selectedBook?.name ?? null;
  // 热梗/题材提示：经典模式用 uiStore 里记下的题材名与热梗 id；
  // 快速开始页在调用前写入同样的字段，两条入口共用同一份提示词

  // 主角名：输入框 > 所选角色名 > 兜底。
  // 名字只做称呼；频道与性别已写在提示词里，不能因为名字气质反向改性别。
  const typedPlayerName = (opts.playerName || "").trim();
  const playerName = typedPlayerName || characterName || defaultPlayerNameForAudience(selectedAudience);
  // 允许无角色/无场景/无模式直接开始：未选时用空 systemPrompt
  const isAIOpening = scenarioId === "ai-random";
  const hasFullSetup = characterId && scenarioId && mode;
  // AI 随机开局：不注入预设场景模板，只带叙事规则，开局由 AI 即兴生成
  const modePrompt = useOnboardingStore.getState().buildModePrompt(mode || "novel");
  const protagonistPrompt = buildProtagonistPrompt({
    playerName,
    typedName: !!typedPlayerName && !opts.playerNameIsGenerated,
    audience: selectedAudience,
    characterBound: !!characterId && !!characterName,
    generatedName: !!opts.playerNameIsGenerated && !characterName,
  });
  // AI 开局只选一次题材引擎：系统提示与开局消息必须引用同一个，不能各自随机
  const effectiveTropeId =
    selectedTropeId ??
    (isAIOpening
      ? pickRandomCompatibleTrope({ worldviewId, audience: selectedAudience })?.id ?? null
      : null);
  // 每次 AI 开局附加一份全新的具体简报，避免同一提示词反复生成相似的“醒来/穿越”第一幕
  // AI 即兴时再随机给一个细分方向（题材路径与「随便来一个」生效；「我的世界」不注入）
  const subOptions = topic ? subsForTopic(topic.id, foundation.id) : [];
  const openingSub = subOptions.length > 0 ? subOptions[Math.floor(Math.random() * subOptions.length)] : undefined;
  // 叠加设定：选了重生/穿越/系统就把对应项从「禁止模板开局」里放开
  const activeHookTropeIds = (opts.hookTropeIds ?? []).filter((id) => id && id !== effectiveTropeId);
  const allowedHooks = [
    ...activeHookTropeIds.map((id) => hookFromTropeId(id)?.id),
    hookFromTropeId(topic?.tropeId)?.id,
  ].filter((id): id is "rebirth" | "transmigration" | "system" => !!id);
  const openingBrief = isAIOpening
    ? buildOpeningBrief({
        worldBaseId: foundation.id,
        audience: selectedAudience ?? randomAudience(),
        sub: openingSub,
      })
    : null;
  // 记进最近 8 条防重复记忆：下次开局不会给出同一份场景/处境/异动/关系组合
  if (openingBrief) rememberOpeningBrief(openingBrief);
  const openingBriefPrompt = openingBrief ? formatOpeningBrief(openingBrief, allowedHooks) : "";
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
  // 随机开局抽到的舞台是硬参数：写进系统提示，第一幕必须落在它的资源与压力上
  const stageBriefPrompt = opts.draw ? formatStageOpeningBrief(opts.draw) : "";
  const finalSystemPrompt = stageBriefPrompt
    ? [stageBriefPrompt, systemPrompt].filter(Boolean).join("\n\n")
    : systemPrompt;
  // 开局开场消息：选中开局场景时，按场景设定自动发送给 AI 作为第一条消息
  const mainEntryOpeningDirective = selectedMainEntryName
    ? `\n\n【基础规则块】第一幕优先从「${selectedMainEntryName}」切入。`
    : "";
  const styleOpeningDirective = selectedStylePresetName
    ? `\n\n【风格】以「${selectedStylePresetName}」作为气质修饰。`
    : "";
  const tropeOpeningDirective = buildTropeOpeningDirective({ tropeId: effectiveTropeId, worldviewId });
  const hookOpeningTail = hookLabelText ? `\n\n本次叠加设定：${hookLabelText}，第一幕内自然带出。` : "";
  const stageOpeningTail = opts.draw ? stageOpeningDirective(opts.draw) : "";
  const openingMessage = isAIOpening
    ? useOnboardingStore.getState().buildAIOpeningMessage(selectedWorldName || "未知世界", playerName, mode || "novel", selectedAudience, effectiveTropeId, worldviewId)
      + (openingBrief ? openingBriefDirective(openingBrief) : "")
      + mainEntryOpeningDirective + styleOpeningDirective + hookOpeningTail + stageOpeningTail
    : selectedScenario
      ? selectedScenario.openingMessage.replace("{characterName}", playerName) + mainEntryOpeningDirective + tropeOpeningDirective + styleOpeningDirective + hookOpeningTail + stageOpeningTail
      : scenarioId
        ? useOnboardingStore.getState().buildOpeningMessage(scenarioId, playerName) + mainEntryOpeningDirective + tropeOpeningDirective + styleOpeningDirective + hookOpeningTail + stageOpeningTail
        : "";

  const now = Date.now();
  const session = {
    id: crypto.randomUUID(),
    title: playerName ? playerName + "的冒险" : "新冒险",
    systemPrompt: finalSystemPrompt,
    providerId: useProviderStore.getState().activeProviderId || "",
    model: useProviderStore.getState().activeModel || "",
    thinkingEnabled: true,
    thinkingLevel: "auto" as const,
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
  // 抽到的舞台落成会话级局势：资源/压力/筹码从这里开始被跟踪，每轮由局势锚点注入
  if (opts.draw) {
    try {
      await saveStageState(session.id, seedStageState(opts.draw));
    } catch (e) {
      console.error("[stage] 局势落库失败:", e);
    }
  }
  // 激活新创建的会话，让 DialogueNovel/useChat 能正确加载
  useSessionStore.getState().setActive(session.id);
  ui.resetOnboarding();
  ui.setAppPhase("dialogue");
  if (openingMessage) {
    ui.setPendingOpeningMessage(openingMessage);
  }
  // 主要角色默认后台生成：不阻塞第一幕；未配置服务商或生成失败都不影响开局
  const providerState = useProviderStore.getState();
  const castProvider = providerState.providers.find((p) => p.id === providerState.activeProviderId);
  const castConnection =
    castProvider?.baseUrl && castProvider.apiKey
      ? {
          baseUrl: castProvider.baseUrl,
          apiKey: castProvider.apiKey,
          model: providerState.activeModel || castProvider.models?.[0] || "",
        }
      : null;
  void autoGenerateCast({
    connection: castConnection,
    sessionId: session.id,
    worldBaseId: castWorldBaseId,
    genericOnly: castGenericOnly,
    // 频道决定抽取池：女频题材即使页面上选的是「全部」，也按题材自身频道抽
    audience: selectedAudience ?? audienceFilter,
    // 新故事页预览过的抽取结果直接复用，保证预览与角色卡是同一套
    draw: opts.draw,
  }).catch((e) => console.error("[cast] 后台生成主要角色失败:", e));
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
function resolveRandomSetup(filter: "all" | "male" | "female", draw?: SessionDraw) {
  const worldStore = useWorldStore.getState();
  const books = worldStore.books;
  const topicPool = getTopicSchemesByAudience(filter);
  // 新故事页已预览过舞台：优先选同一底座的题材，避免"预览修仙、开局现代"
  const previewBase: string | undefined = draw ? draw.stage.base : undefined;
  const matched = previewBase
    ? topicPool.filter(
        (t) =>
          t.worldBaseId === previewBase ||
          (t.expandableWorldBaseIds as readonly string[]).includes(previewBase),
      )
    : [];
  const topic = pickRandom(matched.length > 0 ? matched : topicPool);
  if (!topic) return null;

  // 通用题材在“全部”下随机定频道；专属题材强制使用自己的频道，避免女频题材生成男主
  let audience: "male" | "female" =
    filter === "male" || filter === "female" ? filter : randomAudience();
  if (topic.audience === "male" || topic.audience === "female") audience = topic.audience;
  // 预览过的主角性别优先，保证看到的和开局一致
  if (draw) audience = draw.protagonistGender === "female" ? "female" : "male";

  const allBases = [topic.worldBaseId, ...topic.expandableWorldBaseIds];
  // 预览的舞台底座可用时锁定它，让规则书/世界观与预览一致
  const lockedBase =
    previewBase && allBases.includes(previewBase as (typeof allBases)[number])
      ? (previewBase as (typeof allBases)[number])
      : undefined;
  const worldBaseId = lockedBase ?? pickRandom(allBases) ?? topic.worldBaseId;
  const foundation = getWorldFoundation(worldBaseId);
  const baseBookId = foundation.builtinBookId;
  const bookId =
    (worldBaseId === topic.worldBaseId ? topic.worldBookId ?? baseBookId : baseBookId) ||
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
