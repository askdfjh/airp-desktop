import type { ApiMessage } from "@/providers/openai";
import type { PresetPromptBlock, PromptInjectionConfig, PromptRole } from "@/types";
import { defaultPromptInjection, normalizePromptInjection } from "./promptInjectionConfig.ts";

export interface InjectionBlock {
  id: string;
  content: string;
  role?: PromptRole;
  injection?: PromptInjectionConfig;
}

const ROLE_ORDER: Record<PromptRole, number> = { system: 0, user: 1, assistant: 2 };

function enabledBlocks(blocks: InjectionBlock[]): Array<{ block: InjectionBlock; injection: PromptInjectionConfig }> {
  return blocks
    .filter((block) => block.content.trim())
    .map((block) => ({
      block,
      injection: normalizePromptInjection(block.injection) ?? defaultPromptInjection(block.role ?? "system"),
    }));
}

export function buildRelativePromptMessages(blocks: InjectionBlock[], tail = ""): ApiMessage[] {
  const result: ApiMessage[] = [];
  const append = (role: PromptRole, content: string) => {
    const text = content.trim();
    if (!text) return;
    const previous = result[result.length - 1];
    if (previous?.role === role && typeof previous.content === "string") {
      previous.content = `${previous.content}\n\n${text}`;
    } else {
      result.push({ role, content: text });
    }
  };
  for (const { block, injection } of enabledBlocks(blocks)) {
    if (injection.position === "relative") append(injection.role, block.content);
  }
  if (tail.trim()) append("system", tail);
  return result;
}

export function applyAbsolutePromptInjections(messages: ApiMessage[], blocks: InjectionBlock[]): ApiMessage[] {
  const absolute = enabledBlocks(blocks).filter(({ injection }) => injection.position === "absolute");
  if (absolute.length === 0) return messages;
  const result = [...messages];
  const baseLength = result.length;
  const depths = [...new Set(absolute.map(({ injection }) => injection.depth))].sort((a, b) => a - b);
  for (const depth of depths) {
    const atDepth = absolute.filter(({ injection }) => injection.depth === depth);
    const orders = [...new Set(atDepth.map(({ injection }) => injection.order))].sort((a, b) => b - a);
    const injected: ApiMessage[] = [];
    for (const order of orders) {
      const atOrder = atDepth.filter(({ injection }) => injection.order === order);
      for (const role of ["system", "user", "assistant"] as PromptRole[]) {
        const content = atOrder
          .filter(({ injection }) => injection.role === role)
          .sort((a, b) => ROLE_ORDER[a.injection.role] - ROLE_ORDER[b.injection.role])
          .map(({ block }) => block.content.trim())
          .join("\n");
        if (content) injected.push({ role, content });
      }
    }
    let index = Math.max(0, Math.min(baseLength, baseLength - depth));
    while (index > 0 && index < result.length
      && result[index - 1]?.role === "assistant"
      && result[index - 1]?.tool_calls?.length
      && result[index]?.role === "tool") {
      index++;
    }
    result.splice(index, 0, ...injected);
  }
  return result;
}

export function presetInjectionBlocks(preset: PresetPromptBlock[] | undefined): InjectionBlock[] {
  return (preset ?? []).filter((block) => block.enabled);
}
