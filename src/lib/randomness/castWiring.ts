// 主要角色落库：写卡 → 绑定会话 → 初始化状态。

import type { CharacterCard } from "@/types";
import { insertCharacterCard, insertSessionCharacterCard, saveCharacterStates, loadSessionCharacterCards } from "@/lib/db";
import { emptyState, type CharacterState } from "./characterState.ts";
import { generateCastWithProvider, type ProviderLike } from "./castService.ts";
import type { GenerateCastResult } from "./castGenerate.ts";
import type { CardDraft, StoryCardContext } from "./cardPrompt.ts";
import type { Sketch } from "./skeleton.ts";
import type { SessionDraw } from "./draw.ts";
import type { ApiMessage } from "@/providers/openai";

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

export interface PersistCastResult {
  cardIds: string[];
  states: CharacterState[];
}

export async function persistCast(
  result: GenerateCastResult,
  sessionId: string,
  worldBookId?: string | null,
): Promise<PersistCastResult> {
  const cardIds: string[] = [];
  const states: CharacterState[] = [];

  for (const card of result.cards) {
    await insertCharacterCard(card);
    await insertSessionCharacterCard({ sessionId, characterCardId: card.id, worldBookId: worldBookId ?? null });
    cardIds.push(card.id);
    states.push(emptyState(card.id, card.name));
  }
  if (states.length > 0) await saveCharacterStates(sessionId, states);
  // 后台生成完成时通知正在打开的会话重新加载角色卡与状态（不依赖轮询）
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("narra:cast-updated", { detail: { sessionId } }));
  }
  return { cardIds, states };
}

/** 一步到位：生成 + 落库（主要角色默认走这里） */
export async function generateAndPersistCast(params: {
  draw: SessionDraw;
  provider: ProviderLike;
  sessionId: string;
  worldBookId?: string | null;
  context?: StoryCardContext;
  sketch?: Sketch;
  stream: StreamFn;
  signal?: AbortSignal;
}): Promise<{ cards: CharacterCard[]; drafts: CardDraft[]; errors: string[] }> {
  const result = await generateCastWithProvider(params.draw, params.provider, params.stream, params.signal, {
    worldBookId: params.worldBookId,
    context: params.context,
    sketch: params.sketch,
  });
  if (result.cards.length > 0) {
    // 幂等：该会话已有合成角色时不再写入，避免重试 / 事件重放把角色堆成两份
    const existing = await loadSessionCharacterCards(params.sessionId);
    if (existing.some((c) => c.origin === "synthesized")) {
      return { cards: result.cards, drafts: result.drafts, errors: result.errors };
    }
    await persistCast(result, params.sessionId, params.worldBookId);
  }
  return { cards: result.cards, drafts: result.drafts, errors: result.errors };
}
