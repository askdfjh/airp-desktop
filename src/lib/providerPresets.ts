import type { ProviderType } from "@/types";

/**
 * 服务商预设（从 ProviderConfig.tsx 抽出，便于连接流程（第 2 批）与设置页共用）
 *
 * - 原有字段（name/baseUrl/models/visionModels/thinkingModels/color）保持原样，数值不改；
 * - 新增字段都是可选的展示/引导用元信息，不影响请求参数。
 */
export interface ProviderPresetMeta {
  /** 一句话说明，例如"国内直连，价格低，写中文小说表现好" */
  note?: string;
  /** 是否放在首次连接页的推荐卡片里 */
  recommended?: boolean;
  /** 创建密钥的页面 */
  keyUrl?: string;
  /** 充值页 */
  topupUrl?: string;
  /** 例如"一串以 sk- 开头的字符" */
  keyHint?: string;
  /** 国内直连不可用，需要全局网络 */
  needsGlobalNetwork?: boolean;
}

export interface ProviderPreset extends ProviderPresetMeta {
  name: string;
  baseUrl: string;
  models: string[];
  visionModels: string[];
  thinkingModels: string[];
  color: string;
  /** 接口协议，缺省按 OpenAI 兼容 */
  protocol?: "openai" | "anthropic" | "gemini";
}

export const PRESETS: Record<string, ProviderPreset> = {
  openai: {
    name: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    models: ["gpt-4o", "gpt-4o-mini"],
    visionModels: ["gpt-4o", "gpt-4o-mini"],
    thinkingModels: [],
    color: "#10a37f",
    note: "模型能力强，写英文小说表现好",
    recommended: false,
    keyUrl: "https://platform.openai.com/api-keys",
    topupUrl: "https://platform.openai.com/settings/organization/billing/overview",
    keyHint: "一串以 sk- 开头的字符",
    needsGlobalNetwork: true,
  },
  deepseek: {
    name: "DeepSeek",
    baseUrl: "https://api.deepseek.com/v1",
    models: ["deepseek-chat", "deepseek-reasoner"],
    visionModels: [],
    thinkingModels: ["deepseek-reasoner"],
    color: "#4f46e5",
    note: "国内直连，价格低，写中文小说表现好",
    recommended: true,
    keyUrl: "https://platform.deepseek.com/api_keys",
    topupUrl: "https://platform.deepseek.com/top_up",
    keyHint: "一串以 sk- 开头的字符",
    needsGlobalNetwork: false,
  },
  siliconflow: {
    name: "硅基流动",
    baseUrl: "https://api.siliconflow.cn/v1",
    models: ["deepseek-ai/DeepSeek-V3", "deepseek-ai/DeepSeek-R1", "Qwen/Qwen2.5-72B-Instruct"],
    visionModels: [],
    thinkingModels: [],
    color: "#7c5cff",
    note: "国内直连，新用户有赠送额度，模型选择多",
    recommended: true,
    keyUrl: "https://cloud.siliconflow.cn/account/ak",
    topupUrl: "https://cloud.siliconflow.cn/expensebill",
    keyHint: "一串以 sk- 开头的字符",
    needsGlobalNetwork: false,
  },
  anthropic: {
    name: "Anthropic",
    baseUrl: "https://api.anthropic.com/v1",
    models: ["claude-3-5-sonnet-latest", "claude-3-5-haiku-latest", "claude-3-opus-latest"],
    visionModels: ["claude-3-5-sonnet-latest", "claude-3-5-haiku-latest", "claude-3-opus-latest"],
    thinkingModels: [],
    color: "#e879f9",
    protocol: "anthropic",
    note: "长文连贯性好，价格较高",
    recommended: false,
    keyUrl: "https://console.anthropic.com/settings/keys",
    topupUrl: "https://console.anthropic.com/settings/billing",
    keyHint: "一串以 sk-ant- 开头的字符",
    needsGlobalNetwork: true,
  },
  google: {
    name: "Google",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    models: ["gemini-2.5-flash", "gemini-2.5-pro", "gemini-2.5-flash-lite"],
    visionModels: ["gemini-2.5-flash", "gemini-2.5-pro", "gemini-2.5-flash-lite"],
    thinkingModels: ["gemini-2.5-flash", "gemini-2.5-pro", "gemini-2.5-flash-lite"],
    color: "#ef4444",
    protocol: "gemini",
    note: "有免费额度，能看图，上下文很长",
    recommended: true,
    keyUrl: "https://aistudio.google.com/apikey",
    topupUrl: "",
    keyHint: "一串以 AIza 开头的字符",
    needsGlobalNetwork: true,
  },
  moonshot: {
    name: "Moonshot",
    baseUrl: "https://api.moonshot.cn/v1",
    models: ["moonshot-v1-8k", "moonshot-v1-32k", "moonshot-v1-128k"],
    visionModels: [],
    thinkingModels: [],
    color: "#f97316",
    note: "国内直连，长文本友好",
    recommended: false,
    keyUrl: "https://platform.moonshot.cn/console/api-keys",
    topupUrl: "https://platform.moonshot.cn/console/account",
    keyHint: "一串以 sk- 开头的字符",
    needsGlobalNetwork: false,
  },
  dashscope: {
    name: "DashScope",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    models: ["qwen-plus", "qwen-max", "qwen-turbo", "qwen-vl-max", "qwen-vl-plus"],
    visionModels: ["qwen-vl-max", "qwen-vl-plus"],
    thinkingModels: [],
    color: "#0ea5e9",
    note: "阿里通义千问，国内直连，中文表现稳定",
    recommended: false,
    keyUrl: "https://bailian.console.aliyun.com/?apiKey=1",
    topupUrl: "https://bailian.console.aliyun.com/",
    keyHint: "一串以 sk- 开头的字符",
    needsGlobalNetwork: false,
  },
  zhipuai: {
    name: "ZhipuAI",
    baseUrl: "https://open.bigmodel.cn/api/paas/v4",
    models: ["glm-4", "glm-4-flash", "glm-3-turbo", "glm-4v"],
    visionModels: ["glm-4v"],
    thinkingModels: [],
    color: "#8b5cf6",
    note: "国内直连，有免费模型",
    recommended: false,
    keyUrl: "https://bigmodel.cn/usercenter/proj-mgmt/apikeys",
    topupUrl: "https://bigmodel.cn/usercenter/recharge",
    keyHint: "一串以 . 分隔的字符",
    needsGlobalNetwork: false,
  },
  openrouter: {
    name: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    models: [
      "openrouter/auto",
      "openai/gpt-4o",
      "openai/gpt-4o-mini",
      "anthropic/claude-3.5-sonnet",
      "deepseek/deepseek-chat",
      "google/gemini-2.5-flash",
      "meta-llama/llama-3.3-70b-instruct",
    ],
    visionModels: ["openai/gpt-4o", "openai/gpt-4o-mini", "anthropic/claude-3.5-sonnet", "google/gemini-2.5-flash"],
    thinkingModels: [],
    color: "#f59e0b",
    note: "一个密钥用多家模型，按量付费，需要全局网络",
    recommended: true,
    keyUrl: "https://openrouter.ai/keys",
    topupUrl: "https://openrouter.ai/credits",
    keyHint: "一串以 sk-or- 开头的字符",
    needsGlobalNetwork: true,
  },
  opencode: {
    name: "OpenCode Zen",
    baseUrl: "https://opencode.ai/zen/v1",
    models: [
      "gpt-5.5",
      "gpt-5.4-pro",
      "gpt-5.3-codex",
      "claude-opus-5",
      "claude-sonnet-5",
      "claude-sonnet-4.6",
      "gemini-3.6-flash",
      "deepseek-v4-pro",
      "deepseek-v4-flash",
      "kimi-k3",
      "qwen3.7-max",
    ],
    visionModels: ["gpt-5.5", "gpt-5.4-pro", "claude-opus-5", "claude-sonnet-5", "claude-sonnet-4.6", "gemini-3.6-flash"],
    thinkingModels: ["gpt-5.5", "gpt-5.4-pro", "claude-opus-5", "deepseek-v4-pro"],
    color: "#06b6d4",
    note: "聚合服务，一个密钥用多家模型",
    recommended: false,
    keyUrl: "",
    topupUrl: "",
    keyHint: "以服务商控制台给出的密钥为准",
    needsGlobalNetwork: true,
  },
  custom: {
    name: "自定义",
    baseUrl: "",
    models: [],
    visionModels: [],
    thinkingModels: [],
    color: "#6b7280",
    note: "中转地址或其他兼容 OpenAI 接口的服务",
  },
};

/** 设置页服务商列表顺序（与原 PRESET_ORDER 完全一致，新增硅基流动排在 DeepSeek 之后） */
export const PRESET_ORDER: ProviderType[] = [
  "openai",
  "deepseek",
  "siliconflow",
  "anthropic",
  "google",
  "moonshot",
  "dashscope",
  "zhipuai",
  "openrouter",
  "opencode",
];

/** 首次连接页的推荐卡片顺序：DeepSeek、硅基流动、OpenRouter、Google Gemini */
export const RECOMMENDED_PRESET_TYPES: ProviderType[] = ["deepseek", "siliconflow", "openrouter", "google"];

/** 其余服务商（放进「更多服务」） */
export const MORE_PRESET_TYPES: ProviderType[] = PRESET_ORDER.filter(
  (t) => !RECOMMENDED_PRESET_TYPES.includes(t),
);

/** 取预设（未收录的类型返回 undefined，调用方自行兜底） */
export function getPreset(type: ProviderType): ProviderPreset | undefined {
  return PRESETS[type];
}
