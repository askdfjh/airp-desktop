import { useEffect, useMemo, useRef, useState } from "react";
import { Toast } from "@/components/motion";
import { ChevronRight, MessageSquare, MoreHorizontal, Search, Sparkles, Star, Trash2, Undo2, X } from "lucide-react";
import { useSessionStore } from "@/stores/sessionStore";
import { useUIStore } from "@/stores/uiStore";
import { loadMessages } from "@/lib/db";
import { groupSessions, type StoryGroup } from "@/lib/storyGroups";
import { deriveChapterInfo } from "@/lib/chapterInfo";
import { sessionProfile } from "@/lib/sessionProfile";
import { takePendingGroupUndo } from "@/lib/groupUndo";
import { registerBackHandler } from "@/lib/androidBack";
import { ctxHandler } from "@/lib/contextMenu";
import { longPressHandlers } from "@/hooks/useLongPress";
import { useFlipList } from "@/hooks/useFlipList";
import { Sheet } from "@/components/motion";
import { markHeroSource } from "@/lib/motion/heroTransition";

/** 相对时间（与原型 ago() 文案一致） */
function ago(ts: number): string {
  const diff = Date.now() - ts;
  const min = Math.floor(diff / 60000);
  if (min < 1) return "刚刚";
  if (min < 60) return `${min} 分钟前`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} 小时前`;
  const d = Math.floor(h / 24);
  if (d === 1) return "昨天";
  if (d < 7) return `${d} 天前`;
  return `${Math.floor(d / 7)} 周前`;
}

/** 书名 + 卷数说明 */
function volumeLabel(g: StoryGroup): string {
  return g.kind === "chat" ? "聊天" : `${g.volumes.length} 卷`;
}

/**
 * 书架首页（规范 UI3-4，照原型“书架”页）：
 * 继续阅读 → 开始新故事 / 自由聊天 → 我的故事（续集折叠成一本）→ 最近删除。
 * 搜索：先按书名过滤；输入 2 个字以上再搜正文，结果跳转到对应消息。
 */
export function Bookshelf() {
  const sessions = useSessionStore((s) => s.sessions);
  const trash = useSessionStore((s) => s.trash);
  const favorites = useSessionStore((s) => s.favorites);
  const setActive = useSessionStore((s) => s.setActive);
  const createBlankSession = useSessionStore((s) => s.createBlankSession);
  const jumpToMessage = useSessionStore((s) => s.jumpToMessage);
  const doSearch = useSessionStore((s) => s.doSearch);
  const clearSearch = useSessionStore((s) => s.clearSearch);
  const searchResults = useSessionStore((s) => s.searchResults);
  const searching = useSessionStore((s) => s.searching);
  const renameGroup = useSessionStore((s) => s.renameGroup);
  const favoriteGroup = useSessionStore((s) => s.favoriteGroup);
  const removeGroup = useSessionStore((s) => s.removeGroup);
  const restoreGroup = useSessionStore((s) => s.restoreGroup);
  const setSimpleRoute = useUIStore((s) => s.setSimpleRoute);
  const setLibraryTab = useUIStore((s) => s.setLibraryTab);
  const shelfSearchRequest = useUIStore((s) => s.shelfSearchRequest);

  const [searchOpen, setSearchOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [menuKey, setMenuKey] = useState<string | null>(null);
  const [renameTarget, setRenameTarget] = useState<StoryGroup | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [undo, setUndo] = useState<
    | { kind: "delete"; ids: string[]; key: string; title: string; hadFavorite: boolean }
    | { kind: "favorite"; key: string; title: string }
    | null
  >(null);
  const undoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // M3-1：删除 / 撤销 / 收藏后的列表增删重排
  const shelfListRef = useRef<HTMLDivElement | null>(null);
  const trashListRef = useRef<HTMLDivElement | null>(null);
  const shelfFlip = useFlipList(shelfListRef);
  const trashFlip = useFlipList(trashListRef);
  // M3-2：只有“刚收藏的那一行”才让星标弹一下
  const [justFavoritedKey, setJustFavoritedKey] = useState<string | null>(null);
  // 继续阅读卡片：最近一卷的章节号与最后一段正文（按需从库里读一次）
  const [preview, setPreview] = useState<Record<string, { chapterNo: number; text: string }>>({});

  const groups = useMemo(() => groupSessions(sessions, favorites), [sessions, favorites]);
  const trashGroups = useMemo(() => groupSessions(trash, favorites), [trash, favorites]);
  const recent = useMemo(() => [...groups].sort((a, b) => b.updatedAt - a.updatedAt)[0] ?? null, [groups]);

  const q = query.trim();
  const shown = q ? groups.filter((g) => g.title.includes(q)) : groups;

  // 搜索结果（正文检索）：2 个字以上才查
  useEffect(() => {
    if (q.length >= 2) void doSearch(q);
    else clearSearch();
  }, [q, doSearch, clearSearch]);

  // UI6-7：Ctrl+K / ⌘+K 从任意简洁页回到书架并聚焦搜索框
  useEffect(() => {
    if (!shelfSearchRequest) return;
    setSearchOpen(true);
    requestAnimationFrame(() => searchRef.current?.focus());
  }, [shelfSearchRequest]);

  // 读取最近一卷的消息：章节号 + 最后一段 AI 正文
  const previewId = recent?.latest.id ?? null;
  useEffect(() => {
    if (!previewId) return;
    let cancelled = false;
    loadMessages(previewId)
      .then((msgs) => {
        if (cancelled) return;
        const sess = useSessionStore.getState().sessions.find((s) => s.id === previewId);
        const hasFormat = sessionProfile(sess, null).format;
        const { chapterNo } = deriveChapterInfo(msgs, hasFormat);
        const lastAi = [...msgs].reverse().find((m) => m.role === "assistant" && !m.error && m.content.trim());
        const text = lastAi ? lastAi.content.replace(/\n+/g, " ").slice(0, 120) : "";
        setPreview((p) => ({ ...p, [previewId]: { chapterNo, text } }));
      })
      .catch((e) => console.error("[shelf] load preview failed:", e));
    return () => {
      cancelled = true;
    };
  }, [previewId]);

  // Android 返回：菜单 → 重命名弹层 → 搜索 → 交给 AppShell（回上一路由/退出）
  useEffect(() => {
    const unregister = registerBackHandler(() => {
      if (renameTarget) {
        setRenameTarget(null);
        return true;
      }
      if (menuKey) {
        setMenuKey(null);
        return true;
      }
      if (searchOpen) {
        setSearchOpen(false);
        setQuery("");
        return true;
      }
      return false;
    });
    return unregister;
  }, [renameTarget, menuKey, searchOpen]);

  /** `el` 是被点的那张卡片：M2b 的展开过渡从它开始；没有元素时自动退回普通转场 */
  const openGroup = (g: StoryGroup, el?: HTMLElement | null) => {
    markHeroSource(el ?? null, g.key);
    setActive(g.latest.id);
    setSimpleRoute("chat");
  };

  const handleDelete = (g: StoryGroup) => {
    setMenuKey(null);
    shelfFlip.capture();
    trashFlip.capture();
    const ids = removeGroup(g.key);
    if (ids.length === 0) return;
    if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    setUndo({ kind: "delete", ids, key: g.key, title: g.title, hadFavorite: g.favorite });
    undoTimerRef.current = setTimeout(() => setUndo(null), 5000);
  };

  const handleUndo = () => {
    if (!undo) return;
    shelfFlip.capture();
    trashFlip.capture();
    if (undo.kind === "delete") {
      restoreGroup(undo.ids);
      // 撤销时把删除时自动取消的收藏一起恢复，保证「完整恢复」
      if (undo.hadFavorite) favoriteGroup(undo.key, true);
    } else {
      favoriteGroup(undo.key, true);
    }
    setUndo(null);
    if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
  };

  /** UI6-3：移出收藏不弹确认，给 5 秒撤销 */
  const handleToggleFavorite = (g: StoryGroup) => {
    const next = !g.favorite;
    shelfFlip.capture();
    favoriteGroup(g.key, next);
    setJustFavoritedKey(next ? g.key : null);
    setMenuKey(null);
    if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    if (next) {
      setUndo(null);
      return;
    }
    setUndo({ kind: "favorite", key: g.key, title: g.title });
    undoTimerRef.current = setTimeout(() => setUndo(null), 5000);
  };

  /** 右键/长按菜单：只保留四个高频动作 */
  const contextItems = (g: StoryGroup) => [
    { label: "打开", onClick: () => openGroup(g) },
    {
      label: "重命名",
      onClick: () => {
        setRenameTarget(g);
        setRenameValue(g.title);
      },
    },
    {
      label: g.favorite ? "取消收藏" : "收藏",
      checked: g.favorite,
      onClick: () => handleToggleFavorite(g),
    },
    { label: "删除", danger: true, onClick: () => handleDelete(g) },
  ];

  // 对话页删除故事后回到书架：把刚删的那组接过来，弹 5 秒可撤销提示（规范 UI4-2）
  useEffect(() => {
    const p = takePendingGroupUndo();
    if (!p) return;
    setUndo({ kind: "delete", ids: p.ids, key: p.key, title: p.title, hadFavorite: p.hadFavorite });
    if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    undoTimerRef.current = setTimeout(() => setUndo(null), 5000);
  }, []);

  const openMenuGroup = menuKey ? groups.find((g) => g.key === menuKey) ?? null : null;

  return (
    <div className="nx-page nx-shelf">
      <header className="nr-phead">
        <div className="nr-phead-inner">
          <h1>书架</h1>
          <button
            className="nx-iconbtn"
            onClick={() => {
              setSearchOpen((v) => !v);
              if (searchOpen) setQuery("");
            }}
            aria-label="搜索故事"
          >
            <Search size={18} />
          </button>
        </div>
      </header>

      {searchOpen && (
        <div className="nx-searchbar">
          <Search size={15} />
          <input
            className="nx-search-input"
            ref={searchRef}
            autoFocus
            placeholder="搜索故事名或聊天记录"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <button className="nx-iconbtn" onClick={() => setQuery("")} aria-label="清空">
              <X size={16} />
            </button>
          )}
        </div>
      )}

      <div className="nx-page-scroll">
        <div className="nx-wrap">
          {groups.length === 0 ? (
            <div className="nx-empty">
              <h2>还没有故事</h2>
              <p>选一个题材，AI 会马上为你写下第一章。<br />不想选也行，交给“随便来一个”。</p>
              <button className="nx-btn nx-btn--primary nx-btn--lg" onClick={() => setSimpleRoute("quickstart")}>
                <Sparkles size={18} /> 开始我的第一个故事
              </button>
              <div className="nx-empty-alt">
                <button className="nx-btn nx-btn--text" onClick={() => { createBlankSession(); setSimpleRoute("chat"); }}>
                  或者，先随便聊聊 ›
                </button>
              </div>
            </div>
          ) : (
            <>
              {recent && (
                <button
                  className="nx-continue"
                  data-vt-group={recent.key}
                  onClick={(e) => openGroup(recent, e.currentTarget)}
                >
                  <span className="nx-continue-top">
                    <span className="nx-continue-k">{recent.kind === "story" ? "继续阅读" : "继续聊天"}</span>
                    <span className="nx-continue-time">{ago(recent.updatedAt)}</span>
                  </span>
                  <span className="nx-continue-t" data-vt-part="title">{recent.title}</span>
                  <span className="nx-continue-m">
                    {recent.kind === "story"
                      ? `${recent.latest.genre ? `${recent.latest.genre} · ` : ""}${volumeLabel(recent)} · 第 ${preview[recent.latest.id]?.chapterNo ?? 1} 章`
                      : `聊天 · ${recent.volumes.length} 段`}
                  </span>
                  {preview[recent.latest.id]?.text ? (
                    <span className="nx-continue-q">{preview[recent.latest.id].text}</span>
                  ) : (
                    <span className="nx-continue-q">还没有正文，点进去开始写。</span>
                  )}
                  <span className="nx-continue-go">
                    继续 <ChevronRight size={15} />
                  </span>
                </button>
              )}

              <div className="nx-shelf-acts">
                <button className="nx-btn nx-btn--primary nx-btn--lg" onClick={() => setSimpleRoute("quickstart")}>
                  <Sparkles size={18} /> 开始新故事
                </button>
                <button
                  className="nx-btn nx-btn--ghost nx-btn--lg"
                  onClick={() => {
                    createBlankSession();
                    setSimpleRoute("chat");
                  }}
                >
                  <MessageSquare size={18} /> 自由聊天
                </button>
              </div>

              <div className="nx-sec-head">
                <span>我的故事</span>
                <button
                  className="nx-btn nx-btn--text"
                  onClick={() => {
                    setLibraryTab("character");
                    setSimpleRoute("library");
                  }}
                >
                  素材库 ›
                </button>
              </div>

              {q.length >= 2 && (
                <div className="nx-search-results">
                  <div className="nx-search-results-head">
                    {searching ? "正在搜索正文…" : `在故事内容中找到 ${searchResults.length} 处`}
                  </div>
                  {searchResults.slice(0, 8).map((r) => (
                    <button
                      key={`${r.sessionId}:${r.messageId}`}
                      className="nx-search-result"
                      onClick={() => {
                        jumpToMessage(r.sessionId, r.messageId, q);
                        setSimpleRoute("chat");
                      }}
                    >
                      <span className="nx-search-result-t">{r.sessionTitle}</span>
                      <span className="nx-search-result-x">{r.content.replace(/\n+/g, " ").slice(0, 80)}</span>
                    </button>
                  ))}
                </div>
              )}

              <div className="nx-flip-list" ref={shelfListRef}>
              {shown.map((g) => (
                <div
                  key={g.key}
                  className="nx-row"
                  role="button"
                  tabIndex={0}
                  data-flip-key={g.key}
                  data-vt-group={g.key}
                  onClick={(e) => openGroup(g, e.currentTarget)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") openGroup(g, e.currentTarget);
                  }}
                  onContextMenu={ctxHandler(() => contextItems(g))}
                  {...longPressHandlers(() => contextItems(g))}
                >
                  <span className="nx-row-ic">{g.kind === "story" ? g.title.slice(0, 1) : <MessageSquare size={15} />}</span>
                  <span className="nx-row-b">
                    <span className="nx-row-t">
                      {g.favorite && (
                        <Star
                          size={13}
                          className="nx-row-star"
                          data-just-favorited={justFavoritedKey === g.key ? "" : undefined}
                          onAnimationEnd={(e) => {
                            if (e.target !== e.currentTarget) return;
                            if (justFavoritedKey === g.key) setJustFavoritedKey(null);
                          }}
                        />
                      )}
                      <span className="nx-row-t-text" data-vt-part="title">{g.title}</span>
                    </span>
                    <span className="nx-row-m">
                      {g.kind === "story" && g.latest.genre ? `${g.latest.genre} · ` : ""}
                      {volumeLabel(g)} · {ago(g.updatedAt)}
                    </span>
                  </span>
                  <button
                    className="nx-iconbtn nx-row-more"
                    aria-label="更多"
                    onClick={(e) => {
                      e.stopPropagation();
                      setMenuKey(g.key);
                    }}
                  >
                    <MoreHorizontal size={18} />
                  </button>
                </div>
              ))}
              </div>
              {shown.length === 0 && (
                <div className="nx-list-empty">
                  <p className="nx-muted">没有找到相关的故事</p>
                  {query ? (
                    <button className="nx-btn nx-btn--ghost" onClick={() => setQuery("")}>清空搜索</button>
                  ) : (
                    <button className="nx-btn nx-btn--primary" onClick={() => setSimpleRoute("quickstart")}>开始新故事</button>
                  )}
                </div>
              )}

              {trashGroups.length > 0 && (
                <div className="nx-deleted">
                  <div className="nx-sec-head">
                    <span>最近删除 · 30 天内可以恢复</span>
                  </div>
                  <div className="nx-flip-list" ref={trashListRef}>
                  {trashGroups.map((g) => (
                    <div key={g.key} className="nx-row nx-row--static" data-flip-key={g.key}>
                      <span className="nx-row-ic"><Trash2 size={16} /></span>
                      <span className="nx-row-b">
                        <span className="nx-row-t">{g.title}</span>
                        <span className="nx-row-m">{g.volumes.length} 卷 · {ago(g.updatedAt)}</span>
                      </span>
                      <button
                        className="nx-btn nx-btn--text nx-row-restore"
                        onClick={() => {
                          // 恢复：回收站这一行淡出，同时书架列表里那本淡入
                          trashFlip.capture();
                          shelfFlip.capture();
                          restoreGroup(g.volumes.map((v) => v.id));
                        }}
                      >
                        恢复
                      </button>
                    </div>
                  ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      <Sheet
        open={!!(menuKey && openMenuGroup)}
        onClose={() => setMenuKey(null)}
        className="nx-sheet"
        labelledBy="nr-bookmenu-title"
      >
        <div className="nx-sheet-head">
          <h3 id="nr-bookmenu-title">{openMenuGroup?.title}</h3>
          <button className="nx-iconbtn" onClick={() => setMenuKey(null)} aria-label="关闭">
            <X size={18} />
          </button>
        </div>
        <div className="nx-menu">
          <button
            className="nx-menu-item"
            onClick={() => {
              if (!openMenuGroup) return;
              setRenameValue(openMenuGroup.title);
              setRenameTarget(openMenuGroup);
              setMenuKey(null);
            }}
          >
            重命名
          </button>
          <button
            className="nx-menu-item"
            onClick={() => openMenuGroup && handleToggleFavorite(openMenuGroup)}
          >
            {openMenuGroup?.favorite ? "取消收藏" : "收藏（置顶显示）"}
          </button>
          <button className="nx-menu-item nx-menu-item--danger" onClick={() => openMenuGroup && handleDelete(openMenuGroup)}>
            {openMenuGroup?.kind === "story" ? "删除这本书" : "删除这个聊天"}
          </button>
        </div>
      </Sheet>

      <Sheet
        open={!!renameTarget}
        onClose={() => setRenameTarget(null)}
        className="nx-sheet"
        labelledBy="nr-rename-title"
      >
        <h3 id="nr-rename-title">重命名</h3>
        <input
          className="nx-input nx-rename-input"
          autoFocus
          value={renameValue}
          maxLength={40}
          onChange={(e) => setRenameValue(e.target.value)}
        />
        <div className="nx-sheet-ops">
          <button className="nx-btn nx-btn--ghost" onClick={() => setRenameTarget(null)}>取消</button>
          <button
            className="nx-btn nx-btn--primary"
            onClick={() => {
              const t = renameValue.trim();
              if (t && renameTarget) renameGroup(renameTarget.key, t);
              setRenameTarget(null);
            }}
          >
            保存
          </button>
        </div>
      </Sheet>

      <Toast
        open={!!undo}
        toastKey={undo ? `${undo.kind}:${undo.title}` : ""}
        className="nx-toast"
        role="status"
      >
        {undo && (
          <>
            <span>
              {undo.kind === "delete"
                ? `已删除「${undo.title}」${undo.hadFavorite ? "（已取消收藏）" : ""}`
                 : `已把「${undo.title}」移出收藏`}
            </span>
            <button className="nx-toast-undo" onClick={handleUndo}>
              <Undo2 size={14} /> 撤销
            </button>
          </>
        )}
      </Toast>
    </div>
  );
}
