import type { ProviderConfig } from "@/types";

/**
 * 视觉（图片）模型能力判断
 *
 * 设计：视觉能力为「模型级」——visionModels 数组精确列出支持图片输入的模型。
 * 兼容旧数据：旧版本只有 provider 级 supportsImages 布尔开关，没有模型列表。
 *   - supportsImages=true（旧）→ 该 provider 全部模型视为支持（保持旧行为，不丢功能）
 *   - supportsImages=false / 未定义（旧）→ 不自动支持，需在设置中手动勾选
 */

// 视觉模型名推断（仅用于新建 provider 时预填默认值，最终以手动勾选为准；
// 保守匹配，只标很有把握支持视觉的模型，避免误标文本模型导致传图后 API 报错）
const VISION_RE =
  /(?:^|[\W_])(?:vl|vision)(?:$|[\W_])|\b(?:gemini|gemma-3|llava)\b|internvl\d*|claude-(?:3|4|5|opus|sonnet)|\b4o\b|gpt-5(?!\.\d+-codex)|\bglm-4v\b/i;

/** 从模型列表推断哪些模型支持视觉（用于新建 provider 时预填默认值） */
export function inferVisionModels(models: string[]): string[] {
  return models.filter((m) => VISION_RE.test(m));
}

/**
 * 归一化：返回 provider 的视觉模型列表。
 * 新数据直接用 visionModels；旧数据（无 visionModels，只有 supportsImages）按模型名推断，
 * 不再"全部保留"——避免把 deepseek-v4-flash 这类文本模型误标为视觉。
 */
export function visionModelsOf(
  provider: Pick<ProviderConfig, "models" | "visionModels" | "supportsImages"> | undefined,
): string[] {
  if (!provider) return [];
  if (Array.isArray(provider.visionModels)) return provider.visionModels;
  // 旧数据兼容：按模型名推断（无论旧 supportsImages 是 true 还是 false）
  return inferVisionModels(provider.models || []);
}

/** 当前选中模型是否支持图片上传 */
export function modelSupportsImages(
  provider: Pick<ProviderConfig, "models" | "visionModels" | "supportsImages"> | undefined,
  model: string,
): boolean {
  if (!provider || !model) return false;
  return visionModelsOf(provider).includes(model);
}
