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
import { buildHotTropeHint, buildTropeOpeningDirective, buildTropeSystemPrompt } from "@/lib/popularTropes";
import { getTopicOpeningScenario, getTopicOpeningScenarios } from "@/lib/topicOpenings";
import { getTopicScheme, getTopicSchemesByAudience } from "@/lib/topicSchemes";
import { getWorldFoundation } from "@/lib/worldFoundations";
import { inferWorldBase } from "@/lib/worldBaseMatch";
import { pickMainEntries, worldviewIdForBase } from "@/components/Onboarding/onboardingHelpers";
import {
  buildProtagonistPrompt,
  defaultPlayerNameForAudience,
  inferWorldBookAudience,
  type WorldAudience,
} from "@/lib/worldAudience";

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
  /** 开局场景；"random" = 从当前题材的开局池随机，"ai" = AI 即兴 */
  scenarioId?: string | "random" | "ai";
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

  // ===== “随便来一个”：复用原随机开局逻辑（世界、主角、场景随机；视角固定玩家视角） =====
  let worldId = opts.worldId;
  let topicSchemeId = opts.topicSchemeId ?? null;
  let mainEntryId = opts.mainEntryId ?? null;
  let stylePresetId = opts.stylePresetId ?? null;
  let characterId = opts.characterId ?? null;
  let mode: "player" | "novel" | "custom" | null = opts.mode === undefined ? "player" : opts.mode;
  let scenarioId = opts.scenarioId;

  if (worldId === "random") {
    const resolved = resolveRandomSetup(ui.onboardingAudience);
    if (!resolved) throw new Error("没有可用的题材，无法随机开局");
    worldId = resolved.worldId;
    topicSchemeId = resolved.topicSchemeId;
    mainEntryId = resolved.mainEntryId;
    stylePresetId = resolved.stylePresetId;
    characterId = resolved.characterId;
    scenarioId = resolved.scenarioId;
    mode = "player";
    // 经典界面沿用原行为；简洁界面的视角随故事走，不在这里改全局文风
    if (!isSimple) useGenerationStore.getState().setActivePreset("player-control");
  }

  // 视角为玩家视角时：经典模式沿用原行为切到 player-control；简洁模式稍后写入会话
  if (!isSimple && mode === "player" && useGenerationStore.getState().activePresetId !== "player-control") {
    useGenerationStore.getState().setActivePreset("player-control");
  }

  // V2：简洁界面的文风/视角跟着故事走
  let storyStylePresetId: string | null = null;
  if (isSimple) {
    if (mode === "player") {
      storyStylePresetId = "player-control";
    } else {
      const autoPool = useGenerationStore.getState().presets.filter((p) =>
        ["balanced", "creative", "roleplay", "longform", "stable"].includes(p.id),
      );
      storyStylePresetId = stylePresetId || autoPool[Math.floor(Math.random() * autoPool.length)]?.id || null;
    }
    stylePresetId = storyStylePresetId;
  }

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
  const selectedAudience: WorldAudience | null =
    ui.onboardingAudience === "male" || ui.onboardingAudience === "female"
      ? ui.onboardingAudience
      : selectedPresetWorld?.gender ?? (selectedBook ? inferWorldBookAudience(selectedBook) : null);

  // 开局场景：默认 / 从列表选（显式 id）/ 随机 / AI 即兴
  const scenarioPool = resolvedScenarioPool(topicSchemeId, worldId, ui.onboardingAudience, selectedBook);
  if (scenarioId === "random") {
    const picked = scenarioPool[Math.floor(Math.random() * scenarioPool.length)];
    scenarioId = picked?.id ?? "ai-random";
  } else if (scenarioId === "ai") {
    scenarioId = "ai-random";
  }
  const selectedScenario = scenarioId
    ? getTopicOpeningScenario(topicSchemeId, scenarioId, worldId, ui.onboardingAudience) ||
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
  const selectedTropeId = ui.selectedTropeId;

  // 主角名：输入框 > 所选角色名 > 兜底
  const typedPlayerName = (opts.playerName || "").trim();
  const playerName = typedPlayerName || characterName || defaultPlayerNameForAudience(selectedAudience);
  // 允许无角色/无场景/无模式直接开始：未选时用空 systemPrompt
  const isAIOpening = scenarioId === "ai-random";
  const hasFullSetup = characterId && scenarioId && mode;
  // AI 随机开局：不注入预设场景模板，只带叙事规则，开局由 AI 即兴生成
  const modePrompt = useOnboardingStore.getState().buildModePrompt(mode || "novel");
  const protagonistPrompt = buildProtagonistPrompt({
    playerName,
    typedName: !!typedPlayerName || !!characterName,
    audience: selectedAudience,
  });
  const tropePrompt = selectedTropeId
    ? buildTropeSystemPrompt({
        tropeId: selectedTropeId,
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
    ? [mainEntryPrompt, modePrompt, protagonistPrompt, tropePrompt, stylePrompt].filter(Boolean).join("\n\n")
    : selectedScenario && mode
      ? selectedScenario.systemPromptTemplate.replace("{characterName}", playerName) +
        (mainEntryPrompt ? "\n\n" + mainEntryPrompt : "") +
        (modePrompt ? "\n\n" + modePrompt : "") +
        "\n\n" + protagonistPrompt +
        (tropePrompt ? "\n\n" + tropePrompt : "") +
        (stylePrompt ? "\n\n" + stylePrompt : "")
      : hasFullSetup
        ? useOnboardingStore.getState().buildSystemPrompt(scenarioId as string, playerName, mode as "novel" | "player" | "custom")
        : "";
  // 开局开场消息：选中开局场景时，按场景设定自动发送给 AI 作为第一条消息
  const mainEntryOpeningDirective = selectedMainEntryName
    ? `\n\n【基础规则块】第一幕优先从「${selectedMainEntryName}」切入。`
    : "";
  const styleOpeningDirective = selectedStylePresetName
    ? `\n\n【风格】以「${selectedStylePresetName}」作为气质修饰。`
    : "";
  const tropeOpeningDirective = buildTropeOpeningDirective({ tropeId: selectedTropeId, worldviewId });
  const openingMessage = isAIOpening
    ? useOnboardingStore.getState().buildAIOpeningMessage(selectedWorldName || "未知世界", playerName, mode || "novel", selectedAudience, selectedTropeId, worldviewId)
      + mainEntryOpeningDirective + styleOpeningDirective
    : selectedScenario
      ? selectedScenario.openingMessage.replace("{characterName}", playerName) + mainEntryOpeningDirective + tropeOpeningDirective + styleOpeningDirective
      : scenarioId
        ? useOnboardingStore.getState().buildOpeningMessage(scenarioId, playerName) + mainEntryOpeningDirective + tropeOpeningDirective + styleOpeningDirective
        : "";

  const now = Date.now();
  const session = {
    id: crypto.randomUUID(),
    title: playerName ? playerName + "的冒险" : "新冒险",
    systemPrompt,
    providerId: useProviderStore.getState().activeProviderId || "",
    model: useProviderStore.getState().activeModel || "",
    thinkingEnabled: true,
    kind: "adventure" as const,
    // V2：简洁界面的视角/文风随故事保存；经典界面保持 null（跟随全局）
    stylePresetId: isSimple ? storyStylePresetId : null,
    // 规范 UR5：写入本次实际题材名（"随便来一个"时就是抽中的那个）
    genre: topic?.label ?? selectedPresetWorld?.name ?? null,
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
  // 激活新创建的会话，让 DialogueNovel/useChat 能正确加载
  useSessionStore.getState().setActive(session.id);
  ui.resetOnboarding();
  ui.setAppPhase("dialogue");
  if (openingMessage) {
    ui.setPendingOpeningMessage(openingMessage);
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

/** “随便来一个”：世界、题材、主角、场景全部随机（原 OnboardingFlow.handleRandomStart 的选法） */
function resolveRandomSetup(filter: "all" | "male" | "female") {
  const worldStore = useWorldStore.getState();
  const books = worldStore.books;
  const topicPool = getTopicSchemesByAudience(filter);
  const topic = topicPool[Math.floor(Math.random() * topicPool.length)];
  if (!topic) return null;

  const basePool = [topic.worldBaseId, ...topic.expandableWorldBaseIds];
  const worldBaseId = basePool[Math.floor(Math.random() * basePool.length)];
  const foundation = getWorldFoundation(worldBaseId);
  const baseBookId = foundation.builtinBookId;
  const bookId =
    (worldBaseId === topic.worldBaseId ? topic.worldBookId ?? baseBookId : baseBookId) ||
    books.find((b) => b.id === worldBaseId || b.theme === worldBaseId)?.id;

  const ui = useUIStore.getState();
  ui.setSelectedTopicScheme(topic.id, topic.label);
  ui.setSelectedWorld(worldBaseId, foundation.label);
  ui.setSelectedTrope(topic.tropeId, topic.label);
  ui.setOnboardingAudience(filter);

  const chars = useCharacterStore.getState().characters.filter((c) => !c.isBuiltin);
  let characterId: string | null = null;
  if (chars.length > 0) {
    const ch = chars[Math.floor(Math.random() * chars.length)];
    characterId = ch.id;
    ui.setSelectedCharacter(ch.id, ch.name);
  } else {
    ui.setSelectedCharacter(null, null);
  }

  const selectedWorldBook = bookId ? books.find((b) => b.id === bookId) || null : null;
  const mainEntries = pickMainEntries(selectedWorldBook);
  const pickedMainEntry = mainEntries.length > 0
    ? mainEntries[Math.floor(Math.random() * mainEntries.length)]
    : null;
  ui.setSelectedMainEntry(pickedMainEntry?.id ?? null, pickedMainEntry?.title ?? null);

  const stylePool = useGenerationStore.getState().presets.filter((p) => ["balanced", "creative", "roleplay", "longform", "stable"].includes(p.id));
  const pickedStyle = stylePool[Math.floor(Math.random() * stylePool.length)];
  if (pickedStyle) {
    // 简洁界面的文风随故事保存，不改全局预设；经典界面保持原行为
    if (ui.uiMode !== "simple") useGenerationStore.getState().setActivePreset(pickedStyle.id);
    ui.setSelectedStylePreset(pickedStyle.id, pickedStyle.name);
  }

  const scenarios = getTopicOpeningScenarios(topic.id, worldBaseId, filter);
  const sc = scenarios[Math.floor(Math.random() * scenarios.length)];
  ui.setSelectedScenario(sc?.id ?? "ai-random", sc?.name ?? "AI 随机开局");

  return {
    worldId: worldBaseId,
    topicSchemeId: topic.id,
    mainEntryId: pickedMainEntry?.id ?? null,
    stylePresetId: pickedStyle?.id ?? null,
    characterId,
    scenarioId: sc?.id ?? "ai-random",
  };
}
