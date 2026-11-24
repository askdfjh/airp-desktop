import { useEffect, useRef, useState } from "react";
import { Plus, ArrowUp, Square, Image as ImageIcon, FileText, Globe, Check, X } from "lucide-react";
import { AttachmentPicker, type Attachment } from "./AttachmentPicker";
import { fitTextarea } from "@/lib/autoGrow";
import { FREE_CHAT_PLACEHOLDER } from "./freeChatCopy";

/**
 * 对话页底栏（规范 UI4-3）：常驻只有「+」、输入框、发送/停止。
 * 图片/文件/联网收进「+」菜单；图片与文件复用 AttachmentPicker 的选择与压缩逻辑。
 */
export function Composer({
  isBlank,
  value,
  onChange,
  onSend,
  onStop,
  busy,
  disabled,
  attachments,
  onAttachmentsChange,
  webSearchOn,
  onToggleWebSearch,
  supportsImages,
  toolsUnsupported,
  readOnly,
  readOnlyVolume,
  onGoLatest,
}: {
  isBlank: boolean;
  value: string;
  onChange: (v: string) => void;
  onSend: () => void;
  onStop: () => void;
  busy: boolean;
  disabled: boolean;
  attachments: Attachment[];
  onAttachmentsChange: (a: Attachment[]) => void;
  webSearchOn: boolean;
  onToggleWebSearch: (on: boolean) => void;
  supportsImages: boolean;
  toolsUnsupported: boolean;
  readOnly: boolean;
  readOnlyVolume: number;
  onGoLatest: () => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [narrow, setNarrow] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const pickerRef = useRef<HTMLDivElement>(null);
  const composingRef = useRef(false);

  // 窄屏（≤640）输入框宽度不足，占位文字换短句，避免被裁掉
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 640px)");
    const sync = () => setNarrow(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    const close = () => setMenuOpen(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [menuOpen]);

  useEffect(() => {
    if (readOnly) return;
    const el = inputRef.current;
    if (el) fitTextarea(el, 144);
  }, [value, readOnly]);

  const send = () => {
    if (busy || disabled) return;
    if (!value.trim() && attachments.length === 0) return;
    onSend();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Escape") {
      if (menuOpen) {
        setMenuOpen(false);
        e.preventDefault();
        return;
      }
      if (busy) {
        onStop();
        e.preventDefault();
      }
      return;
    }
    if (e.key !== "Enter" || e.shiftKey) return;
    // 输入法组字中的 Enter 不发送
    if (composingRef.current || e.nativeEvent.isComposing) return;
    e.preventDefault();
    send();
  };

  const pick = (kind: "image" | "file") => {
    setMenuOpen(false);
    const btn = pickerRef.current?.querySelector<HTMLButtonElement>(`[data-pick="${kind}"]`);
    btn?.click();
  };

  if (readOnly) {
    return (
      <div className="nx-composer nx-composer--readonly">
        <p>这是第 {readOnlyVolume} 卷，已经整理归档。</p>
        <button type="button" className="nx-btn nx-btn--primary" onClick={onGoLatest}>
          去最新一卷继续写
        </button>
      </div>
    );
  }

  return (
    <div className="nx-composer">
      <div className="nx-hidden-picker" ref={pickerRef} aria-hidden="true">
        <AttachmentPicker
          attachments={attachments}
          onChange={onAttachmentsChange}
          disabled={busy}
          compact
        />
      </div>

      {attachments.length > 0 && (
        <div className="nx-attach-row">
          {attachments.map((att) => (
            <div key={att.id} className="nx-attach-item">
              {att.type === "image" ? (
                <img src={att.dataUrl} alt={att.name} />
              ) : (
                <>
                  <FileText size={13} />
                  <span>{att.name}</span>
                </>
              )}
              <button
                type="button"
                aria-label="移除附件"
                onClick={() => onAttachmentsChange(attachments.filter((a) => a.id !== att.id))}
              >
                <X size={12} />
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="nx-composer-row">
        <div className="nx-pluswrap">
          <button
            type="button"
            className="nx-iconbtn"
            aria-label="添加附件或联网"
            aria-expanded={menuOpen}
            disabled={busy}
            onClick={() => setMenuOpen((v) => !v)}
          >
            <Plus size={20} />
          </button>
          {menuOpen && (
            <div className="nx-plusmenu" onMouseDown={(e) => e.stopPropagation()}>
              <button
                type="button"
                className="nx-plusitem"
                disabled={!supportsImages}
                onClick={() => pick("image")}
              >
                <ImageIcon size={15} />
                <span className="nx-plusitem-t">图片</span>
                {!supportsImages && <span className="nx-plusitem-note">当前 AI 看不了图片</span>}
              </button>
              <button type="button" className="nx-plusitem" onClick={() => pick("file")}>
                <FileText size={15} />
                <span className="nx-plusitem-t">文件</span>
              </button>
              <button
                type="button"
                className={"nx-plusitem" + (webSearchOn ? " on" : "")}
                disabled={toolsUnsupported}
                onClick={() => {
                  setMenuOpen(false);
                  onToggleWebSearch(!webSearchOn);
                }}
              >
                <Globe size={15} />
                <span className="nx-plusitem-t">联网查资料</span>
                {toolsUnsupported ? (
                  <span className="nx-plusitem-note">当前模型不支持工具</span>
                ) : (
                  <>
                    <span className="nx-plusitem-note">
                      {isBlank ? "回答最新的问题时会用到" : "写故事时一般不需要"}
                    </span>
                    {webSearchOn && <Check size={14} className="nx-plusitem-check" />}
                  </>
                )}
              </button>
            </div>
          )}
        </div>

        <textarea
          ref={inputRef}
          className="nx-composer-input"
          rows={1}
          value={value}
          placeholder={
            isBlank
              ? FREE_CHAT_PLACEHOLDER
              : narrow
                ? "写下来要做什么，或点上面的推荐……"
                : "写下你接下来要做的事，或者直接点上面的推荐……"
          }
          onChange={(e) => onChange(e.target.value)}
          onInput={(e) => fitTextarea(e.currentTarget, 144)}
          onKeyDown={handleKeyDown}
          onCompositionStart={() => {
            composingRef.current = true;
          }}
          onCompositionEnd={() => {
            composingRef.current = false;
          }}
          disabled={disabled}
        />

        {busy ? (
          <button type="button" className="nx-sendbtn nx-sendbtn--stop" onClick={onStop} aria-label="停止生成">
            <Square size={14} />
          </button>
        ) : (
          <button
            type="button"
            className="nx-sendbtn"
            onClick={send}
            disabled={disabled || (!value.trim() && attachments.length === 0)}
            aria-label="发送"
          >
            <ArrowUp size={18} />
          </button>
        )}
      </div>
      {webSearchOn && <p className="nx-composer-note">已开启联网查资料</p>}
    </div>
  );
}
