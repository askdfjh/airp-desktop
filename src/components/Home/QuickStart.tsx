import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, Check, ChevronDown, ChevronRight, Dice5, Layers, Sparkles, X } from "lucide-react";
import { useUIStore } from "@/stores/uiStore";
import { useWorldStore } from "@/stores/worldStore";
import { useCharacterStore } from "@/stores/characterStore";
import { useGenerationStore } from "@/stores/generationStore";
import { getSendBlocker } from "@/hooks/useChat";
import { surfaceAiBlocker } from "@/stores/uiStore";
import { startAdventure } from "@/lib/startAdventure";
import { getTopicScheme, getTopicSchemesByAudience } from "@/lib/topicSchemes";
import { getWorldFoundation } from "@/lib/worldFoundations";
import { getTopicOpeningScenarios } from "@/lib/topicOpenings";
import { getCustomBookOpeningScenarios } from "@/lib/worldOpeningScenarios";
import { pickMainEntries } from "@/components/Onboarding/onboardingHelpers";
import { pickRandomName } from "@/lib/randomNames";
import { inferWorldBookAudience, type WorldAudience } from "@/lib/worldAudience";
import { registerBackHandler } from "@/lib/androidBack";

/** 文风预设（自动匹配之外的可选项，与经典模式风格页同一份数据） */
const STYLE_IDS = ["balanced", "stable", "creative", "longform", "roleplay"];

type Pick =
  | { type: "random" }
  | { type: "topic"; id: string }
  | { type: "book"; id: string };

/**
 * 一屏开新故事（规范 UI3-5，照原型“新故事”页）：
 * 题材卡墙 → 主角名 → 更多选项（默认收起）→ 底部固定栏“开始”。
 * 什么都不改直接点“开始”即可开局（默认随便来一个 + 玩家视角 + 随机场景）。
 */
export function QuickStart() {
  const setSimpleRoute = useUIStore((s) => s.setSimpleRoute);
  const setLibraryTab = useUIStore((s) => s.setLibraryTab);
  const books = useWorldStore((s) => s.books);
  const characters = useCharacterStore((s) => s.characters);
  const presets = useGenerationStore((s) => s.presets);

  const [cat, setCat] = useState<"all" | "male" | "female">("all");
  const [pick, setPick] = useState<Pick>({ type: "random" });
  const [name, setName] = useState(() => pickRandomName(undefined, "all"));
  const [nameAuto, setNameAuto] = useState(true);
  const [moreOpen, setMoreOpen] = useState(false);
  const [view, setView] = useState<"player" | "novel">("player");
  const [styleId, setStyleId] = useState<string | null>(null);
  const [sceneMode, setSceneMode] = useState<"random" | "ai" | "list">("random");
  const [sceneId, setSceneId] = useState<string | null>(null);
  const [characterId, setCharacterId] = useState<string | null>(null);
  const [bookSheet, setBookSheet] = useState(false);
  const [starting, setStarting] = useState(false);

  const topics = getTopicSchemesByAudience(cat);
  const customBooks = books.filter((b) => !b.isBuiltin);
  const myCharacters = characters.filter((c) => !c.isBuiltin);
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

  // 题材/世界的规则书：与经典模式同一套解析（题材书优先 → 底座书兜底）
  const resolvedBook = useMemo(() => {
    if (book) return book;
    if (!topic) return null;
    const foundation = getWorldFoundation(topic.worldBaseId);
    const bookId =
      topic.worldBookId ??
      foundation.builtinBookId ??
      books.find((b) => b.id === topic.worldBaseId || b.theme === topic.worldBaseId)?.id;
    return bookId ? books.find((b) => b.id === bookId) ?? null : null;
  }, [book, topic, books]);

  // 开局场景池：题材走题材开局池，自定义规则书走自己的定制开局
  const scenarios = useMemo(() => {
    if (book) return getCustomBookOpeningScenarios(book);
    if (!topic) return [];
    return getTopicOpeningScenarios(topic.id, topic.worldBaseId, cat);
  }, [book, topic, cat]);

  // 切换频道后，原先选中的题材可能不在新列表里 → 回到“随便来一个”
  useEffect(() => {
    if (pick.type === "topic" && !topics.some((t) => t.id === pick.id)) setPick({ type: "random" });
  }, [pick, topics]);

  useEffect(() => {
    if (!nameAuto) return;
    setName((current) => pickRandomName(current, autoAudience));
  }, [autoAudience, nameAuto]);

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
  const summaryPick =
    pick.type === "random" ? "随便来一个" : pick.type === "topic" ? topic?.label ?? "随便来一个" : book?.name ?? "我的世界";
  const summaryName = (characterId && selectedName) || name.trim() || "未命名";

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
        ui.setSelectedTopicScheme(topic.id, topic.label);
        ui.setSelectedTrope(topic.tropeId, topic.label);
        ui.setSelectedWorld(topic.worldBaseId, getWorldFoundation(topic.worldBaseId).label);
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
      const scene =
        pick.type === "random"
          ? null
          : sceneMode === "ai"
            ? { id: "ai-random", name: "AI 随机开局" }
            : sceneMode === "list" && sceneId
              ? scenarios.find((s) => s.id === sceneId) ?? null
              : null;
      ui.setSelectedScenario(scene?.id ?? "ai-random", scene?.name ?? "AI 随机开局");

      if (pick.type === "random") {
        await startAdventure({
          worldId: "random",
          playerName: name.trim(),
          playerNameIsGenerated: nameAuto,
          mode: "player",
        });
      } else {
        const mainEntryId = resolvedBook ? pickMainEntries(resolvedBook)[0]?.id ?? null : null;
        await startAdventure({
          worldId: pick.type === "book" ? (book?.id ?? undefined) : topic?.worldBaseId,
          topicSchemeId: topic?.id ?? null,
          mainEntryId,
          stylePresetId: style?.id ?? null,
          mode: view,
          characterId,
          playerName: name.trim(),
          playerNameIsGenerated: nameAuto,
          scenarioId:
            sceneMode === "random" ? "random" : sceneMode === "ai" ? "ai" : sceneId ?? "random",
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
      <div className="nx-topbar">
        <button className="nx-iconbtn" onClick={() => setSimpleRoute("home")} aria-label="返回书架">
          <ArrowLeft size={18} />
        </button>
        <span className="nx-topbar-title">开始新故事</span>
      </div>

      <div className="nx-page-scroll">
        <div className="nx-wrap">
          <h2 className="nx-quick-h">想写什么样的故事？</h2>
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
              onClick={() => setPick({ type: "random" })}
            >
              <span className="nx-genre-n">
                <Dice5 size={16} /> 随便来一个
              </span>
              <span className="nx-genre-d">题材、开局全交给 AI</span>
            </button>
            {topics.map((t) => (
              <button
                key={t.id}
                className={`nx-genre ${pick.type === "topic" && pick.id === t.id ? "on" : ""}`}
                onClick={() => setPick({ type: "topic", id: t.id })}
              >
                <span className="nx-genre-n">{t.label}</span>
                <span className="nx-genre-d">{t.description}</span>
              </button>
            ))}
            <button className={`nx-genre ${pick.type === "book" ? "on" : ""}`} onClick={pickMyWorld}>
              <span className="nx-genre-n">
                <Layers size={16} /> 我的世界
              </span>
              <span className="nx-genre-d">{book ? book.name : "用自己创建的世界设定"}</span>
            </button>
          </div>

          <label className="nx-label" htmlFor="nx-quick-name">你在故事里的名字</label>
          <div className="nx-field nx-field--name">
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
              className="nx-btn nx-btn--ghost"
              onClick={() => {
                setName((n) => pickRandomName(n, autoAudience));
                setNameAuto(true);
              }}
              aria-label="随机一个名字"
            >
              <Dice5 size={16} />
            </button>
          </div>

          <button className="nx-more" onClick={() => setMoreOpen((v) => !v)}>
            {moreOpen ? <ChevronDown size={15} /> : <ChevronRight size={15} />} 更多选项（视角、文风、开局场景、主角）
          </button>

          {moreOpen && (
            <div className="nx-morebox">
              <div className="nx-more-row">
                <span className="nx-label">视角</span>
                <div className="nx-seg">
                  <button className={view === "player" ? "on" : ""} onClick={() => setView("player")}>玩家视角</button>
                  <button className={view === "novel" ? "on" : ""} onClick={() => setView("novel")}>小说视角</button>
                </div>
                <p className="nx-more-note">
                  {view === "player" ? "用“你”来写，像在玩一场文字游戏" : "用第三人称写，像在读一本小说"}
                </p>
              </div>
              <div className="nx-more-row">
                <span className="nx-label">文风</span>
                <div className="nx-seg">
                  <button className={styleId === null ? "on" : ""} onClick={() => setStyleId(null)}>自动匹配</button>
                  {styles.map((s) => (
                    <button key={s.id} className={styleId === s.id ? "on" : ""} onClick={() => setStyleId(s.id)}>
                      {s.name}
                    </button>
                  ))}
                </div>
              </div>
              <div className="nx-more-row">
                <span className="nx-label">开局场景</span>
                <div className="nx-seg">
                  <button className={sceneMode === "random" ? "on" : ""} onClick={() => setSceneMode("random")}>随机</button>
                  <button className={sceneMode === "ai" ? "on" : ""} onClick={() => setSceneMode("ai")}>AI 即兴</button>
                  <button className={sceneMode === "list" ? "on" : ""} onClick={() => setSceneMode("list")}>从列表选</button>
                </div>
                {sceneMode === "list" && (
                  <div className="nx-scene-list">
                    {scenarios.length === 0 && <span className="nx-muted">这个题材还没有预设开局，可以用“随机”</span>}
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
                  {myCharacters.length === 0 && (
                    <span className="nx-muted">还没有自己的角色，可在素材库里创建</span>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="nx-quick-foot">
        <span className="nx-quick-hint">
          {summaryPick} · 主角 {summaryName}
          {moreOpen ? ` · ${view === "player" ? "玩家视角" : "小说视角"} · ${styleId ? styles.find((s) => s.id === styleId)?.name : "自动匹配"}` : ""}
        </span>
        <button className="nx-btn nx-btn--primary nx-btn--lg" onClick={handleStart} disabled={starting}>
          {starting ? "正在开局…" : "开始"}
        </button>
      </div>

      {bookSheet && (
        <div className="nx-sheetmask anim-overlay-in" onClick={() => setBookSheet(false)}>
          <div className="nx-sheet nx-sheet-in" role="dialog" aria-label="选择我的世界" onClick={(e) => e.stopPropagation()}>
            <div className="nx-sheet-head">
              <h3>选择我的世界</h3>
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
                <Sparkles size={15} /> 去素材库创建新世界 ›
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
