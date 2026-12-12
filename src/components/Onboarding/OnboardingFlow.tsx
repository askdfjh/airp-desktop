import { useUIStore } from "@/stores/uiStore";
import { startAdventure } from "@/services/startAdventure";
import { TopicSelect } from "./TopicSelect";
import { StyleModeSelect } from "./StyleModeSelect";
import { ProtagonistSelect } from "./ProtagonistSelect";

export function OnboardingFlow({ onExit }: { onExit?: () => void }) {
  const { onboardingStep, setOnboardingStep } = useUIStore();


  const handleComplete = async () => {
    // 规范 UI3-2：开局逻辑抽到 lib/startAdventure，这里只负责把当前选择读出来传进去
    const ui = useUIStore.getState();
    await startAdventure({
      worldId: ui.selectedWorldId ?? undefined,
      topicSchemeId: ui.selectedTopicSchemeId,
      mainEntryId: ui.selectedMainEntryId,
      stylePresetId: ui.selectedStylePresetId,
      mode: ui.selectedMode,
      characterId: ui.selectedCharacterId,
      playerName: ui.playerName,
      scenarioId: ui.selectedScenarioId ?? undefined,
    });
  };

  const handleExitOrBack = () => {
    if (onboardingStep > 1) {
      setOnboardingStep((onboardingStep - 1) as any);
      return;
    }
    onExit?.();
  };

  // 随机开局（当前 UI 未直接暴露，保留入口）：交给 startAdventure 的 random 模式（视角固定玩家视角）
  const handleRandomStart = async () => {
    await startAdventure({ worldId: "random" });
  };

  // 保留「随机开局」入口逻辑（当前 UI 未直接暴露），避免被 noUnusedLocals 误判
  void handleRandomStart;

  // Render floating particles
  const particles = Array.from({ length: 8 }, (_, i) => (
    <div
      key={i}
      className="seed-particle"
      style={{
        width: 2 + Math.random() * 3,
        height: 2 + Math.random() * 3,
        left: (8 + i * 12) + "%",
        animationDuration: (14 + i * 2) + "s",
        animationDelay: (i * 1.5) + "s",
        opacity: 0,
      }}
    />
  ));

  return (
    <div className="seed-onboarding">
      <div className="seed-particles">{particles}</div>
      <div className="seed-onboarding-content">
        {onExit && (
          <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 18 }}>
            <button
              className="seed-breadcrumb-link"
              onClick={handleExitOrBack}
              title={onboardingStep > 1 ? "返回上一步" : "退出开局流程"}
              style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
            >
              {onboardingStep > 1 ? (
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="15 18 9 12 15 6" />
                </svg>
              ) : (
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <line x1="18" y1="6" x2="6" y2="18" />
                  <line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              )}
              {onboardingStep > 1 ? "上一步" : "退出流程"}
            </button>
          </div>
        )}
        <div className="seed-onboarding-step" key={onboardingStep}>
          {onboardingStep === 1 && <TopicSelect />}
          {onboardingStep === 2 && <StyleModeSelect />}
          {onboardingStep === 3 && <ProtagonistSelect onComplete={handleComplete} />}
        </div>
      </div>
    </div>
  );
}
