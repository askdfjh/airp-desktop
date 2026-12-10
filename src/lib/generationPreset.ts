import type { GenerationPreset, Session } from "@/types";
import { resolveAutoStyleForSession } from "./styleMatcher";
import { sessionProfile } from "./sessionProfile";

export function resolveGenerationPreset(input: {
  session: Pick<Session, "kind" | "stylePresetId" | "genre" | "systemPrompt"> | null | undefined;
  presets: GenerationPreset[];
  activePreset: GenerationPreset | undefined;
}): GenerationPreset | undefined {
  const { session, presets, activePreset } = input;
  if (!session) return activePreset;
  // 文风空白（kind=blank 或 stylePresetId="blank"）：不发预设——没有提示块、【输出风格】、回复长度和采样参数
  if (sessionProfile(session, null).styleBlank) return undefined;
  if (session.stylePresetId) {
    const explicit = presets.find((preset) => preset.id === session.stylePresetId);
    if (explicit) return explicit;
  }
  const autoId = resolveAutoStyleForSession(session);
  return presets.find((preset) => preset.id === autoId) ?? activePreset;
}
