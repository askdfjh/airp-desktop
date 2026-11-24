import { getAppSetting, setAppSetting, updateSession } from "@/lib/db";
import { useGenerationStore } from "@/stores/generationStore";
import { useSessionStore } from "@/stores/sessionStore";

const MIGRATION_KEY = "style_scope_migrated_v1";

/**
 * V2：0.3.0 的玩家视角会把全局文风切成 player-control，导致之后打开的小说视角故事
 * 也被代写成玩家视角。这里在升级后首次启动时，把当时开了玩家视角的故事固定成
 * `stylePresetId = "player-control"`，再把全局文风恢复为 balanced。
 *
 * 用 app_setting 标记保证只执行一次，避免用户后来主动在经典界面选 player-control 时被反复重置。
 */
export async function migrateStyleScopeOnce(): Promise<number> {
  try {
    if ((await getAppSetting(MIGRATION_KEY)) === "done") return 0;
  } catch {
    return 0;
  }

  const gen = useGenerationStore.getState();
  const sessions = useSessionStore.getState().sessions;
  let migrated = 0;

  if (gen.activePresetId === "player-control") {
    const targets = sessions.filter((s) => s.kind !== "blank" && !s.stylePresetId);
    if (targets.length > 0) {
      const results = await Promise.allSettled(
        targets.map((s) => updateSession(s.id, { stylePresetId: "player-control" })),
      );
      const okIds = new Set(targets.filter((_, i) => results[i].status === "fulfilled").map((s) => s.id));
      migrated = okIds.size;
      useSessionStore.setState((state) => ({
        sessions: state.sessions.map((s) => (okIds.has(s.id) ? { ...s, stylePresetId: "player-control" } : s)),
      }));
      for (const r of results) {
        if (r.status === "rejected") console.error("[db] style scope migration failed:", r.reason);
      }
    }
    // 全局恢复默认，避免新故事继续沿用玩家视角
    gen.setActivePreset("balanced");
  }

  try {
    await setAppSetting(MIGRATION_KEY, "done");
  } catch (e) {
    console.error("[db] style scope migration flag failed:", e);
  }
  return migrated;
}
