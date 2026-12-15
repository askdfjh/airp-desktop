// 新故事开局的默认行为：主要角色在后台生成，不阻塞第一幕。
// 未配置服务商时静默跳过；失败只记日志，不影响开局。

import { chatStream } from "@/providers/openai";
import type { CharacterCard } from "@/types";
import type { CardDraft, StoryCardContext } from "./cardPrompt.ts";
import { drawSession, type SessionDraw } from "./draw.ts";
import { generateAndPersistCast } from "./castWiring.ts";
import { stagesForBase, genericStagesForBase } from "./baseStages.ts";
import { stageFitsChannel, type Audience } from "./audience.ts";
import { loadDrawHistory, recordDraw } from "./drawHistoryStore.ts";

/** 在底座允许的舞台里随机一个；有 preferredStages 时优先收敛到匹配舞台 */
function pickStage(
  worldBaseId: string,
  channel: Audience | undefined,
  genericOnly = false,
  preferredStages?: readonly string[],
): { stageId: string; channel?: Audience } {
  const base = genericOnly ? genericStagesForBase(worldBaseId) : stagesForBase(worldBaseId);
  let scoped = base;
  if (preferredStages && preferredStages.length > 0) {
    const inter = base.filter((id) => preferredStages.includes(id));
    scoped = inter.length > 0 ? inter : [...preferredStages];
  }
  const filtered = channel ? scoped.filter((id) => stageFitsChannel(id, channel)) : scoped;
  // 该范围下没有同频舞台（如女频抽到武侠/科幻副本方向）：保留目标范围，不退回无关舞台
  const pool = filtered.length > 0 ? filtered : scoped;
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

/** 解析本次开局使用的抽签结果（优先复用同底座或该底座允许池内的预览抽签，否则现场抽一套） */
export function resolveSessionDraw(params: {
  worldBaseId: string;
  audience?: Audience;
  genericOnly?: boolean;
  draw?: SessionDraw;
  preferredStages?: readonly string[];
}): SessionDraw {
  const allowed = params.genericOnly
    ? genericStagesForBase(params.worldBaseId)
    : stagesForBase(params.worldBaseId);
  const preferredOk =
    !params.preferredStages ||
    params.preferredStages.length === 0 ||
    (params.draw ? params.preferredStages.includes(params.draw.stage.id) : false);
  if (
    params.draw &&
    preferredOk &&
    (params.draw.stage.base === params.worldBaseId || allowed.includes(params.draw.stage.id))
  ) {
    return params.draw;
  }
  const history = loadDrawHistory();
  const picked = pickStage(params.worldBaseId, params.audience, params.genericOnly, params.preferredStages);
  return drawSession({ stageId: picked.stageId, channel: picked.channel, history });
}

export interface AutoCastConnection {
  baseUrl: string;
  apiKey: string;
  model: string;
}

export interface AutoCastResult {
  skipped?: "no-provider" | "no-cards";
  cardCount: number;
}

export async function autoGenerateCast(params: {
  /** 已解析的模型服务连接；由调用方（services 层）注入，避免 lib 反向依赖 stores */
  connection?: AutoCastConnection | null;
  sessionId: string;
  worldBaseId: string;
  worldBookId?: string | null;
  context?: StoryCardContext;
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
  onPersisted?: (payload: { cards: CharacterCard[]; drafts: CardDraft[]; draw: SessionDraw }) => void;
  signal?: AbortSignal;
}): Promise<AutoCastResult> {
  const connection = params.connection;
  if (!connection?.baseUrl || !connection.apiKey || !connection.model) {
    return { skipped: "no-provider", cardCount: 0 };
  }

  const draw = resolveSessionDraw({
    worldBaseId: params.worldBaseId,
    audience: params.audience,
    genericOnly: params.genericOnly,
    draw: params.draw,
  });
  // 抽取已生效（无论模型是否生成成功），记进冷却窗口，避免下局又抽到同一套
  recordDraw(draw);

  const result = await generateAndPersistCast({
    draw,
    provider: connection,
    sessionId: params.sessionId,
    worldBookId: params.worldBookId ?? null,
    context: params.context,
    stream: chatStream,
    signal: params.signal,
  });

  if (result.cards.length === 0) return { skipped: "no-cards", cardCount: 0 };
  params.onPersisted?.({ cards: result.cards, drafts: result.drafts, draw });
  return { cardCount: result.cards.length };
}
