import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Sparkles } from "lucide-react";
import type { HeroIntroInfo } from "@/lib/protagonistInfo";

interface Props {
  info: HeroIntroInfo;
  onDocked: () => void;
}

/**
 * 新开局主角概念提示框：流式生成开始时不抢用户视线，先展示当前扮演的角色设定；
 * 玩家确认后卡片缩飞回右上角书本图标，随时可在故事档案里回看。
 */
export function HeroIntroOverlay({ info, onDocked }: Props) {
  const [heroState, setHeroState] = useState<"open" | "docking">("open");
  const [flyOffset, setFlyOffset] = useState<{ x: number; y: number } | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const handleConfirm = () => {
    if (heroState === "docking") return;
    const reduced = document.documentElement.dataset.motion === "reduced";
    const bookBtn = document.querySelector("[data-story-book-btn]") as HTMLElement | null;
    const cardEl = cardRef.current;

    if (!reduced && bookBtn && cardEl) {
      const cr = cardEl.getBoundingClientRect();
      const br = bookBtn.getBoundingClientRect();
      setFlyOffset({
        x: Math.round(br.left + br.width / 2 - (cr.left + cr.width / 2)),
        y: Math.round(br.top + br.height / 2 - (cr.top + cr.height / 2)),
      });
      setHeroState("docking");
      timerRef.current = setTimeout(() => onDocked(), 380);
      return;
    }

    if (reduced) {
      setHeroState("docking");
      timerRef.current = setTimeout(() => onDocked(), 140);
      return;
    }

    onDocked();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" || e.key === "Enter") {
        e.preventDefault();
        handleConfirm();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [heroState]);

  const cardStyle = flyOffset
    ? ({
        "--hero-fly-x": `${flyOffset.x}px`,
        "--hero-fly-y": `${flyOffset.y}px`,
      } as CSSProperties)
    : undefined;

  return (
    <div
      className="nx-herointro-mask"
      data-hero-state={heroState}
      role="dialog"
      aria-modal="true"
      aria-labelledby="nr-herointro-name"
      onClick={handleConfirm}
    >
      <div
        ref={cardRef}
        className="nx-herointro"
        data-hero-state={heroState}
        style={cardStyle}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="nx-herointro-kicker">
          <Sparkles size={13} />
          <span>你将扮演</span>
          {info.worldLabel && <span className="nx-preview-pill">{info.worldLabel}</span>}
          {info.genreLabel && <span className="nx-preview-pill">{info.genreLabel}</span>}
        </div>

        <div className="nx-herointro-name-row">
          <h2 id="nr-herointro-name" className="nx-herointro-name">{info.name}</h2>
          <span className="nx-cast-tag">{info.genderLabel}</span>
          <span className="nx-cast-tag">{info.perspectiveLabel}</span>
        </div>

        <p className="nx-herointro-premise">{info.premise}</p>
        <p className="nx-herointro-tip">确认后可随时点击右上角书本查看角色与故事档案</p>

        <button
          type="button"
          className="nx-btn nx-btn--primary nx-herointro-cta"
          autoFocus
          onClick={handleConfirm}
        >
          进入故事
        </button>
      </div>
    </div>
  );
}
