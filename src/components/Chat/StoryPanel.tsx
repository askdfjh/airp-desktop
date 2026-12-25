import { useEffect, useMemo, useRef, useState } from "react";
import { X, MapPin, Clock, Users, Sparkles, BookOpen, Link2, Check, Edit3 } from "lucide-react";
import type { Message, Session } from "@/types";
import { parseSceneAnalysis } from "@/lib/sceneAnalyzer";
import { loadSessionCharacterCards, loadSessionCharacters } from "@/lib/db";
import { TIERS, isMainPerson, normalizePeople, tierOf } from "@/lib/people";
import { sanitizeEventFact } from "@/lib/bond";
import {
  applyCorrectionsToPrompt,
  extractCorrectionsFromPrompt,
  formatMesExampleForInjection,
} from "@/lib/characterExtract";
import {
  originUiLabel,
  resolveStoryVoiceMode,
} from "@/lib/randomness/npcVoiceLayer";
import { extractProtagonistFromSession } from "@/lib/protagonistInfo";
import { useWorldStore } from "@/stores/worldStore";
import { useGenerationStore } from "@/stores/generationStore";
import { useSessionStore, ensureSessionHydrated } from "@/stores/sessionStore";
import { useCharacterStore } from "@/stores/characterStore";
import { useUIStore } from "@/stores/uiStore";
import { BLANK_ID, bookForSession, sessionProfile } from "@/lib/sessionProfile";
import { Drawer, TabIndicator } from "@/components/motion";
import { EditDialog } from "@/components/Layout/EditDialog";
import { resolveAutoProseCraft } from "@/lib/styleMatcher";
import { inferWorldBase } from "@/lib/worldBaseMatch";

type Tab = "scene" | "cast" | "world" | "style";

interface CastItem {
  name: string;
  note?: string;
  detail?: string;
  isAI?: boolean;
}

interface BoundCardSummary {
  characterCardId: string;
  name: string;
  triggerWords: string[];
  systemPrompt: string;
  mesExample: string;
}

/**
 * 故事档案 / 聊天设定面板（规范 UI4-4）：桌面右侧滑出 380px，手机从底部弹出 78%；
 * 四个标签：当前场景 / 人物 / 世界设定 / 文风。
 * 故事模式下完全只读且不展示未出场人物、不渲染排版开关；自由聊天可切底座、文风与排版。
 */
export function StoryPanel({
  open,
  session,
  messages,
  onClose,
}: {
  open: boolean;
  session: Session;
  messages: Message[];
  onClose: () => void;
}) {
  const [tab, setTab] = useState<Tab>("scene");
  const tabsRef = useRef<HTMLDivElement | null>(null);
  const [cast, setCast] = useState<CastItem[]>([]);
  const [boundCards, setBoundCards] = useState<BoundCardSummary[]>([]);
  const [castOpen, setCastOpen] = useState<string | null>(null);
  const [editCard, setEditCard] = useState<BoundCardSummary | null>(null);
  const [editCorrections, setEditCorrections] = useState("");
  const [editQuotes, setEditQuotes] = useState("");
  // 显示会话自己的规则书（0.3.5：每个故事一套底座，不再跟随全局）
  const books = useWorldStore((s) => s.books);
  const globalBook = useWorldStore((s) => s.activeBook);
  const activeBook = bookForSession(sessionProfile(session, globalBook?.id ?? null), books, globalBook);
  const selectedWorldName = useUIStore((s) => s.selectedWorldName);
  const playerName = useUIStore((s) => s.playerName);
  const presets = useGenerationStore((s) => s.presets);
  const setStylePreset = useSessionStore((s) => s.setSessionStylePreset);
  const setSessionWorldBook = useSessionStore((s) => s.setSessionWorldBook);
  const setFormatEnabled = useSessionStore((s) => s.setFormatEnabled);

  const profile = sessionProfile(session, globalBook?.id ?? null);
  const isChat = (session.kind ?? "adventure") === "blank";
  const hero = useMemo(
    () => (isChat ? null : extractProtagonistFromSession(session, playerName, session?.people)),
    [isChat, session, playerName],
  );

  // UI6-7：Esc 关闭面板
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // 档案可能还没懒加载：打开面板时补一次
  useEffect(() => {
    void ensureSessionHydrated(session.id);
  }, [session.id]);

  // 加载关联角色卡与提取人物（展示层按已出场正文过滤，避免剧透未出场角色；监听热更新）
  useEffect(() => {
    let cancelled = false;
    const loadBound = async () => {
      const items: CastItem[] = [];
      const cardsOut: BoundCardSummary[] = [];
      try {
        const cards = await loadSessionCharacterCards(session.id);
        for (const c of cards) {
          let triggers: string[] = [];
          try {
            const parsed = JSON.parse(c.triggerWords || "[]");
            if (Array.isArray(parsed)) triggers = parsed.filter((x): x is string => typeof x === "string");
          } catch {}
          cardsOut.push({
            characterCardId: c.characterCardId,
            name: c.name,
            triggerWords: triggers,
            systemPrompt: c.systemPrompt || "",
            mesExample: c.mesExample || "",
          });
          items.push({
            name: c.name,
            note: "故事角色",
            detail: c.description || c.systemPrompt,
            isAI: false,
          });
        }
      } catch {
        /* 读不到就忽略 */
      }
      try {
        const chars = await loadSessionCharacters(session.id);
        for (const ch of chars) {
          const name = (ch as { name?: string }).name;
          if (name && !items.some((i) => i.name === name)) {
            items.push({ name, note: "本卷出场", detail: ch.worldContext });
          }
        }
      } catch {
        /* 同上 */
      }
      if (!cancelled) {
        setCast(items);
        setBoundCards(cardsOut);
      }
    };
    void loadBound();
    const onUpdated = (event: Event) => {
      const detail = (event as CustomEvent<{ sessionId?: string }>).detail;
      if (detail?.sessionId && detail.sessionId !== session.id) return;
      void loadBound();
    };
    window.addEventListener("narra:cast-updated", onUpdated);
    return () => {
      cancelled = true;
      window.removeEventListener("narra:cast-updated", onUpdated);
    };
  }, [session.id]);

  const openCorrectionDialog = (card: BoundCardSummary) => {
    setEditCorrections(extractCorrectionsFromPrompt(card.systemPrompt).join("\n"));
    setEditQuotes(card.mesExample || "");
    setEditCard(card);
  };

  const saveCorrectionDialog = async () => {
    if (!editCard) return;
    const nextPrompt = applyCorrectionsToPrompt(editCard.systemPrompt, editCorrections);
    await useCharacterStore.getState().updateCard(editCard.characterCardId, {
      systemPrompt: nextPrompt,
      mesExample: editQuotes.trim(),
    });
    setEditCard(null);
    useUIStore.getState().notify(`已更新「${editCard.name}」的纠偏规则，下一段生效`);
  };

  const scene = (() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (m.role === "assistant" && m.sceneAnalysis) {
        const a = parseSceneAnalysis(m.sceneAnalysis);
        if (a) return a;
      }
    }
    return null;
  })();

  // 只认已经在正文中出场过的人物
  const appearedText = useMemo(() => {
    const chunks = messages
      .filter((m) => !m.opening && !m.error && m.role === "assistant" && m.content)
      .map((m) => m.content);
    if (scene?.characters) chunks.push(scene.characters);
    return chunks.join("\n");
  }, [messages, scene?.characters]);

  const peopleState = normalizePeople(session.people);
  // 仅展示已出场的主要角色（角色池 / 卷纲标定）；临场发挥的路人/配角不占人物面板
  const appearedPeople = peopleState.people
    .filter((p) => isMainPerson(p) && (p.lastSeenTurn > 0 || p.firstTurn > 0))
    .sort((a, b) => b.lastSeenTurn - a.lastSeenTurn);
  const appearedCast = cast.filter((c) => c.name && appearedText.includes(c.name));

  const currentStyle = session.stylePresetId ?? null;
  const inferredBase = activeBook ? inferWorldBase(activeBook) : "custom";
  const autoProse = resolveAutoProseCraft({
    genre: session.genre,
    worldBaseId: inferredBase === "custom" ? null : inferredBase,
    systemPrompt: session.systemPrompt,
  });
  const autoStylePreset = presets.find((p) => p.id === autoProse.presetId);
  const autoStyleName = `${autoProse.label} · ${autoStylePreset?.name ?? "平衡叙事"}`;
  const currentStylePreset = currentStyle && currentStyle !== BLANK_ID ? presets.find((p) => p.id === currentStyle) : null;

  const allTabs: [Tab, string][] = [
    ["scene", "场景"],
    ["cast", "人物"],
    ["world", "世界"],
    ["style", "文风"],
  ];
  // 聊天会话：场景 / 人物没内容就不给空标签
  const tabs = allTabs.filter(([k]) => {
    if (!isChat) return true;
    if (k === "scene") return !!scene;
    if (k === "cast") return appearedCast.length > 0 || appearedPeople.length > 0;
    return true;
  });
  const tabKeys = tabs.map(([k]) => k).join(",");
  useEffect(() => {
    if (!tabKeys.split(",").includes(tab)) setTab(tabs[0][0]);
  }, [tabKeys, tab, tabs]);

  return (
    <Drawer
      open={open}
      onClose={onClose}
      side="right"
      className="nx-panel"
      maskClassName="nx-panel-mask"
      labelledBy="nr-storypanel-title"
    >
      <div className="nx-panel-head">
        <span id="nr-storypanel-title" className="nx-panel-title">
          {isChat ? "聊天设定" : "故事档案"}
        </span>
        <button type="button" className="nx-iconbtn" aria-label="关闭" onClick={onClose} autoFocus>
          <X size={18} />
        </button>
      </div>

      <div className="nx-tabs nx-panel-tabs" ref={tabsRef} data-tabind>
        <TabIndicator listRef={tabsRef} activeKey={tab} />
        {tabs.map(([k, label]) => (
          <button
            key={k}
            type="button"
            className={"nx-tab" + (tab === k ? " on" : "")}
            data-tab-key={k}
            onClick={() => setTab(k)}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="nx-panel-body">
        {/* 排版开关仅在自由聊天保留；已创建故事不再展示排版开关 */}
        {isChat && (
          <div className="nx-panel-switch-card">
            <span className="nx-panel-row-t">排版</span>
            <button
              type="button"
              role="switch"
              aria-checked={profile.format}
              aria-label="排版"
              className={"nx-switch" + (profile.format ? " on" : "")}
              onClick={() => setFormatEnabled(session.id, !profile.format)}
            >
              <span className="nx-switch-dot" />
            </button>
          </div>
        )}

        {tab === "scene" && (
          <>
            {scene ? (
              <div className="nx-scene-card">
                <div className="nx-scene-row"><MapPin size={14} /><span>{scene.location || "—"}</span></div>
                <div className="nx-scene-row"><Clock size={14} /><span>{scene.time || "—"}</span></div>
                <div className="nx-scene-row"><Users size={14} /><span>{scene.characters || "—"}</span></div>
                <div className="nx-scene-row"><Sparkles size={14} /><span>{scene.cause || "—"}</span></div>
              </div>
            ) : (
              <p className="nx-muted">这一段还没有场景分析结果，写完一段剧情后会出现在这里。</p>
            )}
            <p className="nx-panel-hint">每段剧情写完后自动更新</p>
          </>
        )}

        {tab === "cast" && (() => {
          const hasAnyPerson = !!hero || appearedPeople.length > 0 || appearedCast.length > 0;
          const voiceMode = resolveStoryVoiceMode({
            genre: session.genre,
            worldBaseId: session.worldBookId,
            hooks: session.pacing?.hooks,
          });
          return (
            <div className="nx-cast-list">
              {hero && (
                <div className="nx-hero-card">
                  <div className="nx-hero-card-head">
                    <span className="nx-cast-name">{hero.name}</span>
                    <span className="nx-cast-tag nx-cast-tag--ai">主角</span>
                    <span className="nx-cast-tag">{hero.genderLabel}</span>
                    {hero.perspectiveLabel && <span className="nx-cast-tag">{hero.perspectiveLabel}</span>}
                  </div>
                  {(hero.identity || hero.location || hero.goal) ? (
                    <div className="nx-hero-card-desc">
                      {hero.identity && <div>身份：{hero.identity}</div>}
                      {hero.location && <div>位置：{hero.location}</div>}
                      {hero.goal && <div>目标：{hero.goal}</div>}
                    </div>
                  ) : (
                    <p className="nx-hero-card-desc">{hero.premise}</p>
                  )}
                </div>
              )}

              {!hasAnyPerson && <p className="nx-muted">还没有出场角色。</p>}
              {appearedPeople.length === 0 &&
                appearedCast.map((c) => (
                  <div key={c.name} className="nx-cast">
                    <button
                      type="button"
                      className="nx-cast-head"
                      onClick={() => setCastOpen(castOpen === c.name ? null : c.name)}
                    >
                      <span className="nx-cast-name">{c.name}</span>
                      {c.note && <span className={"nx-cast-tag" + (c.isAI ? " nx-cast-tag--ai" : "")}>{c.note}</span>}
                    </button>
                    {castOpen === c.name && c.detail && <p className="nx-cast-detail">{c.detail}</p>}
                  </div>
                ))}

              {appearedPeople.map((p) => {
                const tier = tierOf(p);
                const itemOpen = castOpen === p.name;
                const edges = peopleState.edges.filter((e) => e.a === p.name || e.b === p.name);
                // 过往记录仅展示客观事实（不做评价、不展示分数、绝不泄露隐藏敌意）
                const eventRecords = (p.events ?? [])
                  .map((ev) => ({ turn: ev.turn, fact: sanitizeEventFact(ev.fact) }))
                  .filter((ev) => Boolean(ev.fact));
                const fallbackRecords =
                  eventRecords.length > 0
                    ? eventRecords
                    : p.mods
                        .filter((m) => m.reason && m.reason !== "玩家调整" && m.reason !== "久未照面自然淡化" && m.reason !== "关系自然淡化")
                        .map((m) => ({ turn: m.turn, fact: sanitizeEventFact(m.reason) }))
                        .filter((ev) => Boolean(ev.fact));
                const records = fallbackRecords
                  .filter((ev, idx, arr) => arr.findIndex((x) => x.fact === ev.fact) === idx)
                  .slice(-8);

                return (
                  <div key={p.name} className="nx-cast">
                    <button
                      type="button"
                      className="nx-cast-head"
                      onClick={() => setCastOpen(itemOpen ? null : p.name)}
                    >
                      <span className="nx-cast-name">{p.name}</span>
                      <span className={`nx-cast-tag nx-tier nx-tier--${TIERS.indexOf(tier)}`}>{tier}</span>
                      {p.identity && <span className="nx-cast-sub">{p.identity}</span>}
                    </button>
                    {itemOpen && (
                      <div className="nx-cast-detail nx-person">
                        <div className="nx-person-row">
                          <span className="nx-person-label">身份</span>
                          <span className="nx-person-value">{p.identity || "—"}</span>
                        </div>

                        <div className="nx-person-row">
                          <span className="nx-person-label">交流意愿</span>
                          <span className={`nx-cast-tag nx-tier nx-tier--${TIERS.indexOf(tier)}`}>{tier}</span>
                        </div>

                        {voiceMode && p.origin && (
                          <div className="nx-person-row">
                            <span className="nx-person-label">说话口吻</span>
                            <span className="nx-cast-tag">{originUiLabel(p.origin, voiceMode)}</span>
                          </div>
                        )}

                        {edges.length > 0 && (
                          <div className="nx-person-edges">
                            {edges.map((e) => (
                              <div key={`${e.a}-${e.b}`} className="nx-person-edge">
                                <span>{e.a === p.name ? e.b : e.a}：{e.label}</span>
                              </div>
                            ))}
                          </div>
                        )}

                        {records.length > 0 && (
                          <div className="nx-person-record">
                            <div className="nx-person-label">过往</div>
                            {records.map((r, i) => (
                              <div key={i}>{r.turn > 0 ? `第 ${r.turn} 轮 · ` : ""}{r.fact}</div>
                            ))}
                          </div>
                        )}

                        {(() => {
                          const card = boundCards.find(
                            (c) => c.name === p.name || p.aliases.includes(c.name) || c.triggerWords.includes(p.name),
                          );
                          if (!card) return null;
                          const corrs = extractCorrectionsFromPrompt(card.systemPrompt);
                          const quotePreview = formatMesExampleForInjection(card.mesExample, 160);
                          return (
                            <div style={{ marginTop: 8, paddingTop: 8, borderTop: "1px dashed var(--seed-border)", display: "flex", flexDirection: "column", gap: 6 }}>
                              {quotePreview && (
                                <div style={{ fontSize: 11.5, color: "var(--seed-muted)", lineHeight: 1.5 }}>{quotePreview}</div>
                              )}
                              {corrs.length > 0 && (
                                <div style={{ fontSize: 11.5, color: "var(--seed-accent)", lineHeight: 1.5 }}>
                                  纠偏：{corrs.join("；")}
                                </div>
                              )}
                              <div>
                                <button
                                  type="button"
                                  className="nx-btn nx-btn--ghost"
                                  onClick={() => openCorrectionDialog(card)}
                                  style={{ display: "inline-flex", alignItems: "center", gap: 5, padding: "4px 10px", fontSize: 11.5 }}
                                >
                                  <Edit3 size={12} /> {corrs.length > 0 ? "编辑纠偏 / 原话" : "觉得不像？添加纠偏"}
                                </button>
                              </div>
                            </div>
                          );
                        })()}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          );
        })()}

        {tab === "world" && (
          <>
            {isChat && (
              <div className="nx-seg nx-base-pick">
                <button
                  type="button"
                  className={profile.baseId === null ? "on" : undefined}
                  onClick={() => setSessionWorldBook(session.id, BLANK_ID)}
                >
                  空白
                </button>
                {books.map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    className={profile.baseId === b.id ? "on" : undefined}
                    onClick={() => setSessionWorldBook(session.id, b.id)}
                  >
                    {b.name}
                  </button>
                ))}
              </div>
            )}
            <div className="nx-world-card">
              <div className="nx-world-name">
                <BookOpen size={15} />
                {activeBook?.name ?? (isChat ? "空白" : selectedWorldName || "还没有设定世界")}
              </div>
              {activeBook?.description && <p className="nx-world-desc">{activeBook.description}</p>}
              {activeBook?.entries?.length ? (
                <p className="nx-muted">常驻设定 {activeBook.entries.filter((e) => !e.disable).length} 条</p>
              ) : null}
            </div>
            {session.archive ? (
              <div className="nx-archive">
                <div className="nx-archive-title">上一卷的剧情摘要</div>
                <p>{session.archive}</p>
              </div>
            ) : (
              <p className="nx-muted">这一卷还没有剧情摘要（整理成新的一卷后会带上）。</p>
            )}
            {isChat && (
              <button type="button" className="nx-link" onClick={() => useUIStore.getState().setSimpleRoute("library")}>
                在素材库里编辑世界 <Link2 size={12} />
              </button>
            )}
          </>
        )}

        {tab === "style" && (
          isChat ? (
            <div className="nx-style-list">
              <button
                type="button"
                className={"nx-style" + (currentStyle === BLANK_ID ? " on" : "")}
                onClick={() => setStylePreset(session.id, BLANK_ID)}
              >
                <span className="nx-style-n">空白</span>
                <span className="nx-style-d">不加任何文风提示，也不下发回复长度</span>
                {currentStyle === BLANK_ID && <Check size={14} />}
              </button>
              <button
                type="button"
                className={"nx-style" + (currentStyle === null ? " on" : "")}
                onClick={() => setStylePreset(session.id, null)}
              >
                <span className="nx-style-n">自动匹配 · {autoStyleName}</span>
                <span className="nx-style-d">按当前题材与视角匹配文风；点此恢复自动</span>
                {currentStyle === null && <Check size={14} />}
              </button>
              {presets
                .filter((p) => (!!p.outputStyle?.trim() || !!p.promptBlocks?.some((block) => block.enabled && block.content.trim())) && p.id !== "player-control")
                .map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className={"nx-style" + (currentStyle === p.id ? " on" : "")}
                    onClick={() => setStylePreset(session.id, p.id)}
                  >
                    <span className="nx-style-n">{p.name}</span>
                    <span className="nx-style-d">{p.description}</span>
                    {currentStyle === p.id && <Check size={14} />}
                  </button>
                ))}
              <p className="nx-panel-hint">切换后下一段开始生效。</p>
            </div>
          ) : (
            <div className="nx-style-list">
              <div className="nx-style nx-style--readonly on">
                <span className="nx-style-n">
                  {currentStyle === BLANK_ID
                    ? "空白"
                    : currentStylePreset
                      ? currentStylePreset.name
                      : `自动匹配 · ${autoStyleName}`}
                </span>
                <span className="nx-style-d">
                  {currentStyle === BLANK_ID
                    ? "未附带文风提示"
                    : currentStylePreset?.description || autoProse.craft || autoStylePreset?.description || "已按开局题材自动匹配该故事文风"}
                </span>
                <Check size={14} />
              </div>
              <p className="nx-panel-hint">已创建故事的文风保持一致，不支持中途改写。</p>
            </div>
          )
        )}
      </div>
      <EditDialog
        open={!!editCard}
        title={"人设纠偏 - " + (editCard?.name ?? "")}
        fields={[
          { key: "corrections", label: "纠偏规则（最高优先，跨卷整理不会覆盖；每行或分号一条）", type: "textarea", value: editCorrections, onChange: setEditCorrections, placeholder: "例：不要写得油腻；对主角嘴硬但会暗中留退路", rows: 3 },
          { key: "quotes", label: "代表原话 / 说话参考（每行一条）", type: "textarea", value: editQuotes, onChange: setEditQuotes, placeholder: "[拒绝时]「这事免谈，你自己看着办。」", rows: 3 },
        ]}
        onSave={() => void saveCorrectionDialog()}
        onCancel={() => setEditCard(null)}
      />
    </Drawer>
  );
}
