import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { scrubIndexForRatio, type ReplyAnchor } from "@/lib/replyIndex";

export interface ChatScrubRailProps {
  anchors: readonly ReplyAnchor[];
  scrollRef: RefObject<HTMLDivElement | null>;
  onJump: (messageId: string) => void;
}

/** 向左拖离滑轨超过该像素则取消跳转，防止手滑误触 */
const CANCEL_DRAG_PX = 96;
/** 少于该条数时不显示边缘滑轨，保持短对话纯净 */
const MIN_ANCHORS = 3;

/**
 * 文章右边缘滑动快速跳转预览条：
 * - 仅用 Pointer Events（兼容触屏与鼠标，不触碰系统侧边返回手势区且不依赖 touchmove）；
 * - 拖动过程零 DOM 滚动/重排，仅按比例 O(1) 切换预览卡，松手才精准跳至目标回复；
 * - 仅引用极轻量 ReplyAnchor（截断短文本），绝不缓存正文/图片/DOM。
 */
export function ChatScrubRail({ anchors, scrollRef, onJump }: ChatScrubRailProps) {
  const railRef = useRef<HTMLDivElement>(null);
  const pointerIdRef = useRef<number | null>(null);
  const startXRef = useRef(0);
  const activeIdxRef = useRef(-1);
  const cancelledRef = useRef(false);
  const fadeTimerRef = useRef<number | null>(null);
  const scrollRafRef = useRef<number | null>(null);

  const [dragging, setDragging] = useState(false);
  const [cancelled, setCancelled] = useState(false);
  const [activeIdx, setActiveIdx] = useState(-1);
  const [thumbRatio, setThumbRatio] = useState(1);
  const [scrolling, setScrolling] = useState(false);

  // 正常滚动时用 rAF 节流同步拇指位置，不查 DOM 子节点，零重排开销
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || anchors.length < MIN_ANCHORS) return;

    const sync = () => {
      scrollRafRef.current = null;
      const box = scrollRef.current;
      if (!box) return;
      const max = box.scrollHeight - box.clientHeight;
      const ratio = max > 4 ? Math.max(0, Math.min(1, box.scrollTop / max)) : 1;
      setThumbRatio(ratio);
    };

    const onScroll = () => {
      if (pointerIdRef.current !== null) return;
      setScrolling(true);
      if (fadeTimerRef.current !== null) window.clearTimeout(fadeTimerRef.current);
      fadeTimerRef.current = window.setTimeout(() => {
        fadeTimerRef.current = null;
        setScrolling(false);
      }, 1500);
      if (scrollRafRef.current === null) {
        scrollRafRef.current = requestAnimationFrame(sync);
      }
    };

    sync();
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      el.removeEventListener("scroll", onScroll);
      if (scrollRafRef.current !== null) {
        cancelAnimationFrame(scrollRafRef.current);
        scrollRafRef.current = null;
      }
      if (fadeTimerRef.current !== null) {
        window.clearTimeout(fadeTimerRef.current);
        fadeTimerRef.current = null;
      }
    };
  }, [scrollRef, anchors.length]);

  const updateFromClientY = useCallback(
    (clientY: number) => {
      const rail = railRef.current;
      if (!rail || anchors.length === 0) return;
      const rect = rail.getBoundingClientRect();
      if (rect.height <= 0) return;
      const ratio = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
      const idx = scrubIndexForRatio(ratio, anchors.length);
      activeIdxRef.current = idx;
      setThumbRatio(ratio);
      setActiveIdx(idx);
    },
    [anchors.length],
  );

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (anchors.length < MIN_ANCHORS) return;
    // 只响应主按键/触控
    if (e.pointerType === "mouse" && e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    pointerIdRef.current = e.pointerId;
    startXRef.current = e.clientX;
    cancelledRef.current = false;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* 忽略极端环境不支持 capture */
    }
    setCancelled(false);
    setDragging(true);
    updateFromClientY(e.clientY);
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (pointerIdRef.current !== e.pointerId) return;
    e.preventDefault();
    const isCancel = startXRef.current - e.clientX > CANCEL_DRAG_PX;
    cancelledRef.current = isCancel;
    setCancelled(isCancel);
    updateFromClientY(e.clientY);
  };

  const finishDrag = (e: ReactPointerEvent<HTMLDivElement>, shouldJump: boolean) => {
    if (pointerIdRef.current !== e.pointerId) return;
    pointerIdRef.current = null;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      /* ignore */
    }
    const idx = activeIdxRef.current;
    const isCancelled = cancelledRef.current;
    const clampedIdx = idx >= 0 && anchors.length > 0 ? Math.min(idx, anchors.length - 1) : -1;
    const target = shouldJump && !isCancelled && clampedIdx >= 0 ? anchors[clampedIdx] : null;
    activeIdxRef.current = -1;
    cancelledRef.current = false;
    setDragging(false);
    setCancelled(false);
    setActiveIdx(-1);
    if (target) onJump(target.id);
  };

  if (anchors.length < MIN_ANCHORS) return null;

  const preview = dragging && activeIdx >= 0 ? anchors[Math.min(activeIdx, anchors.length - 1)] : null;
  // 预览卡纵向位置夹在 8%..92%，避免顶边或底边裁切
  const cardTopPct = Math.max(8, Math.min(92, thumbRatio * 100));

  return (
    <div
      className={"nx-scrub-wrap" + (dragging ? " is-dragging" : scrolling ? " is-active" : "")}
      aria-label="快速浏览回复位置"
    >
      {preview && (
        <div
          className={"nx-scrub-card" + (cancelled ? " is-cancelled" : "")}
          style={{ top: `${cardTopPct}%` }}
          role="status"
          aria-live="polite"
        >
          <div className="nx-scrub-card-head">
            <span className="nx-scrub-card-idx">
              第 {preview.turnNo} / {anchors.length} 轮
            </span>
            {cancelled ? (
              <span className="nx-scrub-card-cancel">松手取消</span>
            ) : (
              preview.chapter && <span className="nx-scrub-card-ch">{preview.chapter}</span>
            )}
          </div>
          {preview.userHint && (
            <div className="nx-scrub-card-user">你：{preview.userHint}</div>
          )}
          <div className="nx-scrub-card-body">{preview.replyPreview || "（无正文）"}</div>
        </div>
      )}

      <div
        ref={railRef}
        className="nx-scrub-rail"
        role="slider"
        aria-orientation="vertical"
        aria-valuemin={1}
        aria-valuemax={anchors.length}
        aria-valuenow={activeIdx >= 0 ? activeIdx + 1 : scrubIndexForRatio(thumbRatio, anchors.length) + 1}
        aria-label="上下滑动预览并跳转到对应回复"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={(e) => finishDrag(e, true)}
        onPointerCancel={(e) => finishDrag(e, false)}
      >
        <div className="nx-scrub-track" />
        <div
          className="nx-scrub-thumb"
          style={{ top: `${thumbRatio * 100}%` }}
        />
      </div>
    </div>
  );
}
