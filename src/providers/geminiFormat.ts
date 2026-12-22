import type { ChatStreamChunk, ThinkingLevel, ToolCall, ToolDefinition } from "@/types";
import { adjustMaxTokensForThinking, thinkingBudget } from "../lib/thinkingParams";
import type { ApiMessage } from "./openai";

type Part = Record<string, unknown>;

const DROP_SCHEMA_KEYS = new Set([
  "$schema",
  "additionalProperties",
  "const",
  "exclusiveMinimum",
  "exclusiveMaximum",
  "format",
  "propertyNames",
  "enum",
]);

/** 递归清理工具 schema：删掉 Gemini 不接受的 JSON Schema 关键字 */
export function cleanGeminiSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map((x) => cleanGeminiSchema(x));
  if (!schema || typeof schema !== "object") return schema;
  const src = schema as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(src)) {
    if (DROP_SCHEMA_KEYS.has(k)) continue;
    out[k] = cleanGeminiSchema(v);
  }
  return out;
}

function parseDataUrl(url: string): { mimeType: string; data: string } | null {
  const m = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(url);
  if (!m) return null;
  return { mimeType: m[1] || "image/png", data: m[3] ?? "" };
}

function textPartsOf(content: ApiMessage["content"]): Part[] {
  if (typeof content === "string") {
    return content.trim() ? [{ text: content }] : [];
  }
  if (!Array.isArray(content)) return [];
  const parts: Part[] = [];
  for (const p of content) {
    if (p.type === "text") {
      if (p.text && p.text.trim()) parts.push({ text: p.text });
    } else if (p.type === "image_url" && p.image_url?.url) {
      const url = p.image_url.url;
      if (/^data:/i.test(url)) {
        const parsed = parseDataUrl(url);
        if (parsed) parts.push({ inlineData: { mimeType: parsed.mimeType, data: parsed.data } });
      } else {
        // Gemini inlineData 只吃 base64，链接退化成文本（上层会带图）
        parts.push({ text: `[图片链接] ${url}` });
      }
    }
  }
  return parts;
}

type GeminiThinkingConfig = Record<string, unknown> | undefined;

/** 按型号与时档位给出 thinkingConfig（规则见规划 PU-D1 第 7 条） */
export function geminiThinkingConfig(model: string, level: ThinkingLevel): GeminiThinkingConfig {
  const is3or4 = /gemini-(3|4)/i.test(model);
  const is25 = /gemini-2\.5/i.test(model);
  if (is3or4) {
    const cfg: Record<string, unknown> = { includeThoughts: true };
    if (level === "off") cfg.thinkingLevel = "minimal";
    else if (level === "low" || level === "medium" || level === "high") cfg.thinkingLevel = level;
    else if (level === "xhigh" || level === "max") cfg.thinkingLevel = "xhigh";
    // auto：只发 includeThoughts
    return cfg;
  }
  if (!is25) return undefined;

  const isFlashLite = /gemini-2\.5-flash-lite/.test(model);
  const isFlash = !isFlashLite && /gemini-2\.5-flash/.test(model);
  const isPro = /gemini-2\.5-pro/.test(model);

  if (level === "auto") return { includeThoughts: true };

  if (level === "off") {
    if (isPro) return undefined; // 2.5 Pro 无法关闭思考
    if (isFlash || isFlashLite) return { thinkingBudget: 0, includeThoughts: false };
    return undefined;
  }

  let budget = thinkingBudget(level) ?? 2048;
  if (isFlashLite) budget = Math.min(24576, Math.max(512, budget));
  else if (isFlash) budget = Math.min(24576, budget);
  else if (isPro) budget = Math.min(32768, Math.max(128, budget));
  return { includeThoughts: true, thinkingBudget: budget };
}

export function toGeminiRequest(input: {
  model: string;
  messages: ApiMessage[];
  level: ThinkingLevel;
  tools?: ToolDefinition[];
  params?: Record<string, unknown>;
  safetyThreshold?: "OFF" | "BLOCK_NONE";
}): Record<string, unknown> {
  const { model, messages, level, tools, params } = input;
  const safetyThreshold = input.safetyThreshold ?? "OFF";

  // 1. 开头连续 system → systemInstruction
  let i = 0;
  const sysParts: string[] = [];
  while (i < messages.length && messages[i].role === "system") {
    const c = messages[i].content;
    if (typeof c === "string" && c.trim()) sysParts.push(c);
    i++;
  }

  // tool_call_id → 工具名（functionResponse 要按名字回）
  const toolNameById = new Map<string, string>();
  for (const m of messages) {
    for (const tc of m.tool_calls ?? []) {
      if (tc.id && tc.function?.name) toolNameById.set(tc.id, tc.function.name);
    }
  }

  const contents: Array<{ role: "user" | "model"; parts: Part[] }> = [];
  const pushContent = (role: "user" | "model", parts: Part[]) => {
    if (parts.length === 0) return;
    const last = contents[contents.length - 1];
    if (last && last.role === role) last.parts.push(...parts);
    else contents.push({ role, parts: [...parts] });
  };

  for (; i < messages.length; i++) {
    const m = messages[i];

    if (m.role === "assistant") {
      const replay = m._replay;
      if (replay && replay.protocol === "gemini" && Array.isArray(replay.data)) {
        pushContent("model", replay.data as Part[]);
        continue;
      }
      const parts: Part[] = textPartsOf(m.content);
      for (const tc of m.tool_calls ?? []) {
        let args: unknown = {};
        try {
          args = tc.function?.arguments ? JSON.parse(tc.function.arguments) : {};
        } catch {
          args = {};
        }
        parts.push({ functionCall: { name: tc.function?.name ?? "", args } });
      }
      pushContent("model", parts);
      continue;
    }

    if (m.role === "tool") {
      const id = m.tool_call_id ?? "";
      const name = toolNameById.get(id) ?? "";
      const text = typeof m.content === "string" ? m.content : "";
      const fr: Record<string, unknown> = { name, response: { result: text } };
      // 只有 Gemini 原本返回的 id 才回传，自动生成的 gemini_call_N 不发
      if (id && !id.startsWith("gemini_call_")) fr.id = id;
      pushContent("user", [{ functionResponse: fr }]);
      continue;
    }

    if (m.role === "system") {
      const text = typeof m.content === "string" ? m.content : "";
      pushContent("user", [{ text: `【系统提示】\n${text}` }]);
      continue;
    }

    pushContent("user", textPartsOf(m.content));
  }

  if (contents.length === 0 || contents[0].role !== "user") {
    contents.unshift({ role: "user", parts: [{ text: "（开始）" }] });
  }

  const body: Record<string, unknown> = { contents };
  if (sysParts.length > 0) body.systemInstruction = { parts: [{ text: sysParts.join("\n\n") }] };

  // generationConfig
  const p = params ?? {};
  const gen: Record<string, unknown> = {};
  const map: Array<[string, string]> = [
    ["temperature", "temperature"],
    ["top_p", "topP"],
    ["top_k", "topK"],
    ["max_tokens", "maxOutputTokens"],
    ["presence_penalty", "presencePenalty"],
    ["frequency_penalty", "frequencyPenalty"],
    ["stop", "stopSequences"],
    ["seed", "seed"],
  ];
  for (const [from, to] of map) {
    if (p[from] === undefined) continue;
    if (to === "stopSequences" && typeof p[from] === "string") gen[to] = [p[from]];
    else gen[to] = p[from];
  }
  const thinking = geminiThinkingConfig(model, level);
  if (thinking) gen.thinkingConfig = thinking;
  if (gen.maxOutputTokens !== undefined) {
    const thinkingActive = !!thinking && thinking.thinkingBudget !== 0;
    const adjusted = adjustMaxTokensForThinking({
      maxTokens: gen.maxOutputTokens,
      level,
      model,
      thinkingActive,
    });
    if (adjusted !== undefined) gen.maxOutputTokens = adjusted;
  }
  if (Object.keys(gen).length > 0) body.generationConfig = gen;

  // safetySettings：五类全按 safetyThreshold
  body.safetySettings = [
    "HARM_CATEGORY_HARASSMENT",
    "HARM_CATEGORY_HATE_SPEECH",
    "HARM_CATEGORY_SEXUALLY_EXPLICIT",
    "HARM_CATEGORY_DANGEROUS_CONTENT",
    "HARM_CATEGORY_CIVIC_INTEGRITY",
  ].map((category) => ({ category, threshold: safetyThreshold }));

  if (tools && tools.length > 0) {
    body.tools = [
      {
        functionDeclarations: tools.map((t) => ({
          name: t.function?.name ?? "",
          description: t.function?.description ?? "",
          parameters: cleanGeminiSchema(t.function?.parameters ?? { type: "object", properties: {} }),
        })),
      },
    ];
    body.toolConfig = { functionCallingConfig: { mode: "AUTO" } };
  }

  return body;
}

/** R2：thinkingLevel 降级按原值降一档（minimal→low、xhigh→high，其余不动） */
export function downgradeGeminiThinkingLevel(level: string): { level: string; changed: boolean } {
  if (level === "minimal") return { level: "low", changed: true };
  if (level === "xhigh") return { level: "high", changed: true };
  return { level, changed: false };
}

/** R1：Gemini 400 降级候选（纯逻辑，供适配器与单测共用） */
export interface GeminiDegradeState {
  hasTools: boolean;
  level: ThinkingLevel;
  applied: Set<string>;
  safetyToBlockNone: boolean;
  levelFix: "none" | "high" | "strip";
  paramsTrimmed: boolean;
  thinkingOff: boolean;
  toolsOff: boolean;
  thinkingWithToolsOff: boolean;
  thinkingWithToolsUnsupported: boolean;
}

/**
 * 降级顺序：错误指向工具定义 → 先删 tools；否则先处理命中的具体字段
 * （safety / thinkingLevel / 参数），再 thinkingWithTools，最后 thinking / tools。
 */
export function pickGeminiDegrade(msg: string, state: GeminiDegradeState): string | null {
  const lower = msg.toLowerCase();
  const toolRelated = /tool|function/.test(lower);
  const candidates: string[] = [];

  if (toolRelated && state.hasTools && !state.toolsOff) candidates.push("tools");
  if (/safety|threshold|harm_category/.test(lower) && !state.safetyToBlockNone) candidates.push("safety");
  if (/thinkinglevel|thinking_level/.test(lower)) {
    if (state.levelFix === "none") candidates.push("levelHigh");
    else if (state.levelFix === "high") candidates.push("levelStrip");
  }
  if (/topk|top_k|presencepenalty|frequencypenalty|penalty/.test(lower) && !state.paramsTrimmed) {
    candidates.push("params");
  }
  if (state.hasTools && state.level !== "off" && !state.thinkingWithToolsOff && !state.thinkingWithToolsUnsupported) {
    candidates.push("thinkingWithTools");
  }
  if (!state.thinkingOff) candidates.push("thinking");
  if (state.hasTools && !state.toolsOff) candidates.push("tools");

  return candidates.find((c) => !state.applied.has(c)) ?? null;
}

/* ---------------- 流解析 ---------------- */

const BLOCK_FINISH_REASONS = new Set(["SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST", "SPII", "RECITATION"]);

export function createGeminiDecoder(): {
  push(data: string): ChatStreamChunk[];
  finish(): ChatStreamChunk[];
} {
  const replayParts: Part[] = [];
  const toolCalls: ToolCall[] = [];
  let callSeq = 0;
  let thinkingAll = "";
  let hasText = false;
  let finishReason = "";
  let usage: { input: number; output: number } | null = null;

  return {
    push(raw: string): ChatStreamChunk[] {
      let data = raw.trim();
      if (data.startsWith("data:")) data = data.slice(5).trim();
      if (!data || /^\[done\]$/i.test(data)) return [];
      const evt = JSON.parse(data) as Record<string, unknown>;

      const pf = evt.promptFeedback as { blockReason?: string } | undefined;
      if (pf?.blockReason) throw new Error(`Gemini 拦截了这次请求（${pf.blockReason}）`);

      const out: ChatStreamChunk[] = [];
      const cand = (evt.candidates as Array<Record<string, unknown>> | undefined)?.[0];
      if (cand) {
        const content = cand.content as { parts?: Part[] } | undefined;
        const parts = content?.parts ?? [];
        for (const part of parts) {
          replayParts.push(part);
          const text = part.text;
          if (typeof text === "string" && text) {
            if (part.thought === true) {
              thinkingAll += text;
              out.push({ content: "", thinking: text, done: false });
            } else {
              hasText = true;
              out.push({ content: text, done: false });
            }
          }
          const fc = part.functionCall as { name?: string; args?: unknown; id?: string } | undefined;
          if (fc) {
            callSeq += 1;
            toolCalls.push({
              id: fc.id ?? `gemini_call_${callSeq}`,
              type: "function",
              function: { name: fc.name ?? "", arguments: JSON.stringify(fc.args ?? {}) },
            });
          }
        }
        if (typeof cand.finishReason === "string" && cand.finishReason) finishReason = cand.finishReason;
      }

      const um = evt.usageMetadata as Record<string, number> | undefined;
      if (um) {
        const input = Number(um.promptTokenCount ?? 0);
        const output = Number(um.candidatesTokenCount ?? 0) + Number(um.thoughtsTokenCount ?? 0);
        if (um.promptTokenCount != null || um.candidatesTokenCount != null || um.thoughtsTokenCount != null) {
          usage = { input, output };
        }
      }
      return out;
    },

    finish(): ChatStreamChunk[] {
      if (finishReason === "MALFORMED_FUNCTION_CALL") throw new Error("Gemini 返回了格式错误的工具调用");
      if (BLOCK_FINISH_REASONS.has(finishReason) && !hasText && toolCalls.length === 0) {
        throw new Error(`Gemini 拦截了回复（${finishReason}）`);
      }
      const out: ChatStreamChunk[] = [];
      if (usage) out.push({ content: "", done: false, usage });
      if (toolCalls.length > 0) {
        out.push({
          content: "",
          done: true,
          toolCalls,
          reasoning: thinkingAll,
          replay: { protocol: "gemini", data: replayParts },
        });
        return out;
      }
      out.push({ content: "", done: true });
      return out;
    },
  };
}
