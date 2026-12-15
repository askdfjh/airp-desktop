import { useState, useRef } from "react";
import { ArrowLeft, ChevronDown, MoreHorizontal, Check, BookOpenText } from "lucide-react";
import type { Session } from "@/types";
import { Popover } from "@/components/motion";
import { ringLevel } from "@/lib/contextRing";

export interface HeaderVolume {
  session: Session;
  volumeNo: number;
}

/** 顶栏上下文占用圆环：只显示百分比，点开才给数字与整理入口 */
export interface HeaderOccupancy {
  pct: number;
  used: number;
  total: number;
}

/**
 * 对话页顶栏：返回 / 书名 / ⋯（阅读设置）。
 * 阅读时真正会用到的项（换模型、字号、字体、外观、故事操作）都在 ⋯ 的面板里，
 * 顶栏不再挂“故事设定”这类语义不明的图标。
 */
export function ChatHeader({
  session,
  volumes,
  isChat,
  onBack,
  onRenameRequest,
  onSwitchVolume,
  onOpenReading,
  onOpenSetup,
  bookPulse,
  occupancy,
  canCompress,
  onNewVolume,
  tipStep,
}: {
  session: Session;
  volumes: HeaderVolume[];
  isChat: boolean;
  onBack: () => void;
  onRenameRequest: () => void;
  onSwitchVolume: (id: string) => void;
  onOpenReading: () => void;
  /** 故事档案 / 聊天设定的直达入口 */
  onOpenSetup: () => void;
  /** 主角概念卡缩回书本时的微脉冲反馈 */
  bookPulse?: boolean;
  /** 上下文占用；不传或 null 不显示（自由聊天、只读卷） */
  occupancy?: HeaderOccupancy | null;
  /** 当前卷是否还能整理出新卷 */
  canCompress?: boolean;
  onNewVolume?: () => void;
  /** 新手引导步骤（1 时高亮右上角书本按钮） */
  tipStep?: number;
}) {
  const [volOpen, setVolOpen] = useState(false);
  const [ctxOpen, setCtxOpen] = useState(false);
  const ctxBtnRef = useRef<HTMLButtonElement>(null);
  const volBtnRef = useRef<HTMLButtonElement>(null);
  const volumeNo = session.chainIndex && session.chainIndex > 0 ? session.chainIndex : 1;
  const hasVolumes = !isChat && volumes.length > 1;

  return (
    <div className="nx-chat-head">
      <div className="nx-chat-head-row">
        <button type="button" className="nx-iconbtn" aria-label="返回书架" onClick={onBack}>
          <ArrowLeft size={20} />
        </button>
        <div className="nx-chat-head-title">
          <button type="button" className="nx-chat-title" data-vt-chat="title" onClick={onRenameRequest} title="点击重命名">
            {session.title || (isChat ? "新的聊天" : "未命名故事")}
          </button>
          {(isChat || hasVolumes) && (
            <div className="nx-chat-sub">
              {isChat ? (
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
        <div className="nx-chat-head-acts">
          {occupancy && (
            <button
              ref={ctxBtnRef}
              type="button"
              className={"nx-ctxring is-" + ringLevel(occupancy.pct)}
              aria-label={`上下文占用 ${occupancy.pct}%`}
              title={`上下文 ${occupancy.pct}%`}
              onClick={() => setCtxOpen((v) => !v)}
            >
              <svg viewBox="0 0 28 28" width="26" height="26" aria-hidden="true">
                <circle cx="14" cy="14" r="10.5" fill="none" stroke="currentColor" strokeOpacity="0.16" strokeWidth="2.6" />
                <circle
                  cx="14"
                  cy="14"
                  r="10.5"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.6"
                  strokeLinecap="round"
                  strokeDasharray={`${Math.min(100, occupancy.pct) * 0.6597} 66`}
                  transform="rotate(-90 14 14)"
                />
              </svg>
              <span>{occupancy.pct}</span>
            </button>
          )}
          <button
            type="button"
            className={"nx-iconbtn" + (tipStep === 1 ? " nx-tip-target" : "")}
            data-story-book-btn="true"
            data-book-pulse={bookPulse ? "true" : undefined}
            aria-label={isChat ? "聊天设定" : "故事档案"}
            title={isChat ? "聊天设定" : "故事档案"}
            onClick={onOpenSetup}
          >
            <BookOpenText size={20} />
          </button>
          <button type="button" className="nx-iconbtn" aria-label="阅读设置" onClick={onOpenReading}>
            <MoreHorizontal size={20} />
          </button>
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

      <Popover
        open={ctxOpen && !!occupancy}
        onClose={() => setCtxOpen(false)}
        anchor={ctxBtnRef.current}
        maxWidth={260}
        surface={false}
        contentStyle={{
          padding: 0,
          background: "transparent",
          border: "none",
          boxShadow: "none",
          borderRadius: 14,
          overflow: "visible",
        }}
      >
        {occupancy && (
          <div className="nx-ctxpop">
            <div className="nx-ctxpop-line">
              <span>上下文 {occupancy.pct}%</span>
              <span className="nx-ctxpop-num">
                {wan(occupancy.used)} 万 / {wan(occupancy.total)} 万
              </span>
            </div>
            {!isChat && (
              <button
                type="button"
                className="nx-ctxpop-btn"
                disabled={!canCompress}
                onClick={() => {
                  setCtxOpen(false);
                  onNewVolume?.();
                }}
              >
                整理成新卷
              </button>
            )}
          </div>
        )}
      </Popover>
    </div>
  );
}

/** token 数按万显示，一位小数 */
function wan(n: number): string {
  return (n / 10000).toFixed(1);
}
