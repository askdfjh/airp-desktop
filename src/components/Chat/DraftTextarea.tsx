import { forwardRef, useImperativeHandle, useRef, useState } from "react";
import { fitTextarea } from "@/lib/autoGrow";

export interface DraftTextareaHandle {
  setText: (text: string) => void;
  clear: () => void;
  focus: () => void;
  getText: () => string;
  submit: () => void;
  scrollIntoView: () => void;
}

/**
 * 自持草稿的输入框：打字只重渲染这个组件，不带动对话页。
 * 父组件通过 ref 写入（推荐 / 编辑重发 / 清空），发送时把纯文本交出去。
 */
export const DraftTextarea = forwardRef<
  DraftTextareaHandle,
  {
    className?: string;
    placeholder?: string;
    maxHeight?: number;
    disabled?: boolean;
    /** 只有附件、没有文字时也允许发送 */
    allowEmpty?: boolean;
    onSend: (text: string) => void;
    onDraftChange?: (hasText: boolean) => void;
    onFocus?: () => void;
    onEscape?: () => boolean | void;
    ariaLabel?: string;
  }
>(function DraftTextarea({ className, placeholder, maxHeight = 144, disabled, allowEmpty, onSend, onDraftChange, onFocus, onEscape, ariaLabel }, ref) {
  const [draft, setDraft] = useState("");
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const composingRef = useRef(false);

  useImperativeHandle(ref, () => ({
    setText: (text: string) => {
      setDraft(text);
      onDraftChange?.(text.trim().length > 0);
      requestAnimationFrame(() => {
        const el = inputRef.current;
        if (!el) return;
        el.focus();
        fitTextarea(el, maxHeight);
      });
    },
    clear: () => setDraft(""),
    focus: () => inputRef.current?.focus(),
    getText: () => inputRef.current?.value ?? draft,
    submit: () => submit(),
    scrollIntoView: () => inputRef.current?.scrollIntoView({ block: "nearest" }),
  }));

  const submit = () => {
    if (disabled) return;
    const text = (inputRef.current?.value ?? draft).trim();
    if (!text && !allowEmpty) return;
    setDraft("");
    onDraftChange?.(false);
    const el = inputRef.current;
    if (el) {
      el.value = "";
      fitTextarea(el, maxHeight);
    }
    onSend(text);
  };

  return (
    <textarea
      ref={inputRef}
      className={className}
      rows={1}
      value={draft}
      placeholder={placeholder}
      disabled={disabled}
      aria-label={ariaLabel}
      onChange={(e) => {
        setDraft(e.target.value);
        onDraftChange?.(e.target.value.trim().length > 0);
      }}
      onInput={(e) => fitTextarea(e.currentTarget, maxHeight)}
      onFocus={onFocus}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          const handled = onEscape?.();
          if (handled) {
            e.preventDefault();
            return;
          }
          return;
        }
        if (e.ctrlKey && e.key === "Enter") {
          if (composingRef.current || e.nativeEvent.isComposing) return;
          e.preventDefault();
          submit();
          return;
        }
        if (e.key !== "Enter" || e.shiftKey) return;
        if (composingRef.current || e.nativeEvent.isComposing) return;
        e.preventDefault();
        submit();
      }}
      onCompositionStart={() => {
        composingRef.current = true;
      }}
      onCompositionEnd={() => {
        composingRef.current = false;
      }}
    />
  );
});
