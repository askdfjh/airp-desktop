import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronRight, Dice5, Layers, Sparkles, X } from "lucide-react";
import { useUIStore } from "@/stores/uiStore";
import { useWorldStore } from "@/stores/worldStore";
import { useCharacterStore } from "@/stores/characterStore";
import { isCustomUserCard } from "@/lib/characterExtract";
import { useGenerationStore } from "@/stores/generationStore";
import { getSendBlocker } from "@/hooks/useChat";
import { surfaceAiBlocker } from "@/stores/uiStore";
import { startAdventure } from "@/services/startAdventure";
import { getTopicScheme, getTopicSchemesByAudience, resolveTopicWorldBookId } from "@/lib/topicSchemes";
import { worldFoundationLabel } from "@/lib/worldFoundations";
import { getTopicOpeningScenarios } from "@/lib/topicOpenings";
import { pickTopicBase, topicBaseOptions } from "@/lib/topicBases";
import { secureFloat } from "@/lib/openingRandomizer";
import { availableHooks, hookTropeIds, toggleHook, type StoryHook } from "@/lib/storyHooks";
import { getTropeById, isTropeCompatibleWithWorldview } from "@/lib/popularTropes";
import { getCustomBookOpeningScenarios } from "@/lib/worldOpeningScenarios";
import { pickMainEntries, worldviewIdForBase } from "@/components/Onboarding/onboardingHelpers";
import { inferWorldBase } from "@/lib/worldBaseMatch";
import { OpeningPreviewCard, type PreviewPhase } from "./OpeningPreviewCard";
import { pickRandomName } from "@/lib/randomNames";
import { inferWorldBookAudience, type WorldAudience } from "@/lib/worldAudience";
import { registerBackHandler } from "@/lib/androidBack";
import { Sheet } from "@/components/motion";
import { drawSession, type SessionDraw } from "@/lib/randomness/draw";
import { loadDrawHistory } from "@/lib/randomness/drawHistoryStore";
import { resolveAutoProseCraft } from "@/lib/styleMatcher";
import {
  getOpeningPlanConfig,
  sanitizeFlavorsForScene,
  toggleOpeningFlavor,
  type RomanceWeightId,
} from "@/lib/openingPlans";

/** 文风预设（自动匹配之外的可选项，与经典模式风格页同一份数据） */
const STYLE_IDS = ["balanced", "stable", "creative", "longform", "roleplay"];

/** 「从列表选」里的“随机一个”：从当前题材的预设开局池里随机抽 */
const RANDOM_SCENE = "__random__";

type Pick =
  | { type: "random" }
  | { type: "topic"; id: string }
  | { type: "book"; id: string };

/**
 * 一屏开新故事（规范 UI3-5，照原型“新故事”页）：
 * 题材卡墙 → 主角名 → 更多选项（默认收起）→ 底部固定栏“开始”。
 * 什么都不改直接点“开始”即可开局（默认随便来一个 + 玩家视角 + AI 即兴开局）。
 * 开局方式：默认 AI 即兴；「从列表选」里第一项是“随机一个”（从预设开局池随机）。
 */
export function QuickStart() {
  const setSimpleRoute = useUIStore((s) => s.setSimpleRoute);
  const setLibraryTab = useUIStore((s) => s.setLibraryTab);
  const books = useWorldStore((s) => s.books);
  const characters = useCharacterStore((s) => s.characters);
  const cards = useCharacterStore((s) => s.cards);
  const presets = useGenerationStore((s) => s.presets);

  const [cat, setCat] = useState<"all" | "male" | "female">("all");
  const [pick, setPick] = useState<Pick>({ type: "random" });
  const [protagonistGender, setProtagonistGender] = useState<"auto" | "male" | "female">("auto");
  const [name, setName] = useState(() => pickRandomName(undefined, "all"));
  const [nameAuto, setNameAuto] = useState(true);
  const [moreOpen, setMoreOpen] = useState(false);
  const [view, setView] = useState<"player" | "novel">("player");
  const [styleId, setStyleId] = useState<string | null>(null);
  const [sceneMode, setSceneMode] = useState<"ai" | "list">("ai");
  const [sceneId, setSceneId] = useState<string>(RANDOM_SCENE);
  const [characterId, setCharacterId] = useState<string | null>(null);
  const [bookSheet, setBookSheet] = useState(false);
  const [starting, setStarting] = useState(false);
  // 题材背景：默认「随机」，页面先抽好再显示，保证列表和最终开局是同一个背景
  const [baseChoice, setBaseChoice] = useState<"random" | string>("random");
  const [rolledBase, setRolledBase] = useState<string | null>(null);
  // “随便来一个”的抽取预览：舞台 / 机制 / 主要角色功能位，可换一个
  const [draw, setDraw] = useState<SessionDraw | null>(null);
  // 叠加设定：重生 / 穿越 / 系统（重生与穿越互斥）
  const [hooksSel, setHooksSel] = useState<StoryHook["id"][]>([]);
  // 开局规划：场景单选（null = 随机）/ 感情线比重单选 + 口味多选（空 = 不限/随机）
  const [openingSceneId, setOpeningSceneId] = useState<string | null>(null);
  const [openingRomanceWeight, setOpeningRomanceWeight] = useState<RomanceWeightId | null>(null);
  const [openingFlavorIds, setOpeningFlavorIds] = useState<string[]>([]);
  // 开局预览切换动效状态
  const [previewPhase, setPreviewPhase] = useState<PreviewPhase>("idle");
  const [shimmerSeq, setShimmerSeq] = useState(0);
  const rollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearPreviewTimer = () => {
    if (rollTimerRef.current) {
      clearTimeout(rollTimerRef.current);
      rollTimerRef.current = null;
    }
  };

  useEffect(() => clearPreviewTimer, []);

  const triggerRandomSwap = (applyNext: () => void) => {
    clearPreviewTimer();
    setShimmerSeq((n) => n + 1);
    setPreviewPhase("exiting");
    rollTimerRef.current = setTimeout(() => {
      applyNext();
      setPreviewPhase("entering");
      rollTimerRef.current = setTimeout(() => {
        setPreviewPhase("idle");
        rollTimerRef.current = null;
      }, 340);
    }, 125);
  };

  const triggerSoftSwap = () => {
    clearPreviewTimer();
    setPreviewPhase("swap");
    rollTimerRef.current = setTimeout(() => {
      setPreviewPhase("idle");
      rollTimerRef.current = null;
    }, 300);
  };

  const topics = getTopicSchemesByAudience(cat);
  const customBooks = books.filter((b) => !b.isBuiltin);
  const myCharacters = useMemo(() => {
    const list: Array<{ id: string; name: string }> = characters
      .filter((c) => !c.isBuiltin)
      .map((c) => ({ id: c.id, name: c.name }));
    const seen = new Set(list.map((x) => x.name));
    for (const card of cards) {
      if (isCustomUserCard(card) && !seen.has(card.name)) {
        seen.add(card.name);
        list.push({ id: card.id, name: card.name });
      }
    }
    return list;
  }, [characters, cards]);
  const styles = presets.filter((p) => STYLE_IDS.includes(p.id));

  const topic = pick.type === "topic" ? getTopicScheme(pick.id) : undefined;
  const book = pick.type === "book" ? books.find((b) => b.id === pick.id) ?? null : null;

  // 名字跟随当前选择的有效频道；用户手动改过名字后不再自动重抽
  const autoAudience: "all" | WorldAudience =
    pick.type === "topic"
      ? topic?.audience !== "all"
        ? (topic?.audience ?? cat)
        : cat
      : pick.type === "book" && book
        ? inferWorldBookAudience(book) ?? cat
        : cat;
  const nameGenderPool: "all" | WorldAudience =
    protagonistGender === "auto" ? autoAudience : protagonistGender;

  // 题材可用的全部背景；单背景题材不显示背景行
  const baseOptions = topic ? topicBaseOptions(topic) : [];
  const effectiveBase: string | undefined = topic
    ? baseChoice === "random"
      ? rolledBase ?? topic.worldBaseId
      : baseChoice
    : undefined;

  // 当前题材 × 背景 × 频道下的开局规划（情感版：场景+口味；其余女频及女频入口通用题材：感情线比重+口味）
  const planConfig = useMemo(
    () => (topic && effectiveBase ? getOpeningPlanConfig(topic.id, effectiveBase, autoAudience) : null),
    [topic, effectiveBase, autoAudience],
  );
  const activeScenePlan = useMemo(
    () => (planConfig && openingSceneId ? planConfig.scenes.find((s) => s.id === openingSceneId) ?? null : null),
    [planConfig, openingSceneId],
  );

  // 当前选项对应的自动文风方向（给“自动匹配”按钮做直观预览）
  const autoProse = useMemo(
    () =>
      resolveAutoProseCraft({
        topicSchemeId: topic?.id ?? null,
        tropeId: topic?.tropeId ?? null,
        worldBaseId: pick.type === "random" ? draw?.stage.base ?? null : effectiveBase ?? null,
        stageId: pick.type === "random" ? draw?.stage.id ?? null : activeScenePlan?.stageId ?? null,
        castPack: pick.type === "random" ? draw?.castPack ?? null : null,
        audience: autoAudience,
        genre: topic?.label ?? book?.name ?? null,
      }),
    [topic, pick.type, draw, effectiveBase, book, activeScenePlan, autoAudience],
  );

  // 题材/世界的规则书：与经典模式同一套解析（专项底座书 > 默认背景题材书 > 底座通用书）
  const resolvedBook = useMemo(() => {
    if (book) return book;
    if (!topic) return null;
    const baseId = effectiveBase ?? topic.worldBaseId;
    const bookId =
      resolveTopicWorldBookId(topic, baseId) ??
      books.find((b) => b.id === baseId || b.theme === baseId)?.id;
    return bookId ? books.find((b) => b.id === bookId) ?? null : null;
  }, [book, topic, books, effectiveBase]);

  // 叠加设定：题材本身就有的设定不显示，背景不兼容的也不显示
  const availableHookList = useMemo(() => {
    if (!topic || !effectiveBase) return [];
    const worldviewId = worldviewIdForBase(effectiveBase);
    return availableHooks(topic.tropeId, (tropeId) => {
      const trope = getTropeById(tropeId);
      return !!trope && isTropeCompatibleWithWorldview(trope, worldviewId);
    });
  }, [topic, effectiveBase]);

  // 换题材 / 换背景后，把新组合下不可用的设定自动去掉
  useEffect(() => {
    setHooksSel((current) => current.filter((id) => availableHookList.some((hook) => hook.id === id)));
  }, [availableHookList]);

  // 开局场景池：题材走题材开局池（选了具体场景方向时优先筛出匹配开局），自定义规则书走自己的定制开局
  const scenarios = useMemo(() => {
    if (book) return getCustomBookOpeningScenarios(book);
    if (!topic) return [];
    const all = getTopicOpeningScenarios(topic.id, effectiveBase, cat);
    if (activeScenePlan?.seedIds?.length) {
      const filtered = all.filter((s) =>
        activeScenePlan.seedIds!.some((sid) => s.id === `topic:${topic.id}:${sid}` || s.id.endsWith(`:${sid}`)),
      );
      if (filtered.length > 0) return filtered;
    }
    return all;
  }, [book, topic, cat, effectiveBase, activeScenePlan]);

  // 换题材 / 换背景 / 换频道时重置场景单选、默认感情线比重并清理失效口味
  useEffect(() => {
    setOpeningSceneId(null);
    setOpeningRomanceWeight(planConfig?.defaultRomanceWeight ?? null);
    setOpeningFlavorIds((cur) => (planConfig ? sanitizeFlavorsForScene(cur, null, planConfig.flavors) : []));
  }, [topic?.id, effectiveBase, autoAudience]); // eslint-disable-line react-hooks/exhaustive-deps

  // 换场景方向时自动去掉与新场景不兼容的口味（如青春校园自动去掉先婚后爱），并重置列表开局选择
  useEffect(() => {
    if (planConfig) {
      setOpeningFlavorIds((cur) => sanitizeFlavorsForScene(cur, activeScenePlan, planConfig.flavors));
    }
    setSceneId(RANDOM_SCENE);
  }, [openingSceneId]); // eslint-disable-line react-hooks/exhaustive-deps

  // 换题材 / 换频道：默认锁定题材自带世界底座，避免一选「现代」题材就自动跳到古代或七八十年代
  useEffect(() => {
    if (!topic) {
      setBaseChoice("random");
      setRolledBase(null);
      return;
    }
    setBaseChoice(topic.worldBaseId);
    setRolledBase(topic.worldBaseId);
  }, [topic?.id, cat]);  // eslint-disable-line react-hooks/exhaustive-deps

  // 背景换了，旧的开局 id 可能在新背景下不存在 → 回到「随机一个」
  useEffect(() => {
    setSceneId(RANDOM_SCENE);
  }, [effectiveBase]);

  // 切换频道后，原先选中的题材可能不在新列表里 → 回到“随便来一个”
  useEffect(() => {
    if (pick.type === "topic" && !topics.some((t) => t.id === pick.id)) setPick({ type: "random" });
  }, [pick, topics]);

  // 切回“随便来一个”或换频道时重抽预览；预览结果会原样交给开局，不再二次抽。
  // 带最近抽取历史：连点几次会避开刚出现过的舞台、机制与角色基因。
  const isRandomPick = pick.type === "random";
  const customGender = protagonistGender === "auto" ? undefined : protagonistGender;
  useEffect(() => {
    setDraw(
      isRandomPick
        ? drawSession({ channel: cat, customGender, history: loadDrawHistory() })
        : null,
    );
  }, [isRandomPick, cat, customGender]);

  const selectedListScenario =
    sceneMode === "list" && sceneId !== RANDOM_SCENE
      ? scenarios.find((s) => s.id === sceneId) ?? null
      : null;

  const rerollRandomDraw = () => {
    triggerRandomSwap(() => {
      const history = loadDrawHistory();
      let next = drawSession({ channel: cat, customGender, history });
      for (let i = 0; i < 3 && draw && next.stage.id === draw.stage.id; i++) {
        next = drawSession({ channel: cat, customGender, history });
      }
      setDraw(next);
    });
  };

  const rerollTopicBase = () => {
    if (!topic) return;
    triggerRandomSwap(() => {
      setBaseChoice("random");
      setRolledBase(pickTopicBase(topic, cat, secureFloat, effectiveBase));
    });
  };

  const previewTransitionKey =
    pick.type === "random"
      ? `random:${draw?.seed ?? "none"}`
      : pick.type === "topic"
        ? `topic:${topic?.id ?? pick.id}:${effectiveBase ?? ""}`
        : `book:${book?.id ?? pick.id}`;

  useEffect(() => {
    if (!nameAuto) return;
    setName((current) => pickRandomName(current, nameGenderPool));
  }, [nameGenderPool, nameAuto]);

  useEffect(() => {
    const unregister = registerBackHandler(() => {
      if (bookSheet) {
        setBookSheet(false);
        return true;
      }
      if (moreOpen) {
        setMoreOpen(false);
        return true;
      }
      return false;
    });
    return unregister;
  }, [bookSheet, moreOpen]);

  const pickMyWorld = () => {
    if (customBooks.length > 0) setBookSheet(true);
    else {
      setLibraryTab("world");
      setSimpleRoute("library");
    }
  };

  const selectedName = myCharacters.find((c) => c.id === characterId)?.name ?? null;

  const handleStart = async () => {
    if (starting) return;
    // 没有可用 AI：走第 2 批的统一引导（不建会话，避免留下半成品）
    const blocker = getSendBlocker();
    if (blocker) {
      surfaceAiBlocker(blocker);
      return;
    }
    setStarting(true);
    try {
      const ui = useUIStore.getState();
      ui.setOnboardingAudience(cat);
      if (topic) {
        const baseId = effectiveBase ?? topic.worldBaseId;
        ui.setSelectedTopicScheme(topic.id, topic.label);
        ui.setSelectedTrope(topic.tropeId, topic.label);
        ui.setSelectedWorld(baseId, worldFoundationLabel(baseId));
      } else {
        ui.setSelectedTopicScheme(null, null);
        ui.setSelectedTrope(null, null);
        if (book) ui.setSelectedWorld(book.id, book.name);
      }
      const style = styles.find((s) => s.id === styleId) ?? null;
      ui.setSelectedStylePreset(style?.id ?? null, style?.name ?? null);
      ui.setSelectedMode(view);
      ui.setPlayerName(name.trim());
      ui.setSelectedCharacter(characterId, selectedName);
      // 列表里选中的具体开局（“随机一个”或已失效的 id 交给 startAdventure 去抽）
      const listScene =
        sceneMode === "list" && sceneId !== RANDOM_SCENE
          ? scenarios.find((s) => s.id === sceneId) ?? null
          : null;
      const scene =
        pick.type === "random" || sceneMode === "ai"
          ? { id: "ai-random", name: "AI 随机开局" }
          : listScene;
      ui.setSelectedScenario(scene?.id ?? "ai-random", scene?.name ?? "AI 随机开局");

      const explicitGender = protagonistGender === "auto" ? null : protagonistGender;
      if (pick.type === "random") {
        await startAdventure({
          worldId: "random",
          playerName: name.trim(),
          playerNameIsGenerated: nameAuto,
          protagonistGender: explicitGender,
          mode: view,
          stylePresetId: style?.id ?? null,
          // 预览过的抽取结果直接落到开局，保证“看到的”和“生成出来的”是同一套
          draw: draw ?? undefined,
        });
      } else {
        const mainEntryId = resolvedBook ? pickMainEntries(resolvedBook)[0]?.id ?? null : null;
        await startAdventure({
          worldId: pick.type === "book" ? (book?.id ?? undefined) : (topic ? effectiveBase ?? topic.worldBaseId : undefined),
          topicSchemeId: topic?.id ?? null,
          mainEntryId,
          stylePresetId: style?.id ?? null,
          mode: view,
          characterId,
          playerName: name.trim(),
          playerNameIsGenerated: nameAuto,
          protagonistGender: explicitGender,
          // AI 即兴 → "ai"；列表里的“随机一个”或找不到的 id → "random"（从预设池随机）
          scenarioId: sceneMode === "ai" ? "ai" : listScene ? listScene.id : "random",
          hookTropeIds: hookTropeIds(hooksSel),
          openingSceneId: planConfig ? openingSceneId : null,
          openingRomanceWeight: planConfig?.romanceWeights?.length
            ? (openingRomanceWeight ?? planConfig.defaultRomanceWeight ?? null)
            : null,
          openingFlavorIds: planConfig ? openingFlavorIds : [],
        });
      }
      setSimpleRoute("chat");
    } catch (e) {
      console.error("[quickstart] start failed:", e);
      useUIStore.getState().notify("开局失败，请重试");
      setStarting(false);
    }
  };

  return (
    <div className="nx-page nx-quick">
      <header className="nr-phead">
        <div className="nr-phead-inner">
          <h1>开始新故事</h1>
        </div>
      </header>
      <div className="nx-page-scroll">
        <div className="nx-wrap">
          <div className="nr-field">
            <label>题材</label>
            <div className="nx-chips">
              {([["all", "全部"], ["male", "男频"], ["female", "女频"]] as const).map(([k, label]) => (
                <button key={k} className={`nx-chip ${cat === k ? "on" : ""}`} onClick={() => setCat(k)}>
                  {label}
                </button>
              ))}
            </div>
            <div className="nx-genre-grid">
              <button
                className={`nx-genre ${pick.type === "random" ? "on" : ""}`}
                onClick={() => {
                  setPick({ type: "random" });
                  triggerSoftSwap();
                }}
              >
                <span className="nx-genre-n"><Dice5 size={15} /> 随便来一个</span>
              </button>
              {topics.map((t) => (
                <button
                  key={t.id}
                  className={`nx-genre ${pick.type === "topic" && pick.id === t.id ? "on" : ""}`}
                  onClick={() => {
                    setPick({ type: "topic", id: t.id });
                    triggerSoftSwap();
                  }}
                >
                  <span className="nx-genre-n">{t.label}</span>
                </button>
              ))}
              <button className={`nx-genre ${pick.type === "book" ? "on" : ""}`} onClick={pickMyWorld}>
                <span className="nx-genre-n"><Layers size={15} /> 我的世界</span>
              </button>
            </div>

            <OpeningPreviewCard
              mode={pick.type}
              phase={previewPhase}
              transitionKey={previewTransitionKey}
              shimmerSeq={shimmerSeq}
              draw={draw}
              channel={cat}
              onRerollDraw={rerollRandomDraw}
              topic={topic}
              effectiveBase={effectiveBase}
              baseOptions={baseOptions}
              selectedScenario={selectedListScenario}
              sceneMode={sceneMode}
              view={view}
              hooksSel={hooksSel}
              onSelectBase={(b) => {
                setBaseChoice(b);
                triggerSoftSwap();
              }}
              onRerollBase={rerollTopicBase}
              planConfig={planConfig}
              openingSceneId={openingSceneId}
              openingRomanceWeight={openingRomanceWeight}
              openingFlavorIds={openingFlavorIds}
              onSelectOpeningScene={(sid) => setOpeningSceneId(sid)}
              onSelectOpeningRomanceWeight={(w) => {
                setOpeningRomanceWeight(w);
                if (w === "none") setOpeningFlavorIds([]);
              }}
              onToggleOpeningFlavor={(fid) => {
                if (!planConfig) return;
                setOpeningFlavorIds((cur) =>
                  toggleOpeningFlavor(cur, fid, planConfig.flavors, null, planConfig.maxFlavors),
                );
              }}
              onClearOpeningFlavors={() => setOpeningFlavorIds([])}
              book={book}
              bookBaseLabel={book ? worldFoundationLabel(inferWorldBase(book)) : undefined}
              onChangeBook={pickMyWorld}
            />
          </div>

          <div className="nr-field">
            <div className="nr-field-head">
              <label htmlFor="nx-quick-name">你在故事里的名字</label>
              <div className="nx-seg" role="group" aria-label="主角性别">
                {([
                  ["auto", "自动"],
                  ["male", "男主"],
                  ["female", "女主"],
                ] as const).map(([val, label]) => (
                  <button
                    key={val}
                    type="button"
                    className={protagonistGender === val ? "on" : ""}
                    onClick={() => setProtagonistGender(val)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div className="nr-input-row">
              <input
                id="nx-quick-name"
                className="nx-input"
                value={name}
                maxLength={12}
                placeholder="给你的主角起个名字"
                onChange={(e) => {
                  setName(e.target.value);
                  setNameAuto(false);
                }}
              />
              <button
                className="nx-iconbtn"
                onClick={() => {
                  setName((n) => pickRandomName(n, nameGenderPool));
                  setNameAuto(true);
                }}
                aria-label="随机一个名字"
              >
                <Dice5 size={18} />
              </button>
            </div>
          </div>

          <button className="nx-more" onClick={() => setMoreOpen((v) => !v)}>
            <ChevronRight size={15} style={{ transform: moreOpen ? "rotate(90deg)" : undefined, transition: "transform 180ms ease" }} />
            更多选项
          </button>

          {moreOpen && (
            <div className="nx-morebox">
              <div className="nx-more-row">
                <span className="nx-label">视角</span>
                <div className="nx-seg">
                  <button className={view === "player" ? "on" : ""} onClick={() => setView("player")}>玩家视角</button>
                  <button className={view === "novel" ? "on" : ""} onClick={() => setView("novel")}>小说视角</button>
                </div>
              </div>
              <div className="nx-more-row">
                <span className="nx-label">文风</span>
                <div className="nx-seg">
                  <button
                    className={styleId === null ? "on" : ""}
                    title={autoProse.craft}
                    onClick={() => setStyleId(null)}
                  >
                    自动匹配 · {autoProse.label}
                  </button>
                  {styles.map((s) => (
                    <button key={s.id} className={styleId === s.id ? "on" : ""} onClick={() => setStyleId(s.id)}>
                      {s.name}
                    </button>
                  ))}
                </div>
              </div>
              {availableHookList.length > 0 && (
                <div className="nx-more-row">
                  <span className="nx-label">设定</span>
                  <div className="nx-seg">
                    {availableHookList.map((hook) => (
                      <button
                        key={hook.id}
                        className={hooksSel.includes(hook.id) ? "on" : ""}
                        onClick={() => setHooksSel((current) => toggleHook(current, hook.id))}
                      >
                        {hook.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <div className="nx-more-row">
                <span className="nx-label">开局</span>
                <div className="nx-seg">
                  <button className={sceneMode === "ai" ? "on" : ""} onClick={() => setSceneMode("ai")}>AI 即兴</button>
                  <button className={sceneMode === "list" ? "on" : ""} onClick={() => setSceneMode("list")}>从列表选</button>
                </div>
                {sceneMode === "list" && (
                  <div className="nx-scene-list">
                    {scenarios.length === 0 && <span className="nx-muted">暂无预设开局</span>}
                    {scenarios.length > 0 && (
                      <button
                        className={`nx-scene ${sceneId === RANDOM_SCENE ? "on" : ""}`}
                        onClick={() => setSceneId(RANDOM_SCENE)}
                      >
                        {sceneId === RANDOM_SCENE && <Check size={14} />}
                        <span className="nx-scene-n"><Dice5 size={14} /> 随机一个</span>
                      </button>
                    )}
                    {scenarios.map((s) => (
                      <button
                        key={s.id}
                        className={`nx-scene ${sceneId === s.id ? "on" : ""}`}
                        onClick={() => setSceneId(s.id)}
                      >
                        {sceneId === s.id && <Check size={14} />}
                        <span className="nx-scene-n">{s.name}</span>
                        <span className="nx-scene-d">{s.description}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
              {myCharacters.length > 0 && (
                <div className="nx-more-row">
                  <span className="nx-label">主角</span>
                  <div className="nx-seg">
                    <button className={characterId === null ? "on" : ""} onClick={() => { setCharacterId(null); setName(pickRandomName(undefined, autoAudience)); setNameAuto(true); }}>直接起名</button>
                    {myCharacters.slice(0, 4).map((c) => (
                      <button
                        key={c.id}
                        className={characterId === c.id ? "on" : ""}
                        onClick={() => {
                          setCharacterId(c.id);
                          setName(c.name);
                          setNameAuto(false);
                        }}
                      >
                        {c.name}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="nx-quick-foot">
        <button className="nx-btn nx-btn--primary" onClick={handleStart} disabled={starting}>
          {starting ? "正在开局…" : "开始"}
        </button>
      </div>

      <Sheet
        open={bookSheet}
        onClose={() => setBookSheet(false)}
        className="nx-sheet"
        labelledBy="nr-booksheet-title"
      >
        <div className="nx-sheet-head">
          <h3 id="nr-booksheet-title">选择我的世界</h3>
          <button className="nx-iconbtn" onClick={() => setBookSheet(false)} aria-label="关闭">
            <X size={18} />
          </button>
        </div>
        <div className="nx-book-list">
          {customBooks.map((b) => (
            <button
              key={b.id}
              className={`nx-bookitem ${pick.type === "book" && pick.id === b.id ? "on" : ""}`}
              onClick={() => {
                setPick({ type: "book", id: b.id });
                triggerSoftSwap();
                setBookSheet(false);
              }}
            >
              <span className="nx-bookitem-n">{b.name}</span>
              <span className="nx-bookitem-d">
                {b.description || b.theme || "自定义世界"} · {b.entries.filter((e) => !e.disable).length} 条设定
              </span>
            </button>
          ))}
        </div>
        <div className="nx-sheet-ops">
          <button
            className="nx-btn nx-btn--text"
            onClick={() => {
              setBookSheet(false);
              setLibraryTab("world");
              setSimpleRoute("library");
            }}
          >
            <Sparkles size={15} /> 去素材库看看 ›
          </button>
        </div>
      </Sheet>
    </div>
  );
}
