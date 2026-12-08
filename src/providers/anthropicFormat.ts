import type { ChatStreamChunk, ThinkingLevel, ToolCall, ToolDefinition } from "@/types";
import { thinkingBudget } from "../lib/thinkingParams";
import type { ApiMessage } from "./openai";

type Block = Record<string, unknown>;

interface Converted {
  role: "user" | "assistant";
  blocks: Block[];
}

function isDataUrl(url: string): boolean {
  return /^data:/i.test(url);
}

function parseDataUrl(url: string): { mediaType: string; data: string } | null {
  const m = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(url);
  if (!m) return null;
  return { mediaType: m[1] || "image/png", data: m[3] ?? "" };
}

function textBlocks(content: ApiMessage["content"]): Block[] {
  if (typeof content === "string") {
    const t = content.trim();
    return t ? [{ type: "text", text: content }] : [];
  }
  if (!Array.isArray(content)) return [];
  const out: Block[] = [];
  for (const part of content) {
    if (part.type === "text") {
      if (part.text && part.text.trim()) out.push({ type: "text", text: part.text });
    } else if (part.type === "image_url" && part.image_url?.url) {
      const url = part.image_url.url;
      if (isDataUrl(url)) {
        const parsed = parseDataUrl(url);
        if (parsed) {
          out.push({ type: "image", source: { type: "base64", media_type: parsed.mediaType, data: parsed.data } });
        }
      } else {
        out.push({ type: "image", source: { type: "url", url } });
      }
    }
  }
  return out;
}

/** 思考用 adaptive 还是 budget：4.6 及以后 / 5 以后用 adaptive，其余支持思考的模型用 budget */
export function anthropicThinkingStyle(model: string): "adaptive" | "budget" {
  return /claude-(opus|sonnet|haiku)-(4[.-][6-9]|[5-9])/i.test(model) ? "adaptive" : "budget";
}

export function toAnthropicRequest(input: {
  model: string;
  messages: ApiMessage[];
  level: ThinkingLevel;
  tools?: ToolDefinition[];
  params?: Record<string, unknown>;
  promptCaching?: boolean;
  thinkingStyle?: "adaptive" | "budget";
}): Record<string, unknown> {
  const { model, messages, level, tools, params, promptCaching } = input;
  const thinkingStyle = input.thinkingStyle ?? anthropicThinkingStyle(model);

  // 1. 开头连续的 system 合并成顶层 system
  let i = 0;
  const systemParts: string[] = [];
  while (i < messages.length && messages[i].role === "system") {
    const t = messages[i].content;
    if (typeof t === "string" && t.trim()) systemParts.push(t);
    i++;
  }

  // 2. 其余消息转换（内部继续用 OpenAI 形状，只在发送前转成 Anthropic 块）
  const converted: Converted[] = [];
  for (; i < messages.length; i++) {
    const m = messages[i];
    if (m.role === "assistant") {
      const replay = m._replay;
      if (replay && replay.protocol === "anthropic" && Array.isArray(replay.data)) {
        converted.push({ role: "assistant", blocks: replay.data as Block[] });
        continue;
      }
      const blocks: Block[] = textBlocks(m.content);
      for (const tc of m.tool_calls ?? []) {
        let input2: unknown = {};
        try {
          input2 = tc.function?.arguments ? JSON.parse(tc.function.arguments) : {};
        } catch {
          input2 = {};
        }
        blocks.push({ type: "tool_use", id: tc.id, name: tc.function?.name ?? "", input: input2 });
      }
      if (blocks.length > 0) converted.push({ role: "assistant", blocks });
      continue;
    }

    if (m.role === "tool") {
      const block: Block = {
        type: "tool_result",
        tool_use_id: m.tool_call_id ?? "",
        content: [{ type: "text", text: typeof m.content === "string" ? m.content : "" }],
      };
      const last = converted[converted.length - 1];
      if (last && last.role === "user") last.blocks.push(block);
      else converted.push({ role: "user", blocks: [block] });
      continue;
    }

    // user / 中间的 system（如世界书绝对位置注入、历史工具结果）
    const blocks: Block[] = [];
    if (m.role === "system") {
      const text = typeof m.content === "string" ? m.content : "";
      blocks.push({ type: "text", text: `【系统提示】\n${text}` });
    } else {
      blocks.push(...textBlocks(m.content));
    }
    if (blocks.length === 0) continue;
    const last = converted[converted.length - 1];
    if (last && last.role === "user") last.blocks.push(...blocks);
    else converted.push({ role: "user", blocks });
  }

  // 合并相邻同角色（转换过程里已经就地合并，这里兜底）
  const merged: Converted[] = [];
  for (const c of converted) {
    const last = merged[merged.length - 1];
    if (last && last.role === c.role) last.blocks.push(...c.blocks);
    else merged.push({ role: c.role, blocks: [...c.blocks] });
  }
  if (merged.length === 0 || merged[0].role !== "user") {
    merged.unshift({ role: "user", blocks: [{ type: "text", text: "（开始）" }] });
  }

  const body: Record<string, unknown> = {
    model,
    messages: merged,
    stream: true,
  };

  // system：缓存开关时最后一块也加 cache_control
  if (systemParts.length > 0) {
    const sysBlocks: Block[] = [{ type: "text", text: systemParts.join("\n\n") }];
    if (promptCaching) sysBlocks[sysBlocks.length - 1].cache_control = { type: "ephemeral" };
    body.system = sysBlocks;
  } else if (promptCaching) {
    body.cache_control = { type: "ephemeral" };
  }

  // 参数白名单
  const p = params ?? {};
  const out: Record<string, unknown> = {};
  if (p.temperature !== undefined) out.temperature = p.temperature;
  if (p.top_p !== undefined) out.top_p = p.top_p;
  if (p.top_k !== undefined) out.top_k = p.top_k;
  const stop = p.stop;
  if (typeof stop === "string") out.stop_sequences = [stop];
  else if (Array.isArray(stop)) out.stop_sequences = stop;

  // 思考
  const budget = thinkingBudget(level) ?? (level === "auto" ? 4096 : undefined);
  if (level !== "off") {
    if (thinkingStyle === "adaptive") {
      body.thinking = { type: "adaptive", display: "summarized" };
      if (level !== "auto") body.output_config = { effort: level };
    } else {
      body.thinking = { type: "enabled", budget_tokens: budget ?? 4096 };
    }
    // 开思考时 Claude 不接受 temperature / top_k；top_p 只在很高时保留
    delete out.temperature;
    delete out.top_k;
    if (typeof out.top_p === "number" && out.top_p < 0.95) delete out.top_p;
  }

  let maxTokens = typeof p.max_tokens === "number" ? p.max_tokens : 8192;
  if (level !== "off" && thinkingStyle === "budget") {
    maxTokens = Math.max(maxTokens, (budget ?? 4096) + 2048);
  }
  out.max_tokens = maxTokens;

  Object.assign(body, out);

  if (promptCaching) body.cache_control = { type: "ephemeral" };

  if (tools && tools.length > 0) {
    body.tools = tools.map((t) => ({
      name: t.function?.name ?? "",
      description: t.function?.description ?? "",
      input_schema: t.function?.parameters ?? { type: "object", properties: {} },
    }));
    body.tool_choice = { type: "auto" };
  }

  return body;
}

/** R1：Claude 400 降级候选（纯逻辑，供适配器与单测共用） */
export interface AnthropicDegradeState {
  hasTools: boolean;
  level: ThinkingLevel;
  applied: Set<string>;
  /** 已经切换过一次思考样式（adaptive ↔ budget） */
  hasStyleOverride: boolean;
  dropTopK: boolean;
  thinkingOff: boolean;
  toolsOff: boolean;
  thinkingWithToolsOff: boolean;
  /** 该模型已被记录「工具 + 思考」不支持 */
  thinkingWithToolsUnsupported: boolean;
}

/**
 * 降级顺序：错误明确指向工具定义 → 先删 tools；
 * 否则先处理错误信息命中的具体字段（思考样式、top_k），再 thinkingWithTools，最后 thinking / tools。
 */
export function pickAnthropicDegrade(msg: string, state: AnthropicDegradeState): string | null {
  const toolRelated = /tool|function/i.test(msg);
  const candidates: string[] = [];

  if (toolRelated && state.hasTools && !state.toolsOff) candidates.push("tools");
  if (/adaptive|output_config|effort|budget_tokens|thinking.*(type|enabled)/i.test(msg) && !state.hasStyleOverride) {
    candidates.push("style");
  }
  if (/top_k/i.test(msg) && !state.dropTopK) candidates.push("topK");
  if (state.hasTools && state.level !== "off" && !state.thinkingWithToolsOff && !state.thinkingWithToolsUnsupported) {
    candidates.push("thinkingWithTools");
  }
  if (!state.thinkingOff) candidates.push("thinking");
  if (state.hasTools && !state.toolsOff) candidates.push("tools");

  return candidates.find((c) => !state.applied.has(c)) ?? null;
}

interface StreamBlock {
  type: string;
  text?: string;
  thinking?: string;
  signature?: string;
  data?: string;
  id?: string;
  name?: string;
  inputJson?: string;
  input?: unknown;
}

export function createAnthropicDecoder(): {
  push(data: string): ChatStreamChunk[];
  finish(): ChatStreamChunk[];
} {
  let inputTokens = 0;
  let outputTokens = 0;
  let hasUsage = false;
  let stopReason = "";
  let thinkingAll = "";
  const blocks: StreamBlock[] = [];
  const byIndex = new Map<number, StreamBlock>();

  return {
    push(raw: string): ChatStreamChunk[] {
      let data = raw.trim();
      if (data.startsWith("data:")) data = data.slice(5).trim();
      if (!data || /^\[done\]$/i.test(data)) return [];
      let evt: Record<string, unknown>;
      try {
        evt = JSON.parse(data);
      } catch {
        return [];
      }
      const type = evt.type as string | undefined;
      const out: ChatStreamChunk[] = [];
      if (type === "message_start") {
        const usage = (evt.message as { usage?: Record<string, number> })?.usage;
        if (usage) {
          inputTokens =
            Number(usage.input_tokens ?? 0) +
            Number(usage.cache_read_input_tokens ?? 0) +
            Number(usage.cache_creation_input_tokens ?? 0);
          hasUsage = true;
        }
      } else if (type === "content_block_start") {
        const idx = Number(evt.index ?? 0);
        const cb = (evt.content_block ?? {}) as Record<string, unknown>;
        const blk: StreamBlock = { type: String(cb.type ?? "") };
        if (blk.type === "text") blk.text = String(cb.text ?? "");
        else if (blk.type === "thinking") {
          blk.thinking = String(cb.thinking ?? "");
          blk.signature = String(cb.signature ?? "");
        } else if (blk.type === "redacted_thinking") blk.data = String(cb.data ?? "");
        else if (blk.type === "tool_use") {
          blk.id = String(cb.id ?? "");
          blk.name = String(cb.name ?? "");
          blk.inputJson = "";
        }
        byIndex.set(idx, blk);
        blocks.push(blk);
      } else if (type === "content_block_delta") {
        const idx = Number(evt.index ?? 0);
        const blk = byIndex.get(idx);
        const delta = (evt.delta ?? {}) as Record<string, unknown>;
        const dtype = String(delta.type ?? "");
        if (!blk) {
          // 忽略
        } else if (dtype === "text_delta") {
          const text = String(delta.text ?? "");
          blk.text = (blk.text ?? "") + text;
          if (text) out.push({ content: text, done: false });
        } else if (dtype === "thinking_delta") {
          const t = String(delta.thinking ?? "");
          blk.thinking = (blk.thinking ?? "") + t;
          thinkingAll += t;
          if (t) out.push({ content: "", thinking: t, done: false });
        } else if (dtype === "signature_delta") {
          blk.signature = (blk.signature ?? "") + String(delta.signature ?? "");
        } else if (dtype === "input_json_delta") {
          blk.inputJson = (blk.inputJson ?? "") + String(delta.partial_json ?? "");
        }
      } else if (type === "content_block_stop") {
        const idx = Number(evt.index ?? 0);
        const blk = byIndex.get(idx);
        if (blk && blk.type === "tool_use") {
          try {
            blk.input = blk.inputJson ? JSON.parse(blk.inputJson) : {};
          } catch {
            blk.input = {};
          }
        }
      } else if (type === "message_delta") {
        const delta = (evt.delta ?? {}) as Record<string, unknown>;
        if (delta.stop_reason) stopReason = String(delta.stop_reason);
        const usage = evt.usage as Record<string, number> | undefined;
        if (usage?.output_tokens != null) {
          outputTokens = Number(usage.output_tokens);
          hasUsage = true;
        }
      } else if (type === "error") {
        const err = (evt.error ?? {}) as Record<string, unknown>;
        throw new Error(`流式响应错误: ${String(err.type ?? "")}: ${String(err.message ?? "")}`);
      }
      return out;
    },

    finish(): ChatStreamChunk[] {
      const out: ChatStreamChunk[] = [];
      if (hasUsage) out.push({ content: "", done: false, usage: { input: inputTokens, output: outputTokens } });

      if (stopReason === "tool_use") {
        const toolCalls: ToolCall[] = [];
        const replay: Block[] = [];
        const textParts: string[] = [];
        for (const b of blocks) {
          if (b.type === "thinking") {
            replay.push({ type: "thinking", thinking: b.thinking ?? "", signature: b.signature ?? "" });
          } else if (b.type === "redacted_thinking") {
            replay.push({ type: "redacted_thinking", data: b.data ?? "" });
          } else if (b.type === "text") {
            if (b.text && b.text.trim()) {
              replay.push({ type: "text", text: b.text });
              textParts.push(b.text);
            }
          } else if (b.type === "tool_use") {
            const input = b.input ?? {};
            const args = JSON.stringify(input);
            toolCalls.push({
              id: b.id ?? "",
              type: "function",
              function: { name: b.name ?? "", arguments: args },
            });
            replay.push({ type: "tool_use", id: b.id ?? "", name: b.name ?? "", input });
          }
        }
        out.push({
          content: "",
          done: true,
          toolCalls,
          reasoning: thinkingAll,
          replay: { protocol: "anthropic", data: replay },
        });
        return out;
      }

      // end_turn / max_tokens / stop_sequence / pause_turn（airp 不开启服务端工具，按结束处理）
      out.push({ content: "", done: true });
      return out;
    },
  };
}
