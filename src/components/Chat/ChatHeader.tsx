import { useState, useEffect } from "react";
import { ArrowLeft, ChevronDown, MoreHorizontal, Check } from "lucide-react";
import type { Session } from "@/types";
import { registerBackHandler } from "@/lib/androidBack";

export interface HeaderVolume {
  session: Session;
  volumeNo: number;
}

/**
 * 对话页顶栏：返回 / 书名 / ⋯（阅读设置）。
 * 阅读时真正会用到的项（换模型、字号、字体、外观、故事操作）都在 ⋯ 的面板里，
 * 顶栏不再挂“故事设定”这类语义不明的图标。
 */
export function ChatHeader({
  session,
  volumes,
  isBlank,
  onBack,
  onRenameRequest,
  onSwitchVolume,
  onOpenReading,
}: {
  session: Session;
  volumes: HeaderVolume[];
  isBlank: boolean;
  onBack: () => void;
  onRenameRequest: () => void;
  onSwitchVolume: (id: string) => void;
  onOpenReading: () => void;
}) {
  const [volOpen, setVolOpen] = useState(false);
  const volumeNo = session.chainIndex && session.chainIndex > 0 ? session.chainIndex : 1;
  const hasVolumes = !isBlank && volumes.length > 1;

  // UI6-5：Android 返回键先关卷列表
  useEffect(() => {
    if (!volOpen) return;
    return registerBackHandler(() => {
      setVolOpen(false);
      return true;
    });
  }, [volOpen]);

  useEffect(() => {
    if (!volOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      setVolOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [volOpen]);

  return (
    <div className="nx-chat-head">
      <div className="nx-chat-head-row">
        <button type="button" className="nx-iconbtn" aria-label="返回书架" onClick={onBack}>
          <ArrowLeft size={20} />
        </button>
        <div className="nx-chat-head-acts">
          <button type="button" className="nx-iconbtn" aria-label="阅读设置" onClick={onOpenReading}>
            <MoreHorizontal size={20} />
          </button>
        </div>
        {/* 标题层绝对居中：左右两侧图标数量不同，用 flex 居中会整体偏左 */}
        <div className="nx-chat-head-title">
          <button type="button" className="nx-chat-title" onClick={onRenameRequest} title="点击重命名">
            {session.title || (isBlank ? "新的聊天" : "未命名故事")}
          </button>
          {(isBlank || hasVolumes) && (
            <div className="nx-chat-sub">
              {isBlank ? (
                <span>自由聊天</span>
              ) : (
                <button
                  type="button"
                  className="nx-volbtn"
                  aria-expanded={volOpen}
                  onClick={() => setVolOpen((v) => !v)}
                >
                  第 {volumeNo} 卷 <ChevronDown size={12} />
                </button>
              )}
            </div>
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
