import type { ModelOverride, ProviderConfig } from "@/types";
import { lookupModel } from "./modelRegistry.ts";
import { isThinkingModel } from "./thinkingParams.ts";

/**
 * 某个服务商下某个模型的实际能力 = 自动识别（modelRegistry）+ 用户手动改过的值（provider.modelOverrides）。
 *
 * 旧数据兼容（只读，不再写）：
 *   - visionModels：旧版按服务商存的「支持图片」名单，里面有的一律算能看图（手动勾过的不丢）；
 *   - thinkingModels：预设里的思考模型名单，同样只当「能思考」的补充；
 *   - contextWindow：旧版整个服务商共用的窗口，只在模型认不出窗口时才用。
 */

export const DEFAULT_CONTEXT_WINDOW_TOKENS = 128_000;

export type ModelCapsProvider = Partial<
  Pick<ProviderConfig, "modelOverrides" | "visionModels" | "thinkingModels" | "contextWindow">
>;

export interface ModelCaps {
  vision: boolean;
  thinking: boolean;
  contextWindow: number;
}

/** 不算手动改动的自动结果 */
export function autoModelCaps(provider: ModelCapsProvider | null | undefined, model: string): ModelCaps {
  const info = lookupModel(model);
  const legacyVision = !!provider?.visionModels?.includes(model);
  const legacyThinking = !!provider?.thinkingModels?.includes(model);
  const legacyCtx =
    typeof provider?.contextWindow === "number" && provider.contextWindow > 0 ? provider.contextWindow : undefined;
  return {
    vision: info.vision || legacyVision,
    thinking: isThinkingModel(model) || legacyThinking,
    contextWindow: info.contextWindow ?? legacyCtx ?? DEFAULT_CONTEXT_WINDOW_TOKENS,
  };
}

/** 最终生效的能力：手动值优先，其次自动识别 */
export function modelCaps(provider: ModelCapsProvider | null | undefined, model: string): ModelCaps {
  const auto = autoModelCaps(provider, model);
  const o = provider?.modelOverrides?.[model];
  return {
    vision: typeof o?.vision === "boolean" ? o.vision : auto.vision,
    thinking: typeof o?.thinking === "boolean" ? o.thinking : auto.thinking,
    contextWindow:
      typeof o?.contextWindow === "number" && o.contextWindow > 0 ? Math.floor(o.contextWindow) : auto.contextWindow,
  };
}

/** 这一项是不是用户手动改过的 */
export function isModelOverridden(
  provider: ModelCapsProvider | null | undefined,
  model: string,
  key: keyof ModelOverride,
): boolean {
  return provider?.modelOverrides?.[model]?.[key] !== undefined;
}

export type ModelOverridePatch = {
  vision?: boolean | null;
  thinking?: boolean | null;
  contextWindow?: number | null;
};

/**
 * 改一个模型的手动值，返回新的 modelOverrides（交给 updateProvider）。
 * 传 null 或者改成和自动识别一样的值 = 删掉这一项，回到自动识别（以后快照更新了也能跟着变）。
 */
export function withModelOverride(
  provider: ModelCapsProvider,
  model: string,
  patch: ModelOverridePatch,
): Record<string, ModelOverride> {
  const auto = autoModelCaps(provider, model);
  const all: Record<string, ModelOverride> = { ...(provider.modelOverrides ?? {}) };
  const cur: ModelOverride = { ...(all[model] ?? {}) };

  if (patch.vision !== undefined) {
    if (patch.vision === null || patch.vision === auto.vision) delete cur.vision;
    else cur.vision = patch.vision;
  }
  if (patch.thinking !== undefined) {
    if (patch.thinking === null || patch.thinking === auto.thinking) delete cur.thinking;
    else cur.thinking = patch.thinking;
  }
  if (patch.contextWindow !== undefined) {
    const n = patch.contextWindow;
    if (n === null || !Number.isFinite(n) || n <= 0 || Math.floor(n) === auto.contextWindow) delete cur.contextWindow;
    else cur.contextWindow = Math.floor(n);
  }

  if (Object.keys(cur).length === 0) delete all[model];
  else all[model] = cur;
  return all;
}
