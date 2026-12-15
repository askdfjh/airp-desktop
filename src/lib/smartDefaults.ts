import type { ProviderConfig, ProviderType } from "@/types";
import { lookupModel } from "./modelRegistry.ts";

/**
 * 智能默认：把"要用户手动判断"的事交给程序（规划第 6 节）。
 *
 * 本文件只放纯函数与规则表，方便随版本更新；不依赖 store、不发请求。
 */

/** 正文（写故事）模型优先级白名单（规范初值，`*` 表示前缀匹配） */
export const STORY_MODEL_PRIORITY: string[] = [
  "deepseek-chat",
  "deepseek-v3*",
  "claude-sonnet*",
  "gemini-2.5-pro*",
  "gpt-4o",
  "qwen3-235b*",
  "qwen-max*",
  "glm-4.6*",
  "kimi-k2*",
];

/** 查不到时的兜底窗口（主流 128K） */
export const DEFAULT_CONTEXT_WINDOW = 128_000;

/** 名字含这些词的模型不参与"写故事/场景分析"候选（embedding、语音、图像生成等） */
const NON_CHAT_RE = /embed|bge|gte-|e5-|tts|whisper|image|dall-e|moderation|rerank|audio|realtime/i;

/** 快速（后台分析）模型候选关键词；mini 必须落在分隔符后，避免把 gemini 误判成 mini */
const FAST_MODEL_RE = /flash|[-_.]mini(?:$|[-_.])|\blite\b|turbo|haiku|8b/i;

/** 非对话模型：embedding / tts / 语音 / 图像生成 / 审核 / 重排 等 */
export function isNonChatModel(id: string): boolean {
  return NON_CHAT_RE.test(id || "");
}

/**
 * 匹配规则：`deepseek-v3*` 这种前缀通配；
 * 同时兼容 OpenRouter 的 `vendor/model` 命名（整串和最后一段各试一次）。
 */
function matchesRule(model: string, rule: string): boolean {
  const m = (model || "").toLowerCase();
  const r = rule.toLowerCase();
  const bare = m.includes("/") ? m.slice(m.lastIndexOf("/") + 1) : m;
  if (r.endsWith("*")) {
    const prefix = r.slice(0, -1);
    return m.startsWith(prefix) || bare.startsWith(prefix);
  }
  return m === r || bare === r;
}

/**
 * 自动挑选正文模型：按白名单匹配第一个存在的模型；匹配不到就取第一个非对话模型。
 * `type` 目前不参与判断，保留参数是为了以后按服务商细分优先级时不用改调用方。
 */
export function pickStoryModel(models: string[], type: ProviderType): string | undefined {
  void type;
  if (!models || models.length === 0) return undefined;
  const chatModels = models.filter((m) => !isNonChatModel(m));
  if (chatModels.length === 0) return models[0];

  for (const rule of STORY_MODEL_PRIORITY) {
    const hit = chatModels.find((m) => matchesRule(m, rule));
    if (hit) return hit;
  }
  return chatModels[0];
}

/** 自动挑选后台分析用的快速模型；找不到返回 undefined（表示跟随正文模型） */
export function pickFastModel(models: string[], storyModel: string): string | undefined {
  if (!models || models.length === 0) return undefined;
  // 不能是非对话模型；也不能挑正文模型本身（那样"快速模型"等于没有）
  const candidates = models.filter((m) => !isNonChatModel(m) && m !== storyModel);
  const hits = candidates.filter((m) => FAST_MODEL_RE.test(m));
  return hits.length > 0 ? hits[0] : undefined;
}

/**
 * 连接时用来“试写一句”的探测模型：
 * 优先 flash，其次 mini / turbo / lite / haiku。探测请求越便宜越快，
 * 中转站按 RPM 限流时也更容易在第一次就成功，不会因为选了昂贵的正文模型被拒而进不去。
 * 没有快速模型时退回正文模型。
 */
export function pickProbeModel(models: string[], storyModel: string): string {
  const candidates = (models ?? []).filter((m) => !isNonChatModel(m));
  const flash = candidates.find((m) => /flash/i.test(m));
  if (flash) return flash;
  const fast = candidates.find((m) => FAST_MODEL_RE.test(m));
  if (fast) return fast;
  if (storyModel && candidates.includes(storyModel)) return storyModel;
  return candidates[0] ?? storyModel ?? "";
}

/** 猜上下文窗口：按模型能力表识别（models.dev 快照 → 规则 → 名字里的 32k/1m → 模型族），都认不出就 128000 */
export function guessContextWindow(model: string): number {
  return lookupModel(model).contextWindow ?? DEFAULT_CONTEXT_WINDOW;
}

/**
 * 给服务商补智能默认值：只补空值或失效值，绝不覆盖用户已有的选择。
 * 返回可交给 updateProvider 的补丁 + 建议的当前模型。
 */
export function applyProviderSmartDefaults(
  p: ProviderConfig,
  activeModel?: string,
): Partial<ProviderConfig> & { activeModel?: string } {
  const patch: Partial<ProviderConfig> = {};
  const models = Array.isArray(p.models) ? p.models : [];

  // 1. 正文模型：当前为空或已不在列表里 → 自动挑一个
  let nextActiveModel = activeModel;
  const activeValid = !!activeModel && models.includes(activeModel);
  if (!activeValid) {
    const story = pickStoryModel(models, p.type);
    if (story) nextActiveModel = story;
  }
  const referenceModel = nextActiveModel || pickStoryModel(models, p.type) || "";

  // 2. 快速模型：为空时补；找不到就留空（表示跟随正文模型）
  if (!p.fastModel) {
    const fast = pickFastModel(models, referenceModel);
    if (fast) patch.fastModel = fast;
  }

  // 上下文窗口 / 看图 / 思考不再写进服务商：按当前模型实时识别（lib/modelCaps）

  return { ...patch, activeModel: nextActiveModel };
}

export interface ReconcileFetchedResult {
  patch: Partial<ProviderConfig>;
  nextActiveModel?: string;
  removedModels: string[];
  nextModels: string[];
}

/**
 * 拉取最新 /models 列表后，清理服务商里已失效的模型及其关联标记，
 * 同时保证可用正文模型与后台快速模型同步收敛。
 */
export function reconcileFetchedModels(
  provider: ProviderConfig,
  fetchedModels: string[],
  activeModel?: string,
): ReconcileFetchedResult {
  const currentModels = Array.isArray(provider.models) ? provider.models : [];
  if (!Array.isArray(fetchedModels) || fetchedModels.length === 0) {
    return { patch: {}, removedModels: [], nextModels: currentModels };
  }

  const fetchedSet = new Set(fetchedModels);
  const removedModels = currentModels.filter((m) => !fetchedSet.has(m));
  const kept = currentModels.filter((m) => fetchedSet.has(m));
  const activeValid = !!activeModel && fetchedSet.has(activeModel);
  const fastValid = !!provider.fastModel && fetchedSet.has(provider.fastModel);
  const smart = applyProviderSmartDefaults(
    { ...provider, models: fetchedModels, fastModel: fastValid ? provider.fastModel : undefined },
    activeValid ? activeModel : undefined,
  );

  let nextModels: string[];
  if (kept.length === 0) {
    const seeds = [smart.activeModel, smart.fastModel].filter((m): m is string => !!m);
    nextModels = seeds.length > 0 ? Array.from(new Set(seeds)) : [fetchedModels[0]];
  } else if (!activeValid && smart.activeModel && !kept.includes(smart.activeModel)) {
    nextModels = [...kept, smart.activeModel];
  } else {
    nextModels = kept;
  }

  const nextActiveModel = activeValid ? undefined : (smart.activeModel ?? nextModels[0]);

  const patch: Partial<ProviderConfig> = {
    models: nextModels,
    thinkingModels: (provider.thinkingModels ?? []).filter((m) => fetchedSet.has(m)),
    visionModels: (provider.visionModels ?? []).filter((m) => fetchedSet.has(m)),
    toolsUnsupportedModels: (provider.toolsUnsupportedModels ?? []).filter((m) => fetchedSet.has(m)),
  };

  if (provider.modelOverrides) {
    const nextOverrides: NonNullable<ProviderConfig["modelOverrides"]> = {};
    for (const [k, v] of Object.entries(provider.modelOverrides)) {
      if (fetchedSet.has(k)) nextOverrides[k] = v;
    }
    patch.modelOverrides = nextOverrides;
  }

  if (provider.fastModel && !fastValid) {
    const refModel = nextActiveModel || activeModel || nextModels[0] || "";
    patch.fastModel = pickFastModel(fetchedModels, refModel) ?? "";
  } else if (!provider.fastModel && smart.fastModel) {
    patch.fastModel = smart.fastModel;
  }

  return { patch, nextActiveModel, removedModels, nextModels };
}

/* ---------- 创作风格 ↔ 内置输出预设映射（第 5 批简洁设置用） ---------- */

export type Creativity = "stable" | "balanced" | "creative" | "custom";

const CREATIVITY_TO_PRESET: Record<Exclude<Creativity, "custom">, string> = {
  stable: "stable",
  balanced: "balanced",
  creative: "creative",
};

/** 创作风格：稳定 / 平衡 / 天马行空；当前预设是别的 id 时视为"自定义" */
export function creativityOf(activePresetId?: string | null): Creativity {
  if (activePresetId === "stable") return "stable";
  if (activePresetId === "balanced") return "balanced";
  if (activePresetId === "creative") return "creative";
  return "custom";
}

/** 创作风格 → 内置输出预设 id（"custom" 没有对应预设，返回 undefined） */
export function presetIdOf(creativity: Creativity): string | undefined {
  return creativity === "custom" ? undefined : CREATIVITY_TO_PRESET[creativity];
}
