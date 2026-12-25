// 新故事开局的默认行为：主要角色在后台生成，不阻塞第一幕。
// 未配置服务商时静默跳过；失败只记日志，不影响开局。

import { streamChat, type ApiMessage } from "@/providers";
import type { CharacterCard, ProviderConfig } from "@/types";
import type { CardDraft, StoryCardContext } from "./cardPrompt.ts";
import { drawSession, type CastPackId, type RomanceWeight, type SessionDraw } from "./draw.ts";
import { generateAndPersistCast } from "./castWiring.ts";
import { stagesForBase, genericStagesForBase } from "./baseStages.ts";
import { stageFitsChannel, type Audience, type ProtagonistGender } from "./audience.ts";
import { loadDrawHistory, recordDraw } from "./drawHistoryStore.ts";
import { renderSketch } from "./skeleton.ts";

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

/** 解析本次开局使用的抽签结果（优先复用同底座、已命中 preferredStages 或该底座允许池内的抽签，否则现场抽一套） */
export function resolveSessionDraw(params: {
  worldBaseId: string;
  audience?: Audience;
  /** 用户显式指定的主角性别，优先于频道默认性别 */
  customGender?: ProtagonistGender;
  genericOnly?: boolean;
  draw?: SessionDraw;
  preferredStages?: readonly string[];
  castPack?: CastPackId;
  romanceWeight?: RomanceWeight;
  avoidIds?: readonly string[];
  /** 禁用随机机制（用户定向选题材/规则书开局时，避免后台 NPC 卡擅自塞入主线未启用的机制） */
  disableMechanics?: boolean;
}): SessionDraw {
  const allowed = params.genericOnly
    ? genericStagesForBase(params.worldBaseId)
    : stagesForBase(params.worldBaseId);
  const hasPreferred = !!params.preferredStages && params.preferredStages.length > 0;
  const preferredOk =
    !hasPreferred || (params.draw ? params.preferredStages!.includes(params.draw.stage.id) : false);
  const expectedPack = params.romanceWeight === "main" ? "romance" : params.castPack;
  const packOk = !expectedPack || (params.draw ? params.draw.castPack === expectedPack : false);
  const romanceOk =
    !params.romanceWeight || (params.draw ? params.draw.romanceWeight === params.romanceWeight : false);
  const genderOk =
    !params.customGender || (params.draw ? params.draw.protagonistGender === params.customGender : false);
  // 跨底座题材（如规则怪谈/民俗/末世挂在 modern 底座下）时，preferredStages 本身即显式白名单，
  // 命中 preferredStages 即允许复用已抽结果，不再被原底座的默认舞台池误拒。
  const baseOrScopeOk =
    !!params.draw &&
    (hasPreferred
      ? preferredOk
      : params.draw.stage.base === params.worldBaseId || allowed.includes(params.draw.stage.id));
  if (params.draw && preferredOk && packOk && romanceOk && genderOk && baseOrScopeOk) {
    return params.draw;
  }
  const history = loadDrawHistory();
  const picked = pickStage(params.worldBaseId, params.audience, params.genericOnly, params.preferredStages);
  return drawSession({
    stageId: picked.stageId,
    castPack: params.castPack,
    romanceWeight: params.romanceWeight,
    avoidIds: params.avoidIds,
    channel: picked.channel,
    customGender: params.customGender,
    disableMechanics: params.disableMechanics,
    history,
  });
}

export interface AutoCastConnection {
  baseUrl: string;
  apiKey: string;
  model: string;
  type?: ProviderConfig["type"];
  protocol?: ProviderConfig["protocol"];
  thinkingParam?: ProviderConfig["thinkingParam"];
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
  /** 用户显式指定的主角性别，优先于频道默认性别 */
  customGender?: ProtagonistGender;
  /**
   * 已抽好的一次结果（新故事页预览后点开始）。
   * 传入时不再重抽，保证用户看到的预览与真正生成的角色一致；
   * 若预览的舞台底座与本次世界不一致（题材回退），则以世界为准重抽。
   */
  draw?: SessionDraw;
  /** 显式指定配角岗位套系；未传时由抽中的舞台默认套系决定 */
  castPack?: CastPackId;
  /** 可选：女频共用感情线比重 */
  romanceWeight?: RomanceWeight;
  /** 可选：女频避雷项 id */
  avoidIds?: readonly string[];
  /** 本局收敛后的舞台白名单（跨底座题材透传给 resolveSessionDraw，避免复用已抽签时被误拒重抽） */
  preferredStages?: readonly string[];
  /** 禁用随机机制（定向选题材/规则书开局时透传，避免万一回退重抽又带出随机机制） */
  disableMechanics?: boolean;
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
    customGender: params.customGender,
    genericOnly: params.genericOnly,
    draw: params.draw,
    preferredStages: params.preferredStages,
    castPack: params.castPack,
    romanceWeight: params.romanceWeight,
    avoidIds: params.avoidIds,
    disableMechanics: params.disableMechanics,
  });
  const history = loadDrawHistory();
  const sketch = renderSketch(draw, draw.seed, history.skeletonCounts);
  // 抽取与命中的暗线/状态骨架一并记进冷却窗口，避免下局重复同一套
  const skelTags = [
    ...(sketch.ids.secret ? [`skel:${sketch.ids.secret}`] : []),
    `skel:${sketch.ids.world}`,
  ];
  recordDraw(draw, skelTags);

  const streamAdapter = async function* (
    messages: ApiMessage[],
    model: string,
    baseUrl: string,
    apiKey: string,
    _thinkingEnabled: boolean,
    _tools?: undefined,
    signal?: AbortSignal,
    reqParams?: Record<string, unknown>,
  ): AsyncGenerator<{ content?: string }> {
    for await (const chunk of streamChat({
      provider: {
        type: connection.type,
        baseUrl,
        apiKey,
        protocol: connection.protocol,
        thinkingParam: connection.thinkingParam,
      },
      model,
      messages,
      thinking: false,
      signal,
      params: reqParams,
      options: { thinkingParam: connection.thinkingParam === "omit" ? "omit" : "send" },
    })) {
      yield { content: chunk.content };
    }
  };

  const result = await generateAndPersistCast({
    draw,
    provider: connection,
    sessionId: params.sessionId,
    worldBookId: params.worldBookId ?? null,
    context: params.context,
    sketch,
    stream: streamAdapter,
    signal: params.signal,
  });

  if (result.cards.length === 0) return { skipped: "no-cards", cardCount: 0 };
  params.onPersisted?.({ cards: result.cards, drafts: result.drafts, draw });
  return { cardCount: result.cards.length };
}
