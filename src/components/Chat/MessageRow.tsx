import { memo, type RefObject } from "react";
import { RotateCcw, Sparkles } from "lucide-react";
import { MessageBody } from "./MessageBody";
import { StreamingText } from "./StreamingText";
import { MessageActions, previewSnippet } from "./MessageActions";
import { ctxHandler } from "@/lib/contextMenu";
import { ErrorCard } from "./ErrorCard";
import type { ChatErrorAction } from "@/lib/friendlyError";
import type { Message } from "@/types";

/** 行内要用到的回调集合：通过 ref 传入，保证行的 props 在流式期间不变 */
export interface MessageRowApi {
  regenerate: (id: string) => void;
  onErrorAction: (action: ChatErrorAction, id: string) => void;
  setMenuOpen: (id: string | null) => void;
  setEditingId: (id: string | null) => void;
  setEditValue: (v: string) => void;
  editAndSend: (id: string, value: string) => void;
  editMessage: (id: string, value: string) => void;
  toggleThink: (id: string, open: boolean) => void;
  thinkSecondsOf: (id: string) => number | undefined;
  menuItemsFor: (m: Message) => Parameters<typeof MessageActions>[0]["items"];
  startLongPress: (id: string) => void;
  endLongPress: () => void;
  clearNew: (id: string) => void;
  handleSuggest: (text: string) => void;
}

export interface MessageRowProps {
  m: Message;
  api: RefObject<MessageRowApi | null>;
  isLast: boolean;
  streaming: boolean;
  busy: boolean;
  hasFormat: boolean;
  highlight: string;
  jumped?: boolean;
  isNew: boolean;
  menuOpen: boolean;
  editing: boolean;
  editValue: string;
  thinkOpen: boolean;
  fontSize: number;
  baseFontSize: number;
  tipStep: number;
  suggestions: readonly string[];
  chapterNo: number;
  chapterTitle: string | null;
  /** 屏外消息跳过排版；最后三条和正在流式的那条不传 */
  skipLayout?: boolean;
}

/**
 * 一条消息。props 里只有算好的原始值，流式期间历史消息的 props 不变，
 * memo 后整行一次都不重渲染（正文另有 MessageBody 的 memo 兜底）。
 */
export const MessageRow = memo(function MessageRow({
  m,
  api: apiRef,
  isLast,
  streaming,
  busy,
  hasFormat,
  highlight,
  jumped,
  isNew,
  menuOpen,
  editing,
  editValue,
  thinkOpen,
  fontSize,
  baseFontSize,
  tipStep,
  suggestions,
  chapterNo,
  chapterTitle,
  skipLayout,
}: MessageRowProps) {
  const api = apiRef.current;
  if (!api) return null;

  // 性能探针（默认不生效）：CDP 里把 window.__perfProbe 设为 true 后，可按消息 id 统计重渲染次数
  if (typeof window !== "undefined" && (window as unknown as { __perfProbe?: boolean }).__perfProbe) {
    const w = window as unknown as { __rowRenders?: Record<string, number>; __rowRendersHistory?: number };
    w.__rowRenders = w.__rowRenders || {};
    w.__rowRenders[m.id] = (w.__rowRenders[m.id] || 0) + 1;
    if (!isLast) w.__rowRendersHistory = (w.__rowRendersHistory || 0) + 1;
  }

  const divider = chapterTitle ? (
    <div className="nx-chapter-divider" key={`ch-${m.id}`}>
      <span>第 {chapterNo} 章 · {chapterTitle}</span>
    </div>
  ) : null;

  if (m.role === "assistant" && m.error) {
    return (
      <div>
        {divider}
        <ErrorCard
          error={m.error}
          allowAutoRetry={!!m.errorAutoRetry}
          onAction={(action) => api.onErrorAction(action, m.id)}
        />
      </div>
    );
  }

  if (m.role === "assistant" && !m.content && !(m.tools && m.tools.length > 0)) {
    // 本轮正在生成、正文还没开始输出：保留占位消息，由下面的打字点提示“AI 正在构思”，
    // 否则发完消息界面毫无反应，用户不知道请求是否发出去了
    if (!(isLast && (streaming || busy))) return null;
  }

  if (editing) {
    return (
      <div className="nx-edit">
        <textarea
          className="nx-edit-area"
          value={editValue}
          onChange={(e) => api.setEditValue(e.target.value)}
          autoFocus
          rows={Math.max(2, editValue.split("\n").length)}
        />
        <div className="nx-edit-ops">
          <button type="button" className="nx-btn" onClick={() => api.setEditingId(null)}>取消</button>
          {m.role === "user" && (
            <button
              type="button"
              className="nx-btn nx-btn--primary"
              onClick={() => {
                api.setEditingId(null);
                api.editAndSend(m.id, editValue);
              }}
              disabled={!editValue.trim()}
            >
              发送
            </button>
          )}
          <button
            type="button"
            className="nx-btn"
            onClick={() => {
              api.setEditingId(null);
              api.editMessage(m.id, editValue);
            }}
            disabled={!editValue.trim()}
          >
            保存
          </button>
        </div>
      </div>
    );
  }

  const thinking = m.thinking;

  return (
    <div
      data-msg-id={m.id}
      data-msg-new={isNew ? "" : undefined}
      onAnimationEnd={(e) => {
        if (e.target !== e.currentTarget) return;
        if (isNew) api.clearNew(m.id);
      }}
      className={
        "nx-msg nx-msg--" +
        m.role +
        (highlight ? " nx-msg-highlight" : "") +
        (jumped ? " nx-msg-jump" : "") +
        (skipLayout ? " nx-msg-skip" : "")
      }
      onContextMenu={ctxHandler(() => api.menuItemsFor(m))}
      onTouchStart={() => api.startLongPress(m.id)}
      onTouchEnd={api.endLongPress}
      onTouchMove={api.endLongPress}
    >
      {divider}
      {m.role === "assistant" ? (
        <div className="nx-msg-ai">
          {(thinking || (isLast && (streaming || busy))) && (
            <div className="nx-msg-head">
              <button
                type="button"
                className="nx-think-toggle"
                onClick={() => api.toggleThink(m.id, thinkOpen)}
              >
                {(() => {
                  const sec = api.thinkSecondsOf(m.id);
                  const thinkingNow = streaming && isLast && !m.content;
                  if (thinkingNow) return `AI 正在构思${sec ? ` ${sec}s` : ""}`;
                  if (sec) return `AI 构思了 ${sec} 秒`;
                  return thinking ? "AI 的构思过程" : "AI 正在构思";
                })()}
                <span className="nx-think-caret">{thinkOpen ? "▾" : "▸"}</span>
              </button>
            </div>
          )}

          {thinkOpen && (thinking || (isLast && (streaming || busy))) && (
            <div className="nx-think-body">{thinking || "正在思考，稍等…"}</div>
          )}

          {m.content ? (
            hasFormat ? (
              // 故事：衬线正文；流式走打字机，已写出的部分按段落 Markdown 渲染
              streaming && isLast ? (
                <StreamingText
                  content={m.content}
                  active
                  render={(text) => (
                    <MessageBody
                      content={text}
                      mode="novel"
                      streaming
                      highlight={highlight}
                      fontSize={baseFontSize}
                    />
                  )}
                />
              ) : (
                <MessageBody content={m.content} mode="novel" highlight={highlight} fontSize={baseFontSize} />
              )
            ) : (
              // 自由聊天：正文全程按 Markdown 渲染（生成中也渲染，避免先看到一堆 ### / ** 再跳变）
              <MessageBody content={m.content} mode="chat" highlight={highlight} fontSize={baseFontSize} />
            )
          ) : (
            <div className="nx-typing">AI 正在构思<span className="nx-dots"><i data-motion-essential /><i data-motion-essential /><i data-motion-essential /></span></div>
          )}

          {m.tools && m.tools.length > 0 && (
            <p className="nx-msg-tools">用了工具：{m.tools.join("、")}</p>
          )}

          {m.images && m.images.length > 0 && (
            <div className="nx-msg-images">
              {m.images.map((img, i) => <img key={i} src={img} alt={`附件 ${i + 1}`} />)}
            </div>
          )}

          <div className="nx-msg-bar">
            {!streaming && m.content && (
              <span className="nx-ai-tag" aria-label="本回答由 AI 生成">内容由 AI 生成</span>
            )}
            {isLast && !streaming && m.content && (
              <button type="button" className={"nx-rewrite" + (tipStep === 2 ? " nx-tip-target" : "")} onClick={() => api.regenerate(m.id)}>
                <RotateCcw size={13} /> 重写
              </button>
            )}
            {!streaming && (
              <MessageActions
                items={api.menuItemsFor(m)}
                open={menuOpen}
                onOpenChange={(v) => api.setMenuOpen(v ? m.id : null)}
                preview={previewSnippet(m.content)}
              />
            )}
          </div>

          {isLast && suggestions.length > 0 && !streaming && (
            <div className={"nx-suggest" + (tipStep === 0 ? " nx-tip-target" : "")}>
              <span className="nx-suggest-title"><Sparkles size={13} /> 你可以：</span>
              <div className="nx-suggest-list">
                {suggestions.map((s, i) => (
                  <button key={i} type="button" className="nx-suggest-btn" onClick={() => api.handleSuggest(s)}>
                    {s}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="nx-msg-user-wrap">
          <div className="nx-msg-user" style={{ fontSize }}>
            {m.images && m.images.length > 0 && (
              <div className="nx-msg-images">
                {m.images.map((img, i) => <img key={i} src={img} alt={`附件 ${i + 1}`} />)}
              </div>
            )}
            {/* 用户消息一律按 chat 排版渲染（故事里也认 Markdown） */}
            <MessageBody content={m.content} mode="chat" highlight={highlight} typography={false} />
          </div>
          {!streaming && (
            <MessageActions
              items={api.menuItemsFor(m)}
              open={menuOpen}
              onOpenChange={(v) => api.setMenuOpen(v ? m.id : null)}
              preview={previewSnippet(m.content)}
            />
          )}
        </div>
      )}
    </div>
  );
});
