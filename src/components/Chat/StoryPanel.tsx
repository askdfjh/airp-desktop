import { useEffect, useRef, useState } from "react";
import { X, MapPin, Clock, Users, Sparkles, BookOpen, Link2, Check, Lock, Unlock, Trash2 } from "lucide-react";
import type { Message, Session } from "@/types";
import { parseSceneAnalysis } from "@/lib/sceneAnalyzer";
import { loadSessionCharacterCards, loadSessionCharacters } from "@/lib/db";
import {
  TIERS,
  dropPerson,
  normalizePeople,
  removeEdge,
  setPersonIdentity,
  setPersonTier,
  tierOf,
  unlockPersonField,
  upsertEdge,
} from "@/lib/people";
import { useWorldStore } from "@/stores/worldStore";
import { useGenerationStore } from "@/stores/generationStore";
import { useSessionStore, ensureSessionHydrated } from "@/stores/sessionStore";
import { useUIStore } from "@/stores/uiStore";
import { BLANK_ID, bookForSession, sessionProfile } from "@/lib/sessionProfile";
import { Drawer, TabIndicator } from "@/components/motion";
import { resolveAutoStyleForSession } from "@/lib/styleMatcher";

type Tab = "scene" | "cast" | "world" | "style";

interface CastItem {
  name: string;
  note?: string;
  detail?: string;
  isAI?: boolean;
}

/**
 * 故事设定面板（规范 UI4-4）：桌面右侧滑出 380px，手机从底部弹出 72%；
 * 四个标签：当前场景 / 出场角色 / 世界设定 / 文风。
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
  const [castOpen, setCastOpen] = useState<string | null>(null);
  const [identityDraft, setIdentityDraft] = useState("");
  const [editingIdentity, setEditingIdentity] = useState<string | null>(null);
  // 人物关系手动编辑（N2 第 6 节）
  const [editingEdge, setEditingEdge] = useState<string | null>(null);
  const [edgeTarget, setEdgeTarget] = useState("");
  const [edgeLabel, setEdgeLabel] = useState("");
  // 显示会话自己的规则书（0.3.5：每个故事一套底座，不再跟随全局）
  const books = useWorldStore((s) => s.books);
  const globalBook = useWorldStore((s) => s.activeBook);
  const activeBook = bookForSession(sessionProfile(session, globalBook?.id ?? null), books, globalBook);
  const selectedWorldName = useUIStore((s) => s.selectedWorldName);
  const playerName = useUIStore((s) => s.playerName);
  const presets = useGenerationStore((s) => s.presets);
  const setStylePreset = useSessionStore((s) => s.setSessionStylePreset);
  const setSessionPeople = useSessionStore((s) => s.setSessionPeople);

  // UI6-7：Esc 关闭故事设定面板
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

  // 出场角色：主角 + 绑定的角色卡 + AI 提取的角色
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const items: CastItem[] = [];
      const heroName = playerName?.trim();
      if (heroName) items.push({ name: heroName, note: "主角", detail: "你在这个故事里扮演的角色" });
      try {
        const cards = await loadSessionCharacterCards(session.id);
        for (const c of cards) {
          items.push({
            name: c.name,
            note: "故事角色",
            detail: c.description || c.systemPrompt,
            isAI: false,
          });
        }
      } catch {
        /* 读不到就只显示主角 */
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
      if (!cancelled) setCast(items);
    })();
    return () => {
      cancelled = true;
    };
  }, [session.id, playerName]);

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

  const currentStyle = session.stylePresetId ?? null;
  const autoStyleId = resolveAutoStyleForSession(session);
  const autoStyleName =
    presets.find((p) => p.id === autoStyleId)?.name ?? "平衡叙事";

  // 0.3.5：底座 / 排版也能在这里改（聊天会话同样可用）
  const setSessionWorldBook = useSessionStore((s) => s.setSessionWorldBook);
  const setFormatEnabled = useSessionStore((s) => s.setFormatEnabled);
  const profile = sessionProfile(session, globalBook?.id ?? null);
  const isChat = session.kind === "blank";

  const allTabs: [Tab, string][] = [
    ["scene", "当前场景"],
    ["cast", "人物"],
    ["world", "世界设定"],
    ["style", "文风"],
  ];
  // 聊天会话：场景 / 人物没内容就不给空标签
  const tabs = allTabs.filter(([k]) => {
    if (!isChat) return true;
    if (k === "scene") return !!scene;
    if (k === "cast") return cast.length > 0 || (session.people?.people.length ?? 0) > 0;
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
          <span id="nr-storypanel-title" className="nx-panel-title">故事设定</span>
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
          {/* 排版开关固定在面板顶部：聊天会话的「当前场景」标签可能是隐藏的，放标签里会点不到 */}
          <div className="nx-panel-row">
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
            // 人物表（N2 第 6 节）：按最近出场排序；心思（want / redLine / refusal / temper / agenda）不显示
            const peopleState = normalizePeople(session.people);
            const people = [...peopleState.people].sort((a, b) => b.lastSeenTurn - a.lastSeenTurn);
            const savePeople = (next: typeof peopleState) => setSessionPeople(session.id, next);
            return (
              <div className="nx-cast-list">
                {people.length === 0 && cast.length === 0 && <p className="nx-muted">还没有出场角色。</p>}
                {people.length === 0 &&
                  cast.map((c) => (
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
                {people.map((p) => {
                  const tier = tierOf(p);
                  const open = castOpen === p.name;
                  const tierLocked = !!p.locked?.includes("tier");
                  const identityLocked = !!p.locked?.includes("identity");
                  const edgesLocked = !!p.locked?.includes("edges");
                  const edges = peopleState.edges.filter((e) => e.a === p.name || e.b === p.name);
                  const records = [
                    ...p.mods
                      .filter((m) => m.reason)
                      .map((m) => `第 ${m.turn} 轮：${m.reason}${m.quote ? `（「${m.quote}」）` : ""}`),
                    ...p.keyMoments.map((k) => `关键事：${k}`),
                  ];
                  return (
                    <div key={p.name} className="nx-cast">
                      <button
                        type="button"
                        className="nx-cast-head"
                        onClick={() => {
                          setCastOpen(open ? null : p.name);
                          setEditingIdentity(null);
                        }}
                      >
                        <span className="nx-cast-name">{p.name}</span>
                        <span className={`nx-cast-tag nx-tier nx-tier--${TIERS.indexOf(tier)}`}>{tier}</span>
                        {p.identity && <span className="nx-cast-sub">{p.identity}</span>}
                      </button>
                      {open && (
                        <div className="nx-cast-detail nx-person">
                          <div className="nx-person-row">
                            <span className="nx-person-label">身份</span>
                            {editingIdentity === p.name ? (
                              <>
                                <input
                                  className="nx-rename-input nx-person-input"
                                  value={identityDraft}
                                  onChange={(e) => setIdentityDraft(e.target.value)}
                                  placeholder="一句话说清他是谁"
                                />
                                <button
                                  type="button"
                                  className="nx-link nx-person-act"
                                  onClick={() => {
                                    savePeople({
                                      ...peopleState,
                                      people: setPersonIdentity(peopleState.people, p.name, identityDraft),
                                    });
                                    setEditingIdentity(null);
                                  }}
                                >
                                  保存
                                </button>
                              </>
                            ) : (
                              <>
                                <span className="nx-person-value">{p.identity || "—"}</span>
                                <button
                                  type="button"
                                  className="nx-link nx-person-act"
                                  onClick={() => {
                                    setEditingIdentity(p.name);
                                    setIdentityDraft(p.identity ?? "");
                                  }}
                                >
                                  改
                                </button>
                                {identityLocked && (
                                  <button
                                    type="button"
                                    className="nx-iconbtn nx-person-lock"
                                    aria-label="解锁身份"
                                    onClick={() =>
                                      savePeople({
                                        ...peopleState,
                                        people: unlockPersonField(peopleState.people, p.name, "identity"),
                                      })
                                    }
                                  >
                                    <Lock size={12} />
                                  </button>
                                )}
                              </>
                            )}
                          </div>
                          <div className="nx-person-row">
                            <span className="nx-person-label">档位</span>
                            <div className="nx-seg nx-person-tiers">
                              {TIERS.map((t) => (
                                <button
                                  key={t}
                                  type="button"
                                  className={t === tier ? "on" : undefined}
                                  onClick={() =>
                                    savePeople({
                                      ...peopleState,
                                      people: setPersonTier(
                                        peopleState.people,
                                        p.name,
                                        t,
                                        // 轮次优先用节奏状态；老会话没有节奏时按用户消息数算
                                        (session.pacing?.rounds[session.pacing.rounds.length - 1]?.turn ??
                                          messages.filter((m) => m.role === "user").length),
                                      ),
                                    })
                                  }
                                >
                                  {t}
                                </button>
                              ))}
                            </div>
                            {tierLocked && (
                              <button
                                type="button"
                                className="nx-iconbtn nx-person-lock"
                                aria-label="解锁档位"
                                onClick={() =>
                                  savePeople({
                                    ...peopleState,
                                    people: unlockPersonField(peopleState.people, p.name, "tier"),
                                  })
                                }
                              >
                                <Unlock size={12} />
                              </button>
                            )}
                          </div>
                          {edges.length > 0 && (
                            <div className="nx-person-edges">
                              {edges.map((e) => (
                                <div key={`${e.a}-${e.b}`} className="nx-person-edge">
                                  <span>{e.a === p.name ? e.b : e.a}：{e.label}</span>
                                  <button
                                    type="button"
                                    className="nx-iconbtn"
                                    aria-label={`删除与${e.a === p.name ? e.b : e.a}的关系`}
                                    onClick={() => savePeople(removeEdge(peopleState, e.a, e.b))}
                                  >
                                    <Trash2 size={11} />
                                  </button>
                                </div>
                              ))}
                            </div>
                          )}
                          {editingEdge === p.name ? (
                            <div className="nx-person-row">
                              <select
                                className="nx-rename-input nx-person-input"
                                value={edgeTarget}
                                onChange={(ev) => setEdgeTarget(ev.target.value)}
                              >
                                <option value="">另一个人</option>
                                {peopleState.people
                                  .filter((x) => x.name !== p.name)
                                  .map((x) => (
                                    <option key={x.name} value={x.name}>{x.name}</option>
                                  ))}
                              </select>
                              <input
                                className="nx-rename-input nx-person-input"
                                value={edgeLabel}
                                onChange={(ev) => setEdgeLabel(ev.target.value)}
                                placeholder="关系（旧仇 / 师徒）"
                              />
                              <button
                                type="button"
                                className="nx-link nx-person-act"
                                onClick={() => {
                                  if (!edgeTarget || !edgeLabel.trim()) return;
                                  savePeople(upsertEdge(peopleState, { a: p.name, b: edgeTarget, label: edgeLabel }, (session.pacing?.rounds[session.pacing.rounds.length - 1]?.turn ?? messages.filter((m) => m.role === "user").length)));
                                  setEditingEdge(null);
                                  setEdgeTarget("");
                                  setEdgeLabel("");
                                }}
                              >
                                保存
                              </button>
                            </div>
                          ) : (
                            <div className="nx-person-row">
                              <span className="nx-person-label">关系</span>
                              <button
                                type="button"
                                className="nx-link nx-person-act"
                                onClick={() => {
                                  setEditingEdge(p.name);
                                  setEdgeTarget("");
                                  setEdgeLabel("");
                                }}
                              >
                                加关系
                              </button>
                              {edgesLocked && (
                                <button
                                  type="button"
                                  className="nx-iconbtn nx-person-lock"
                                  aria-label="解锁关系"
                                  onClick={() =>
                                    savePeople({
                                      ...peopleState,
                                      people: unlockPersonField(peopleState.people, p.name, "edges"),
                                    })
                                  }
                                >
                                  <Lock size={12} />
                                </button>
                              )}
                            </div>
                          )}
                          {records.length > 0 && (
                            <div className="nx-person-record">
                              {records.map((r, i) => <div key={i}>{r}</div>)}
                            </div>
                          )}
                          <button
                            type="button"
                            className="nx-link nx-person-del"
                            onClick={() => {
                              const next = dropPerson(peopleState.people, peopleState.dropped ?? [], p.name);
                              savePeople({ ...peopleState, people: next.people, dropped: next.dropped });
                              setCastOpen(null);
                            }}
                          >
                            <Trash2 size={12} /> 删除
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
                <button
                  type="button"
                  className="nx-link"
                  onClick={() => {
                    onClose();
                    useUIStore.getState().setLibraryTab("character");
                    useUIStore.getState().setSimpleRoute("library");
                  }}
                >
                  去素材库添加角色 <Link2 size={12} />
                </button>
              </div>
            );
          })()}

          {tab === "world" && (
            <>
              {/* 底座：空白 + 已有规则书（会话自己持有，不再跟随全局） */}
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
              <button type="button" className="nx-link" onClick={() => useUIStore.getState().setSimpleRoute("library")}>
                在素材库里编辑世界 <Link2 size={12} />
              </button>
            </>
          )}

          {tab === "style" && (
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
              {presets.filter((p) => (!!p.outputStyle?.trim() || !!p.promptBlocks?.some((block) => block.enabled && block.content.trim())) && p.id !== "player-control").map((p) => (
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
          )}
        </div>
    </Drawer>
  );
}
