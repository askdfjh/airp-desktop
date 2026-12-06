// 新故事开局的默认行为：主要角色在后台生成，不阻塞第一幕。
// 未配置服务商时静默跳过；失败只记日志，不影响开局。

import { useProviderStore } from "@/stores/providerStore";
import { chatStream } from "@/providers/openai";
import { drawSession } from "./draw.ts";
import { generateAndPersistCast } from "./castWiring.ts";
import { stagesForBase } from "./baseStages.ts";

function pickStage(worldBaseId: string): string {
  const pool = stagesForBase(worldBaseId);
  const c = globalThis.crypto;
  if (c && typeof c.getRandomValues === "function") {
    const arr = new Uint32Array(1);
    c.getRandomValues(arr);
    return pool[arr[0] % pool.length];
  }
  return pool[Math.floor(Math.random() * pool.length)];
}

export interface AutoCastResult {
  skipped?: "no-provider" | "no-cards";
  cardCount: number;
}

export async function autoGenerateCast(params: {
  sessionId: string;
  worldBaseId: string;
  signal?: AbortSignal;
}): Promise<AutoCastResult> {
  const { providers, activeProviderId, activeModel } = useProviderStore.getState();
  const provider = providers.find((p) => p.id === activeProviderId);
  const model = activeModel || provider?.models?.[0] || "";
  if (!provider?.baseUrl || !provider?.apiKey || !model) {
    return { skipped: "no-provider", cardCount: 0 };
  }

  const draw = drawSession({ stageId: pickStage(params.worldBaseId) });
  const result = await generateAndPersistCast({
    draw,
    provider: { model, baseUrl: provider.baseUrl, apiKey: provider.apiKey },
    sessionId: params.sessionId,
    worldBookId: null,
    stream: chatStream,
    signal: params.signal,
  });

  if (result.cards.length === 0) return { skipped: "no-cards", cardCount: 0 };
  return { cardCount: result.cards.length };
}
