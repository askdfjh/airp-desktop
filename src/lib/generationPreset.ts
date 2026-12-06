import type { GenerationPreset, Session } from "@/types";
import { resolveAutoStyleForSession } from "./styleMatcher";

export function resolveGenerationPreset(input: {
  session: Pick<Session, "kind" | "stylePresetId" | "genre" | "systemPrompt"> | null | undefined;
  presets: GenerationPreset[];
  activePreset: GenerationPreset | undefined;
}): GenerationPreset | undefined {
  const { session, presets, activePreset } = input;
  if (!session || session.kind === "blank") return activePreset;
  if (session.stylePresetId) {
    const explicit = presets.find((preset) => preset.id === session.stylePresetId);
    if (explicit) return explicit;
  }
  const autoId = resolveAutoStyleForSession(session);
  return presets.find((preset) => preset.id === autoId) ?? activePreset;
}
