import type { ThinkingLevel } from "@/types";
import { lookupModel } from "./modelRegistry.ts";

const LEVELS: ThinkingLevel[] = ["off", "auto", "low", "medium", "high", "xhigh", "max"];

/** 从数据库/备份里读出来的原始值 → 合法档位；缺失或非法时按旧的布尔开关换算 */
export function parseThinkingLevel(raw: unknown, thinkingEnabled: boolean): ThinkingLevel {
  if (typeof raw === "string" && LEVELS.includes(raw as ThinkingLevel)) return raw as ThinkingLevel;
  return thinkingEnabled ? "auto" : "off";
}

/** 布尔旧值 → 档位：true 视为 auto，false 视为 off */
export function normalizeThinkingLevel(value: ThinkingLevel | boolean | undefined): ThinkingLevel {
  if (typeof value === "boolean") return value ? "auto" : "off";
  return value ?? "off";
}

/** 档位 → 强度字符串；off 用 "none"，auto 不发（undefined） */
export function thinkingEffort(level: ThinkingLevel): string | undefined {
  if (level === "off") return "none";
  if (level === "auto") return undefined;
  return level;
}

/** 档位 → token 预算；auto 由各协议决定（Claude budget 模式取 4096） */
export function thinkingBudget(level: ThinkingLevel): number | undefined {
  switch (level) {
    case "low":
      return 1024;
    case "medium":
      return 2048;
    case "high":
      return 8192;
    case "xhigh":
      return 16384;
    case "max":
      return 32768;
    default:
      return undefined;
  }
}

/**
 * 思考模型（Gemini 2.5/3.x、DeepSeek R1/V3.x、Qwen3 等）把「思考 token + 正文 token」合算进同一个
 * max_tokens / maxOutputTokens 预算。若上层给了较小的 max_tokens（如「短回复」1024 或后台 JSON 任务上限），
 * 思考会直接吃光额度导致正文/JSON 在几十个字处腰斩。
 * 补齐策略与 anthropicFormat 对齐：在原正文上限之外预留思考缓冲；高值显式预算不强改。
 */
export function adjustMaxTokensForThinking(input: {
  maxTokens: unknown;
  level: ThinkingLevel;
  model: string;
  thinkingActive: boolean;
}): number | undefined {
  const raw =
    typeof input.maxTokens === "number" && Number.isFinite(input.maxTokens) ? input.maxTokens : undefined;
  if (raw === undefined || raw <= 0) return undefined;
  // 无法彻底关闭思考的模型（如 Gemini 2.5 Pro / Gemini 3.x Pro / 4），即使关思考也会消耗 minimal 思考 token
  const mandatoryThinking = /gemini-(2\.5-pro|3|4)/i.test(input.model);
  if (!input.thinkingActive && !(mandatoryThinking && input.level === "off")) return raw;
  if (input.level === "off") {
    return Math.max(raw, raw + 1024);
  }
  const budget = thinkingBudget(input.level);
  if (budget !== undefined) {
    return Math.max(raw, raw + Math.max(budget, 3072));
  }
  // auto 档位：仅当原 max_tokens < 2048（如短回复 1024）时追加思考缓冲，尊重显式大预算
  return raw < 2048 ? raw + 3072 : raw;
}

/* ---------- 模型族判断 ---------- */

export const THINKING_MODEL_PATTERNS: Array<string | RegExp> = [
  /^o[134]\b/i,
  /claude-(opus|sonnet|haiku)-[4-9]/i,
  "reasoner", "thinking",
  // DeepSeek 官方现有模型都支持思考开关，不靠模型名判断（见 buildOpenAICompatThinking）；
  // 这里补 flash/pro 是为了让中转站上的同名模型也能走 deepseekStyle。
  // 故意不加 deepseek-chat：老 V3 非思考模型，误开思考会改变其行为。
  /deepseek-(flash|pro)\b/i,
  "deepseek-r1", "deepseek-v3.1", "deepseek-v3.2", "deepseek-v4",
  "claude-3-7", "claude-3.7", "claude-sonnet-4", "claude-opus-4",
  "gemini-2.0-flash-thinking", "gemini-2.5", "gemini-3",
  "qwq", "qvq", "qwen3", "qwen4",
  "kimi-k2", "kimi-k3",
  "glm-4.5", "glm-4.7", "glm-5",
  "minimax-m2", "minimax-m3",
  "grok-3", "grok-4",
  "mimo",
  "doubao-pro-thinking", "doubao-1.5-pro",
];

/** 能不能思考：先按模型能力表（models.dev 快照 + 规则，见 modelRegistry）识别，认不出来再看上面的名字片段 */
export function isThinkingModel(model: string): boolean {
  const info = lookupModel(model);
  if (info.source !== "none") return info.reasoning;
  const m = model.toLowerCase();
  return THINKING_MODEL_PATTERNS.some((p) => (typeof p === "string" ? m.includes(p) : p.test(model)));
}

/** 硅基流动支持显式开关思考的白名单（大小写敏感、精确匹配） */
export const SILICONFLOW_THINKING_WHITELIST = [
  "Pro/moonshotai/Kimi-K2.5",
  "Pro/zai-org/GLM-5",
  "Pro/zai-org/GLM-5.1",
  "Pro/zai-org/GLM-4.7",
  "deepseek-ai/DeepSeek-V3.2",
  "Pro/deepseek-ai/DeepSeek-V3.2",
  "Qwen/Qwen3.5-397B-A17B",
  "Qwen/Qwen3.5-122B-A10B",
  "Qwen/Qwen3.5-35B-A3B",
  "Qwen/Qwen3.5-27B",
  "Qwen/Qwen3.5-9B",
  "Qwen/Qwen3.5-4B",
  "zai-org/GLM-4.6",
  "Qwen/Qwen3-8B",
  "Qwen/Qwen3-14B",
  "Qwen/Qwen3-32B",
  "Qwen/Qwen3-30B-A3B",
  "tencent/Hunyuan-A13B-Instruct",
  "zai-org/GLM-4.5V",
  "deepseek-ai/DeepSeek-V3.1-Terminus",
  "Pro/deepseek-ai/DeepSeek-V3.1-Terminus",
  "deepseek-ai/DeepSeek-V4-Flash",
  "Pro/deepseek-ai/DeepSeek-V4-Flash",
  "deepseek-ai/DeepSeek-V4-Pro",
  "Pro/deepseek-ai/DeepSeek-V4-Pro",
];

export function hostOf(baseUrl: string): string {
  try {
    return new URL(baseUrl).hostname.toLowerCase();
  } catch {
    return "";
  }
}

/** DeepSeek 系：off/auto 用 thinking.type，其余档另加 reasoning_effort */
function deepseekStyle(level: ThinkingLevel, model: string): Record<string, unknown> {
  if (level === "off") return { thinking: { type: "disabled" } };
  if (level === "auto") return { thinking: { type: "enabled" } };
  const out: Record<string, unknown> = { thinking: { type: "enabled" } };
  if (/deepseek/i.test(model)) {
    out.reasoning_effort = level === "medium" || level === "high" ? "high" : level === "max" ? "max" : level;
  }
  return out;
}

/** 只认 enable/disable 的服务商 */
function toggleStyle(level: ThinkingLevel): Record<string, unknown> {
  return level === "off" ? { thinking: { type: "disabled" } } : { thinking: { type: "enabled" } };
}

function enableThinkingStyle(level: ThinkingLevel): Record<string, unknown> {
  return { enable_thinking: level !== "off" };
}

/**
 * Qwen3 / Qwen4（vLLM / SGLang 一类的 OpenAI 兼容服务）：只发 enable_thinking 有的服务不认，
 * 还要带 chat_template_kwargs，两边一起发才关得掉（R16 实测：只有后者有效）。
 */
function qwenThinkingStyle(level: ThinkingLevel): Record<string, unknown> {
  const on = level !== "off";
  return { enable_thinking: on, chat_template_kwargs: { enable_thinking: on } };
}

/**
 * OpenAI 兼容协议下的思考参数映射（按主机名，其次按模型族）。
 * 规划：PU-B2
 */
export function buildOpenAICompatThinking(input: {
  baseUrl: string;
  model: string;
  level: ThinkingLevel;
  mode: "auto" | "send" | "omit";
  /** 这个模型能不能思考（含用户手动设置）；不传就按模型名判断 */
  reasoning?: boolean;
}): Record<string, unknown> {
  const { baseUrl, model, level, mode } = input;
  const reasoning = input.reasoning ?? isThinkingModel(model);
  if (mode === "omit") return {};
  const host = hostOf(baseUrl);
  // DeepSeek 官方接口下所有现有模型都支持思考开关，跳过"模型名像不像思考模型"这道门，
  // 否则 deepseek-flash / deepseek-pro 这类名字会让用户选的档位被静默丢掉（R6）。
  if (mode === "auto" && host !== "api.deepseek.com" && !reasoning) return {};

  const m = model;

  switch (host) {
    case "openrouter.ai":
      if (level === "off") return { reasoning: { effort: "none" } };
      if (level === "auto") return { reasoning: { enabled: true } };
      return { reasoning: { effort: level } };

    case "api.deepseek.com":
      // deepseek-chat 是官方的非思考模型：auto 模式下除非用户在模型列表手动标记为支持思考，
      // 否则不因默认思考档位（如 low / auto）强行开启思考；服务商选「始终发送」时才照常发。
      if (mode === "auto" && /^deepseek-chat\b/i.test(m) && !reasoning) {
        return {};
      }
      return deepseekStyle(level, m);

    case "api.moonshot.cn": {
      const out = toggleStyle(level);
      if (/kimi-?k2[.-]?6/i.test(m) && level !== "off") out.keep = "all";
      return out;
    }

    case "open.bigmodel.cn":
    case "ark.cn-beijing.volces.com":
    case "api.xiaomimimo.com":
    case "token-plan-cn.xiaomimimo.com":
      return toggleStyle(level);

    case "api.siliconflow.cn": {
      const whitelisted = SILICONFLOW_THINKING_WHITELIST.includes(m);
      if (!whitelisted) return {};
      return { enable_thinking: level !== "off" };
    }

    case "dashscope.aliyuncs.com":
      if (level === "off") return { reasoning_effort: "none" };
      if (level === "auto") return {};
      return { reasoning_effort: level };

    case "chat.intern-ai.org.cn":
      return { thinking_mode: level !== "off" };

    case "aiping.cn":
      return enableThinkingStyle(level);

    case "integrate.api.nvidia.com": {
      const isV4 = /deepseek-v4/i.test(m);
      if (level === "auto") return {};
      if (level === "off") return { reasoning_effort: isV4 ? "none" : "low" };
      if (isV4) return { reasoning_effort: level === "xhigh" || level === "max" ? "max" : "high" };
      return { reasoning_effort: level };
    }

    case "opencode.ai":
      if (level === "off") return { reasoning_effort: "none" };
      if (level === "auto") return {};
      return { reasoning_effort: level };

    case "api.openai.com":
      if (level === "off" || level === "auto") return {};
      return { reasoning_effort: level === "xhigh" || level === "max" ? "high" : level };

    default:
      break;
  }

  // 其他主机（中转站、Gemini 的 /openai 兼容地址…）：按模型族判断
  if (/deepseek|glm|kimi|mimo|doubao/i.test(m)) return deepseekStyle(level, m);
  if (/qwen[34]|qwq/i.test(m)) return qwenThinkingStyle(level);
  // 中转站 Gemini：只发 reasoning_effort 时上游会思考（usage 里有 reasoning_tokens），但不回思考正文。
  // 2026-12-12 抓包：必须同时带 OpenRouter 风格的 reasoning.effort + include_thoughts，
  // 上游才在 delta.reasoning_content 里给思考内容（openai.ts 已能解析该字段）。
  if (/gemini/i.test(m)) {
    if (level === "off") return { reasoning_effort: "none" };
    if (level === "auto") return {};
    // N4e/R57：上游只认到 high；xhigh / max 原样发会被拒或当成未知档，与 OpenAI 分支一致夹到 high
    const effort = level === "xhigh" || level === "max" ? "high" : level;
    return {
      reasoning_effort: effort,
      reasoning: { effort },
      extra_body: { google: { thinking_config: { include_thoughts: true } } },
    };
  }
  if (level === "off") return { reasoning_effort: "none" };
  if (level === "auto") return {};
  return { reasoning_effort: level };
}

/**
 * 发给上游的 messages 里是否保留 `reasoning_content`（R6）。
 * - 已降级剔除思考参数、档位是 off、或主机是严格校验的 `api.openai.com` → 不保留
 * - 其余情况下只要真的下发了非空思考参数就保留；DeepSeek 官方接口兜底保留
 *   （DeepSeek 同一轮工具往返必须把 reasoning_content 带回去，否则 400）
 */
export function shouldKeepReasoning(input: {
  host: string;
  model: string;
  fields: Record<string, unknown>;
  level: ThinkingLevel;
  omitThinking: boolean;
}): boolean {
  const { host, model, fields, level, omitThinking } = input;
  if (omitThinking) return false;
  if (level === "off") return false;
  // N4e/R57：中转 Gemini 的思考只用于本轮展示，不需要像 DeepSeek 工具往返那样回传；
  // 回传会白占上下文、拖慢首字，还可能被上游拒。
  if (/gemini/i.test(model)) return false;
  if (host === "api.openai.com") return false;
  return Object.keys(fields).length > 0 || host === "api.deepseek.com";
}
