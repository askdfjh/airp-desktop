import type { ChatStreamChunk, ThinkingLevel, ToolDefinition } from "@/types";
import { logError, logWarn } from "@/lib/appLog";
import { acquireRequestSlot } from "@/lib/requestGate";
import { normalizeThinkingLevel } from "@/lib/thinkingParams";
import { createAnthropicDecoder, toAnthropicRequest } from "./anthropicFormat";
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

/** Claude Messages API（原生协议）。规划：PU-C2 */
export async function* chatStreamAnthropic(args: AnthropicStreamArgs): AsyncGenerator<ChatStreamChunk> {
  const { messages, model, baseUrl, apiKey, tools, signal, params } = args;
  const level = normalizeThinkingLevel(args.thinking);
  const url = `${baseUrl.replace(/\/+$/, "")}/messages`;

  let thinkingStyle: "adaptive" | "budget" | undefined;
  let dropTopK = false;
  let thinkingOff = false;
  let toolsOff = false;
  let thinkingWithToolsOff = false;
  const applied = new Set<string>();

  const makeBody = () =>
    toAnthropicRequest({
      model,
      messages,
      level: thinkingOff ? "off" : level,
      tools: toolsOff ? undefined : tools,
      params: dropTopK ? { ...(params ?? {}), top_k: undefined } : params,
      promptCaching: args.options?.promptCaching,
      thinkingStyle,
    });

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
      const msg = e instanceof Error ? e.message : String(e);
      const is400 =
        /\bAPI error 400\b/.test(msg) ||
        /(invalid_request_error|not supported|unsupported|unknown parameter|invalid parameter|Unexpected)/i.test(msg);
      if (!is400) {
        logError("chatStream", "Claude 流式请求失败（非 400）", { reason: msg.slice(0, 300) });
        throw e;
      }

      const next = pickAnthropicDegrade(msg, {
        hasTools: !!tools?.length,
        level,
        applied,
        hasStyleOverride: thinkingStyle !== undefined,
        dropTopK,
        thinkingOff,
        toolsOff,
        thinkingWithToolsOff,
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
  yield { content: "", done: true };
}

/** 降级顺序：thinkingWithTools → 思考样式 → top_k → 关思考 → 删 tools */
function pickAnthropicDegrade(
  msg: string,
  state: {
    hasTools: boolean;
    level: ThinkingLevel;
    applied: Set<string>;
    hasStyleOverride: boolean;
    dropTopK: boolean;
    thinkingOff: boolean;
    toolsOff: boolean;
    thinkingWithToolsOff: boolean;
  },
): string | null {
  const toolRelated = /tool|function/i.test(msg);
  const candidates: string[] = [];

  if (state.hasTools && state.level !== "off" && !state.thinkingWithToolsOff) candidates.push("thinkingWithTools");
  if (/adaptive|output_config|effort/i.test(msg) && !state.hasStyleOverride) candidates.push("style");
  if (/budget_tokens|\bthinking\b.*enabled|type.*enabled/i.test(msg) && !state.hasStyleOverride) candidates.push("style");
  if (/top_k/i.test(msg) && !state.dropTopK) candidates.push("topK");
  if (!state.thinkingOff) candidates.push("thinking");
  if (state.hasTools && !state.toolsOff) candidates.push("tools");

  // 错误明确指向工具定义时先删 tools
  if (toolRelated) {
    const toolsIdx = candidates.indexOf("tools");
    if (toolsIdx >= 0) candidates.splice(toolsIdx, 1);
    candidates.unshift("tools");
  }
  return candidates.find((c) => !state.applied.has(c)) ?? null;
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
