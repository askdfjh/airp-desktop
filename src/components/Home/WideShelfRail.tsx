import { useMemo } from "react";
import { Book, MessageSquare, Plus, Star } from "lucide-react";
import { useSessionStore } from "@/stores/sessionStore";
import { useUIStore } from "@/stores/uiStore";
import { groupSessions } from "@/lib/storyGroups";

/** 桌面宽屏（≥1100px）左侧常驻书架（规范 UI6-6）：新建、切换故事不出对话页 */
export function WideShelfRail() {
  const sessions = useSessionStore((s) => s.sessions);
  const favorites = useSessionStore((s) => s.favorites);
  const activeId = useSessionStore((s) => s.activeId);
  const setActive = useSessionStore((s) => s.setActive);
  const setSimpleRoute = useUIStore((s) => s.setSimpleRoute);

  const groups = useMemo(() => {
    const all = groupSessions(sessions, favorites);
    return [...all].sort((a, b) => {
      if (a.favorite !== b.favorite) return a.favorite ? -1 : 1;
      return b.updatedAt - a.updatedAt;
    });
  }, [sessions, favorites]);

  return (
    <aside className="nx-wide-rail" aria-label="我的故事">
      <div className="nx-wide-rail-head">
        <span className="nx-wide-rail-title">我的故事</span>
        <button
          type="button"
          className="nx-btn nx-btn--primary nx-wide-rail-new"
          onClick={() => setSimpleRoute("quickstart")}
        >
          <Plus size={15} /> 新故事
        </button>
      </div>
      <div className="nx-wide-rail-list">
        {groups.length === 0 && (
          <div className="nx-wide-rail-empty">
            <p>还没有故事。</p>
            <button type="button" className="nx-btn nx-btn--ghost" onClick={() => setSimpleRoute("quickstart")}>
              开始第一个故事
            </button>
          </div>
        )}
        {groups.map((g) => {
          const isActive = g.volumes.some((v) => v.id === activeId);
          return (
            <button
              key={g.key}
              type="button"
              className={"nx-wide-rail-item" + (isActive ? " on" : "")}
              onClick={() => {
                const latest = g.latest;
                if (latest) setActive(latest.id);
                setSimpleRoute("chat");
              }}
              title={g.title}
            >
              <span className="nx-wide-rail-ic">{g.kind === "story" ? <Book size={14} /> : <MessageSquare size={14} />}</span>
              <span className="nx-wide-rail-b">
                <span className="nx-wide-rail-t">
                  {g.favorite && <Star size={12} className="nx-row-star" />}
                  {g.title}
                </span>
                <span className="nx-wide-rail-m">
                  {g.kind === "story"
                    ? `${g.latest.genre ? `${g.latest.genre} · ` : ""}${g.volumes.length} 卷`
                    : "聊天"}
                </span>
              </span>
            </button>
          );
        })}
      </div>
      <div className="nx-wide-rail-foot">
        <button
          type="button"
          className="nx-btn nx-btn--text"
          onClick={() => {
            useUIStore.getState().setLibraryTab("character");
            setSimpleRoute("library");
          }}
        >
          素材库：角色与世界 ›
        </button>
      </div>
    </aside>
  );
}
