import type { GenerationPreset, Session } from "@/types";
import type { CastPackId } from "./randomness/castPacks";
import {
  NATURAL_PROSE_BASELINE,
  resolveAutoProseCraft,
  resolveAutoStyleForSession,
  resolveFemaleAtmosphereCraft,
  resolveMaleCraftGuide,
  type AutoProseCraft,
} from "./styleMatcher";
import { sessionProfile } from "./sessionProfile";

export interface AutoProseContext {
  stageId?: string | null;
  castPack?: CastPackId | null;
  worldBaseId?: string | null;
  audience?: "all" | "male" | "female" | null;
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
    audience: ctx?.audience ?? null,
    systemPrompt: session.systemPrompt,
  });
}

/** 非空白文风下，为女频会话解析专属氛围感写作技法层 */
export function resolveSessionFemaleAtmosphere(
  session: Pick<Session, "kind" | "stylePresetId" | "genre" | "systemPrompt"> | null | undefined,
  ctx?: AutoProseContext | null,
): string | null {
  if (!session) return null;
  if (sessionProfile(session, null).styleBlank) return null;
  return resolveFemaleAtmosphereCraft({
    genre: session.genre,
    stageId: ctx?.stageId ?? null,
    castPack: ctx?.castPack ?? null,
    worldBaseId: ctx?.worldBaseId ?? null,
    audience: ctx?.audience ?? null,
    systemPrompt: session.systemPrompt,
  });
}

/** 非空白文风下，按频道解析专属写作技法层（女频氛围技法 / 男频叙事技法） */
export function resolveSessionChannelCraft(
  session: Pick<Session, "kind" | "stylePresetId" | "genre" | "systemPrompt"> | null | undefined,
  ctx?: AutoProseContext | null,
): { label: string; craft: string } | null {
  if (!session) return null;
  if (sessionProfile(session, null).styleBlank) return null;
  const input = {
    genre: session.genre,
    stageId: ctx?.stageId ?? null,
    castPack: ctx?.castPack ?? null,
    worldBaseId: ctx?.worldBaseId ?? null,
    audience: ctx?.audience ?? null,
    systemPrompt: session.systemPrompt,
  };
  const fem = resolveFemaleAtmosphereCraft(input);
  if (fem) return { label: "女频氛围技法", craft: fem };
  const male = resolveMaleCraftGuide(input);
  if (male) return { label: "男频叙事技法", craft: male };
  return null;
}

/** 非空白文风下，为所有频道提供统一的表达层去 AI 味底线 */
export function resolveSessionNaturalProseBaseline(
  session: Pick<Session, "kind" | "stylePresetId" | "genre" | "systemPrompt"> | null | undefined,
): string | null {
  if (!session) return null;
  if (sessionProfile(session, null).styleBlank) return null;
  return NATURAL_PROSE_BASELINE;
}

export function resolveGenerationPreset(input: {
  session: Pick<Session, "kind" | "stylePresetId" | "genre" | "systemPrompt"> | null | undefined;
  presets: GenerationPreset[];
  activePreset: GenerationPreset | undefined;
  stageState?: { stageId?: string | null; castPack?: CastPackId | null; audience?: "male" | "female" } | null;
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
    audience: stageState?.audience,
  });
  const autoId = autoCraft?.presetId ?? resolveAutoStyleForSession(session);
  return presets.find((preset) => preset.id === autoId) ?? activePreset;
}
