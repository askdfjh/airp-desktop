import type { GenerationPreset, Session } from "@/types";
import type { CastPackId } from "./randomness/castPacks";
import { resolveAutoProseCraft, resolveAutoStyleForSession, type AutoProseCraft } from "./styleMatcher";
import { sessionProfile } from "./sessionProfile";

export interface AutoProseContext {
  stageId?: string | null;
  castPack?: CastPackId | null;
  worldBaseId?: string | null;
}

/** 自动匹配模式（session.stylePresetId 为空且非空白文风）下解析当前会话的题材笔触 */
export function resolveSessionAutoProse(
  session: Pick<Session, "kind" | "stylePresetId" | "genre" | "systemPrompt"> | null | undefined,
  ctx?: AutoProseContext | null,
): AutoProseCraft | null {
  if (!session) return null;
  if (sessionProfile(session, null).styleBlank) return null;
  if (session.stylePresetId) return null;
  return resolveAutoProseCraft({
    genre: session.genre,
    stageId: ctx?.stageId ?? null,
    castPack: ctx?.castPack ?? null,
    worldBaseId: ctx?.worldBaseId ?? null,
    systemPrompt: session.systemPrompt,
  });
}

export function resolveGenerationPreset(input: {
  session: Pick<Session, "kind" | "stylePresetId" | "genre" | "systemPrompt"> | null | undefined;
  presets: GenerationPreset[];
  activePreset: GenerationPreset | undefined;
  stageState?: { stageId?: string | null; castPack?: CastPackId | null } | null;
  worldBaseId?: string | null;
}): GenerationPreset | undefined {
  const { session, presets, activePreset, stageState, worldBaseId } = input;
  if (!session) return activePreset;
  // 文风空白（kind=blank 或 stylePresetId="blank"）：不发预设——没有提示块、【输出风格】、回复长度和采样参数
  if (sessionProfile(session, null).styleBlank) return undefined;
  if (session.stylePresetId) {
    const explicit = presets.find((preset) => preset.id === session.stylePresetId);
    if (explicit) return explicit;
  }
  const autoCraft = resolveSessionAutoProse(session, {
    stageId: stageState?.stageId,
    castPack: stageState?.castPack,
    worldBaseId,
  });
  const autoId = autoCraft?.presetId ?? resolveAutoStyleForSession(session);
  return presets.find((preset) => preset.id === autoId) ?? activePreset;
}
