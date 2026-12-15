import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { Sparkles, SlidersHorizontal, RotateCcw, X } from "lucide-react";

const TIPS = [
  {
    icon: Sparkles,
    text: "不知道接下来写什么？点一下这些推荐，故事就会继续。",
    selector: ".nx-suggest.nx-tip-target",
    anchorTopRight: false,
  },
  {
    icon: SlidersHorizontal,
    text: "点右上角「书本」就能看到场景、人物、世界和文风。",
    selector: "[data-story-book-btn]",
    anchorTopRight: true,
  },
  {
    icon: RotateCcw,
    text: "对这段不满意？点「重写」，让 AI 换一种写法。",
    selector: ".nx-rewrite.nx-tip-target",
    anchorTopRight: false,
  },
];

/** 首次进入故事对话页的 3 步气泡（规范 UI6-2）：智能贴近高亮目标，不遮挡输入框 */
export function ChatTips({
  step,
  onNext,
  onSkip,
}: {
  step: number;
  onNext: () => void;
  onSkip: () => void;
}) {
  const tip = TIPS[step];
  const cardRef = useRef<HTMLDivElement | null>(null);
  const [posStyle, setPosStyle] = useState<CSSProperties | null>(null);

  useEffect(() => {
    if (!tip || tip.anchorTopRight) return;
    const target = document.querySelector(tip.selector) as HTMLElement | null;
    if (!target) return;
    const r = target.getBoundingClientRect();
    const vh = window.innerHeight;
    if (r.top < 72 || r.bottom > vh - 110) {
      target.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  }, [step, tip]);

  useLayoutEffect(() => {
    if (!tip) return;
    const compute = () => {
      const target = document.querySelector(tip.selector) as HTMLElement | null;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const cardW = Math.min(360, vw - 24);
      const cardH = cardRef.current?.offsetHeight || 132;

      if (!target) {
        setPosStyle(null);
        return;
      }

      const r = target.getBoundingClientRect();
      if (tip.anchorTopRight) {
        const top = Math.min(vh - cardH - 96, Math.max(68, Math.round(r.bottom + 10)));
        const right = Math.max(12, Math.round(vw - r.right - 4));
        setPosStyle({ top, right, left: "auto", bottom: "auto", transform: "none", width: cardW });
        return;
      }

      const safeTop = 72;
      const safeBottom = vh - 86;
      const spaceAbove = r.top - safeTop;
      const spaceBelow = safeBottom - r.bottom;
      let top: number;
      if (spaceAbove >= cardH + 12) {
        top = Math.round(r.top - cardH - 12);
      } else if (spaceBelow >= cardH + 12) {
        top = Math.round(r.bottom + 12);
      } else {
        top = Math.max(safeTop, Math.min(safeBottom - cardH, Math.round(r.top - cardH - 12)));
      }
      const center = r.left + r.width / 2;
      const left = Math.max(12, Math.min(vw - cardW - 12, Math.round(center - cardW / 2)));
      setPosStyle({ top, left, right: "auto", bottom: "auto", transform: "none", width: cardW });
    };

    compute();
    const timer = setTimeout(compute, 260);
    window.addEventListener("resize", compute);
    window.addEventListener("scroll", compute, true);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("resize", compute);
      window.removeEventListener("scroll", compute, true);
    };
  }, [step, tip]);

  if (!tip) return null;
  const Icon = tip.icon;
  const last = step === TIPS.length - 1;
  return (
    <div
      ref={cardRef}
      className="nx-tipcard"
      style={posStyle ?? undefined}
      role="dialog"
      aria-label={`新手提示 ${step + 1} / ${TIPS.length}`}
    >
      <div className="nx-tipcard-head">
        <span className="nx-tipcard-ic"><Icon size={16} /></span>
        <span className="nx-tipcard-step">{step + 1} / {TIPS.length}</span>
        <button type="button" className="nx-iconbtn nx-tipcard-x" aria-label="跳过新手提示" onClick={onSkip}>
          <X size={16} />
        </button>
      </div>
      <p className="nx-tipcard-text">{tip.text}</p>
      <div className="nx-tipcard-ops">
        <button type="button" className="nx-btn nx-btn--text" onClick={onSkip}>跳过</button>
        <button type="button" className="nx-btn nx-btn--primary" onClick={onNext}>
          {last ? "知道了" : "下一步"}
        </button>
      </div>
    </div>
  );
}
