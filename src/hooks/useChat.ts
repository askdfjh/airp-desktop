import { useState, useRef, useEffect, useCallback, useMemo } from "react";
import type { Message, AttachedFile, ToolDefinition, ToolCall, ProviderConfig, ChatStreamChunk } from "@/types";
import { streamChat } from "@/providers";
import { bookForSession, sessionProfile } from "@/lib/sessionProfile";
import type { ApiMessage } from "@/providers/openai";
import { analyzeScene, parseSceneAnalysis, buildAnalyzePrompt } from "@/lib/sceneAnalyzer";
import { estimateTokens } from "@/lib/characterExtract";
import { logError } from "@/lib/appLog";
import { enqueueSerialWrite } from "@/lib/writeQueue";
import { SessionRequestLifecycle } from "@/lib/sessionRequestLifecycle";
import { resolveGenerationPreset } from "@/lib/generationPreset";
import { createNativeReplyCleaner } from "@/lib/nativeReplyCleaner";
import { normalizeThinkingLevel } from "@/lib/thinkingParams";
import { bg } from "@/lib/bg";
import { useProviderStore } from "@/stores/providerStore";
import { useSessionStore, ensureSessionHydrated } from "@/stores/sessionStore";
import { loadMessages, insertMessage, updateMessageContent, updateMessageThinking, updateMessageSceneAnalysis, updateMessageTokenUsage, deleteMessage as deleteMessageDb, loadCharacterStates, loadStageState } from "@/lib/db";
import type { CharacterState } from "@/lib/randomness/characterState";
import type { StageState } from "@/lib/randomness/stageState";
import { refreshStatesForTurn, refreshStageForTurn } from "@/lib/randomness/stateWiring";
import { detectKeyDeed, bondPassDue } from "@/lib/keyDeed";
import { shouldRewrite } from "@/lib/randomness/repetition";
import { getBuiltinTools, executeBuiltinTool } from "@/tools/builtinTools";
import { useMcpStore } from "@/stores/mcpStore";
import { callTool as callMcpTool } from "@/lib/mcpClient";
import { useUIStore, surfaceAiBlocker } from "@/stores/uiStore";
import { useWorldStore } from "@/stores/worldStore";
import { modelSupportsImages } from "@/lib/vision";
import { pickWorldEvent } from "@/lib/worldPulse";
import { completeAgenda } from "@/lib/offstage";
import { useGenerationStore } from "@/stores/generationStore";
import { usePromptInjectionStore } from "@/stores/promptInjectionStore";
import { loadSessionCharacterCards } from "@/lib/db";
import type { LoadedExtractedCard } from "@/lib/characterExtract";

// 场景分析失败提示节流（模型服务不可用时避免每次回复都弹 toast）
let lastSceneFailNotifyAt = 0;
import { maybePromptCompress, isPostCompress, estimateHistoryTokens, COMPRESS_BUSY_TEXT } from "@/lib/contextCompress";
import { classifyChatError } from "@/lib/friendlyError";
import { generationParamsOf } from "@/lib/simpleSettingsMap";
import { buildApiMessageList, toolsOnForSession } from "@/lib/apiMessageBuilder";
import { modelCaps } from "@/lib/modelCaps";
import { normalizePacing, volumeBudget, volumeProgress } from "@/lib/pacing";
import { beginTurn, finishTurn } from "@/lib/director";
import { decideOnArc } from "@/lib/arcWatch";
import { requestVolumePlan } from "@/lib/volumePlan";
import { splitCastNames, splitCastPersons, isGenericName } from "@/lib/castWatch";
import { decayBonds } from "@/lib/bond";
import { stripOffstageLeak } from "@/lib/offstage";
import { collectPeople, emptyPeople, migrateCharacterStates, normalizePeople, pickComplianceCard, trackExtras, updateToward } from "@/lib/people";

const MAX_TOOL_ROUNDS = 3;

/** 人名兜底身份：角色卡描述的第一句（人物表里当 identity 用） */
function cardIdentity(card: LoadedExtractedCard): string {
  return (card.description || "").split(/[。！？!?\n]/)[0]?.trim().slice(0, 30) ?? "";
}

/**
 * 流式正文提交间隔（ms）。原来 20ms：一帧一次 setMessages，整页跟着重渲染；
 * 打字机本身负责看起来连续，所以把提交降到 ~18 帧一次，整轮渲染次数少一半以上。
 */
const STREAM_FLUSH_MS = 55;

/**
 * 联网搜索结果后附加在工具消息内的回答要求。
 * 部分 OpenAI 兼容代理（实测 Gemini 中转）会忽略对话中段的 system 提示，
 * 只追加 system 时模型会反复调用 web_search；把约束放进工具结果里才能生效。
 */
const SEARCH_ANSWER_RULE =
  "\n\n【回答要求】以上是最新搜索结果。请直接据此回答用户的问题，引用具体信息与来源，不要凭自身知识编造；若结果不足以回答，请说明缺少什么。不要再调用 web_search 工具。";

/** 关键写入（消息落库）失败：记日志并提示用户，避免静默丢消息。 */
async function persistMessageWrite(key: string, run: () => Promise<void>, tag: string): Promise<boolean> {
  try {
    await enqueueSerialWrite(key, run);
    return true;
  } catch (e) {
    logError(tag, e instanceof Error ? e.message : String(e), e);
    useUIStore.getState().notify("消息保存失败，请检查运行日志");
    return false;
  }
}

// 检查当前是否配置了可用的模型服务；未配置时返回提示文案，配置正常返回 null
export function getSendBlocker(): string | null {
  const ps = useProviderStore.getState();
  // 压缩续集锁定：原会话只读，禁止继续写（分支不受限）
  const ss = useSessionStore.getState();
  const cur = ss.activeId ? ss.sessions.find((x) => x.id === ss.activeId) : null;
  if (cur?.locked) {
    return `该会话已整理锁定（第 ${cur.chainIndex ?? 1} 卷），请从续集会话继续，或创建分支独立发展`;
  }
  const provider = ps.providers.find((p) => p.id === ps.activeProviderId);
  if (!provider) return "未配置模型服务，请先在设置中配置";
  if (ps.enabledProviders[provider.id] === false) return "当前模型服务已停用，请在设置中启用";
  if (!provider.baseUrl) return "模型服务缺少 API 地址，请在设置中补充";
  if (!provider.apiKey || !provider.apiKey.trim()) return "模型服务缺少 API Key，请在设置中填写";
  if (!ps.activeModel) return "未选择模型，请在设置中选择";
  return null;
}

function blockSend(reason: string) {
  // 规范 UI2-4：简洁模式下“未配置服务”不再弹 toast，改弹底部引导；其余维持 toast
  surfaceAiBlocker(reason);
}

async function collectTools(includeBuiltin: boolean): Promise<ToolDefinition[]> {
  const defs: ToolDefinition[] = [];
  if (includeBuiltin) {
    defs.push(...getBuiltinTools(["web_search"]));
  }
  try {
    const state = useMcpStore.getState();
    for (const sid of state.activeServerIds) {
      if (!state.hasToolsForServer(sid)) {
        await state.fetchTools(sid);
      }
    }
    defs.push(...state.getActiveToolDefs());
  } catch {}
  return defs;
}

function safeParseArgs(raw: string): { ok: true; value: Record<string, unknown> } | { ok: false; error: string } {
  try {
    return { ok: true, value: raw?.trim() ? JSON.parse(raw) : {} };
  } catch (e) {
    return { ok: false, error: `工具参数不是合法 JSON：${(e as Error).message}；原始参数：${String(raw).slice(0, 200)}` };
  }
}

/** 当前模型是否已被标记为不支持 tools（降级成功后写入配置） */
function modelToolsUnsupported(model: string): boolean {
  const ps = useProviderStore.getState();
  const provider = ps.providers.find((p) => p.id === ps.activeProviderId);
  return !!provider?.toolsUnsupportedModels?.includes(model);
}

/** 工具结果统一上限，避免大段正文/JSON 撑爆上下文 */
const TOOL_RESULT_LIMIT = 6000;

function truncateToolResult(result: string): string {
  if (result.length <= TOOL_RESULT_LIMIT) return result;
  return result.slice(0, TOOL_RESULT_LIMIT) + "\n…（已截断）";
}

async function executeToolRaw(tc: ToolCall): Promise<string> {
  const parsed = safeParseArgs(tc.function.arguments);
  // Built-in tools
  if (tc.function.name === "web_search") {
    if (!parsed.ok) return parsed.error;
    try {
      return await executeBuiltinTool(tc.function.name, parsed.value);
    } catch (e) {
      return "工具执行失败: " + (e instanceof Error ? e.message : String(e));
    }
  }
  // MCP tools（通过暴露名映射表定位真实服务器与工具名，不再按冒号拆分）
  const binding = useMcpStore.getState().resolveTool(tc.function.name);
  if (!binding) return "未知工具: " + tc.function.name;
  if (!parsed.ok) return parsed.error;
  try {
    const { servers } = useMcpStore.getState();
    const server = servers.find(s => s.id === binding.serverId);
    if (!server) return "工具服务器未找到";
    const result = await callMcpTool(server.url, binding.toolName, parsed.value);
    return typeof result === "string" ? result : JSON.stringify(result, null, 2);
  } catch (e) {
    return "工具调用失败: " + (e instanceof Error ? e.message : String(e));
  }
}

/** 统一出口：所有工具结果截断到 6000 字符（含内置搜索与 MCP）。 */
async function executeTool(tc: ToolCall): Promise<string> {
  return truncateToolResult(await executeToolRaw(tc));
}

export function useChat() {
  const [messages, setMessages] = useState<Message[]>([]);
  const [streaming, setStreaming] = useState(false);
  const [toolRunning, setToolRunning] = useState(false);
  const [loadingMessages, setLoadingMessages] = useState(false);
  // busy：整轮（正文 + 工具执行）进行中；streaming 仅表示正在读正文流（兼容旧 UI）
  const [busy, setBusy] = useState(false);
  // 格式分析（章节/场景/对话推荐独立请求）进行中
  const [analysingScene, setAnalysingScene] = useState(false);
  const busyRef = useRef(false);
  const busySessionRef = useRef<string | null>(null);
  const requestLifecycleRef = useRef(new SessionRequestLifecycle());
  const activeSessionIdRef = useRef<string | null>(null);
  const messagesRef = useRef<Message[]>([]);
  const everLoadedRef = useRef(false);
  // 世界事件（N3）：每轮由 lib/worldPulse 算一次，事件原文放进 ref，buildApiMessages 消费；重试复用同一条
  const pendingWorldEventRef = useRef<{ sessionId: string; line: string } | null>(null);
  // 本轮节拍卡（叙事节奏 N1）：发送时算好一次，buildApiMessages 消费；重试复用同一张
  const pendingBeatRef = useRef<{ sessionId: string; card?: string } | null>(null);
  // 限流自动重试记账：key = 本轮最后一条用户消息 id（同一轮只自动重试一次，再失败等用户手动点）
  const rateRetryRef = useRef<Set<string>>(new Set());

  const isCurrentSession = useCallback((sessionId: string) =>
    useSessionStore.getState().activeId === sessionId, []);
  const updateMessagesForSession = useCallback((sessionId: string, update: (prev: Message[]) => Message[]) => {
    if (!isCurrentSession(sessionId)) return;
    // 用函数式 setState：基准必须取 React 里已提交的最新 messages，
    // 不能用 messagesRef（它会被下面那个 ["messages"] 同步 effect 回填成旧快照）。
    // 否则流式 flush 会以旧快照为底再追加增量，把中间已 flush 的那段吞掉——
    // 表现为生成结束后正文缺一大截，刷新页面才恢复。
    setMessages((prev) => {
      const next = update(prev);
      messagesRef.current = next;
      return next;
    });
  }, [isCurrentSession]);
  const claimTurn = useCallback((sessionId: string) => {
    if (busyRef.current) return false;
    busyRef.current = true;
    busySessionRef.current = sessionId;
    setBusy(true);
    return true;
  }, []);
  const releaseClaim = useCallback((sessionId: string) => {
    if (busySessionRef.current !== sessionId) return;
    busySessionRef.current = null;
    busyRef.current = false;
    setBusy(false);
  }, []);
  const releaseTurn = useCallback((controller: AbortController, sessionId: string) => {
    if (!requestLifecycleRef.current.finish(controller)) return;
    releaseClaim(sessionId);
  }, [releaseClaim]);

  const { providers, activeProviderId, activeModel } = useProviderStore();
  const activeSession = useSessionStore((s) =>
    s.activeId ? s.sessions.find((ss) => ss.id === s.activeId) : null,
  );
  const activeProvider = providers.find((p) => p.id === activeProviderId);
  const activeWorldBook = useWorldStore((s) => s.activeBook);
  const worldBooks = useWorldStore((s) => s.books);
  const [sessionCards, setSessionCards] = useState<LoadedExtractedCard[]>([]);
  const [sessionStates, setSessionStates] = useState<CharacterState[]>([]);
  // 舞台局势（只有随机开局有）：每轮作为【局势】锚点注入正文
  const [sessionStage, setSessionStage] = useState<StageState | null>(null);
  const stageStateRef = useRef<StageState | null>(null);
  const antiRepeatRef = useRef(false);
  // 后台生成主要角色完成后，重新加载角色卡与状态（否则本轮会话看不到新卡）
  useEffect(() => {
    const onCastUpdated = (event: Event) => {
      const detail = (event as CustomEvent<{ sessionId?: string }>).detail;
      const sid = useSessionStore.getState().activeId;
      if (!sid) return;
      if (detail?.sessionId && detail.sessionId !== sid) return;
      loadSessionCharacterCards(sid)
        .then((rows) => setSessionCards(rows.map((r) => ({
          characterCardId: r.characterCardId,
          name: r.name,
          triggerWords: r.triggerWords ?? "[]",
          systemPrompt: r.systemPrompt,
          description: r.description,
        }))))
        .catch((e) => console.error("[db] reload session cards failed:", e));
      loadCharacterStates(sid)
        .then((rows) => setSessionStates(rows))
        .catch((e) => console.error("[db] reload character states failed:", e));
    };
    window.addEventListener("narra:cast-updated", onCastUpdated);
    return () => window.removeEventListener("narra:cast-updated", onCastUpdated);
  }, []);
  // 父卷消息缓存（续集触发式注入用：切换会话时预加载）
  const parentMessagesRef = useRef<Message[]>([]);
  const activeGenPreset = useGenerationStore((s) =>
    s.activePresetId === "none" ? undefined : s.presets.find((p) => p.id === s.activePresetId) || s.presets[0],
  );
  const allInjections = usePromptInjectionStore((s) => s.items);
  const activeInjections = useMemo(
    () =>
      allInjections
        .filter((i) => i.applied && (i.modelIds.length === 0 || i.modelIds.includes(activeModel ?? "")))
        .map((i) => i.text.trim())
        .filter(Boolean),
    [allInjections, activeModel],
  );
  useEffect(() => { messagesRef.current = messages; }, [messages]);

  useEffect(() => {
    const sid = activeSession?.id ?? null;
    const previousSid = activeSessionIdRef.current;
    activeSessionIdRef.current = sid;
    if (previousSid !== sid) {
      requestLifecycleRef.current.abort();
      if (previousSid) releaseClaim(previousSid);
      setStreaming(false);
      setToolRunning(false);
    }
    if (!sid) {
      messagesRef.current = [];
      setMessages([]);
      setLoadingMessages(false);
      everLoadedRef.current = false;
      return;
    }
    let cancelled = false;
    messagesRef.current = [];
    setMessages([]);
    // 每次切到（另一个）会话都重新等一次加载完成：
    // 否则上一会话留下的 everLoadedRef=true 会让开局消息抢跑，随后 loadMessages 的 setMessages
    // 把刚插入的消息/占位清掉——表现为“快速开始第二个故事时首条 AI 回复丢失”
    everLoadedRef.current = false;
    setLoadingMessages(true);
    loadMessages(sid)
      .then((msgs) => {
        if (!cancelled && isCurrentSession(sid)) {
          messagesRef.current = msgs;
          setMessages(msgs);
          setLoadingMessages(false);
          everLoadedRef.current = true;
        }
      })
      .catch((e) => {
        console.error("[db] loadMessages failed:", e);
        if (!cancelled && isCurrentSession(sid)) {
          messagesRef.current = [];
          setMessages([]);
          setLoadingMessages(false);
          everLoadedRef.current = true;
        }
      });
    // 加载当前会话绑定的提取角色卡（供关键词注入）
    loadSessionCharacterCards(sid)
      .then((rows) => {
        if (!cancelled && isCurrentSession(sid)) {
          setSessionCards(rows.map((r) => ({
            characterCardId: r.characterCardId,
            name: r.name,
            triggerWords: r.triggerWords ?? "[]",
            systemPrompt: r.systemPrompt,
            description: r.description,
          })));
        }
      })
      .catch((e) => console.error("[db] loadSessionCharacterCards failed:", e));
    // 角色状态锚点：只记录称呼/已知/未决
    loadCharacterStates(sid)
      .then((rows) => {
        if (cancelled || !isCurrentSession(sid)) return;
        setSessionStates(rows);
        // 旧 character_states → people（N2 第 1 节）：人物表还空着时迁一次，
        // stance 丢掉，档位从中立起，address / known / pending 保留成附加字段。
        const ssNow = useSessionStore.getState();
        const cur = ssNow.sessions.find((s) => s.id === sid);
        const peopleNow = normalizePeople(cur?.people);
        if (!cur || peopleNow.people.length > 0 || rows.length === 0) return;
        const migrated = migrateCharacterStates(peopleNow.people, rows.map((r) => ({
          name: r.name,
          address: r.address,
          known: r.known,
          pending: r.pending,
        })), 1);
        if (migrated.added.length === 0) return;
        ssNow.setSessionPeople(sid, { ...peopleNow, people: migrated.people });
        console.log(`[people] 迁移旧角色状态：${migrated.added.join("、")}`);
      })
      .catch((e) => console.error("[db] loadCharacterStates failed:", e));
    // 舞台局势锚点：随机开局的会话才有
    loadStageState(sid)
      .then((state) => {
        if (cancelled || !isCurrentSession(sid)) return;
        stageStateRef.current = state;
        setSessionStage(state);
      })
      .catch((e) => console.error("[db] loadStageState failed:", e));
    // 预加载父卷消息（续集触发式注入用）
    const pid = activeSession?.parentId ?? null;
    parentMessagesRef.current = [];
    if (pid) {
      bg(
        loadMessages(pid).then((msgs) => {
          if (!cancelled && isCurrentSession(sid)) parentMessagesRef.current = msgs;
        }),
        "useChat:loadParentMessages",
      );
    }
    return () => { cancelled = true; };
  }, [activeSession?.id, activeSession?.parentId, isCurrentSession, releaseClaim]);

  const buildApiMessages = useCallback(
    (sessionId: string, history: Message[], lastUserContent: string, images?: string[], toolHint?: boolean, forceCharacterCards?: boolean): ApiMessage[] => {
      // 组装逻辑在 lib/apiMessageBuilder（诊断导出复用同一份）；这里只负责把 ref 里的一次性状态交出去
      const current = useSessionStore.getState().sessions.find((s) => s.id === sessionId) ?? activeSession;
      const profile = sessionProfile(current, activeWorldBook?.id ?? null);
      // 底座按会话取：每个故事用自己的规则书，空白会话不注入
      const sessionBook = bookForSession(profile, worldBooks, activeWorldBook);
      const pendingEvent = pendingWorldEventRef.current;
      const worldEventLine = profile.baseId !== null && pendingEvent && pendingEvent.sessionId === current?.id ? pendingEvent.line : undefined;
      const pendingBeat = pendingBeatRef.current;
      const pacingHint = pendingBeat && pendingBeat.sessionId === current?.id ? pendingBeat.card : undefined;
      const antiRepeat = antiRepeatRef.current;
      return buildApiMessageList({
        sessionId,
        history,
        lastUserContent,
        images,
        toolHint,
        forceCharacterCards,
        fallbackSession: activeSession,
        activeWorldBook: sessionBook,
        activeGenPreset,
        activeInjections,
        sessionCards,
        sessionStates,
        people: current?.people,
        stageState: sessionStage,
        parentMessages: parentMessagesRef.current,
        worldEventLine,
        antiRepeat,
        pacingHint,
      });
    },
    [activeSession, activeWorldBook, worldBooks, activeGenPreset, activeInjections, sessionCards, sessionStates, sessionStage],
  );

  /**
   * 人物表（N2 第 1 节）：从这一轮的 cast 收人。
   * cast 里漏网的泛称由 castWatch 移进 extras（不进人物表、不参与让步统计）；
   * 泛称连续 3 轮出现才进升格候选，等补全请求里让模型给起称呼。
   */
  const collectScenePeople = useCallback(
    (
      sessionId: string,
      castNames: string[],
      extrasNames: string[],
      toward: Record<string, "yield" | "hold" | "none"> = {},
    ) => {
      if (!useUIStore.getState().peopleOn) return;
      const ss = useSessionStore.getState();
      const session = ss.sessions.find((s) => s.id === sessionId);
      if (!session) return;
      const rounds = normalizePacing(session.pacing, { volume: session.chainIndex ?? 1 }).rounds;
      const turn = Math.max(1, rounds[rounds.length - 1]?.turn ?? 1);
      const state = normalizePeople(session.people);
      const cards = sessionCards.map((c) => ({ name: c.name, identity: cardIdentity(c) }));
      const whitelist = [
        ...state.people.map((p) => p.name),
        ...state.people.flatMap((p) => p.aliases),
        ...cards.map((c) => c.name),
      ];
      const split = splitCastPersons(castNames, extrasNames, { whitelist });
      const tracked = trackExtras(state.extraWatch, split.extras, turn);
      const collected = collectPeople(state.people, split.names, turn, { cards, dropped: state.dropped });
      // N2 第 3 节：记下每个人这一段的姿态（让步检测用）
      const withToward = collected.people.map((p) =>
        updateToward(p, toward[p.name] ?? p.aliases.map((a) => toward[a]).find((t) => Boolean(t))),
      );
      const watchChanged = JSON.stringify(tracked.watch) !== JSON.stringify(state.extraWatch ?? {});
      if (collected.added.length === 0 && !watchChanged && JSON.stringify(withToward) === JSON.stringify(state.people)) return;
      ss.setSessionPeople(sessionId, { ...state, people: withToward, extraWatch: tracked.watch });
      if (collected.added.length > 0) {
        console.log(`[people] 第 ${turn} 轮收人：${collected.added.map((p) => p.name).join("、")}`);
      }
    },
    [sessionCards, cardIdentity],
  );

  /**
   * 叙事节奏（N1）：本轮开场先算阶段/目标/节拍卡。
   * 只读已经回来的场景分析（不等后台），发送不被阻塞；节奏状态写库在后台。
   */
  const runPacingTurn = useCallback(
    (sessionId: string) => {
      pendingBeatRef.current = null;
      const ui = useUIStore.getState();
      const session = useSessionStore.getState().sessions.find((s) => s.id === sessionId);
      if (!session || !ui.pacingOn) return;
      const profile = sessionProfile(session, activeWorldBook?.id ?? null);
      // 节奏靠场景分析的报告，排版关掉 / 执行模型关掉时没有紧张度可用
      if (!profile.format || ui.formatModel.mode === "off") return;
      if (!activeProvider || !activeModel) return;
      const budget = volumeBudget(modelCaps(activeProvider, activeModel).contextWindow);
      // 本卷进度只算正文：注入（规则书 / 档案 / 摘要）随卷数增长，算进来会让新卷一开局 p 就虚高
      const used = estimateHistoryTokens(messagesRef.current);
      const p = volumeProgress(used, budget);
      const state = normalizePacing(session.pacing, { volume: session.chainIndex ?? 1 });
      // 轮次以节奏状态自己记的为准：不受 messagesRef 是否已同步到最新一条的影响
      const turn = Math.max(1, (state.rounds[state.rounds.length - 1]?.turn ?? 0) + 1);
      // 上一条场景分析的出场人数：判断「同屏太多人」（第 1 轮不看开局那一堆人）
      let lastCastCount = 0;
      let lastCastNames: string[] = [];
      if (state.rounds.length > 0) {
        for (let i = messagesRef.current.length - 1; i >= 0; i--) {
          const sa = messagesRef.current[i]?.sceneAnalysis;
          if (!sa) continue;
          const parsed = parseSceneAnalysis(sa);
          // R11：人数按 cast[]（有名字的人）算；characters 里混着「窗口工作人员」这类路人描述，
          // 只在没有 cast 的旧数据上兜底。
          // N2 第 0 节：cast 里漏网的泛称也不算人（在里的是人物表/角色卡名单，白名单放行）。
          const peopleState = normalizePeople(session.people);
          const whitelist = [
            ...peopleState.people.map((p) => p.name),
            ...peopleState.people.flatMap((p) => p.aliases),
            ...sessionCards.map((c) => c.name),
          ];
          const castNames = (parsed?.cast ?? [])
            .map((c) => (c?.name ?? "").trim())
            .filter((n) => n && n !== "你" && n !== "我" && n !== "主角")
            .filter((n) => !isGenericName(n, whitelist));
          lastCastCount = castNames.length > 0 ? castNames.length : splitCastNames(parsed?.characters).length;
          lastCastNames = castNames;
          break;
        }
      }
      // N2 第 3 节：上一段一直在顺着主角的人，按概率点他一次「按自己的打算行事」
      let compliance: { name: string; card: string } | undefined;
      if (ui.peopleOn) {
        const peopleState = normalizePeople(session.people);
        if (peopleState.people.length > 0 && lastCastNames.length > 0) {
          const picked = pickComplianceCard(peopleState.people, lastCastNames, turn);
          if (JSON.stringify(picked.people) !== JSON.stringify(peopleState.people)) {
            useSessionStore.getState().setSessionPeople(sessionId, { ...peopleState, people: picked.people });
          }
          if (picked.card && picked.target) compliance = { name: picked.target, card: picked.card };
        }
      }
      const book = bookForSession(profile, worldBooks, activeWorldBook);
      const entries = (book?.entries ?? [])
        .filter((e) => !e.disable)
        .map((e) => ({ id: e.id, title: e.title }));
      const result = beginTurn(state, {
        p,
        turn,
        budget,
        antiRepeat: antiRepeatRef.current,
        worldEntries: entries,
        lastCastCount,
        compliance,
        plan: session.storyArc?.current,
      });
      // N4c/C1：第 1 卷没有卷纲时，熟悉阶段结束这一轮补跑一次（用开局简报 + 已写正文）
      if (!session.storyArc?.current && state.phase === "familiar" && result.phase === "rise" && (session.chainIndex ?? 1) === 1) {
        const recent = messagesRef.current.slice(-6).map((m) => m.content).join("\n");
        void requestVolumePlan(sessionId, { mode: "first", recent }).catch((e) =>
          console.warn("[volumePlan] 第 1 卷补写失败：", e),
        );
      }
      // 世界事件（N3）：和节拍卡同一轮算，来源按「浮出议程 → 局势 / 规则书轮流」
      const peopleForPulse = normalizePeople(session.people);
      const agendaForPulse = peopleForPulse.people
        .filter((person) => person.agenda)
        .map((person) => ({
          name: person.name,
          goal: person.agenda?.goal,
          move: person.agenda?.lastMove,
          surfaced: person.agenda?.surfaced,
        }));
      const recentText = [...messagesRef.current.slice(-2).map((m) => m.content)].join("\n");
      // N4c/C3：连续 6 轮偏离主线后，暂停对手议程推进，只按平淡 / 激烈规则调节奏
      const planPaused = !!session.storyArc?.current && result.state.offArcRounds >= 6;
      const pulse = pickWorldEvent({
        state: result.state,
        turn,
        phase: result.phase,
        flatRounds: result.state.flatRounds,
        hot: result.hot,
        // R33：只看开关——空白底座没有规则书，但局势 / 议程 / 风声照样能出事件
        enabled: ui.randomWorldEventOn,
        avoidNames: compliance ? [compliance.name] : [],
        castNames: lastCastNames,
        location: result.state.recentLocations[result.state.recentLocations.length - 1] ?? "",
        recentText,
        agenda: planPaused ? [] : agendaForPulse,
        stage: stageStateRef.current,
        // 空白底座不传规则书（builder 也不再把 baseId 当注入条件）
        book: profile.baseId !== null ? book : null,
        rng: Math.random,
      });
      useSessionStore.getState().setSessionPacing(sessionId, pulse.state);
      pendingBeatRef.current = { sessionId, card: result.card };
      pendingWorldEventRef.current = pulse.line ? { sessionId, line: pulse.line } : null;
      // R32：浮出的议程被世界事件用掉 = 这件办完（清进度、记 doneGoal、进入 12 轮冷却）
      if (pulse.surfacedName) {
        const latest = normalizePeople(useSessionStore.getState().sessions.find((s) => s.id === sessionId)?.people);
        const cleared = latest.people.map((person) =>
          person.name === pulse.surfacedName && person.agenda ? completeAgenda(person, turn) : person,
        );
        useSessionStore.getState().setSessionPeople(sessionId, { ...latest, people: cleared });
      }
      console.log(
        `[pacing] 第 ${turn} 轮 · ${result.phase} · 目标 ${result.target} / 实际 ${result.actual} · ` +
          `${result.card ? `节拍卡「${result.card}」` : "无节拍卡"}（${result.reason}）`,
      );
      if (pulse.line) {
        console.log(
          `[pulse] 第 ${turn} 轮 · 概率 ${pulse.probability} · ` +
            `${pulse.fermenting ? "仍在发酵" : `来源 ${pulse.source ?? "?"}`} · ${pulse.line}`,
        );
      } else {
        console.log(
          `[pulse] 第 ${turn} 轮 · 概率 ${pulse.probability} · 不出事件（${pulse.blocked ?? "?"}${
            typeof pulse.roll === "number" ? ` · 掷出 ${pulse.roll.toFixed(2)}` : ""
          }）`,
        );
      }
    },
    [activeProvider, activeModel, activeWorldBook, worldBooks, sessionCards],
  );

  // 格式分析（独立请求）：按设置解析执行模型 → analyzeScene → 更新消息内存 + 入库。
  // 关闭/未配置/失败时静默（前端隐藏场景与推荐，章节名回落第一章）
  const runSceneAnalysis = useCallback(async (sessionId: string, msgId: string, body: string) => {
    if (!isCurrentSession(sessionId)) return;
    const fm = useUIStore.getState().formatModel;
    if (fm?.mode === "off") return;
    const ps = useProviderStore.getState();
    let provider = ps.providers.find((p) => p.id === ps.activeProviderId);
    let model = ps.activeModel;
    // 指定了快速模型才视为「专用分析模型」：才生成幕后进展、才允许失败重试
    // auto：服务商配置了 fastModel（且在可用模型列表里）就用它；否则跟随正文模型
    let dedicated = false;
    if (fm?.mode === "custom") {
      const cp = ps.providers.find((p) => p.id === fm?.providerId);
      if (!cp || !fm?.model) return;
      provider = cp;
      model = fm.model;
      dedicated = true;
    } else if (fm?.mode === "auto") {
      const fast = provider?.fastModel;
      if (fast && provider && (provider.models.includes(fast) || fast === ps.activeModel)) {
        model = fast;
        dedicated = true;
      }
    }
    if (!provider || !model) return;

    // 当前章节名：最近一条带 sceneAnalysis 的消息
    let prevChapter: string | undefined;
    for (let i = messagesRef.current.length - 1; i >= 0; i--) {
      const sa = messagesRef.current[i]?.sceneAnalysis;
      if (sa) {
        const parsed = parseSceneAnalysis(sa);
        if (parsed?.chapterTitle) {
          prevChapter = parsed.chapterTitle;
          break;
        }
      }
    }

    setAnalysingScene(true);
    try {
      // 未配置专用快速模型时只生成推荐/章节等基础信息，不生成 hiddenProgress（省一半输出）
      const includeHidden = useUIStore.getState().hiddenProgressOn && dedicated;
      // 规范 UI3-6：会话标题还是默认值时，顺带让 AI 起一个故事书名
      const store = useSessionStore.getState();
      const sid = sessionId;
      if (!isCurrentSession(sid)) return;
      const sessionTitle = store.sessions.find((s) => s.id === sid)?.title ?? "";
      const isDefaultTitle = !sessionTitle || sessionTitle === "新冒险" || /^.+的冒险$/.test(sessionTitle);
      const currentPlan = store.sessions.find((s) => s.id === sid)?.storyArc?.current;
      const arcBrief = currentPlan
        ? { goal: currentPlan.goal, antagonist: currentPlan.antagonist.name, place: currentPlan.newPlace }
        : undefined;
      const analysisParams = {
        baseUrl: provider.baseUrl,
        apiKey: provider.apiKey,
        body,
        currentChapterTitle: prevChapter,
        includeHiddenProgress: includeHidden,
        withTitle: isDefaultTitle,
        withArc: !!arcBrief,
        arc: arcBrief,
      };
      // auto 模式下快速模型是连接时自动选的；用户换掉正文模型后它可能已失效。
      // 快速模型失败时回落到当前正文模型，避免「换了模型，场景就不出」。
      const hasScene = (r: typeof result) =>
        !!r && (r.suggestions.length > 0 || Boolean(r.chapterTitle || r.location || r.characters));
      let { analysis: result, error: analyzeError } = await analyzeScene({
        ...analysisParams,
        model,
        retry: dedicated,
      });
      if (!hasScene(result) && fm?.mode === "auto" && model !== ps.activeModel) {
        const fallback = await analyzeScene({ ...analysisParams, model: ps.activeModel, retry: false });
        if (hasScene(fallback.analysis)) {
          console.warn(`[sceneAnalyze] 快速模型 ${model} 失败，已回落正文模型 ${ps.activeModel}`);
          result = fallback.analysis;
          analyzeError = undefined;
        } else if (fallback.error) {
          analyzeError = fallback.error;
        }
      }
      // 注意：正文请求结束后 runTurn 会立刻 releaseTurn 清空 busySessionRef，
      // 而场景分析是独立异步请求，此时通常还没返回；若在这里校验 busy，结果会被全部丢弃。
      // 只需要确认会话没被切走，结果按 msgId 回填即可。
      if (!isCurrentSession(sessionId)) return;
      if (result?.storyTitle && sid) {
        // 只在标题仍是默认值时写入（用户手动改过名就不覆盖）
        const current = useSessionStore.getState().sessions.find((s) => s.id === sid)?.title ?? "";
        const stillDefault = !current || current === "新冒险" || /^.+的冒险$/.test(current);
        if (stillDefault) {
          try {
            useSessionStore.getState().rename(sid, result.storyTitle);
          } catch (e) {
            console.warn("[useChat] 自动命名失败:", e);
          }
        }
        delete result.storyTitle;
      }
      if (result && (result.suggestions.length > 0 || result.chapterTitle || result.location || result.characters)) {
        const json = JSON.stringify(result);
        // 分析请求消耗并入该消息 tokenUsage（↑ 分析 prompt，↓ 分析输出）
        const prevUsage = messagesRef.current.find((m) => m.id === msgId)?.tokenUsage;
        const usage = {
          input: (prevUsage?.input ?? 0) + estimateTokens(buildAnalyzePrompt(body, prevChapter, includeHidden, isDefaultTitle, !!analysisParams.withArc, analysisParams.arc)),
          output: (prevUsage?.output ?? 0) + estimateTokens(json),
        };
        updateMessagesForSession(sessionId, (prev) => prev.map((m) => m.id === msgId ? { ...m, sceneAnalysis: json, tokenUsage: usage } : m));
        await persistMessageWrite(`message:${msgId}`, () => updateMessageSceneAnalysis(msgId, json), "useChat:saveSceneAnalysis");
        await persistMessageWrite(`message:${msgId}`, () => updateMessageTokenUsage(msgId, JSON.stringify(usage)), "useChat:saveTokenUsage");
        // 人物表（N2 第 1 节）：先按 cast/extras 口径过滤，再收人（路人只进 extras）
        const peopleBefore = normalizePeople(
          useSessionStore.getState().sessions.find((s) => s.id === sessionId)?.people,
        );
        const whitelist = [
          ...peopleBefore.people.map((p) => p.name),
          ...peopleBefore.people.flatMap((p) => p.aliases),
          ...sessionCards.map((c) => c.name),
        ];
        const split = splitCastPersons(
          (result.cast ?? []).map((c) => (c?.name ?? "").trim()),
          result.extras ?? [],
          { whitelist },
        );
        // 这一段的姿态（yield / hold / none）跟着名字一起记进人物（N2 第 3 节）
        const toward: Record<string, "yield" | "hold" | "none"> = {};
        for (const c of result.cast ?? []) {
          const name = (c?.name ?? "").trim();
          if (name && split.names.includes(name)) toward[name] = c.toward ?? "none";
        }
        collectScenePeople(sessionId, split.names, split.extras, toward);
        // 叙事节奏：把这一段的报告写进状态（紧张度 / 地点 / 出场人物 / 主线是否解决）
        // 只认「刚发出去那一轮」的报告：开局、重生分析、重复分析都不再改动节奏
        if (useUIStore.getState().pacingOn) {
          const ss = useSessionStore.getState();
          const cur = ss.sessions.find((s) => s.id === sessionId);
          if (cur) {
            const pacing = normalizePacing(cur.pacing, { volume: cur.chainIndex ?? 1 });
            const last = pacing.rounds[pacing.rounds.length - 1];
            if (last && last.tension === undefined) {
              // R50：模型初判 + 地点 / 玩家输入 / 对手本人三项本地证据，程序给最终 onArc
              const arc = cur.storyArc?.current ?? null;
              const playerInput =
                [...messagesRef.current].reverse().find((m) => m.role === "user")?.content ?? "";
              const decided = arc
                ? decideOnArc({
                    modelOnArc: result.onArc,
                    location: result.location,
                    playerInput,
                    castNames: split.names,
                    arc,
                  })
                : null;
              const finalOnArc = decided && decided.model !== undefined ? decided.onArc : undefined;
              const updated = finishTurn(pacing, {
                tension: result.tension,
                arcResolved: result.arcResolved,
                location: result.location,
                // 让步统计只算有名字的人（extras 里的路人不算）
                castNames: split.names,
                onArc: finalOnArc,
                onArcModel: decided?.model,
                arcHits: decided?.hits,
              });
              let final = updated;
              // N4c/C3：连续 12 轮偏离主线 → 以玩家现在做的事重排卷纲；每卷最多 2 次
              if (
                arc &&
                finalOnArc === false &&
                updated.offArcRounds >= 12 &&
                updated.offArcRounds % 12 === 0 &&
                updated.replans < 2
              ) {
                final = { ...updated, replans: updated.replans + 1 };
                const recent = messagesRef.current.slice(-10).map((m) => m.content).join("\n");
                void requestVolumePlan(sessionId, { mode: "replan", recent }).catch((e) =>
                  console.warn("[volumePlan] 重排失败，沿用旧卷纲：", e),
                );
              }
              ss.setSessionPacing(sessionId, final);
            }
          }
        }
      } else if (!result) {
        const now = Date.now();
        logError("useChat.runSceneAnalysis", "场景分析未产出结果", {
          model,
          provider: provider.baseUrl,
          reason: analyzeError ?? "模型未返回有效内容",
        });
        if (now - lastSceneFailNotifyAt > 60_000) {
          lastSceneFailNotifyAt = now;
          useUIStore.getState().notify(
            analyzeError
              ? `场景生成失败：${analyzeError}`
              : "场景生成失败：模型服务未返回结果，已跳过场景信息",
          );
        }
      }
    } finally {
      if (isCurrentSession(sessionId)) setAnalysingScene(false);
    }
  }, [isCurrentSession, updateMessagesForSession, collectScenePeople, sessionCards]);

  const startStream = useCallback(
    (sessionId: string, apiMessages: ApiMessage[], tools: ToolDefinition[] | undefined, signal: AbortSignal): Promise<{
      toolCalls?: ToolCall[];
      content: string;
      thinking: string;
      replay?: ChatStreamChunk["replay"];
      messageId: string;
    }> => {
      return new Promise((resolve, reject) => {
        if (!activeProvider || !activeModel) return reject("No active provider");
        if (!isCurrentSession(sessionId)) return reject(new Error("会话已切换"));
        setStreaming(true);

        // 400 降级成功后写回服务商能力，避免下次重复试错
        const handleDegraded = (degraded: {
          toolsOmitted: boolean;
          thinkingOmitted: boolean;
          thinkingWithToolsOmitted?: boolean;
        }) => {
          const ps = useProviderStore.getState();
          const provider = ps.providers.find((p) => p.id === activeProvider.id);
          if (!provider) return;
          const patch: Partial<ProviderConfig> = {};
          if (degraded.thinkingWithToolsOmitted) {
            const list = provider.thinkingWithToolsUnsupportedModels ?? [];
            if (!list.includes(activeModel)) {
              patch.thinkingWithToolsUnsupportedModels = [...list, activeModel];
            }
          }
          if (degraded.thinkingOmitted && provider.thinkingParam !== "omit") {
            patch.thinkingParam = "omit";
          }
          if (degraded.toolsOmitted) {
            const list = provider.toolsUnsupportedModels ?? [];
            if (!list.includes(activeModel)) {
              patch.toolsUnsupportedModels = [...list, activeModel];
              useUIStore.getState().notify(`模型 ${activeModel} 不支持联网工具，已自动跳过工具调用`);
            }
          }
          if (Object.keys(patch).length > 0) ps.updateProvider(provider.id, patch);
        };

        // R7：降级写回 store 后，同一轮里的「空回复补发」仍拿着本轮开始时的快照，
        // 会再带一次思考参数、多走一次 400。每次发请求前按 id 取最新配置，取不到才回退快照。
        const resolveLiveProvider = (): ProviderConfig => {
          const ps = useProviderStore.getState();
          return ps.providers.find((p) => p.id === activeProvider.id) ?? activeProvider;
        };

        const placeholderMsg: Message = {
          id: crypto.randomUUID(),
          sessionId,
          role: "assistant",
          content: "",
          createdAt: Date.now(),
        };

        updateMessagesForSession(sessionId, (prev) => [...prev, placeholderMsg]);

        let finalContent = "";
        let rawContent = "";
        let finalThinking = "";
        let replyCleaner: ReturnType<typeof createNativeReplyCleaner> | null = null;
        let resolvedToolCalls: ToolCall[] | undefined;
        let resolvedReplay: ChatStreamChunk["replay"] | undefined;
        let resolvedToolReasoning = "";
        const sessionForGen = useSessionStore.getState().sessions.find((s) => s.id === sessionId);
        // 思考档位：旧数据按 thinkingEnabled 换算（true → auto，false → off）
        const thinkingLevel = normalizeThinkingLevel(
          sessionForGen?.thinkingLevel ?? sessionForGen?.thinkingEnabled ?? true,
        );
        const profile = sessionProfile(sessionForGen, activeWorldBook?.id ?? null);
        let pendingContent = "";
        let pendingThinking = "";
        let flushRafId: number | null = null;
        let lastFlush = 0;

        const flush = (done: boolean) => {
          if (flushRafId) { cancelAnimationFrame(flushRafId); flushRafId = null; }
          if (!pendingContent && !pendingThinking && !done) return;
          const c = pendingContent;
          pendingContent = "";
          pendingThinking = "";
          const currentThinking = finalThinking;
          updateMessagesForSession(sessionId, (prev2) => {
            // 按 id 定位占位消息，而不是认定它一定是最后一条：
            // 工具占位/推荐消息一旦插在后面，认"最后一条"就会把这段增量丢掉
            const idx = prev2.findIndex((m) => m.id === placeholderMsg.id);
            if (idx < 0) return prev2;
            const updated = [...prev2];
            const target = updated[idx];
            updated[idx] = {
              ...target,
              content: target.content + c,
              thinking: currentThinking || undefined,
            };
            return updated;
          });
        };

        (async () => {
          try {
            // 先落库占位消息：长时间生成中崩溃/强退，重载后也不会出现"用户消息有、回复丢失"
            const inserted = await persistMessageWrite(`message:${placeholderMsg.id}`, () => insertMessage(placeholderMsg), "useChat:insertPlaceholder");
            if (!inserted) throw new Error("占位消息保存失败");
            let lastSaved = 0;
            // 服务端真实用量（部分服务商最后一个 chunk 给出），优先于本地估算
            let apiUsage: { input: number; output: number } | undefined;
            const genParams: Record<string, unknown> = {};
            const uiState = useUIStore.getState();
            const genState = useGenerationStore.getState();
            // 文风/视角：故事已绑定预设时优先用故事预设；未绑定则按题材自动匹配。
            // 经典与简洁界面必须同源，否则正文提示词按故事、温度按全局会互相打架。
            const p = resolveGenerationPreset({
              session: sessionForGen,
              presets: genState.presets,
              activePreset: activeGenPreset,
            });
            replyCleaner = p?.replyMode === "native" ? createNativeReplyCleaner() : null;
            Object.assign(
              genParams,
              generationParamsOf({
                uiMode: uiState.uiMode,
                creativity: uiState.creativity,
                replyLength: uiState.replyLength,
                preset: p,
                styleBlank: profile.styleBlank,
              }),
            );
            const liveProvider = resolveLiveProvider();
            for await (const chunk of streamChat({
              provider: liveProvider,
              model: activeModel,
              messages: apiMessages,
              thinking: thinkingLevel,
              tools,
              signal,
              params: genParams,
              options: { thinkingParam: liveProvider.thinkingParam, onDegraded: handleDegraded },
            })) {
              if (signal.aborted) break;
              if (chunk.toolCalls && chunk.toolCalls.length > 0) {
                resolvedToolCalls = chunk.toolCalls;
                // 工具轮：本轮的思考要回传（DeepSeek 等要求 reasoning_content），原生协议用 replay
                resolvedToolReasoning = chunk.reasoning ?? finalThinking;
                resolvedReplay = chunk.replay;
                break;
              }
              if (chunk.done) break;
              if (chunk.usage) apiUsage = chunk.usage;
              rawContent += chunk.content;
              const cleanContent = replyCleaner ? replyCleaner.push(chunk.content) : chunk.content;
              finalContent += cleanContent;
              if (chunk.thinking) finalThinking += chunk.thinking;
              pendingContent += cleanContent;
              if (chunk.thinking) pendingThinking += chunk.thinking;
              const now = performance.now();
              // 每 2 秒把已生成内容落库一次：中途崩溃/强退最多丢 2 秒
              if (now - lastSaved > 2000) {
                lastSaved = now;
                void persistMessageWrite(`message:${placeholderMsg.id}`, () => updateMessageContent(placeholderMsg.id, finalContent), "useChat:saveContent");
              }
              if (now - lastFlush > STREAM_FLUSH_MS) {
                flush(false);
                lastFlush = now;
              } else if (!flushRafId) {
                flushRafId = requestAnimationFrame(() => {
                  flush(false);
                  lastFlush = performance.now();
                });
              }
            }
            if (replyCleaner) {
              const tail = replyCleaner.finish();
              finalContent += tail;
              pendingContent += tail;
            }
            flush(true);

            if (resolvedToolCalls) {
              // Remove the empty placeholder
              updateMessagesForSession(sessionId, (prev) => prev.filter((m) => m.id !== placeholderMsg.id));
              await persistMessageWrite(`message:${placeholderMsg.id}`, () => deleteMessageDb(placeholderMsg.id), "useChat:deletePlaceholder");
              resolve({
                toolCalls: resolvedToolCalls,
                content: "",
                thinking: resolvedToolReasoning,
                replay: resolvedReplay,
                messageId: placeholderMsg.id,
              });
              return;
            }

            // N2 第 4 节：正文里泄露「【幕后动向】」整行清掉，记一条日志
            {
              const cleaned = stripOffstageLeak(finalContent);
              if (cleaned.stripped.length > 0) {
                console.warn(`[offstage] 正文泄露幕后动向，已清掉 ${cleaned.stripped.length} 行`);
                finalContent = cleaned.text;
              }
            }

            await persistMessageWrite(`message:${placeholderMsg.id}`, () => updateMessageContent(placeholderMsg.id, finalContent), "useChat:saveContent");
            if (finalThinking) await persistMessageWrite(`message:${placeholderMsg.id}`, () => updateMessageThinking(placeholderMsg.id, finalThinking), "useChat:saveThinking");
            // 反重复：与最近两条助手回复的 4-gram 重合过高 → 下一轮追加换表达约束
            {
              const prevAssistant = apiMessages
                .filter((m) => m.role === "assistant")
                .slice(-2)
                .map((m) => (typeof m.content === "string" ? m.content : ""));
              if (prevAssistant.some(Boolean) && shouldRewrite(finalContent, prevAssistant)) {
                antiRepeatRef.current = true;
              }
            }
            // 每 3 个用户回合（约 6 条消息）刷新一次角色状态（称呼/已知/未决），
            // 顺带补全新出现人物的心思（N2 第 1 节），失败不影响主流程。
            // R26：玩家本轮亲口替某人扛事时，不等 3 轮，这一轮立刻再评一次关系。
            const userTurns = apiMessages.filter((m) => m.role === "user").length;
            const bondDue = userTurns > 0 && userTurns % 3 === 0;
            const lastUserMsg = [...apiMessages].reverse().find((m) => m.role === "user");
            const playerInput = typeof lastUserMsg?.content === "string" ? lastUserMsg.content : "";
            if (bondDue || playerInput) {
              const ss3 = useSessionStore.getState();
              const cur3 = ss3.sessions.find((s) => s.id === sessionId);
              const peopleState = useUIStore.getState().peopleOn
                ? normalizePeople(cur3?.people)
                : emptyPeople();
              // R26：命中关键事说法且点到人物表里的人 → 当轮加评一次
              const keyDeed = detectKeyDeed(playerInput, peopleState.people);
              if (bondPassDue(userTurns, keyDeed.hit)) {
                const rounds3 = normalizePacing(cur3?.pacing, { volume: cur3?.chainIndex ?? 1 }).rounds;
                const pacing3 = normalizePacing(cur3?.pacing, { volume: cur3?.chainIndex ?? 1 });
                const turn3 = Math.max(1, rounds3[rounds3.length - 1]?.turn ?? 1);
              // 升格候选：同一泛称 3 轮里反复出现、且已有台词（在 extras 里够 3 次）
              const promote = Object.entries(peopleState.extraWatch ?? {})
                .filter(([name, turns]) =>
                  turns.length >= 3 &&
                  !(peopleState.dropped ?? []).includes(name) &&
                  !peopleState.people.some((p) => p.name === name || p.aliases.includes(name)),
                )
                .map(([name]) => name)
                .slice(0, 2);
              // N2 第 2 节：这一段出场的人（上一条场景分析的 cast）+ 最近 6 轮正文（校验 quote）
              let bondCast: string[] = [];
              for (let i = messagesRef.current.length - 1; i >= 0; i--) {
                const sa = messagesRef.current[i]?.sceneAnalysis;
                if (!sa) continue;
                const parsed = parseSceneAnalysis(sa);
                const whitelist = [
                  ...peopleState.people.map((p) => p.name),
                  ...peopleState.people.flatMap((p) => p.aliases),
                  ...sessionCards.map((c) => c.name),
                ];
                bondCast = (parsed?.cast ?? [])
                  .map((c) => (c?.name ?? "").trim())
                  .filter((n) => n && n !== "你" && n !== "我" && n !== "主角")
                  .filter((n) => !isGenericName(n, whitelist));
                break;
              }
              // R27 第 3 条：再补「玩家输入里点名的人」和「最近 6 轮出场过的人」，合计最多 6 个
              const seenRecently = peopleState.people
                .filter((p) => (p.lastSeenTurn ?? 0) > 0 && turn3 - (p.lastSeenTurn ?? 0) <= 6)
                .map((p) => p.name);
              for (const name of [...keyDeed.names, ...seenRecently]) {
                if (bondCast.length >= 6) break;
                if (!bondCast.includes(name)) bondCast.push(name);
              }
              const bondText = [
                ...apiMessages
                  .filter((m) => m.role !== "system")
                  .slice(-12)
                  .map((m) => (typeof m.content === "string" ? m.content : "")),
                finalContent,
              ]
                .filter(Boolean)
                .join("\n");
              // 关系自然淡化（20 / 40 轮过期）在这里顺手做掉
              const decayed = decayBonds(peopleState, turn3);
              if (decayed !== peopleState) {
                useSessionStore.getState().setSessionPeople(sessionId, decayed);
              }
              void refreshStatesForTurn({
                sessionId,
                recentText: finalContent,
                model: activeModel,
                provider: { baseUrl: activeProvider.baseUrl, apiKey: activeProvider.apiKey },
                people: decayed,
                promote,
                bond:
                  decayed.people.length > 0 && bondCast.length > 0
                    ? {
                        castNames: bondCast,
                        text: bondText,
                        turn: turn3,
                        focus: keyDeed.hit ? { names: keyDeed.names, deed: keyDeed.deed } : undefined,
                      }
                    : undefined,
                // N2 第 4 节：议程推进（程序控节奏，模型只给一句动向）；扛事加评的那一轮不推进议程
                agenda:
                  bondDue && decayed.people.length > 0 && useUIStore.getState().peopleOn
                    ? { phase: pacing3.phase, turn: turn3, castNames: bondCast }
                    : undefined,
                turn: turn3,
                savePeople: async (nextPeople) => {
                  useSessionStore.getState().setSessionPeople(sessionId, nextPeople);
                },
              })
                .then((refreshed) => {
                  if (!isCurrentSession(sessionId)) return;
                  if (refreshed.filled?.length) {
                    console.log(`[people] 补全心思：${refreshed.filled.join("、")}`);
                  }
                  if (refreshed.promoted?.length) {
                    console.log(`[people] 泛称升格：${refreshed.promoted.join("、")}`);
                  }
                  if (refreshed.bonds?.accepted.length) {
                    console.log(
                      `[bond] 收：${refreshed.bonds.accepted
                        .map((b) => `${b.name} ${b.delta > 0 ? "+" : ""}${b.delta}（${b.reason}）`)
                        .join("；")}`,
                    );
                  }
                  if (refreshed.bonds?.rejected.length) {
                    console.log(
                      `[bond] 拒：${refreshed.bonds.rejected
                        .map((b) => `${b.name}${b.delta > 0 ? "+" : ""}${b.delta}（${b.why}）`)
                        .join("；")}`,
                    );
                  }
                  if (refreshed.changed.length === 0) return;
                  setSessionStates((prev) => {
                    const map = new Map(prev.map((s) => [s.cardId, s]));
                    for (const s of refreshed.changed) map.set(s.cardId, s);
                    return [...map.values()];
                  });
                })
                .catch((e) => console.error("[state] refresh failed:", e));
              // 同一节奏刷新舞台局势（资源/压力/筹码）：没有局势的会话直接返回 null
              if (bondDue) void refreshStageForTurn({
                sessionId,
                recentText: finalContent,
                model: activeModel,
                provider: { baseUrl: activeProvider.baseUrl, apiKey: activeProvider.apiKey },
              })
                .then((res) => {
                  if (!res.changed || !res.state || !isCurrentSession(sessionId)) return;
                  stageStateRef.current = res.state;
                  setSessionStage(res.state);
                })
                .catch((e) => console.error("[stage] refresh failed:", e));
              }
            }
            // token 消耗估算（估算制：↑输入=apiMessages 文本，↓输出=正文+思考）
            const inputTokens = apiMessages.reduce(
              (t, m) => t + estimateTokens(typeof m.content === "string" ? m.content : JSON.stringify(m.content ?? "")),
              0,
            );
            const outputTokens = estimateTokens(rawContent + (finalThinking || ""));
            {
              // 有服务端 usage 时用真实值校准，否则本地估算
              const usage = apiUsage ?? { input: inputTokens, output: outputTokens };
              await persistMessageWrite(`message:${placeholderMsg.id}`, () => updateMessageTokenUsage(placeholderMsg.id, JSON.stringify(usage)), "useChat:saveTokenUsage");
              updateMessagesForSession(sessionId, (prev) => prev.map((m) =>
                m.id === placeholderMsg.id ? { ...m, tokenUsage: usage } : m,
              ));
            }
            // 格式分析（独立请求）：正文完成后生成章节名/场景信息/对话推荐（冒险会话或空白格式会话、未中断）
            if (profile.format && !signal.aborted && finalContent.trim()) {
              void runSceneAnalysis(sessionId, placeholderMsg.id, finalContent);
            }
            resolve({ content: finalContent, thinking: finalThinking, messageId: placeholderMsg.id });
          } catch (err: unknown) {
            if (err instanceof Error && err.name === "AbortError") {
              if (replyCleaner) {
                const tail = replyCleaner.finish();
                finalContent += tail;
                pendingContent += tail;
              }
              flush(true);
              // 停止时还没有任何输出：删掉占位消息，避免空 assistant 消息留在历史里干扰后续请求
              if (!finalContent.trim() && !finalThinking.trim()) {
                updateMessagesForSession(sessionId, (prev) => prev.filter((m) => m.id !== placeholderMsg.id));
                await persistMessageWrite(`message:${placeholderMsg.id}`, () => deleteMessageDb(placeholderMsg.id), "useChat:deleteEmptyAborted");
                resolve({ content: "", thinking: "", messageId: placeholderMsg.id });
                return;
              }
              // 中止也要结算 Promise：先把 pending 增量刷进 state，再落库
              await persistMessageWrite(`message:${placeholderMsg.id}`, () => updateMessageContent(placeholderMsg.id, finalContent), "useChat:saveContent");
              if (finalThinking) await persistMessageWrite(`message:${placeholderMsg.id}`, () => updateMessageThinking(placeholderMsg.id, finalThinking), "useChat:saveThinking");
              resolve({ content: finalContent, thinking: finalThinking, messageId: placeholderMsg.id });
              return;
            }
            // 是否带图：多模态 user 消息的 content 是数组
            const hasImages = apiMessages.some((m) => Array.isArray(m.content));
            const raw = err instanceof Error ? err.message : String(err);
            const errorInfo = classifyChatError(raw, { hasImages, providerType: activeProvider?.type });
            logError("useChat.startStream", "正文流请求失败", {
              model: activeModel,
              provider: activeProvider.baseUrl,
              reason: raw,
            });
            // 失败不再把错误文本写进故事：删除库里的占位消息，只在内存里保留一条带 error 的消息，
            // 由 UI 显示成错误卡片；重新加载会话后错误消息自然消失（也不参与后续请求）
            await persistMessageWrite(`message:${placeholderMsg.id}`, () => deleteMessageDb(placeholderMsg.id), "useChat:deleteErrorPlaceholder");
            // 限流（429）允许自动重试一次：按"本轮最后一条用户消息"记账，避免无限重试
            const lastUserId =
              [...messagesRef.current].reverse().find((m) => m.role === "user")?.id ?? "";
            const allowAutoRetry = errorInfo.kind === "rate" && !!lastUserId && !rateRetryRef.current.has(lastUserId);
            if (allowAutoRetry) rateRetryRef.current.add(lastUserId);
            updateMessagesForSession(sessionId, (prev2) => {
              const last = prev2[prev2.length - 1];
              if (last?.id !== placeholderMsg.id) return prev2;
              const updated = [...prev2];
              updated[updated.length - 1] = {
                ...last,
                content: "",
                error: errorInfo,
                errorAutoRetry: allowAutoRetry,
              };
              return updated;
            });
            // 失败返回：toast 只给一句话，细节在错误卡片里
            useUIStore.getState().notify(errorInfo.title);
            // 让 sendMessage 流程正常走完，避免 Promise 挂起
            resolve({ content: "", thinking: "", messageId: placeholderMsg.id });
          } finally {
            if (isCurrentSession(sessionId)) setStreaming(false);
          }
        })();
      });
    },
    [activeModel, activeProvider, activeGenPreset, activeWorldBook, runSceneAnalysis, isCurrentSession, updateMessagesForSession],
  );

  // 工具清单：该模型已被标记为不支持工具时直接跳过（避免每次 400 重试）
  const resolveTools = useCallback(async (toolsEnabled: boolean): Promise<ToolDefinition[]> => {
    if (!toolsEnabled) return [];
    const ps = useProviderStore.getState();
    const provider = ps.providers.find((p) => p.id === ps.activeProviderId);
    if (provider?.toolsUnsupportedModels?.includes(ps.activeModel)) return [];
    return collectTools(true);
  }, []);

  /**
   * 一轮完整对话：正文流 → 工具调用循环 → 结果续写。
   * 三个入口（发送 / 重新生成 / 编辑重发）共用，避免各自实现分叉。
   */
  const runTurn = useCallback(
    async (
      sessionId: string,
      firstApiMessages: ApiMessage[],
      opts: {
        toolsEnabled: boolean;
        userText: string;
        userImages?: string[];
        /** 实时问题空回复重试用：返回重建后的请求体（历史 + 加强指令） */
        buildRetryApiMessages: () => ApiMessage[];
        busyHeld?: boolean;
      },
    ): Promise<void> => {
      if (!opts.busyHeld && !claimTurn(sessionId)) return;
      const ac = requestLifecycleRef.current.begin();
      try {
        const tools = await resolveTools(opts.toolsEnabled);
        // 下一轮请求 = 本轮 transcript + 累积的 tool_calls / tool 结果，不能重新 build
        const transcript: ApiMessage[] = [...firstApiMessages];
        let result = await startStream(sessionId, transcript, tools.length ? tools : undefined, ac.signal);

        // 实时类问题但模型没调工具（部分模型会无视 tools）→ 删除这条空回复，加强指令重试一次
        if (
          !ac.signal.aborted &&
          tools.length > 0 &&
          !modelToolsUnsupported(activeModel) &&
          (!result.toolCalls || result.toolCalls.length === 0)
        ) {
          const realtimeKeywords = /今天|昨日|最新|最近|实时|新闻|天气|股价|汇率|当前|现在|热点|头条|进展|突发|刚刚/;
          if (realtimeKeywords.test(opts.userText)) {
            updateMessagesForSession(sessionId, (prev) => prev.filter((m) => m.id !== result.messageId));
            await persistMessageWrite(`message:${result.messageId}`, () => deleteMessageDb(result.messageId), "useChat:deleteRealtimeRetry");
            result = await startStream(sessionId, opts.buildRetryApiMessages(), tools, ac.signal);
          }
        }

        for (let round = 0; result.toolCalls?.length; round++) {
          if (ac.signal.aborted) break;
          if (round >= MAX_TOOL_ROUNDS) {
            const limitMsg: Message = {
              id: crypto.randomUUID(),
              sessionId,
              role: "assistant",
              content: "（工具调用已达最大轮数，已停止继续调用）",
              createdAt: Date.now(),
            };
            updateMessagesForSession(sessionId, (prev) => [...prev, limitMsg]);
            await persistMessageWrite(`message:${limitMsg.id}`, () => insertMessage(limitMsg), "useChat:insertLimitMsg");
            break;
          }

          setToolRunning(true);
          const asstMsg: Message = {
            id: crypto.randomUUID(),
            sessionId,
            role: "assistant",
            content: "",
            createdAt: Date.now(),
            toolCalls: result.toolCalls,
            tools: result.toolCalls.map((t) => t.function?.name ?? ""),
            toolStatus: "running",
            // 工具轮之前的思考显示在工具占位消息上（同时已通过 reasoning_content 回传给模型）
            ...(result.thinking ? { thinking: result.thinking } : {}),
          };
          updateMessagesForSession(sessionId, (prev) => [...prev, asstMsg]);
          await persistMessageWrite(`message:${asstMsg.id}`, () => insertMessage(asstMsg), "useChat:insertAssistantMsg");

          const toolResults: { role: "tool"; tool_call_id: string; content: string }[] = [];
          let aborted = false;
          for (const tc of result.toolCalls) {
            if (ac.signal.aborted) { aborted = true; break; }
            const toolResult = await executeTool(tc);
            const isSearch = tc.function?.name === "web_search";
            const failed = /^(工具执行失败|未知工具|工具参数不是合法 JSON)/.test(toolResult);
            toolResults.push({
              role: "tool",
              tool_call_id: tc.id,
              // 搜索结果在 API transcript 里补一段回答要求（不影响落库与界面展示）
              content: isSearch && !failed ? toolResult + SEARCH_ANSWER_RULE : toolResult,
            });
            const toolMsg: Message = {
              id: crypto.randomUUID(),
              sessionId,
              // 落库用 system + 前缀：DB 不存 toolCallId/toolName，role:"tool" 的历史消息
              // 没有配对 tool_calls 会导致后续请求 400。内存 transcript 仍用真正的 role:"tool"。
              role: "system",
              content: `[工具 ${tc.function?.name ?? ""} 返回]\n${toolResult}`,
              createdAt: Date.now(),
              toolCallId: tc.id,
              toolName: tc.function?.name,
              toolStatus: "done",
            };
            updateMessagesForSession(sessionId, (prev) => [...prev, toolMsg]);
            await persistMessageWrite(`message:${toolMsg.id}`, () => insertMessage(toolMsg), "useChat:insertToolMsg");
          }

          if (aborted || ac.signal.aborted) {
            // 中止：把仍在运行的工具标记为 aborted（否则 UI 永远转圈），不再发起下一轮
            updateMessagesForSession(sessionId, (prev) =>
              prev.map((m) => (m.toolStatus === "running" ? { ...m, toolStatus: "aborted" as const } : m)),
            );
            break;
          }
          updateMessagesForSession(sessionId, (prev) =>
            prev.map((m) => (m.toolStatus === "running" ? { ...m, toolStatus: "done" as const } : m)),
          );
          setToolRunning(false);

          // 工具指令追加到第一条 system 末尾，不新增 system 消息
          if (round === 0) {
            const firstSystem = transcript.findIndex((m) => m.role === "system");
            if (firstSystem >= 0) {
              const existing = transcript[firstSystem].content;
              transcript[firstSystem] = {
                ...transcript[firstSystem],
                content: `${typeof existing === "string" ? existing : ""}\n\n【关键】你刚才通过工具获取了实时结果。必须基于下方工具返回的内容回答用户问题，引用其中的具体信息和来源，不要凭自身知识编造；如果结果不足以回答，请直接说明。`,
              };
            }
          }
          transcript.push({
            role: "assistant",
            content: null,
            tool_calls: result.toolCalls.map((tc) => ({
              id: tc.id,
              type: "function" as const,
              function: { name: tc.function?.name ?? "", arguments: tc.function?.arguments ?? "{}" },
            })),
            ...(result.thinking ? { reasoning_content: result.thinking } : {}),
            ...(result.replay ? { _replay: result.replay } : {}),
          } as ApiMessage);
          for (const tr of toolResults) {
            transcript.push({ role: "tool", content: tr.content, tool_call_id: tr.tool_call_id } as ApiMessage);
          }

          result = await startStream(sessionId, transcript, tools.length ? tools : undefined, ac.signal);
        }
        // N4a：不再自动整理，只在发送前挂提示条（见 maybePromptCompress），等玩家自己点
      } catch (e) {
        console.error("[chat] runTurn failed:", e);
        if (isCurrentSession(sessionId)) {
          useUIStore.getState().notify(e instanceof Error ? e.message : String(e));
        }
      } finally {
        if (isCurrentSession(sessionId)) setToolRunning(false);
        releaseTurn(ac, sessionId);
      }
    },
    [activeModel, resolveTools, startStream, claimTurn, releaseTurn, isCurrentSession, updateMessagesForSession],
  );

  const sendMessage = useCallback(
    async (content: string, images?: string[], files?: AttachedFile[], opts?: { opening?: boolean }) => {
      if (busyRef.current) return;
      const blocker = getSendBlocker();
      if (blocker) {
        blockSend(blocker);
        return;
      }
      if (!activeProvider || !activeModel || !activeSession) return;
      const sessionId = activeSession.id;
      if (!claimTurn(sessionId)) return;
      let handedOff = false;
      try {
        // 切换会话后大字段可能仍在懒加载：发请求前等档案/摘要/临时条目就绪
        await ensureSessionHydrated(sessionId);
        if (!isCurrentSession(sessionId) || busySessionRef.current !== sessionId) return;

      // 视觉校验：带图发送但当前模型不支持视觉时直接拦截（UI 按钮已防呆，此处兜底编辑重发等路径）
      if (images && images.length > 0 && !modelSupportsImages(activeProvider, activeModel)) {
        blockSend("当前模型不支持图片，请切换到支持视觉的模型，或在设置中为该模型勾选「视觉」");
        return;
      }

        const session = useSessionStore.getState().sessions.find((s) => s.id === sessionId);
        const profile = sessionProfile(session, activeWorldBook?.id ?? null);
        // 长故事检查（不拦截发送）：提示阈值起挂提示条，自动阈值记一笔"本轮结束后自动整理"；只有正在整理时才放弃本次发送
        // 跟提示条一样按「排版」判断（计划第 1 节）：故事把底座设成空白也要能整理成新卷
        if (profile.format && maybePromptCompress(sessionId, messagesRef.current)) return;
      if (useUIStore.getState().compressing) {
        useUIStore.getState().notify(COMPRESS_BUSY_TEXT);
        return;
      }

      // 世界事件（N3）：由叙事节奏那一轮一起算（lib/worldPulse），这里只清掉上一轮的残留
      pendingWorldEventRef.current = null;
      if (!opts?.opening) runPacingTurn(sessionId);
      else pendingBeatRef.current = null;

      let finalContent = content;
      if (files && files.length > 0) {
        const fileBlocks = files.map((f) => `[文件: ${f.name}]\n\`\`\`\n${f.content}\n\`\`\``).join("\n\n");
        finalContent = `${fileBlocks}\n\n${content}`;
      }

      const userMsg: Message = {
        id: crypto.randomUUID(),
        sessionId,
        role: "user",
        content: finalContent,
        images: images && images.length > 0 ? images : undefined,
        opening: opts?.opening ? true : undefined,
        createdAt: Date.now(),
      };
      updateMessagesForSession(sessionId, (prev) => [...prev, userMsg]);
      const saved = await persistMessageWrite(`message:${userMsg.id}`, () => insertMessage(userMsg), "useChat:insertUser");
      if (!saved) {
        updateMessagesForSession(sessionId, (prev) => prev.filter((m) => m.id !== userMsg.id));
        return;
      }

      // 发送前按会话解析联网开关（UI4-1：故事默认关、聊天默认开，可被会话字段覆盖）
      const toolsEnabled = toolsOnForSession(sessionId);
      const apiMessages = buildApiMessages(sessionId, messagesRef.current.slice(0, -1), finalContent, images, toolsEnabled, isPostCompress(sessionId));
        if (!isCurrentSession(sessionId) || busySessionRef.current !== sessionId) return;
      handedOff = true;
        await runTurn(sessionId, apiMessages, {
          toolsEnabled,
          userText: finalContent,
          userImages: images,
          buildRetryApiMessages: () =>
            buildApiMessages(
              sessionId,
              messagesRef.current.slice(0, -1),
              `${finalContent}\n\n(请务必使用 web_search 工具搜索当前真实数据)`,
              images,
              true,
              isPostCompress(sessionId),
            ),
          busyHeld: true,
        });
      } finally {
        if (!handedOff) releaseClaim(sessionId);
      }
    },
    [activeProvider, activeModel, activeSession, activeWorldBook, worldBooks, buildApiMessages, runTurn, claimTurn, releaseClaim, isCurrentSession, updateMessagesForSession, runPacingTurn],
  );

  // 开局自动发送：OnboardingFlow 设置 pendingOpeningMessage 后，等消息加载完成再发
  // 必须等 everLoadedRef 置位（loadMessages 完成）——否则 loadMessages 的 setMessages([])
  // 会清掉 streaming 的 placeholder，导致首条 AI 回复静默丢失（表现为"开始冒险后没反应"）
  const pendingOpeningMessage = useUIStore((s) => s.pendingOpeningMessage);
  const connectSucceededAt = useUIStore((s) => s.connectSucceededAt);
  useEffect(() => {
    if (!pendingOpeningMessage || !activeSession || loadingMessages) return;
    if (!everLoadedRef.current) return;
    // 规范 UI2-4：简洁模式下没连接服务时保留开局消息，弹“需要 AI”引导；
    // 连接成功（connectSucceededAt 变化）后本 effect 重新触发，自动续发开局
    const blocker = getSendBlocker();
    if (blocker) {
      const ui = useUIStore.getState();
      if (ui.uiMode === "simple" && blocker.includes("未配置")) {
        ui.setConnectPendingStart(true);
        ui.setNeedConnectOpen(true);
        return;
      }
      useUIStore.getState().setPendingOpeningMessage(null);
      blockSend(blocker);
      return;
    }
    useUIStore.getState().setPendingOpeningMessage(null);
    void sendMessage(pendingOpeningMessage, undefined, undefined, { opening: true });
    // 只用会话 id 作为触发键：依赖整个 activeSession 会在消息/标题变化时重跑，重复发送开局
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingOpeningMessage, activeSession?.id, loadingMessages, sendMessage, connectSucceededAt]);

  const stopStreaming = useCallback(() => {
    requestLifecycleRef.current.current()?.abort();
    const sessionId = useSessionStore.getState().activeId;
    if (sessionId) {
      updateMessagesForSession(sessionId, (prev) => prev.map((m) => m.toolStatus === "running" ? { ...m, toolStatus: "aborted" } : m));
    }
    setToolRunning(false);
  }, [updateMessagesForSession]);

  /** 删除一条消息时，按现有成对规则要一起删的 id（含自己） */
  const getDeletePairIds = useCallback((id: string): string[] => {
    const prev = messagesRef.current;
    const msg = prev.find((m) => m.id === id);
    if (!msg) return [id];
    const ids = [id];
    const idx = prev.findIndex((m) => m.id === id);
    if (msg.role === "assistant" && idx > 0 && prev[idx - 1].role === "user") {
      ids.push(prev[idx - 1].id);
    } else if (msg.role === "user" && idx < prev.length - 1 && prev[idx + 1].role === "assistant") {
      ids.push(prev[idx + 1].id);
    }
    return ids;
  }, []);

  /** 立即提交一批删除（不依赖 messagesRef 里的会话，切换会话后也能删干净） */
  const commitDeleteMessages = useCallback(async (ids: string[]) => {
    const uniq = Array.from(new Set(ids.filter(Boolean)));
    await Promise.all(uniq.map((x) =>
      persistMessageWrite(`message:${x}`, () => deleteMessageDb(x), "useChat:commitDelete"),
    ));
    const sessionId = useSessionStore.getState().activeId;
    if (sessionId) {
      updateMessagesForSession(sessionId, (prev) => prev.filter((m) => !uniq.includes(m.id)));
    }
  }, [updateMessagesForSession]);

  const deleteMessage = useCallback(async (id: string) => {
    await commitDeleteMessages(getDeletePairIds(id));
  }, [commitDeleteMessages, getDeletePairIds]);

  const editMessage = useCallback(async (id: string, content: string) => {
    const sessionId = useSessionStore.getState().activeId;
    if (sessionId) {
      updateMessagesForSession(sessionId, (prev) => prev.map((m) => m.id === id ? { ...m, content } : m));
    }
    await persistMessageWrite(`message:${id}`, () => updateMessageContent(id, content), "useChat:editMessage");
  }, [updateMessagesForSession]);

  const regenerate = useCallback(async (assistantId: string) => {
    if (busyRef.current) return;
    const blocker = getSendBlocker();
    if (blocker) {
      blockSend(blocker);
      return;
    }
    const prev = messagesRef.current;
    const idx = prev.findIndex((m) => m.id === assistantId);
    if (idx < 0) return;

    const assistantMsg = prev[idx];
    const sessionId = assistantMsg.sessionId;
    if (!claimTurn(sessionId)) return;
    let handedOff = false;
    try {
      // 会话大字段可能仍在懒加载：请求前等档案/摘要/临时条目就绪
      await ensureSessionHydrated(sessionId);
      if (!isCurrentSession(sessionId) || busySessionRef.current !== sessionId) return;

    const userMsg = [...prev].reverse().find((m, i) => {
      const origIdx = prev.length - 1 - i;
      return origIdx < idx && m.role === "user";
    });
    if (!userMsg) return;

    const cutoffIdx = prev.findIndex((m) => m.id === userMsg.id);
    // 删除 cutoff 之后的所有消息（原来只删了 assistantId，工具消息在重载后会"复活"）
    await Promise.all(prev.slice(cutoffIdx + 1).map((m) =>
      persistMessageWrite(`message:${m.id}`, () => deleteMessageDb(m.id), "useChat:deletePrev"),
    ));
    const newList = prev.slice(0, cutoffIdx + 1);
    updateMessagesForSession(sessionId, () => newList);

    const toolsEnabled = toolsOnForSession(sessionId);
    const apiMessages = buildApiMessages(
      sessionId,
      newList.slice(0, -1),
      userMsg.content,
      userMsg.images,
      toolsEnabled,
      isPostCompress(sessionId),
    );
      if (!isCurrentSession(sessionId) || busySessionRef.current !== sessionId) return;
      handedOff = true;
      await runTurn(sessionId, apiMessages, {
        toolsEnabled,
        userText: userMsg.content,
        userImages: userMsg.images,
        buildRetryApiMessages: () =>
          buildApiMessages(
            sessionId,
            messagesRef.current.slice(0, -1),
            `${userMsg.content}\n\n(请务必使用 web_search 工具搜索当前真实数据)`,
            userMsg.images,
            true,
            isPostCompress(sessionId),
          ),
        busyHeld: true,
      });
    } finally {
      if (!handedOff) releaseClaim(sessionId);
    }
  }, [buildApiMessages, runTurn, claimTurn, releaseClaim, isCurrentSession, updateMessagesForSession]);

  const editAndSend = useCallback(async (userId: string, newContent: string) => {
    if (busyRef.current) return;
    const blocker = getSendBlocker();
    if (blocker) {
      blockSend(blocker);
      return;
    }
    const prev = messagesRef.current;
    const idx = prev.findIndex((m) => m.id === userId);
    if (idx < 0) return;

    const userMsg = prev[idx];
    const sessionId = userMsg.sessionId;
    if (!claimTurn(sessionId)) return;
    let handedOff = false;
    try {
      // 会话大字段可能仍在懒加载：请求前等档案/摘要/临时条目就绪
      await ensureSessionHydrated(sessionId);
      if (!isCurrentSession(sessionId) || busySessionRef.current !== sessionId) return;

      const updated = await persistMessageWrite(`message:${userId}`, () => updateMessageContent(userId, newContent), "useChat:updateEditedContent");
      if (!updated) return;

    // Delete all messages after the edited user message
    await Promise.all(prev.slice(idx + 1).map((m) =>
      persistMessageWrite(`message:${m.id}`, () => deleteMessageDb(m.id), "useChat:deletePrev"),
    ));
    const newList = prev.slice(0, idx + 1).map((m) =>
      m.id === userId ? { ...m, content: newContent } : m,
    );
    updateMessagesForSession(sessionId, () => newList);

    const toolsEnabled = toolsOnForSession(sessionId);
    const apiMessages = buildApiMessages(
      sessionId,
      newList.filter((m) => m.id !== userId),
      newContent,
      userMsg.images,
      toolsEnabled,
      isPostCompress(sessionId),
    );
      if (!isCurrentSession(sessionId) || busySessionRef.current !== sessionId) return;
      handedOff = true;
      await runTurn(sessionId, apiMessages, {
        toolsEnabled,
        userText: newContent,
        userImages: userMsg.images,
        buildRetryApiMessages: () =>
          buildApiMessages(
            sessionId,
            messagesRef.current.slice(0, -1),
            `${newContent}\n\n(请务必使用 web_search 工具搜索当前真实数据)`,
            userMsg.images,
            true,
            isPostCompress(sessionId),
          ),
        busyHeld: true,
      });
    } finally {
      if (!handedOff) releaseClaim(sessionId);
    }
  }, [buildApiMessages, runTurn, claimTurn, releaseClaim, isCurrentSession, updateMessagesForSession]);

  const clearMessages = useCallback(() => {
    setMessages([]);
    messagesRef.current = [];
  }, []);

  return {
    messages,
    streaming,
    busy,
    toolRunning,
    loadingMessages,
    analysingScene,
    sendMessage,
    stopStreaming,
    clearMessages,
    deleteMessage,
    getDeletePairIds,
    commitDeleteMessages,
    editMessage,
    regenerate,
    editAndSend,
  };
}
