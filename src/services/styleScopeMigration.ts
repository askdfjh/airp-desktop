import { getAppSetting, setAppSetting, updateSession } from "@/lib/db";
import { shouldMigrateStyleScope } from "@/lib/simpleSettingsMap";
import { useGenerationStore } from "@/stores/generationStore";
import { useSessionStore } from "@/stores/sessionStore";
import { useUIStore } from "@/stores/uiStore";
import { sessionProfile } from "@/lib/sessionProfile";

const MIGRATION_KEY = "style_scope_migrated_v1";

/**
 * V2：0.3.0 的玩家视角会把全局文风切成 player-control，导致之后打开的小说视角故事
 * 也被代写成玩家视角。这里在升级后首次启动时，把当时开了玩家视角的故事固定成
 * `stylePresetId = "player-control"`，再把全局文风恢复为 balanced。
 *
 * 这条迁移只服务于简洁界面。经典界面的全局文风就是用户自己的设置，升级时不能
 * 替他改掉；因此经典模式直接跳过，也不写完成标记，等用户以后切到简洁模式再迁移。
 *
 * 用 app_setting 标记保证只执行一次，避免用户后来主动在经典界面选 player-control 时被反复重置。
 */
export async function migrateStyleScopeOnce(): Promise<number> {
  try {
    if ((await getAppSetting(MIGRATION_KEY)) === "done") return 0;
  } catch {
    return 0;
  }

  // 经典界面：全局文风是用户显式选择，不迁移、不重置、不写完成标记
  if (!shouldMigrateStyleScope(useUIStore.getState().uiMode)) return 0;

  const gen = useGenerationStore.getState();
  const sessions = useSessionStore.getState().sessions;
  let migrated = 0;

  if (gen.activePresetId === "player-control") {
    const targets = sessions.filter((s) => !sessionProfile(s, null).styleBlank && !s.stylePresetId);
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
