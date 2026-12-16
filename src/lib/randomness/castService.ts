// 主要角色后台生成：抽签结果 → 模型合成 → 角色卡（仅生成，落库见 castWiring）。
// 这里只依赖模型调用，不碰数据库，便于测试。

import type { ApiMessage } from "@/providers/openai";
import type { StoryCardContext } from "./cardPrompt.ts";
import type { Sketch } from "./skeleton.ts";
import { generateCastCards, type GenerateCastResult } from "./castGenerate.ts";
import type { SessionDraw } from "./draw.ts";

type StreamFn = (
  messages: ApiMessage[],
  model: string,
  baseUrl: string,
  apiKey: string,
  thinkingEnabled: boolean,
  tools?: undefined,
  signal?: AbortSignal,
  params?: Record<string, unknown>,
) => AsyncGenerator<{ content?: string }>;

export interface ProviderLike {
  model: string;
  baseUrl: string;
  apiKey: string;
}

export async function generateCastWithProvider(
  draw: SessionDraw,
  provider: ProviderLike,
  stream: StreamFn,
  signal?: AbortSignal,
  options?: { worldBookId?: string | null; context?: StoryCardContext; sketch?: Sketch },
): Promise<GenerateCastResult> {
  return generateCastCards({
    draw,
    worldBookId: options?.worldBookId,
    context: options?.context,
    sketch: options?.sketch,
    complete: async (system, user) => {
      let raw = "";
      for await (const chunk of stream(
        [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
        provider.model,
        provider.baseUrl,
        provider.apiKey,
        false,
        undefined,
        signal,
        { temperature: 0.9, max_tokens: Math.max(4000, draw.cast.length * 1000) },
      )) {
        raw += chunk.content ?? "";
      }
      return raw;
    },
  });
}
