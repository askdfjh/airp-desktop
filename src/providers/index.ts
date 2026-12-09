import type { ChatStreamChunk, ProviderConfig, ThinkingLevel, ToolDefinition } from "@/types";
import { normalizeThinkingLevel } from "@/lib/thinkingParams";
import { modelCaps } from "@/lib/modelCaps";
import { chatStream, fetchAvailableModels, type ApiMessage, type ChatStreamOptions } from "./openai";
import { chatStreamAnthropic, fetchAnthropicModels } from "./anthropic";
import { chatStreamGemini, fetchGeminiModels } from "./gemini";

export type { ApiMessage, ChatStreamOptions } from "./openai";

/**
 * 请求里需要的服务商字段。`type` 可选：辅助请求（场景分析、角色提取…）只带地址和 key。
 * 缺失的协议字段一律按 OpenAI 兼容处理。
 */
export interface StreamProviderRef {
  type?: ProviderConfig["type"];
  baseUrl: string;
  apiKey: string;
  protocol?: ProviderConfig["protocol"];
  thinkingParam?: ProviderConfig["thinkingParam"];
  promptCaching?: ProviderConfig["promptCaching"];
  thinkingWithToolsUnsupportedModels?: string[];
  /** 判断「这个模型能不能思考」用：手动设置 + 旧名单（见 lib/modelCaps） */
  modelOverrides?: ProviderConfig["modelOverrides"];
  thinkingModels?: string[];
}

export interface StreamChatRequest {
  provider: StreamProviderRef;
  model: string;
  messages: ApiMessage[];
  /** 兼容旧调用：布尔值按 true → auto、false → off 换算 */
  thinking: ThinkingLevel | boolean;
  tools?: ToolDefinition[];
  signal?: AbortSignal;
  /** 原 genParams：temperature / top_p / max_tokens ... */
  params?: Record<string, unknown>;
  /** 原 thinkingParam / onDegraded */
  options?: ChatStreamOptions;
}

export type ProviderProtocol = "openai" | "anthropic" | "gemini";

/** 缺失协议字段一律按 OpenAI 兼容处理（与改动前完全一致） */
export function resolveProtocol(provider: { protocol?: ProviderProtocol }): ProviderProtocol {
  return provider.protocol ?? "openai";
}

/**
 * 唯一的流式聊天入口：按协议分发，返回语义一致的 ChatStreamChunk 流。
 * 业务代码不要直接 import chatStream，规划：PU-A2
 */
export async function* streamChat(req: StreamChatRequest): AsyncGenerator<ChatStreamChunk> {
  const protocol = resolveProtocol(req.provider);
  const level = normalizeThinkingLevel(req.thinking);
  // 模型能不能思考：自动模式（默认）下认不出能思考的模型不发思考参数；
  // OpenAI 兼容交给 buildOpenAICompatThinking 判断，Claude / Gemini 原生直接按关闭处理
  const modelThinking = modelCaps(req.provider, req.model).thinking;
  const thinkingMode = req.options?.thinkingParam ?? req.provider.thinkingParam ?? "auto";
  const nativeLevel: ThinkingLevel = thinkingMode === "auto" && !modelThinking ? "off" : level;

  if (protocol === "openai") {
    yield* chatStream(
      req.messages,
      req.model,
      req.provider.baseUrl,
      req.provider.apiKey,
      level,
      req.tools,
      req.signal,
      req.params,
      {
        ...req.options,
        thinkingWithToolsUnsupportedModels: req.provider.thinkingWithToolsUnsupportedModels,
        modelThinking,
      },
    );
    return;
  }

  if (protocol === "anthropic") {
    yield* chatStreamAnthropic({
      messages: req.messages,
      model: req.model,
      baseUrl: req.provider.baseUrl,
      apiKey: req.provider.apiKey,
      thinking: nativeLevel,
      tools: req.tools,
      signal: req.signal,
      params: req.params,
      options: {
        ...req.options,
        promptCaching: req.provider.promptCaching,
        thinkingWithToolsUnsupportedModels: req.provider.thinkingWithToolsUnsupportedModels,
      },
    });
    return;
  }

  if (protocol === "gemini") {
    yield* chatStreamGemini({
      messages: req.messages,
      model: req.model,
      baseUrl: req.provider.baseUrl,
      apiKey: req.provider.apiKey,
      thinking: nativeLevel,
      tools: req.tools,
      signal: req.signal,
      params: req.params,
      options: {
        ...req.options,
        thinkingWithToolsUnsupportedModels: req.provider.thinkingWithToolsUnsupportedModels,
      },
    });
    return;
  }

  throw new Error("该协议尚未实现");
}

export async function fetchModelsFor(
  provider: Pick<ProviderConfig, "baseUrl" | "apiKey"> & { protocol?: ProviderConfig["protocol"] },
  signal?: AbortSignal,
): Promise<string[]> {
  const protocol = resolveProtocol(provider);
  if (protocol === "anthropic") {
    return fetchAnthropicModels(provider.baseUrl, provider.apiKey, signal);
  }
  if (protocol === "openai") {
    return fetchAvailableModels(provider.baseUrl, provider.apiKey, signal);
  }
  if (protocol === "gemini") {
    return fetchGeminiModels(provider.baseUrl, provider.apiKey, signal);
  }
  throw new Error("该协议尚未实现");
}
