// 新故事开局的默认行为：主要角色在后台生成，不阻塞第一幕。
// 未配置服务商时静默跳过；失败只记日志，不影响开局。

import { useProviderStore } from "@/stores/providerStore";
import { chatStream } from "@/providers/openai";
import { drawSession, type SessionDraw } from "./draw.ts";
import { generateAndPersistCast } from "./castWiring.ts";
import { stagesForBase, genericStagesForBase } from "./baseStages.ts";
import { stageFitsChannel, type Audience } from "./audience.ts";
import { loadDrawHistory, recordDraw } from "./drawHistoryStore.ts";

/** 在底座允许的舞台里随机一个；频道会再筛一次（男频不抽宅斗，女频不抽修仙） */
function pickStage(
  worldBaseId: string,
  channel: Audience | undefined,
  genericOnly = false,
): { stageId: string; channel?: Audience } {
  const base = genericOnly ? genericStagesForBase(worldBaseId) : stagesForBase(worldBaseId);
  const filtered = channel ? base.filter((id) => stageFitsChannel(id, channel)) : base;
  // 该底座下没有同频舞台（如修仙底座只有修仙）：以舞台准，不受频道约束
  const pool = filtered.length > 0 ? filtered : base;
  const c = globalThis.crypto;
  const index =
    c && typeof c.getRandomValues === "function"
      ? (() => {
          const arr = new Uint32Array(1);
          c.getRandomValues(arr);
          return arr[0] % pool.length;
        })()
      : Math.floor(Math.random() * pool.length);
  return { stageId: pool[index], channel: filtered.length > 0 ? channel : undefined };
}

export interface AutoCastResult {
  skipped?: "no-provider" | "no-cards";
  cardCount: number;
}

export async function autoGenerateCast(params: {
  sessionId: string;
  worldBaseId: string;
  /** 用户在「全部 / 男频 / 女频」里选的频道：决定舞台、机制、基因与主角性别 */
  audience?: Audience;
  /**
   * 已抽好的一次结果（新故事页预览后点开始）。
   * 传入时不再重抽，保证用户看到的预览与真正生成的角色一致；
   * 若预览的舞台底座与本次世界不一致（题材回退），则以世界为准重抽。
   */
  draw?: SessionDraw;
  /** 完全自建的书没有 worldBaseId：底座退回题材，但舞台只从通用类里抽 */
  genericOnly?: boolean;
  signal?: AbortSignal;
}): Promise<AutoCastResult> {
  const { providers, activeProviderId, activeModel } = useProviderStore.getState();
  const provider = providers.find((p) => p.id === activeProviderId);
  const model = activeModel || provider?.models?.[0] || "";
  if (!provider?.baseUrl || !provider?.apiKey || !model) {
    return { skipped: "no-provider", cardCount: 0 };
  }

  const history = loadDrawHistory();
  const reusable = params.draw && params.draw.stage.base === params.worldBaseId ? params.draw : undefined;
  let draw = reusable;
  if (!draw) {
    const picked = pickStage(params.worldBaseId, params.audience, params.genericOnly);
    draw = drawSession({ stageId: picked.stageId, channel: picked.channel, history });
  }
  // 抽取已生效（无论模型是否生成成功），记进冷却窗口，避免下局又抽到同一套
  recordDraw(draw);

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
