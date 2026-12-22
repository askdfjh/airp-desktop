import type { ChatStreamChunk, ThinkingLevel, ToolDefinition, ToolCall } from "@/types";
import { logError, logWarn } from "@/lib/appLog";
import { acquireRequestSlot } from "@/lib/requestGate";
import {
  adjustMaxTokensForThinking,
  buildOpenAICompatThinking,
  hostOf,
  isThinkingModel,
  normalizeThinkingLevel,
  shouldKeepReasoning,
} from "@/lib/thinkingParams";
import { rustSseStream } from "./transport";

export async function fetchAvailableModels(
  baseUrl: string,
  apiKey: string,
  signal?: AbortSignal,
): Promise<string[]> {
  const url = `${baseUrl.replace(/\/+$/, "")}/models`;
  await acquireRequestSlot(url, { signal });
  const headers: Record<string, string> = {
    Authorization: `Bearer ${apiKey}`,
    "Content-Type": "application/json",
  };

  let jsonText: string;

  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const args: Record<string, unknown> = { url, method: "GET", headers };
    jsonText = await invoke<string>("http_fetch", args);
  } catch (e) {
    // invoke 的 Err（Rust http_fetch 返回 Result<_, String>，拒绝值为字符串）必须原样透传：
    // - “HTTP {status}: {body}”（非 2xx）→ 转成与浏览器 fetch 同构的
    //   “获取模型列表失败 {status}: …”（第 2 批连接流程按 401/403/404 分类依赖它）；
    // - “请求失败: …”（网络错误）→ 原样抛出，friendlyError 按 network 分类。
    // 只有 invoke 本身不可用（非 Tauri 环境，e 为 Error 对象）才回落浏览器 fetch——
    // 跨源请求会被 CORS 拦成 "Failed to fetch"，丢失真实错误信息。
    if (typeof e === "string") {
      const m = e.match(/^HTTP (\d{3}):?\s*/);
      if (m) {
        const body = e.slice(m[0].length).trim() || "Unknown error";
        logError("fetchModels", "获取模型列表失败", { url: baseUrl, status: Number(m[1]), reason: body.slice(0, 300) });
        throw new Error(`获取模型列表失败 ${m[1]}: ${body}`);
      }
      logError("fetchModels", "获取模型列表失败", { url: baseUrl, reason: e.slice(0, 300) });
      throw new Error(`获取模型列表失败: ${e}`);
    }
    const res = await fetch(url, {
      method: "GET",
      headers,
    });
    if (!res.ok) {
      const err = await res.text().catch(() => "Unknown error");
      logError("fetchModels", "获取模型列表失败", { url: baseUrl, status: res.status, reason: err.slice(0, 300) });
      throw new Error(`获取模型列表失败 ${res.status}: ${err}`);
    }
    jsonText = await res.text();
  }

  const data = JSON.parse(jsonText);
  const models: string[] = [];
  const seen = new Set<string>();

  const addModel = (id: string) => {
    if (id && !seen.has(id)) {
      seen.add(id);
      models.push(id);
    }
  };

  // Format 1: OpenAI standard { data: [{ id: "..." }] }
  if (Array.isArray(data?.data)) {
    for (const item of data.data) {
      if (item?.id) addModel(item.id);
    }
  }
  // Format 2: Array of strings ["model1", "model2"]
  else if (Array.isArray(data)) {
    for (const item of data) {
      if (typeof item === "string") addModel(item);
      else if (item?.id) addModel(item.id);
    }
  }
  // Format 3: { models: [...] }
  else if (Array.isArray(data?.models)) {
    for (const item of data.models) {
      if (typeof item === "string") addModel(item);
      else if (item?.id) addModel(item.id);
    }
  }
  // Format 4: { data: "..." } or single model
  else if (typeof data?.data === "string") {
    addModel(data.data);
  }

  return models.sort();
}

export type ApiMessage = {
  role: string;
  content: string | null | ({ type: string; text?: string; image_url?: { url: string } })[];
  tool_calls?: Array<{
    id: string;
    type: string;
    function: { name: string; arguments: string };
  }>;
  tool_call_id?: string;
  /** 本轮工具调用前模型的思考文本（DeepSeek 等要求同轮工具往返时带回去） */
  reasoning_content?: string;
  /** 原生协议（anthropic / gemini）的原样回放数据；发请求前必须去掉所有 `_` 开头字段 */
  _replay?: { protocol: "anthropic" | "gemini"; data: unknown };
};

export const IMAGE_SIZE_LIMIT = 10 * 1024 * 1024;
export const FILE_SIZE_LIMIT = 5 * 1024 * 1024;
export const MAX_IMAGES = 5;
export const MAX_FILES = 3;
export const IMAGE_ACCEPT = "image/png,image/jpeg,image/gif,image/webp,image/bmp";
export const FILE_ACCEPT = ".txt,.md,.json,.csv,.py,.ts,.js,.html,.css,.xml,.yml,.yaml,.log";

interface PartialToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

/** 从 API 读取流式响应的统一抽象：返回 { done, value } */

export interface ChatStreamOptions {
  /** thinking 参数发送策略，默认 auto（仅思考模型发送） */
  thinkingParam?: "auto" | "send" | "omit";
  /** 已确认「工具 + 思考」不能同时开启的模型：带工具请求直接发 off 映射 */
  thinkingWithToolsUnsupportedModels?: string[];
  /** 这个模型能不能思考（含手动设置）；不传按模型名判断 */
  modelThinking?: boolean;
  /** 降级重试成功后回调：用于把服务商能力写回配置 */
  onDegraded?: (result: {
    toolsOmitted: boolean;
    thinkingOmitted: boolean;
    thinkingWithToolsOmitted?: boolean;
  }) => void;
}

export async function* chatStream(
  messages: ApiMessage[],
  model: string,
  baseUrl: string,
  apiKey: string,
  thinking: ThinkingLevel | boolean,
  tools?: ToolDefinition[],
  signal?: AbortSignal,
  params?: Record<string, unknown>,
  options?: ChatStreamOptions,
): AsyncGenerator<ChatStreamChunk> {
  const url = `${baseUrl.replace(/\/+$/, "")}/chat/completions`;
  const hasTools = !!(tools && tools.length > 0);
  const level = normalizeThinkingLevel(thinking);

  // 降级开关：makeBody 读取这些标志决定字段是否写入
  let omitThinking = false;
  let omitTools = false;
  let omitThinkingWithTools = false;
  const applied = new Set<string>();

  const thinkingMode = options?.thinkingParam ?? "auto";
  const toolsThinkingUnsupported = !!options?.thinkingWithToolsUnsupportedModels?.includes(model);

  const makeBody = (p: Record<string, unknown>) => {
    // 「工具 + 思考」已被确认不支持（或本轮降级过）时，带工具的请求直接按 off 映射发
    const effectiveLevel: ThinkingLevel =
      hasTools && (omitThinkingWithTools || toolsThinkingUnsupported) ? "off" : level;

    let fields: Record<string, unknown> = {};
    if (!omitThinking) {
      // B2：按服务商/模型族映射；off 也要发关闭参数（sceneAnalyzer 用 send + off 关思考）
      fields = buildOpenAICompatThinking({
        baseUrl,
        model,
        level: effectiveLevel,
        mode: thinkingMode,
        reasoning: options?.modelThinking,
      });
    }

    // 是否把 assistant 的 reasoning_content 带回上游（DeepSeek 工具往返必须带，否则 400）：
    // 规则收在 lib/thinkingParams 的纯函数里，见 R6
    const host = hostOf(baseUrl);
    const sendsThinking = shouldKeepReasoning({ host, model, fields, level: effectiveLevel, omitThinking });
    const sentMessages = messages.map((m) => {
      const { _replay, ...rest } = m as ApiMessage & Record<string, unknown>;
      void _replay;
      const out: Record<string, unknown> = { ...rest };
      if (!sendsThinking) delete out.reasoning_content;
      return out as ApiMessage;
    });

    const b: Record<string, unknown> = { model, stream: true, ...p, messages: sentMessages, ...fields };
    if (b.max_tokens !== undefined) {
      const thinkingActive =
        !omitThinking &&
        effectiveLevel !== "off" &&
        (sendsThinking || (options?.modelThinking ?? isThinkingModel(model)));
      const adjusted = adjustMaxTokensForThinking({
        maxTokens: b.max_tokens,
        level: effectiveLevel,
        model,
        thinkingActive,
      });
      if (adjusted !== undefined) b.max_tokens = adjusted;
    }
    if (hasTools && !omitTools) {
      b.tools = tools;
      b.tool_choice = "auto";
    }
    return b;
  };

  // 400 降级步骤：部分上游不接受非标准参数，被拒后依次剔除重试。
  // thinkingWithTools 放最前（只是把带工具时的思考关掉）；错误指向工具时优先剔除 tools。
  const current: Record<string, unknown> = { ...(params || {}) };
  const DEGRADE_STEPS: { key: string; apply: () => void }[] = [
    { key: "thinkingWithTools", apply: () => { omitThinkingWithTools = true; } },
    { key: "tools", apply: () => { omitTools = true; } },
    { key: "sampling", apply: () => { delete current.top_k; delete current.min_p; } },
    { key: "thinking", apply: () => { omitThinking = true; } },
    { key: "maxTokens", apply: () => { delete current.max_tokens; } },
  ];
  const eligible = (key: string) =>
    key !== "tools" || hasTools
      ? key !== "thinkingWithTools" || (hasTools && level !== "off" && !toolsThinkingUnsupported)
      : false;

  for (let attempt = 0; attempt <= DEGRADE_STEPS.length; attempt++) {
    const body = makeBody(current);
    console.log("[chatStream] body:", JSON.stringify({ ...body, messages: undefined }, null, 2).slice(0, 500));
    if (body.tools) {
      console.log("[chatStream] tools sent:", tools!.map((t) => t.function?.name));
    }
    try {
      let degradedNotified = false;
      for await (const chunk of readStream(body, url, apiKey, signal)) {
        // 首个分块到达即视为降级成功，立刻写回配置（消费方中途 break 也不会漏掉）
        if (!degradedNotified) {
          degradedNotified = true;
          if (applied.size > 0) {
            options?.onDegraded?.({
              toolsOmitted: applied.has("tools"),
              thinkingOmitted: applied.has("thinking"),
              thinkingWithToolsOmitted: applied.has("thinkingWithTools"),
            });
          }
        }
        yield chunk;
      }
      return;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      // Rust 返回格式：API error 400 Bad Request: ...；避免把 "4000 tokens" 之类误判为 400
      const is400 = /\bAPI error 400\b/.test(msg) ||
        /(invalid argument|not supported|unsupported|unknown parameter|unknown argument|Unrecognized request argument)/i.test(msg);
      if (!is400) {
        logError("chatStream", "流式请求失败（非 400）", { reason: msg.slice(0, 300) });
        throw e;
      }
      // 错误指向 tools/function 时优先剔除 tools，否则把 tools 放到最后
      const toolRelated = /tool|function/i.test(msg);
      const order = toolRelated
        ? DEGRADE_STEPS
        : [
            ...DEGRADE_STEPS.filter((s) => s.key === "thinkingWithTools"),
            ...DEGRADE_STEPS.filter((s) => s.key !== "tools" && s.key !== "thinkingWithTools"),
            ...DEGRADE_STEPS.filter((s) => s.key === "tools"),
          ];
      const next = order.find((s) => !applied.has(s.key) && eligible(s.key));
      if (!next) {
        logError("chatStream", "流式请求失败（已穷尽降级）", { reason: msg.slice(0, 300) });
        throw e;
      }
      applied.add(next.key);
      next.apply();
      console.log(`[chatStream] 400 降级重试 (${applied.size}/${DEGRADE_STEPS.length})，已移除 ${next.key}:`, msg.slice(0, 150));
      logWarn("chatStream", "400 降级重试", { step: next.key, applied: applied.size, reason: msg.slice(0, 300) });
    }
  }
  yield { content: "", done: true };
}

/** 单次流式请求（经通用传输层收 SSE，这里只做 OpenAI 格式解析），支持 400 重试时重建 */
async function* readStream(
  body: Record<string, unknown>,
  url: string,
  apiKey: string,
  signal?: AbortSignal,
): AsyncGenerator<ChatStreamChunk> {
  const toolCallsMap = new Map<number, PartialToolCall>();

  const collectToolCalls = (): ToolCall[] => {
    const toolCalls: ToolCall[] = [];
    for (const [, tc] of toolCallsMap) {
      toolCalls.push({
        id: tc.id || "",
        type: "function",
        function: {
          name: tc.function?.name || "",
          arguments: tc.function?.arguments || "{}",
        },
      });
    }
    toolCallsMap.clear();
    return toolCalls;
  };

  /** 解析单条 SSE data 负载：累积 tool_calls 增量，返回本次可输出的文本/思考/工具调用/用量 */
  const handleData = (
    raw: string,
  ): { content: string; thinking: string; toolCalls?: ToolCall[]; usage?: { input: number; output: number }; done?: boolean } => {
    // 容错：兼容带 "data:" 前缀、前后空白、大小写 [DONE]、[DONE] 前有空行
    let data = raw.trim();
    if (data.startsWith("data:")) data = data.slice(5).trim();
    if (/^\[done\]$/i.test(data)) return { content: "", thinking: "", done: true };
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(data);
    } catch {
      return { content: "", thinking: "" };
    }
    // 服务端在流里返回错误对象（部分中转/服务商以 200 + error 帧表示失败）
    const errObj = parsed.error as { message?: string; msg?: string } | string | undefined;
    if (errObj) {
      const msg = typeof errObj === "string" ? errObj : (errObj.message || errObj.msg || JSON.stringify(errObj));
      throw new Error("流式响应错误: " + msg.slice(0, 300));
    }
    const choice = (parsed.choices as Array<{ delta?: Record<string, unknown>; finish_reason?: string }> | undefined)?.[0];
    const delta = choice?.delta as {
      content?: string;
      reasoning_content?: string;
      reasoning?: string;
      tool_calls?: Array<{ index?: number; id?: string; function?: { name?: string; arguments?: string } }>;
    } | undefined;
    const usageRaw = parsed.usage as { prompt_tokens?: number; completion_tokens?: number } | undefined;
    const usage =
      usageRaw && (usageRaw.prompt_tokens != null || usageRaw.completion_tokens != null)
        ? {
            input: Number(usageRaw.prompt_tokens ?? 0),
            output: Number(usageRaw.completion_tokens ?? 0),
          }
        : undefined;
    if (!delta) return { content: "", thinking: "", usage };

    if (delta.tool_calls) {
      for (const tc of delta.tool_calls) {
        const idx = tc.index ?? 0;
        if (!toolCallsMap.has(idx)) {
          toolCallsMap.set(idx, { id: "", type: "function", function: { name: "", arguments: "" } });
        }
        const existing = toolCallsMap.get(idx)!;
        if (tc.id) existing.id = tc.id;
        if (tc.function?.name) existing.function.name += tc.function.name;
        if (tc.function?.arguments) existing.function.arguments += tc.function.arguments;
      }
    }

    const content = delta.content ?? "";
    // OpenRouter 用 delta.reasoning，多数服务商用 delta.reasoning_content
    const thinking = delta.reasoning_content ?? delta.reasoning ?? "";
    if (choice?.finish_reason === "tool_calls" && toolCallsMap.size > 0) {
      return { content, thinking, toolCalls: collectToolCalls(), usage };
    }
    return { content, thinking, usage };
  };

  // 读流循环只负责累积工具调用增量，不提前返回（否则 arguments 会被截断）
  let thinkingAll = "";
  // R3：协议层收到 [DONE] / finish_reason 时声明已收尾，传输层不再补发 abort。
  // 必须在 yield 之前设置：消费方 break 后，yield 之后的代码不会执行。
  const doneFlag = { done: false };
  for await (const payload of rustSseStream({ url, apiKey, body: JSON.stringify(body), signal, doneFlag })) {
    const out = handleData(payload);
    if (out.usage) {
      yield { content: "", done: false, usage: out.usage };
    }
    if (out.thinking) thinkingAll += out.thinking;
    if (out.content || out.thinking) {
      yield { content: out.content, thinking: out.thinking || undefined, done: false };
    }
    if (out.toolCalls) {
      console.log("[chatStream] tool_calls received:", out.toolCalls.map((t) => t.function?.name));
      // 先置位再 yield：useChat 拿到带 toolCalls 的分块会立刻 break
      doneFlag.done = true;
      yield { content: "", done: true, toolCalls: out.toolCalls, reasoning: thinkingAll };
      return;
    }
    if (out.done) {
      doneFlag.done = true;
      break;
    }
  }

  // 中止：transport 因 abort 提前结束时不能当正常结束，必须抛出统一中止错误
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");

  // 兜底：部分服务商不返回 finish_reason，流真正结束后再统一输出已累积的工具调用
  if (toolCallsMap.size > 0) {
    const toolCalls = collectToolCalls();
    console.log("[chatStream] tool_calls recovered (no finish_reason):", toolCalls.map((t) => t.function?.name));
    // 与上面一致：先置位再 yield（写法统一，避免以后照抄错）
    doneFlag.done = true;
    yield { content: "", done: true, toolCalls, reasoning: thinkingAll };
    return;
  }
  yield { content: "", done: true };
}

/** 思考模型判断已挪到 lib/thinkingParams（B2），这里重新导出保持外部导入不变 */
export { THINKING_MODEL_PATTERNS, isThinkingModel } from "@/lib/thinkingParams";