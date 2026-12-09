import type { ProviderConfig } from "@/types";
import type { ModelCapsProvider } from "./modelCaps.ts";
import { modelCaps } from "./modelCaps.ts";
import { lookupModel } from "./modelRegistry.ts";

/**
 * 视觉（图片）能力判断：按模型识别（lib/modelRegistry：models.dev 快照 + 规则），
 * 用户在设置里手动改过的以手动为准（provider.modelOverrides），旧版 visionModels 名单里有的也算。
 */

type VisionProvider = ModelCapsProvider & Partial<Pick<ProviderConfig, "models">>;

/** 从模型列表里挑出能看图的（只按模型名，不看手动设置） */
export function inferVisionModels(models: string[]): string[] {
  return (models ?? []).filter((m) => lookupModel(m).vision);
}

/** 服务商下能看图的模型（含手动设置） */
export function visionModelsOf(provider: VisionProvider | null | undefined): string[] {
  if (!provider) return [];
  return (provider.models ?? []).filter((m) => modelCaps(provider, m).vision);
}

/** 当前选中模型是否支持图片上传 */
export function modelSupportsImages(provider: VisionProvider | null | undefined, model: string): boolean {
  if (!provider || !model) return false;
  return modelCaps(provider, model).vision;
}
