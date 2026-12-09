import { useEffect, useRef, useState } from "react";
import { Plus, ArrowUp, Square, Image as ImageIcon, FileText, Globe, Check, X, Brain } from "lucide-react";
import { AttachmentPicker, type Attachment } from "./AttachmentPicker";
import { fitTextarea } from "@/lib/autoGrow";
import { keyboardInset, subscribeKeyboard } from "@/lib/motion/keyboardInset";
import { Popover, Sheet } from "@/components/motion";
import { THINKING_LEVELS, type ThinkingLevel } from "@/types";

const THINKING_LABEL: Record<ThinkingLevel, string> = {
  off: "关闭",
  auto: "自动",
  low: "低",
  medium: "中",
  high: "高",
  xhigh: "很高",
  max: "最高",
};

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
  thinkingSupported,
  thinkingLevel,
  onSetThinkingLevel,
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
  /** 当前模型能不能思考；不能就不显示「思考」这一项 */
  thinkingSupported: boolean;
  thinkingLevel: ThinkingLevel;
  onSetThinkingLevel: (level: ThinkingLevel) => void;
  readOnly: boolean;
  readOnlyVolume: number;
  onGoLatest: () => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const pickerRef = useRef<HTMLDivElement>(null);
  const composingRef = useRef(false);
  // UI6-5：Android 上「+」菜单用底部弹层，返回键先关菜单；支持下滑关闭
  const isAndroid = typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent);
  const plusBtnRef = useRef<HTMLButtonElement>(null);
  // 思考档位：在「+」菜单里展开，不单独占输入框的位置
  const [levelsOpen, setLevelsOpen] = useState(false);

  useEffect(() => {
    let timer = 0;
    let last = keyboardInset();
    const unsub = subscribeKeyboard(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const now = keyboardInset();
        if (now === last) return;
        last = now;
        if (now > 0) inputRef.current?.scrollIntoView({ block: "nearest" });
      }, 100);
    });
    return () => {
      unsub();
      window.clearTimeout(timer);
    };
  }, []);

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
      if (menuOpen || levelsOpen) {
        setMenuOpen(false);
        setLevelsOpen(false);
        e.preventDefault();
        return;
      }
      if (busy) {
        onStop();
        e.preventDefault();
      }
      return;
    }
    if (e.ctrlKey && e.key === "Enter") {
      // UI6-7：Ctrl+Enter 直接发送（不打断输入法组字）
      if (composingRef.current || e.nativeEvent.isComposing) return;
      e.preventDefault();
      send();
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

  const levelItems = THINKING_LEVELS.map((lv) => (
    <button
      key={lv}
      type="button"
      role="menuitemradio"
      aria-checked={lv === thinkingLevel}
      className={"nx-thinkchip" + (lv === thinkingLevel ? " on" : "")}
      onClick={() => {
        onSetThinkingLevel(lv);
        setLevelsOpen(false);
        setMenuOpen(false);
      }}
    >
      {THINKING_LABEL[lv]}
    </button>
  ));

  const plusMenuItems = (
    <>
      <button
        type="button"
        className="nx-plusitem"
        disabled={!supportsImages}
        onClick={() => pick("image")}
      >
        <ImageIcon size={15} />
        <span className="nx-plusitem-body">
          <span className="nx-plusitem-t">图片</span>
          {!supportsImages && <span className="nx-plusitem-note">当前 AI 看不了图片，换支持视觉的模型再用</span>}
        </span>
      </button>
      <button type="button" className="nx-plusitem" onClick={() => pick("file")}>
        <FileText size={15} />
        <span className="nx-plusitem-body">
          <span className="nx-plusitem-t">文件</span>
          <span className="nx-plusitem-note">PDF · DOCX · PPTX · EPUB，会先抽成文字再发</span>
        </span>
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
        <span className="nx-plusitem-body">
          <span className="nx-plusitem-t">联网查资料</span>
          {toolsUnsupported ? (
            <span className="nx-plusitem-note">当前模型不支持工具调用</span>
          ) : (
            <span className="nx-plusitem-note">
              {isBlank ? "回答最新的问题时会用到" : "写故事时一般不需要"}
            </span>
          )}
        </span>
        {!toolsUnsupported && webSearchOn && <Check size={14} className="nx-plusitem-check" />}
      </button>
      {thinkingSupported && (
        <>
          <button
            type="button"
            className={"nx-plusitem" + (thinkingLevel !== "off" ? " on" : "")}
            aria-expanded={levelsOpen}
            onClick={() => setLevelsOpen((v) => !v)}
          >
            <Brain size={15} />
            <span className="nx-plusitem-body">
              <span className="nx-plusitem-t">思考</span>
              <span className="nx-plusitem-note">
                {THINKING_LABEL[thinkingLevel]}
              </span>
            </span>
            {thinkingLevel !== "off" && !levelsOpen && <Check size={14} className="nx-plusitem-check" />}
          </button>
          {levelsOpen && (
            <div className="nx-thinkgrid" role="group" aria-label="思考档位">
              {levelItems}
            </div>
          )}
        </>
      )}
    </>
  );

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
            ref={plusBtnRef}
            type="button"
            className="nx-iconbtn"
            aria-label="添加附件或联网"
            aria-expanded={menuOpen}
            disabled={busy}
            onClick={() => {
              setLevelsOpen(false);
              setMenuOpen((v) => !v);
            }}
          >
            <Plus size={20} />
          </button>
          {isAndroid ? (
            <Sheet
              open={menuOpen}
              onClose={() => { setMenuOpen(false); setLevelsOpen(false); }}
              className="nx-plusmenu nx-plusmenu--sheet"
              maskClassName="nx-plusmask"
              role="menu"
            >
              {plusMenuItems}
            </Sheet>
          ) : (
            <Popover
              open={menuOpen}
              onClose={() => { setMenuOpen(false); setLevelsOpen(false); }}
              anchor={plusBtnRef.current}
              prefer="up"
              maxWidth={320}
              surface={false}
              contentStyle={{ padding: 0, background: "transparent", border: "none", boxShadow: "none", width: 248 }}
            >
              <div className="nx-plusmenu nx-plusmenu--pop nr-mo-surface" onMouseDown={(e) => e.stopPropagation()}>
                {plusMenuItems}
              </div>
            </Popover>
          )}
        </div>

        <textarea
          ref={inputRef}
          className="nx-composer-input"
          rows={1}
          value={value}
          placeholder={
            busy
              ? "AI 正在回复..."
              : "可以描述行为，也可以直接对话…"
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
