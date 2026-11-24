import { Sparkles, SlidersHorizontal, RotateCcw, X } from "lucide-react";

const TIPS = [
  {
    icon: Sparkles,
    text: "不知道接下来写什么？点一下这些推荐，故事就会继续。",
  },
  {
    icon: SlidersHorizontal,
    text: "这里能看到当前场景、出场角色和世界设定，也能换文风。",
  },
  {
    icon: RotateCcw,
    text: "对这段不满意？点「重写」，让 AI 换一种写法。",
  },
];

/** 首次进入故事对话页的 3 步气泡（规范 UI6-2）：只高亮、不遮挡，随时可跳过 */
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
  if (!tip) return null;
  const Icon = tip.icon;
  const last = step === TIPS.length - 1;
  return (
    <div className="nx-tipcard" role="dialog" aria-label={`新手提示 ${step + 1} / ${TIPS.length}`}>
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
