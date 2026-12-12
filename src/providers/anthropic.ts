import type { ChatStreamChunk, ThinkingLevel, ToolDefinition } from "@/types";
import { logError, logWarn } from "@/lib/appLog";
import { acquireRequestSlot } from "@/lib/requestGate";
import { normalizeThinkingLevel } from "@/lib/thinkingParams";
import { createAnthropicDecoder, toAnthropicRequest, pickAnthropicDegrade } from "./anthropicFormat";
import { rustSseStream } from "./transport";
import type { ApiMessage, ChatStreamOptions } from "./openai";

const ANTHROPIC_VERSION = "2023-06-01";

export interface AnthropicStreamArgs {
  messages: ApiMessage[];
  model: string;
  baseUrl: string;
  apiKey: string;
  thinking: ThinkingLevel | boolean;
  tools?: ToolDefinition[];
  signal?: AbortSignal;
  params?: Record<string, unknown>;
  options?: ChatStreamOptions & { promptCaching?: boolean };
}

/** Claude Messages API（原生协议）。规划：PU-C2；R1 修正「工具 + 思考」降级 */
export async function* chatStreamAnthropic(args: AnthropicStreamArgs): AsyncGenerator<ChatStreamChunk> {
  const { messages, model, baseUrl, apiKey, tools, signal, params } = args;
  const level = normalizeThinkingLevel(args.thinking);
  const url = `${baseUrl.replace(/\/+$/, "")}/messages`;
  // 该模型已被记录「工具 + 思考」不支持：带工具的请求直接按 off 发
  const toolsThinkingUnsupported = !!args.options?.thinkingWithToolsUnsupportedModels?.includes(model);
  const hasTools0 = !!tools?.length;

  let thinkingStyle: "adaptive" | "budget" | undefined;
  let dropTopK = false;
  let thinkingOff = false;
  let toolsOff = false;
  let thinkingWithToolsOff = false;
  const applied = new Set<string>();

  const pickLevel = (): ThinkingLevel => {
    if (thinkingOff) return "off";
    if (!toolsOff && hasTools0 && (thinkingWithToolsOff || toolsThinkingUnsupported)) return "off";
    return level;
  };

  const makeBody = () =>
    toAnthropicRequest({
      model,
      messages,
      level: pickLevel(),
      tools: toolsOff ? undefined : tools,
      params: dropTopK ? { ...(params ?? {}), top_k: undefined } : params,
      promptCaching: args.options?.promptCaching,
      thinkingStyle,
    });

  let lastError: unknown = null;
  for (let attempt = 0; attempt <= 5; attempt++) {
    const body = makeBody();
    const decoder = createAnthropicDecoder();
    console.log("[chatStream] anthropic body:", JSON.stringify({ ...body, messages: undefined }).slice(0, 500));
    try {
      let notified = false;
      for await (const payload of rustSseStream({
        url,
        apiKey,
        body: JSON.stringify(body),
        auth: "none",
        headers: { "x-api-key": apiKey, "anthropic-version": ANTHROPIC_VERSION },
        signal,
      })) {
        for (const chunk of decoder.push(payload)) {
          if (!notified) {
            notified = true;
            if (applied.size > 0) {
              args.options?.onDegraded?.({
                toolsOmitted: applied.has("tools"),
                thinkingOmitted: applied.has("thinking"),
                thinkingWithToolsOmitted: applied.has("thinkingWithTools"),
              });
            }
          }
          yield chunk;
        }
      }
      for (const chunk of decoder.finish()) yield chunk;
      return;
    } catch (e) {
      lastError = e;
      const msg = e instanceof Error ? e.message : String(e);
      const is400 =
        /\bAPI error 400\b/.test(msg) ||
        /(invalid_request_error|not supported|unsupported|unknown parameter|invalid parameter|Unexpected)/i.test(msg);
      if (!is400) {
        logError("chatStream", "Claude 流式请求失败（非 400）", { reason: msg.slice(0, 300) });
        throw e;
      }

      const next = pickAnthropicDegrade(msg, {
        hasTools: hasTools0,
        level,
        applied,
        hasStyleOverride: thinkingStyle !== undefined,
        dropTopK,
        thinkingOff,
        toolsOff,
        thinkingWithToolsOff,
        thinkingWithToolsUnsupported: toolsThinkingUnsupported,
      });
      if (!next) {
        logError("chatStream", "Claude 流式请求失败（已穷尽降级）", { reason: msg.slice(0, 300) });
        throw e;
      }
      applied.add(next);
      if (next === "thinkingWithTools") thinkingWithToolsOff = true;
      if (next === "tools") toolsOff = true;
      if (next === "topK") dropTopK = true;
      if (next === "thinking") thinkingOff = true;
      if (next === "style") {
        thinkingStyle = thinkingStyle === "budget" ? "adaptive" : "budget";
      }
      console.log(`[chatStream] Claude 400 降级重试 (${applied.size}/5)，${next}:`, msg.slice(0, 150));
      logWarn("chatStream", "Claude 400 降级重试", { step: next, reason: msg.slice(0, 300) });
    }
  }
  // 重试次数耗尽仍未成功：把最后一次错误抛出去，别让调用方拿到空回复
  throw lastError;
}

/* ---------- 模型列表 ---------- */

export async function fetchAnthropicModels(
  baseUrl: string,
  apiKey: string,
  signal?: AbortSignal,
): Promise<string[]> {
  const url = `${baseUrl.replace(/\/+$/, "")}/models?limit=1000`;
  await acquireRequestSlot(url, { signal });
  const headers: Record<string, string> = {
    "x-api-key": apiKey,
    "anthropic-version": ANTHROPIC_VERSION,
    "Content-Type": "application/json",
  };
  const { invoke } = await import("@tauri-apps/api/core");
  let jsonText: string;
  try {
    jsonText = await invoke<string>("http_fetch", { url, method: "GET", headers });
  } catch (e) {
    const raw = typeof e === "string" ? e : e instanceof Error ? e.message : String(e);
    const m = raw.match(/^HTTP (\d{3}):?\s*/);
    if (m) throw new Error(`获取模型列表失败 ${m[1]}: ${raw.slice(m[0].length).trim() || "Unknown error"}`);
    throw new Error(`获取模型列表失败: ${raw}`);
  }
  const data = JSON.parse(jsonText) as { data?: Array<{ id?: string }> };
  const models = (data.data ?? []).map((x) => x?.id ?? "").filter(Boolean);
  return models.sort();
}
