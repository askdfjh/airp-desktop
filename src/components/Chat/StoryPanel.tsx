import { useEffect, useRef, useState } from "react";
import { X, MapPin, Clock, Users, Sparkles, BookOpen, Link2, Check } from "lucide-react";
import type { Message, Session } from "@/types";
import { parseSceneAnalysis } from "@/lib/sceneAnalyzer";
import { loadSessionCharacterCards, loadSessionCharacters } from "@/lib/db";
import { useWorldStore } from "@/stores/worldStore";
import { useGenerationStore } from "@/stores/generationStore";
import { useSessionStore, ensureSessionHydrated } from "@/stores/sessionStore";
import { useUIStore } from "@/stores/uiStore";
import { bookForSession, sessionProfile } from "@/lib/sessionProfile";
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
  // 显示会话自己的规则书（0.3.5：每个故事一套底座，不再跟随全局）
  const books = useWorldStore((s) => s.books);
  const globalBook = useWorldStore((s) => s.activeBook);
  const activeBook = bookForSession(sessionProfile(session, globalBook?.id ?? null), books, globalBook);
  const selectedWorldName = useUIStore((s) => s.selectedWorldName);
  const playerName = useUIStore((s) => s.playerName);
  const presets = useGenerationStore((s) => s.presets);
  const setStylePreset = useSessionStore((s) => s.setSessionStylePreset);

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
          {([
            ["scene", "当前场景"],
            ["cast", "出场角色"],
            ["world", "世界设定"],
            ["style", "文风"],
          ] as [Tab, string][]).map(([k, label]) => (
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

          {tab === "cast" && (
            <div className="nx-cast-list">
              {cast.length === 0 && <p className="nx-muted">还没有出场角色。</p>}
              {cast.map((c) => (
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
              <p className="nx-panel-hint">想改角色设定请去素材库，这里只做展示。</p>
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
          )}

          {tab === "world" && (
            <>
              <div className="nx-world-card">
                <div className="nx-world-name">
                  <BookOpen size={15} />
                  {selectedWorldName || activeBook?.name || "还没有设定世界"}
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
