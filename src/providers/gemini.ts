import type { ChatStreamChunk, ThinkingLevel, ToolDefinition } from "@/types";
import { logError, logWarn } from "@/lib/appLog";
import { acquireRequestSlot } from "@/lib/requestGate";
import { normalizeThinkingLevel } from "@/lib/thinkingParams";
import { createGeminiDecoder, toGeminiRequest, pickGeminiDegrade, downgradeGeminiThinkingLevel } from "./geminiFormat";
import { rustSseStream } from "./transport";
import type { ApiMessage, ChatStreamOptions } from "./openai";

export interface GeminiStreamArgs {
  messages: ApiMessage[];
  model: string;
  baseUrl: string;
  apiKey: string;
  thinking: ThinkingLevel | boolean;
  tools?: ToolDefinition[];
  signal?: AbortSignal;
  params?: Record<string, unknown>;
  options?: ChatStreamOptions;
}

/** 去掉末尾斜杠与误带的 /openai；得到 v1beta 根地址 */
export function geminiRootUrl(baseUrl: string): string {
  return (baseUrl ?? "").trim().replace(/\/+$/, "").replace(/\/openai$/i, "").replace(/\/+$/, "");
}

/** Gemini 原生协议（generateContent）。规划：PU-D2；R1/R2 修正工具+思考降级与档位方向 */
export async function* chatStreamGemini(args: GeminiStreamArgs): AsyncGenerator<ChatStreamChunk> {
  const { messages, model, baseUrl, apiKey, tools, signal, params } = args;
  const level0 = normalizeThinkingLevel(args.thinking);
  const root = geminiRootUrl(baseUrl);
  const url = `${root}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`;
  const toolsThinkingUnsupported = !!args.options?.thinkingWithToolsUnsupportedModels?.includes(model);
  const hasTools0 = !!tools?.length;

  let safetyToBlockNone = false;
  let levelFix: "none" | "high" | "strip" = "none";
  let paramsTrimmed = false;
  let thinkingOff = false;
  let toolsOff = false;
  let thinkingWithToolsOff = false;
  const applied = new Set<string>();

  const pickLevel = (): ThinkingLevel => {
    if (thinkingOff) return "off";
    if (!toolsOff && hasTools0 && (thinkingWithToolsOff || toolsThinkingUnsupported)) return "off";
    return level0;
  };

  const build = () => {
    const body = toGeminiRequest({
      model,
      messages,
      level: pickLevel(),
      tools: toolsOff ? undefined : tools,
      params: paramsTrimmed ? stripHeavyParams(params) : params,
      safetyThreshold: safetyToBlockNone ? "BLOCK_NONE" : "OFF",
    });
    const gen = body.generationConfig as Record<string, unknown> | undefined;
    const tc = gen?.thinkingConfig as Record<string, unknown> | undefined;
    if (tc) {
      const current = tc.thinkingLevel;
      if (levelFix === "high" && typeof current === "string") {
        // R2：按原值降一档，不固定写 high
        const next = downgradeGeminiThinkingLevel(current);
        if (next.changed) tc.thinkingLevel = next.level;
        else levelFix = "strip"; // 已经降不动了，下一轮直接去掉
      }
      if (levelFix === "strip") delete tc.thinkingLevel;
    }
    return body;
  };

  let lastError: unknown = null;
  for (let attempt = 0; attempt <= 6; attempt++) {
    const body = build();
    const decoder = createGeminiDecoder();
    console.log("[chatStream] gemini body:", JSON.stringify({ ...body, contents: undefined }).slice(0, 500));
    try {
      let notified = false;
      for await (const payload of rustSseStream({
        url,
        apiKey,
        body: JSON.stringify(body),
        auth: "none",
        headers: { "x-goog-api-key": apiKey },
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
      const is400 = /\bAPI error 400\b/.test(msg) || /invalid_argument|INVALID_ARGUMENT/i.test(msg);
      if (!is400) {
        logError("chatStream", "Gemini 流式请求失败（非 400）", { reason: msg.slice(0, 300) });
        throw e;
      }

      const next = pickGeminiDegrade(msg, {
        hasTools: hasTools0,
        level: level0,
        applied,
        safetyToBlockNone,
        levelFix,
        paramsTrimmed,
        thinkingOff,
        toolsOff,
        thinkingWithToolsOff,
        thinkingWithToolsUnsupported: toolsThinkingUnsupported,
      });
      if (!next) {
        logError("chatStream", "Gemini 流式请求失败（已穷尽降级）", { reason: msg.slice(0, 300) });
        throw e;
      }
      applied.add(next);
      if (next === "thinkingWithTools") thinkingWithToolsOff = true;
      if (next === "safety") safetyToBlockNone = true;
      if (next === "levelHigh") levelFix = "high";
      if (next === "levelStrip") levelFix = "strip";
      if (next === "params") paramsTrimmed = true;
      if (next === "thinking") thinkingOff = true;
      if (next === "tools") toolsOff = true;
      console.log(`[chatStream] Gemini 400 降级重试 (${applied.size}/6)，${next}:`, msg.slice(0, 150));
      logWarn("chatStream", "Gemini 400 降级重试", { step: next, reason: msg.slice(0, 300) });
    }
  }
  // 重试次数耗尽仍未成功：把最后一次错误抛出去，别让调用方拿到空回复
  throw lastError;
}

/** top_k / 惩罚参数在部分模型上不被接受，降级时先删掉 */
function stripHeavyParams(params?: Record<string, unknown>): Record<string, unknown> | undefined {
  if (!params) return params;
  const drop = new Set(["top_k", "presence_penalty", "frequency_penalty"]);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(params)) if (!drop.has(k)) out[k] = v;
  return out;
}

/* ---------- 模型列表 ---------- */

export async function fetchGeminiModels(
  baseUrl: string,
  apiKey: string,
  signal?: AbortSignal,
): Promise<string[]> {
  const root = geminiRootUrl(baseUrl);
  const { invoke } = await import("@tauri-apps/api/core");
  const headers: Record<string, string> = {
    "x-goog-api-key": apiKey,
    "Content-Type": "application/json",
  };

  const names: string[] = [];
  let pageToken = "";
  for (let page = 0; page < 5; page++) {
    const url = `${root}/models?pageSize=1000${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""}`;
    await acquireRequestSlot(url, { signal });
    let jsonText: string;
    try {
      jsonText = await invoke<string>("http_fetch", { url, method: "GET", headers });
    } catch (e) {
      const raw = typeof e === "string" ? e : e instanceof Error ? e.message : String(e);
      const m = raw.match(/^HTTP (\d{3}):?\s*/);
      if (m) throw new Error(`获取模型列表失败 ${m[1]}: ${raw.slice(m[0].length).trim() || "Unknown error"}`);
      throw new Error(`获取模型列表失败: ${raw}`);
    }
    const data = JSON.parse(jsonText) as {
      models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>;
      nextPageToken?: string;
    };
    for (const m of data.models ?? []) {
      const raw = m?.name ?? "";
      if (!raw) continue;
      const methods = m.supportedGenerationMethods ?? [];
      if (methods.length > 0 && !methods.includes("generateContent")) continue;
      names.push(raw.replace(/^models\//, ""));
    }
    pageToken = data.nextPageToken ?? "";
    if (!pageToken) break;
  }
  return names.sort();
}
