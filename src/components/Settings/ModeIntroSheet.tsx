import { useUIStore } from "@/stores/uiStore";

/** 老用户升级后第一次进入书架的提示（规范 UI5-7）：点任一按钮后不再出现 */
export function ModeIntroSheet() {
  const setShowModeIntro = useUIStore((s) => s.setShowModeIntro);
  const setUiMode = useUIStore((s) => s.setUiMode);
  const setSimpleRoute = useUIStore((s) => s.setSimpleRoute);

  return (
    <div className="nx-setmodal-mask nx-modeintro-mask">
      <div className="nx-setmodal nx-modeintro">
        <div className="nx-setmodal-h">界面变简单了</div>
        <p className="nx-setmodal-p">原来的全部功能都在 设置 → 高级设置 里，一件都没少。</p>
        <div className="nx-setmodal-ops nx-modeintro-ops">
          <button className="nx-btn nx-btn--ghost" onClick={() => { setShowModeIntro(false); setUiMode("classic"); setSimpleRoute("home"); }}>
            切回经典界面
          </button>
          <button className="nx-btn nx-btn--primary" onClick={() => setShowModeIntro(false)}>好的</button>
        </div>
      </div>
    </div>
  );
}
