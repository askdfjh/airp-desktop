import type { ChatStreamChunk, ToolDefinition, ToolCall } from "@/types";
import { logError, logWarn } from "@/lib/appLog";
import { parseCommandError } from "@/lib/commandError";
import { acquireRequestSlot } from "@/lib/requestGate";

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
  /** 降级重试成功后回调：用于把服务商能力写回配置 */
  onDegraded?: (result: { toolsOmitted: boolean; thinkingOmitted: boolean }) => void;
}

export async function* chatStream(
  messages: ApiMessage[],
  model: string,
  baseUrl: string,
  apiKey: string,
  thinkingEnabled: boolean,
  tools?: ToolDefinition[],
  signal?: AbortSignal,
  params?: Record<string, unknown>,
  options?: ChatStreamOptions,
): AsyncGenerator<ChatStreamChunk> {
  const url = `${baseUrl.replace(/\/+$/, "")}/chat/completions`;
  const hasTools = !!(tools && tools.length > 0);

  // 降级开关：makeBody 读取这些标志决定字段是否写入
  let omitThinking = false;
  let omitTools = false;
  const applied = new Set<string>();

  const thinkingMode = options?.thinkingParam ?? "auto";
  const shouldSendThinking = () =>
    thinkingMode === "send" || (thinkingMode === "auto" && isThinkingModel(model));

  const makeBody = (p: Record<string, unknown>) => {
    const b: Record<string, unknown> = { model, messages, stream: true, ...p };
    // thinking：auto 下只对思考模型发送；有工具时只能关闭思考（API 不接受工具 + 思考同时开启）
    if (!omitThinking && shouldSendThinking()) {
      b.thinking = { type: thinkingEnabled && !hasTools ? "enabled" : "disabled" };
    }
    if (hasTools && !omitTools) {
      b.tools = tools;
      b.tool_choice = "auto";
      if (thinkingEnabled) {
        console.log("[chatStream] thinking mode disabled because tools are active (API incompatibility)");
      }
    }
    return b;
  };

  // 400 降级步骤：部分上游不接受非标准参数，被拒后依次剔除重试。
  // 顺序：tools → 采样参数 → thinking → max_tokens；错误信息指向工具时优先剔除 tools。
  const current: Record<string, unknown> = { ...(params || {}) };
  const DEGRADE_STEPS: { key: string; apply: () => void }[] = [
    { key: "tools", apply: () => { omitTools = true; } },
    { key: "sampling", apply: () => { delete current.top_k; delete current.min_p; } },
    { key: "thinking", apply: () => { omitThinking = true; } },
    { key: "maxTokens", apply: () => { delete current.max_tokens; } },
  ];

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
        : [...DEGRADE_STEPS.filter((s) => s.key !== "tools"), ...DEGRADE_STEPS.filter((s) => s.key === "tools")];
      const next = order.find((s) => !applied.has(s.key) && (s.key !== "tools" || hasTools));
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

/** 单次流式请求（invoke Rust 后端 + Channel 收流 + SSE 解析），支持 400 重试时重建 */
async function* readStream(
  body: Record<string, unknown>,
  url: string,
  apiKey: string,
  signal?: AbortSignal,
): AsyncGenerator<ChatStreamChunk> {
  // 已中止：直接抛出统一的中止错误，不要当成正常空流返回
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
  // 同一中转站按 RPM 限流时，给上一次请求（通常是拉模型列表）留出间隔
  await acquireRequestSlot(url, { signal });
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
  const requestId = crypto.randomUUID();

  // 统一走 Rust 后端流式转发（chat_completions_stream）：绕过 WebView2 CORS，
  // 所有 Provider 行为一致，错误信息明确（不再出现模糊的 Failed to fetch）
  const { invoke, Channel } = await import("@tauri-apps/api/core");
  // Rust 端已按 SSE 行解析并做增量 UTF-8 解码，这里收到的是 data 负载字符串（含 [DONE]）
  const channel = new Channel<string>();
  const queue: string[] = [];
  let waiter: (() => void) | null = null;
  let streamDone = false;
  let streamError: Error | null = null;

  const wake = () => {
    if (waiter) {
      const w = waiter;
      waiter = null;
      w();
    }
  };

  channel.onmessage = (payload: string) => {
    queue.push(payload);
    wake();
  };

  const onAbort = () => {
    void invoke("chat_stream_abort", { requestId });
    wake();
  };
  signal?.addEventListener("abort", onAbort);

  void invoke("chat_completions_stream", {
    requestId,
    url,
    apiKey,
    body: JSON.stringify(body),
    onChunk: channel,
  })
    .then(() => { streamDone = true; wake(); })
    .catch((err: unknown) => {
      // 新后端返回结构化 { code, status, message }；统一转成可读 Error 供上层展示
      const info = parseCommandError(err);
      if (info.code !== "unknown") logError("chatStream", `Rust 流式失败 (${info.code}${info.status ? ` ${info.status}` : ""})`, info.message.slice(0, 300));
      streamError = new Error(info.message);
      streamDone = true;
      wake();
    });

  // 事件驱动读取：无数据时挂起等待 Channel 唤醒，不做轮询
  const next = async (): Promise<string | null> => {
    for (;;) {
      if (signal?.aborted) return null;
      if (queue.length > 0) return queue.shift()!;
      if (streamError) {
        throw streamError;
      }
      if (streamDone) return null;
      await new Promise<void>((resolve) => { waiter = resolve; });
    }
  };

  const toolCallsMap = new Map<number, PartialToolCall>();
  // 是否已把整条流解析完：false 表示消费方提前 break（组件卸载/切会话），需要主动通知 Rust 中止
  let parsedOk = false;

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

  try {
    // 读流循环只负责累积工具调用增量，不提前返回（否则 arguments 会被截断）
    let finished = false;
    while (!finished) {
      const payload = await next();
      if (payload === null) break;
      const out = handleData(payload);
      if (out.usage) {
        yield { content: "", done: false, usage: out.usage };
      }
      if (out.content || out.thinking) {
        yield { content: out.content, thinking: out.thinking || undefined, done: false };
      }
      if (out.toolCalls) {
        console.log("[chatStream] tool_calls received:", out.toolCalls.map((t) => t.function?.name));
        parsedOk = true;
        yield { content: "", done: true, toolCalls: out.toolCalls };
        return;
      }
      if (out.done) { finished = true; break; }
    }

    // 中止：next() 因 abort 返回 null 时不能当正常结束，必须抛出统一中止错误
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");

    // 兜底：部分服务商不返回 finish_reason，流真正结束后再统一输出已累积的工具调用
    if (toolCallsMap.size > 0) {
      const toolCalls = collectToolCalls();
      console.log("[chatStream] tool_calls recovered (no finish_reason):", toolCalls.map((t) => t.function?.name));
      parsedOk = true;
      yield { content: "", done: true, toolCalls };
      return;
    }
    parsedOk = true;
  } finally {
    signal?.removeEventListener("abort", onAbort);
    // 消费方提前 break（切会话/组件卸载）时流仍在上游，主动中止，避免连接与内存泄漏
    if (!parsedOk) void invoke("chat_stream_abort", { requestId });
  }
  yield { content: "", done: true };
}

const THINKING_MODEL_PATTERNS = [
  /^o[134]\b/i,
  "reasoner", "thinking",
  "deepseek-r1", "deepseek-v3.1", "deepseek-v3.2", "deepseek-v4",
  "claude-3-7", "claude-3.7", "claude-sonnet-4", "claude-opus-4",
  "gemini-2.0-flash-thinking", "gemini-2.5", "gemini-3",
  "qwq", "qvq", "qwen3",
  "kimi-k2", "kimi-k3",
  "glm-4.5", "glm-4.7", "glm-5",
  "minimax-m2", "minimax-m3",
  "grok-3", "grok-4",
  "mimo",
  "doubao-pro-thinking", "doubao-1.5-pro",
];

export function isThinkingModel(model: string): boolean {
  const m = model.toLowerCase();
  return THINKING_MODEL_PATTERNS.some((p) =>
    typeof p === "string" ? m.includes(p) : p.test(model),
  );
}