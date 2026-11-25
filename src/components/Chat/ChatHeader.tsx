import { useState, useEffect } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, ChevronDown, MoreHorizontal, SlidersHorizontal, Check } from "lucide-react";
import type { Session } from "@/types";
import { registerBackHandler } from "@/lib/androidBack";

export interface HeaderVolume {
  session: Session;
  volumeNo: number;
}

/**
 * 对话页顶栏（规范 UI4-2）：返回 / 书名（可重命名）/ 卷与章节 / 故事设定 / ⋯。
 * 只负责展示与展开菜单，具体动作由 SimpleChat 传入。
 */
export function ChatHeader({
  session,
  volumes,
  chapterNo,
  chapterName,
  isBlank,
  onBack,
  onRenameRequest,
  onSwitchVolume,
  onOpenSetup,
  onOpenModel,
  onExport,
  onSettings,
  onDelete,
  onNewVolume,
  readOnly,
  setupHighlight = false,
}: {
  session: Session;
  volumes: HeaderVolume[];
  chapterNo: number;
  chapterName: string | null;
  isBlank: boolean;
  onBack: () => void;
  onRenameRequest: () => void;
  onSwitchVolume: (id: string) => void;
  onOpenSetup: () => void;
  onOpenModel: () => void;
  onExport: () => void;
  onSettings: () => void;
  onDelete: () => void;
  onNewVolume: () => void;
  readOnly: boolean;
  /** UI6-2 新手提示：高亮故事设定按钮 */
  setupHighlight?: boolean;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [volOpen, setVolOpen] = useState(false);
  const volumeNo = session.chainIndex && session.chainIndex > 0 ? session.chainIndex : 1;
  const hasVolumes = !isBlank && volumes.length > 1;

  // UI6-5：Android 返回键先关菜单，再退出页面
  useEffect(() => {
    if (!menuOpen && !volOpen) return;
    return registerBackHandler(() => {
      if (menuOpen) setMenuOpen(false);
      else setVolOpen(false);
      return true;
    });
  }, [menuOpen, volOpen]);

  useEffect(() => {
    if (!menuOpen && !volOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      if (menuOpen) setMenuOpen(false);
      else setVolOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menuOpen, volOpen]);

  return (
    <div className="nx-chat-head">
      <div className="nx-chat-head-row">
        <button type="button" className="nx-iconbtn" aria-label="返回书架" onClick={onBack}>
          <ArrowLeft size={20} />
        </button>
        <div className="nx-chat-head-title">
          <button type="button" className="nx-chat-title" onClick={onRenameRequest} title="点击重命名">
            {session.title || (isBlank ? "新的聊天" : "未命名故事")}
          </button>
          <div className="nx-chat-sub">
            {isBlank ? (
              <span>自由聊天</span>
            ) : (
              <>
                {hasVolumes ? (
                  <button
                    type="button"
                    className="nx-volbtn"
                    aria-expanded={volOpen}
                    onClick={() => setVolOpen((v) => !v)}
                  >
                    第 {volumeNo} 卷 <ChevronDown size={12} />
                  </button>
                ) : null}
                <span className="nx-chat-sub-meta">
                  第 {chapterNo} 章{chapterName ? ` · ${chapterName}` : ""}
                  {readOnly ? " · 只读" : ""}
                </span>
              </>
            )}
          </div>
        </div>
        {!isBlank && (
          <button
            type="button"
            className={"nx-iconbtn nx-chat-setupbtn" + (setupHighlight ? " nx-tip-target" : "")}
            onClick={onOpenSetup}
            aria-label="故事设定"
          >
            <SlidersHorizontal size={18} />
          </button>
        )}
        <div className="nx-chat-menuwrap">
          <button
            type="button"
            className="nx-iconbtn"
            aria-label="更多"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((v) => !v)}
          >
            <MoreHorizontal size={20} />
          </button>
          {menuOpen && (
            <>
              {createPortal(
                <div className="nx-menu-backdrop nx-menu-backdrop--head" onClick={() => setMenuOpen(false)} />,
                document.body,
              )}
              <div className="nx-chat-menu">
                <button
                  type="button"
                  className="nx-msg-menu-item"
                  onClick={() => {
                    setMenuOpen(false);
                    onRenameRequest();
                  }}
                >
                  重命名
                </button>
                {!isBlank && (
                  <button
                    type="button"
                    className="nx-msg-menu-item"
                    onClick={() => {
                      setMenuOpen(false);
                      onNewVolume();
                    }}
                  >
                    整理成新卷
                  </button>
                )}
                <button
                  type="button"
                  className="nx-msg-menu-item"
                  onClick={() => {
                    setMenuOpen(false);
                    onOpenModel();
                  }}
                >
                  换个 AI 模型
                </button>
                {!isBlank && (
                  <button
                    type="button"
                    className="nx-msg-menu-item"
                    onClick={() => {
                      setMenuOpen(false);
                      onExport();
                    }}
                  >
                    导出这个故事
                  </button>
                )}
                <button
                  type="button"
                  className="nx-msg-menu-item"
                  onClick={() => {
                    setMenuOpen(false);
                    onSettings();
                  }}
                >
                  设置
                </button>
                <button
                  type="button"
                  className="nx-msg-menu-item nx-msg-menu-item--danger"
                  onClick={() => {
                    setMenuOpen(false);
                    onDelete();
                  }}
                >
                  {isBlank ? "删除这个聊天" : "删除这个故事"}
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      {volOpen && hasVolumes && (
        <>
          <div className="nx-menu-backdrop" onClick={() => setVolOpen(false)} />
          <div className="nx-volpop">
            {volumes.map((v) => {
              const current = v.session.id === session.id;
              return (
                <button
                  key={v.session.id}
                  type="button"
                  className={"nx-volitem" + (current ? " on" : "")}
                  onClick={() => {
                    setVolOpen(false);
                    if (!current) onSwitchVolume(v.session.id);
                  }}
                >
                  <span className="nx-volitem-n">第 {v.volumeNo} 卷 · {v.session.title}</span>
                  <span className="nx-volitem-s">
                    {current ? <><Check size={12} /> 正在写</> : v.session.locked ? "只读" : "只读"}
                  </span>
                </button>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
