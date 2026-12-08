import type { ChatStreamChunk, ThinkingLevel, ToolDefinition } from "@/types";
import { logError, logWarn } from "@/lib/appLog";
import { acquireRequestSlot } from "@/lib/requestGate";
import { normalizeThinkingLevel } from "@/lib/thinkingParams";
import { createGeminiDecoder, toGeminiRequest } from "./geminiFormat";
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

/** Gemini 原生协议（generateContent）。规划：PU-D2 */
export async function* chatStreamGemini(args: GeminiStreamArgs): AsyncGenerator<ChatStreamChunk> {
  const { messages, model, baseUrl, apiKey, tools, signal, params } = args;
  const level0 = normalizeThinkingLevel(args.thinking);
  const root = geminiRootUrl(baseUrl);
  const url = `${root}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`;

  let safetyToBlockNone = false;
  let levelFix: "none" | "high" | "strip" = "none";
  let paramsTrimmed = false;
  let thinkingOff = false;
  let toolsOff = false;
  let thinkingWithToolsOff = false;
  const applied = new Set<string>();

  const build = () => {
    const lvl: ThinkingLevel = thinkingOff ? "off" : level0;
    const p = paramsTrimmed ? stripHeavyParams(params) : params;
    const body = toGeminiRequest({
      model,
      messages,
      level: lvl,
      tools: toolsOff ? undefined : tools,
      params: p,
      safetyThreshold: safetyToBlockNone ? "BLOCK_NONE" : "OFF",
    });
    const gen = body.generationConfig as Record<string, unknown> | undefined;
    const tc = gen?.thinkingConfig as Record<string, unknown> | undefined;
    if (tc) {
      if (levelFix === "high") tc.thinkingLevel = "high";
      if (levelFix === "strip") delete tc.thinkingLevel;
    }
    return body;
  };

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
      const msg = e instanceof Error ? e.message : String(e);
      const is400 = /\bAPI error 400\b/.test(msg) || /invalid_argument|INVALID_ARGUMENT/i.test(msg);
      if (!is400) {
        logError("chatStream", "Gemini 流式请求失败（非 400）", { reason: msg.slice(0, 300) });
        throw e;
      }

      const next = pickGeminiDegrade(msg, {
        hasTools: !!tools?.length,
        level: level0,
        applied,
        safetyToBlockNone,
        levelFix,
        paramsTrimmed,
        thinkingOff,
        toolsOff,
        thinkingWithToolsOff,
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
  yield { content: "", done: true };
}

/** top_k / 惩罚参数在部分模型上不被接受，降级时先删掉 */
function stripHeavyParams(params?: Record<string, unknown>): Record<string, unknown> | undefined {
  if (!params) return params;
  const drop = new Set(["top_k", "presence_penalty", "frequency_penalty"]);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(params)) if (!drop.has(k)) out[k] = v;
  return out;
}

function pickGeminiDegrade(
  msg: string,
  state: {
    hasTools: boolean;
    level: ThinkingLevel;
    applied: Set<string>;
    safetyToBlockNone: boolean;
    levelFix: "none" | "high" | "strip";
    paramsTrimmed: boolean;
    thinkingOff: boolean;
    toolsOff: boolean;
    thinkingWithToolsOff: boolean;
  },
): string | null {
  const lower = msg.toLowerCase();
  const candidates: string[] = [];

  if (state.hasTools && state.level !== "off" && !state.thinkingWithToolsOff) candidates.push("thinkingWithTools");
  if (/safety|threshold|harm_category/.test(lower) && !state.safetyToBlockNone) candidates.push("safety");
  if (/thinkinglevel|thinking_level/.test(lower)) {
    if (state.levelFix === "none") candidates.push("levelHigh");
    else if (state.levelFix === "high") candidates.push("levelStrip");
  }
  if (/topk|top_k|presencepenalty|frequencypenalty|penalty/i.test(lower) && !state.paramsTrimmed) {
    candidates.push("params");
  }
  if (!state.thinkingOff) candidates.push("thinking");
  if (state.hasTools && !state.toolsOff) candidates.push("tools");

  return candidates.find((c) => !state.applied.has(c)) ?? null;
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
