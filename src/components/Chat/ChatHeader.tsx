import { useState, useRef } from "react";
import { ArrowLeft, ChevronDown, MoreHorizontal, Check, BookOpenText } from "lucide-react";
import type { Session } from "@/types";
import { Popover } from "@/components/motion";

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
  onOpenSetup,
}: {
  session: Session;
  volumes: HeaderVolume[];
  isBlank: boolean;
  onBack: () => void;
  onRenameRequest: () => void;
  onSwitchVolume: (id: string) => void;
  onOpenReading: () => void;
  /** 故事设定（世界观 / 当前场景 / 出场角色 / 文风）的直达入口 */
  onOpenSetup: () => void;
}) {
  const [volOpen, setVolOpen] = useState(false);
  const volBtnRef = useRef<HTMLButtonElement>(null);
  const volumeNo = session.chainIndex && session.chainIndex > 0 ? session.chainIndex : 1;
  const hasVolumes = !isBlank && volumes.length > 1;

  return (
    <div className="nx-chat-head">
      <div className="nx-chat-head-row">
        <button type="button" className="nx-iconbtn" aria-label="返回书架" onClick={onBack}>
          <ArrowLeft size={20} />
        </button>
        <div className="nx-chat-head-acts">
          {/* 0.3.5：故事设定面板对聊天也开放（底座 / 文风 / 排版都在里面） */}
          <button type="button" className="nx-iconbtn" aria-label="故事设定" title="故事设定" onClick={onOpenSetup}>
            <BookOpenText size={20} />
          </button>
          <button type="button" className="nx-iconbtn" aria-label="阅读设置" onClick={onOpenReading}>
            <MoreHorizontal size={20} />
          </button>
        </div>
        {/* 标题层绝对居中：左右两侧图标数量不同，用 flex 居中会整体偏左 */}
        <div className="nx-chat-head-title">
          <button type="button" className="nx-chat-title" data-vt-chat="title" onClick={onRenameRequest} title="点击重命名">
            {session.title || (isBlank ? "新的聊天" : "未命名故事")}
          </button>
          {(isBlank || hasVolumes) && (
            <div className="nx-chat-sub">
              {isBlank ? (
                <span>自由聊天</span>
              ) : (
                <button
                  ref={volBtnRef}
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

      <Popover
        open={volOpen && hasVolumes}
        onClose={() => setVolOpen(false)}
        anchor={volBtnRef.current}
        maxWidth={300}
        surface={false}
        contentStyle={{ padding: 0, background: "transparent", border: "none", boxShadow: "none" }}
      >
        <div className="nx-volpop nr-mo-surface">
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
      </Popover>
    </div>
  );
}
