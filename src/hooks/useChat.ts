import { useState, useRef, useEffect, useCallback, useMemo } from "react";
import type { Message, AttachedFile, ToolDefinition, ToolCall, ProviderConfig } from "@/types";
import { chatStream } from "@/providers/openai";
import type { ApiMessage } from "@/providers/openai";
import { analyzeScene, parseSceneAnalysis, buildAnalyzePrompt } from "@/lib/sceneAnalyzer";
import { parseSceneReply } from "@/lib/sceneTemplate";
import { buildNarrativeGuard, buildProgressionGuard } from "@/lib/narrativeGuard";
import { estimateTokens } from "@/lib/characterExtract";
import { logError } from "@/lib/appLog";
import { enqueueSerialWrite } from "@/lib/writeQueue";
import { SessionRequestLifecycle } from "@/lib/sessionRequestLifecycle";
import { resolveGenerationPreset } from "@/lib/generationPreset";
import { createNativeReplyCleaner, normalizeNativeReply } from "@/lib/nativeReplyCleaner";
import { applyAbsolutePromptInjections, buildRelativePromptMessages, presetInjectionBlocks, type InjectionBlock } from "@/lib/promptInjectionEngine";
import { bg } from "@/lib/bg";
import { useProviderStore } from "@/stores/providerStore";
import { useSessionStore, ensureSessionHydrated } from "@/stores/sessionStore";
import { loadMessages, insertMessage, updateMessageContent, updateMessageThinking, updateMessageSceneAnalysis, updateMessageTokenUsage, deleteMessage as deleteMessageDb, loadCharacterStates } from "@/lib/db";
import { buildAnchorBlock, type CharacterState } from "@/lib/randomness/characterState";
import { refreshStatesForTurn } from "@/lib/randomness/stateWiring";
import { shouldRewrite } from "@/lib/randomness/repetition";
import { getBuiltinTools, executeBuiltinTool } from "@/tools/builtinTools";
import { useMcpStore } from "@/stores/mcpStore";
import { callTool as callMcpTool } from "@/lib/mcpClient";
import { useUIStore, surfaceAiBlocker } from "@/stores/uiStore";
import { useWorldStore } from "@/stores/worldStore";
import { modelSupportsImages } from "@/lib/vision";
import { buildWorldContext, findMatchingEntries, pickRandomEventEntry } from "@/lib/worldBookEngine";
import { useGenerationStore } from "@/stores/generationStore";
import { usePromptInjectionStore } from "@/stores/promptInjectionStore";
import { loadSessionCharacterCards } from "@/lib/db";
import { buildCharacterContext, type LoadedExtractedCard } from "@/lib/characterExtract";

// 场景分析失败提示节流（模型服务不可用时避免每次回复都弹 toast）
let lastSceneFailNotifyAt = 0;
import { maybePromptCompress, isPostCompress, runCompression, consumePendingAutoCompress, estimateOccupancyTokens, getContextWindowTokens } from "@/lib/contextCompress";
import { pickCollapsibleToolIds, toolPlaceholder, dedupeParagraphs } from "@/lib/contextPrune";
import { classifyChatError } from "@/lib/friendlyError";
import { generationParamsOf } from "@/lib/simpleSettingsMap";

/** 回复长度指令（追加到第一条 system 消息末尾，并注明"以本条为准"）；medium 不追加 */
function replyLengthInstruction(len: "short" | "medium" | "long"): string {
  if (len === "short") return "本次回复控制在约 300 字以内。（以本条为准）";
  if (len === "long") return "本次回复可以充分展开，约 1500 字。（以本条为准）";
  return "";
}


const MAX_TOOL_ROUNDS = 3;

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
/**
 * 按会话解析"是否联网查资料"（规范 UI4-1）：
 * session.webSearchOn 未设置时，故事默认关、自由聊天默认开；经典模式的全局开关只在无会话时兜底。
 */
function toolsOnForSession(sessionId: string): boolean {
  const st = useSessionStore.getState();
  const s = st.sessions.find((x) => x.id === sessionId);
  if (!s) return useUIStore.getState().webSearchOn;
  if (s.webSearchOn === undefined || s.webSearchOn === null) return (s.kind ?? "adventure") === "blank";
  return !!s.webSearchOn;
}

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
  // 随机世界事件：每会话节奏状态（上次触发时的轮次 + 已抽过的条目 id）
  const randomEventStateRef = useRef<Map<string, { lastTurn: number; pickedIds: string[] }>>(new Map());
  // 本次请求待注入的随机事件行（sendMessage 抽卡一次，buildApiMessages 消费；重试复用同一条）
  const pendingRandomEventRef = useRef<{ sessionId: string; line: string } | null>(null);
  // 限流自动重试记账：key = 本轮最后一条用户消息 id（同一轮只自动重试一次，再失败等用户手动点）
  const rateRetryRef = useRef<Set<string>>(new Set());

  const isCurrentSession = useCallback((sessionId: string) =>
    useSessionStore.getState().activeId === sessionId, []);
  const updateMessagesForSession = useCallback((sessionId: string, update: (prev: Message[]) => Message[]) => {
    if (!isCurrentSession(sessionId)) return;
    const next = update(messagesRef.current);
    messagesRef.current = next;
    setMessages(next);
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
  const [sessionCards, setSessionCards] = useState<LoadedExtractedCard[]>([]);
  const [sessionStates, setSessionStates] = useState<CharacterState[]>([]);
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
    // 角色状态锚点：只记录称呼/态度/已知/未决
    loadCharacterStates(sid)
      .then((rows) => {
        if (!cancelled && isCurrentSession(sid)) setSessionStates(rows);
      })
      .catch((e) => console.error("[db] loadCharacterStates failed:", e));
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
  }, [activeSession?.id, isCurrentSession, releaseClaim]);

  const buildApiMessages = useCallback(
    (sessionId: string, history: Message[], lastUserContent: string, images?: string[], toolHint?: boolean, forceCharacterCards?: boolean): ApiMessage[] => {
      const result: ApiMessage[] = [];
      const absoluteInjections: InjectionBlock[] = [];
      let hist = history;
      // 取 store 中的最新会话：await ensureSessionHydrated 之后，组件闭包里的 activeSession 仍是加载前的旧对象，
      // 直接用它会丢掉刚加载的 archive / contextSummary / sessionEntries（H2）
      const session = useSessionStore.getState().sessions.find((s) => s.id === sessionId) ?? activeSession;
      const sessionIsBlank = (session?.kind ?? "adventure") === "blank";
      const basePrompt = session?.systemPrompt || "";
      // 正文单独输出：不注入【场景信息】【对话推荐】模板（章节/场景/推荐由独立格式分析请求生成）
      let sceneTemplate = (session?.kind !== "blank" || session?.formatEnabled)
        ? `\n\n【输出要求】直接输出故事正文本身。不要输出章节名、场景信息、对话推荐等任何区块标签，不要添加任何格式说明或前后缀。`
        : "";
      // 叙事约束（插件设置页开关，默认关闭）：叙事防护 + 剧情推进，可独立开启
      if (session?.kind !== "blank") {
        const ui = useUIStore.getState();
        const guards: string[] = [];
        if (ui.narrativeGuardOn) guards.push(buildNarrativeGuard());
        if (ui.progressionGuardOn) guards.push(buildProgressionGuard());
        if (guards.length > 0) sceneTemplate += "\n\n" + guards.join("\n\n");
      }
      // 模型提示词注入：已应用且绑定当前模型的注入词，合并注入到 system prompt 最开头
      if (!sessionIsBlank && activeInjections.length > 0) {
        result.push({ role: "system", content: activeInjections.join("\n\n") });
      }
        // 文风预设按会话（UI4-1）：显式绑定优先；冒险故事未绑定时按题材自动匹配；
        // 空白排版会话才回落到全局预设，避免“自动匹配”再次变成跟随全局。
        const genState = useGenerationStore.getState();
        const sessionPreset = resolveGenerationPreset({
          session,
          presets: genState.presets,
          activePreset: activeGenPreset,
        });
        const presetBlocks = presetInjectionBlocks(sessionPreset?.promptBlocks);
        const hasPresetPrompt = presetBlocks.some((block) => block.content.trim());
        const styleInstr = !sessionIsBlank && !hasPresetPrompt && sessionPreset?.outputStyle?.trim()
          ? `【输出风格】${sessionPreset.outputStyle.trim()}`
          : "";
        const promptTail = [basePrompt, styleInstr, sceneTemplate].filter(Boolean).join("\n\n");
        if (toolHint) {
          const now = new Date();
          const dateStr = `${now.getFullYear()}年${now.getMonth() + 1}月${now.getDate()}日`;
          const weekday = ["周日","周一","周二","周三","周四","周五","周六"][now.getDay()];
          const timeStr = `${now.getHours().toString().padStart(2, "0")}:${now.getMinutes().toString().padStart(2, "0")}`;
          const dateContext = `今天是 ${dateStr} ${weekday}，当前时间 ${timeStr}。`;
          result.push(...buildRelativePromptMessages(
            presetBlocks,
            `${promptTail}\n\n【重要】${dateContext} 你有可用的工具。当用户询问需要实时信息、新闻、数据时，必须使用 web_search 工具搜索，而不是凭知识回答。搜索时请使用当前日期。`,
          ));
        } else {
          result.push(...buildRelativePromptMessages(presetBlocks, promptTail));
        }
        absoluteInjections.push(...presetBlocks.filter((block) => block.injection?.position === "absolute"));
      // 长对话压缩：故事脉络摘要注入 + 历史截断（旧压缩会话兼容；摘要点之后的消息才进入上下文）
      if (!sessionIsBlank && session?.contextSummary) {
        result.push({
          role: "system",
          content: `【故事脉络摘要】以下为早前对话的自动摘要（摘要之前的细节已省略，角色设定以角色卡为准，剧情以摘要为最新依据）：\n${session.contextSummary}`,
        });
        const lastSummarizedId = session.lastSummarizedMessageId;
        if (lastSummarizedId) {
          const cutIdx = hist.findIndex((m) => m.id === lastSummarizedId);
          if (cutIdx >= 0) hist = hist.slice(cutIdx + 1);
        }
      }
      // 续集会话：剧情档案（当前卷 + 全链关键卷）+ 旧卷触发片段 + 兜底（总量上限降级；冒险/空白会话均生效）
      if (session?.archive) {
        const ss = useSessionStore.getState();
        const parent = session.parentId
          ? ss.sessions.find((s) => s.id === session.parentId)
          : undefined;
        const parts: string[] = [
          `【剧情档案】以下为整理后的剧情档案，是续集剧情一致性的依据（正文中不要复述档案条目）：\n${session.archive}`,
        ];
        // 全链档案：只注入父卷时，第 5 卷完全看不到第 1 卷的开局设定。
        // 只取卷号更小的（回看旧卷时不能把后面的卷当"历史"注入，会剧透）；
        // 取「首卷 + 最近两卷」，单卷截断 800 字，避免挤占触发片段的预算。
        const chainKey = session.chainId ?? session.id;
        const currentIndex = session.chainIndex ?? 1;
        const ancestors = ss.sessions
          .filter(
            (s) =>
              s.id !== session.id &&
              (s.chainId ?? s.id) === chainKey &&
              (s.chainIndex ?? 1) < currentIndex &&
              !!s.archive,
          )
          .sort((a, b) => (a.chainIndex ?? 1) - (b.chainIndex ?? 1));
        // 递归摘要会把前卷内容合并进当前卷档案，再整份注入父卷就是重复；
        // 只补首卷（世界设定/开局人物最容易被逐层摘要磨掉），并做段落级去重：
        // 当前卷档案里已经有的段落不重复注入，只补它缺的部分。
        const firstAncestor = ancestors[0];
        if (firstAncestor?.archive) {
          const extra = dedupeParagraphs(firstAncestor.archive, session.archive);
          if (extra.trim()) {
            const idx = firstAncestor.chainIndex ?? 1;
            parts.push(`【第 ${idx} 卷档案】\n${extra.slice(0, 800)}`);
          }
        }
        let addedTrigger = false;
        let addedFallback = false;
        // 触发片段：当前对话文本关键词匹配父卷索引 → 注入相关旧消息（清洗标签）
        const parentMsgs = parentMessagesRef.current;
        if (parent?.contextIndex && parentMsgs.length > 0) {
          let index: Record<string, string[]> = {};
          try {
            index = JSON.parse(parent.contextIndex);
          } catch {
            index = {};
          }
          const recentText = [...hist.slice(-2).map((m) => m.content), lastUserContent].join("\n");
          const seen = new Set<string>();
          const matched: Message[] = [];
          for (const kw of Object.keys(index)) {
            if (recentText.includes(kw)) {
              for (const mid of index[kw]) {
                if (!seen.has(mid)) {
                  seen.add(mid);
                  const msg = parentMsgs.find((m) => m.id === mid);
                  if (msg && msg.role !== "system" && msg.content) matched.push(msg);
                }
              }
            }
          }
          // 兜底：父卷最后 3 条（防关键词漏检导致细节断层；预算控制，手机弱网友好）
          for (let i = parentMsgs.length - 1; i >= 0 && matched.length < 6; i--) {
            const m = parentMsgs[i];
            if (m.role !== "system" && m.content && !seen.has(m.id)) {
              seen.add(m.id);
              matched.push(m);
            }
          }
          const clean = (m: Message, max: number) =>
            (parseSceneReply(m.content).body || m.content).slice(0, max);
          const triggerMsgs = matched.slice(0, 3);
          if (triggerMsgs.length > 0) {
            addedTrigger = true;
            parts.push(
              `【旧卷片段·相关回忆】以下为旧卷中与当前对话相关的片段：\n` +
                triggerMsgs.map((m) => `${m.role === "user" ? "主角" : "AI"}：${clean(m, 600)}`).join("\n"),
            );
          }
          const fallbackMsgs = matched.slice(3, 6);
          if (fallbackMsgs.length > 0) {
            addedFallback = true;
            parts.push(
              `【旧卷片段·最近进展】\n` +
                fallbackMsgs.map((m) => `${m.role === "user" ? "主角" : "AI"}：${clean(m, 400)}`).join("\n"),
            );
          }
        }
        // 总量上限降级：超预算先丢兜底，再丢触发，保留档案（预算对手机弱网友好）
        let joined = parts.join("\n\n");
        const ARCHIVE_BUDGET = 4500;
        if (joined.length > ARCHIVE_BUDGET && addedFallback) {
          joined = parts.filter((p) => !p.startsWith("【旧卷片段·最近进展】")).join("\n\n");
        }
        if (joined.length > ARCHIVE_BUDGET && addedTrigger) {
          joined = parts.filter((p) => !p.startsWith("【旧卷片段·相关回忆】")).join("\n\n");
        }
        if (joined.length > ARCHIVE_BUDGET) {
          joined = joined.slice(0, ARCHIVE_BUDGET);
        }
        result.push({ role: "system", content: joined });
      }
      if (!sessionIsBlank && activeWorldBook) {
        const recentContext = [
          ...hist.slice(-2).map((m) => m.content),
          lastUserContent,
        ].join("\n");
        const world = buildWorldContext(activeWorldBook, recentContext);
        if (world.text) {
          result.push({ role: "system", content: world.text });
        }
        absoluteInjections.push(...world.injections);
      }
      // 会话临时世界条目（压缩提取，仅本会话及续集生效）：≤3 条全量注入；超过按触发词匹配最近文本
      if (!sessionIsBlank && session?.sessionEntries && session.sessionEntries.length > 0) {
        const entries = session.sessionEntries;
        const recentText = [
          ...hist.slice(-2).map((m) => m.content),
          lastUserContent,
        ].join("\n");
        const hit = entries.length <= 3
          ? entries
          : entries.filter((e) => (e.key || []).some((k) => {
              const kw = (k || "").toLowerCase().replace(/\s+/g, "");
              return kw.length >= 2 && recentText.toLowerCase().replace(/\s+/g, "").includes(kw);
            }));
        if (hit.length > 0) {
          const lines: string[] = [];
          let used = 0;
          for (const e of hit) {
            const line = `【会话临时设定·${e.title}】${e.content}`;
            if (used + line.length + 1 > 1200) break;
            lines.push(line);
            used += line.length + 1;
          }
          if (lines.length > 0) {
            result.push({
              role: "system",
              content:
                "【会话临时设定】以下设定仅在本次故事会话及续集中生效（不写入规则书），用于保持本卷新增设定的连贯；可继续发展，但不得与规则书基础设定冲突：\n" +
                lines.join("\n"),
            });
          }
        }
      }
      // 随机世界事件：本轮 sendMessage 已抽卡（pendingRandomEventRef），注入独立 block（与规则书/临时条目互不干扰）
      if (!sessionIsBlank && pendingRandomEventRef.current && pendingRandomEventRef.current.sessionId === session?.id) {
        const line = pendingRandomEventRef.current.line;
        pendingRandomEventRef.current = null;
        result.push({
          role: "system",
          content:
            `【随机世界事件】以下设定来自当前世界规则书，可作为本段剧情的新进展、转折或悬念自然引出（不必强行出现，未引出也不算失败）：\n${line}`,
        });
      }
      // 提取角色卡注入（规则书同机制）：角色出场触发词命中 → 注入；压缩后首条 forceAll 全量
      if (!sessionIsBlank && sessionCards.length > 0) {
        const charRecent = [
          ...hist.slice(-2).map((m) => m.content),
          lastUserContent,
        ].join("\n");
        const charCtx = buildCharacterContext(sessionCards, charRecent, { forceAll: forceCharacterCards });
        if (charCtx) {
          result.push({ role: "system", content: charCtx });
        }
      }
      // 角色状态锚点：只注入最近在场的最多两人，避免六人齐上
      if (!sessionIsBlank && sessionStates.length > 0) {
        const recentBlob = [...hist.slice(-6).map((m) => m.content), lastUserContent].join("\n");
        let present = sessionStates.filter((s) => recentBlob.includes(s.name));
        if (present.length === 0) present = sessionStates.slice(0, 2);
        const anchor = buildAnchorBlock(present.slice(0, 2));
        if (anchor) result.push({ role: "system", content: anchor });
      }
      // 上一轮被判为复读：本轮追加一条换表达的约束（用完即清）
      if (antiRepeatRef.current) {
        result.push({ role: "system", content: "上一段回复与前文措辞重复过多。本轮换一种表达，避免复用相同的句式、比喻和开场方式。" });
        antiRepeatRef.current = false;
      }
      // 当前场景 + 角色后台进展：取最近一条带 sceneAnalysis 的消息注入正文模型
      // （场景信息无条件注入保持连贯；后台进展玩家不可见，随 hiddenProgressOn 开关）
      if (!sessionIsBlank || session?.formatEnabled) {
        const ui = useUIStore.getState();
        let prevAnalysis: ReturnType<typeof parseSceneAnalysis> | null = null;
        for (let i = hist.length - 1; i >= 0; i--) {
          const sa = hist[i]?.sceneAnalysis;
          if (sa) {
            prevAnalysis = parseSceneAnalysis(sa);
            break;
          }
        }
        if (prevAnalysis) {
          const parts: string[] = [];
          const sceneBits = [prevAnalysis.location, prevAnalysis.time, prevAnalysis.characters].filter(Boolean);
          if (sceneBits.length > 0) {
            parts.push(`【当前场景】${sceneBits.join(" · ")}${prevAnalysis.cause ? `（起因：${prevAnalysis.cause}）` : ""}`);
          }
          if (ui.hiddenProgressOn && prevAnalysis.hiddenProgress) {
            parts.push(`【角色后台进展·玩家不可见】${prevAnalysis.hiddenProgress}`);
          }
          if (parts.length > 0) result.push({ role: "system", content: parts.join("\n") });
        }
      }
      // 免费档：占用较高时，把旧工具结果折叠成占位行（不调模型，零成本；只留最近 2 条全文）
      const collapsibleToolIds =
        estimateOccupancyTokens(session, hist) / getContextWindowTokens() >= 0.6
          ? new Set(pickCollapsibleToolIds(hist))
          : new Set<string>();
      for (const m of hist) {
        // 失败产生的错误消息只存在于内存：绝不发给模型（否则会被当成 AI 说过的话）
        if (m.error) continue;
        // 历史工具结果（旧数据 role:"tool"）没有配对的 tool_calls，不能以 tool 角色发送，
        // 否则 OpenAI 兼容接口会返回 400（messages with role 'tool' must be a response to a
        // preceding message with 'tool_calls'）。降级为 system 参考信息。
        if (m.role === "tool") {
          if (collapsibleToolIds.has(m.id)) {
            result.push({ role: "system", content: toolPlaceholder(m) });
            continue;
          }
          result.push({
            role: "system",
            content: `[工具 ${m.toolName ?? ""} 返回]\n${m.content}`.slice(0, 6000 + 64),
          });
          continue;
        }
        // 工具占位消息（空内容）不进入历史上下文
        if (m.role === "assistant" && m.tools && !m.content.trim()) continue;
        // 导入的酒馆预设可能残留猫神标签；发送历史前只清理已知标签，不改写旧数据库。
        if (m.role === "assistant" && !m.toolCalls && /<(?:game|summary|options|comment|think_nya|report_nya)\b/i.test(m.content)) {
          const cleaned = normalizeNativeReply(m.content);
          if (!cleaned.trim()) continue;
          result.push({ role: "assistant", content: cleaned });
          continue;
        }
        // 历史 assistant 消息剥离旧模板标签（【章节名】【场景信息】【正文】【对话推荐】），
        // 只保留正文——防止模型 few-shot 模仿历史格式继续输出标签；纯正文消息原样透传
        if (m.role === "assistant" && !m.toolCalls && m.content.includes("【正文】")) {
          const cleaned = parseSceneReply(m.content).body;
          result.push({ role: "assistant", content: cleaned || m.content });
          continue;
        }
        // 白名单：只允许 user / assistant / system 三种角色发给接口，防止非法 role 触发 400
        if (m.role !== "user" && m.role !== "assistant" && m.role !== "system") continue;
        result.push({ role: m.role, content: m.content });
      }
      // 回复长度（简洁设置，仅故事生效）：追加到第一条 system 消息末尾，并注明以本条为准
      // 自由聊天（空白会话）不追加，保持原有篇幅行为
      if (!sessionIsBlank) {
        const lenInstr = replyLengthInstruction(useUIStore.getState().replyLength);
        if (lenInstr) {
          const sysIdx = result.findIndex((m) => m.role === "system" && typeof m.content === "string");
          if (sysIdx >= 0) {
            const cur = result[sysIdx].content as string;
            result[sysIdx] = { ...result[sysIdx], content: `${cur}\n\n${lenInstr}` };
          } else {
            result.unshift({ role: "system", content: lenInstr });
          }
        }
      }
      if (images && images.length > 0) {
        result.push({
          role: "user",
          content: [
            { type: "text", text: lastUserContent },
            ...images.map((url) => ({ type: "image_url", image_url: { url } })),
          ],
        });
      } else {
        result.push({ role: "user", content: lastUserContent });
      }
      return applyAbsolutePromptInjections(result, absoluteInjections);
    },
    [activeSession, activeWorldBook, activeGenPreset, activeInjections, sessionCards, sessionStates],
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
      const analysisParams = {
        baseUrl: provider.baseUrl,
        apiKey: provider.apiKey,
        body,
        currentChapterTitle: prevChapter,
        includeHiddenProgress: includeHidden,
        withTitle: isDefaultTitle,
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
          input: (prevUsage?.input ?? 0) + estimateTokens(buildAnalyzePrompt(body, prevChapter, includeHidden, isDefaultTitle)),
          output: (prevUsage?.output ?? 0) + estimateTokens(json),
        };
        updateMessagesForSession(sessionId, (prev) => prev.map((m) => m.id === msgId ? { ...m, sceneAnalysis: json, tokenUsage: usage } : m));
        await persistMessageWrite(`message:${msgId}`, () => updateMessageSceneAnalysis(msgId, json), "useChat:saveSceneAnalysis");
        await persistMessageWrite(`message:${msgId}`, () => updateMessageTokenUsage(msgId, JSON.stringify(usage)), "useChat:saveTokenUsage");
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
  }, [isCurrentSession, updateMessagesForSession]);

  const startStream = useCallback(
    (sessionId: string, apiMessages: ApiMessage[], tools: ToolDefinition[] | undefined, signal: AbortSignal): Promise<{ toolCalls?: ToolCall[]; content: string; thinking: string; messageId: string }> => {
      return new Promise((resolve, reject) => {
        if (!activeProvider || !activeModel) return reject("No active provider");
        if (!isCurrentSession(sessionId)) return reject(new Error("会话已切换"));
        setStreaming(true);

        // 400 降级成功后写回服务商能力，避免下次重复试错
        const handleDegraded = (degraded: { toolsOmitted: boolean; thinkingOmitted: boolean }) => {
          const ps = useProviderStore.getState();
          const provider = ps.providers.find((p) => p.id === activeProvider.id);
          if (!provider) return;
          const patch: Partial<ProviderConfig> = {};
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
        const sessionForGen = useSessionStore.getState().sessions.find((s) => s.id === sessionId);
        // 思考模式默认开启：仅当会话明确关闭（DB 存 0）时才关闭
        const thinkingEnabled = sessionForGen?.thinkingEnabled ?? true;
        const sessionIsBlank = (sessionForGen?.kind ?? "adventure") === "blank";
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
            const last = prev2[prev2.length - 1];
            if (last?.id !== placeholderMsg.id) return prev2;
            const updated = [...prev2];
            updated[updated.length - 1] = {
              ...last,
              content: last.content + c,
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
                isBlank: sessionIsBlank,
              }),
            );
            for await (const chunk of chatStream(
              apiMessages,
              activeModel,
              activeProvider.baseUrl,
              activeProvider.apiKey,
              thinkingEnabled,
              tools,
              signal,
              genParams,
              { thinkingParam: activeProvider.thinkingParam, onDegraded: handleDegraded },
            )) {
              if (signal.aborted) break;
              if (chunk.toolCalls && chunk.toolCalls.length > 0) {
                resolvedToolCalls = chunk.toolCalls;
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
              if (now - lastFlush > 20) {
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
              resolve({ toolCalls: resolvedToolCalls, content: "", thinking: "", messageId: placeholderMsg.id });
              return;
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
            // 每 6 条消息刷新一次角色状态（称呼/态度/已知/未决），失败不影响主流程
            if (apiMessages.length % 6 === 0) {
              void refreshStatesForTurn({
                sessionId,
                recentText: finalContent,
                model: activeModel,
                provider: { baseUrl: activeProvider.baseUrl, apiKey: activeProvider.apiKey },
              })
                .then((refreshed) => {
                  if (refreshed.changed.length === 0 || !isCurrentSession(sessionId)) return;
                  setSessionStates((prev) => {
                    const map = new Map(prev.map((s) => [s.cardId, s]));
                    for (const s of refreshed.changed) map.set(s.cardId, s);
                    return [...map.values()];
                  });
                })
                .catch((e) => console.error("[state] refresh failed:", e));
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
            if ((sessionForGen?.kind !== "blank" || sessionForGen?.formatEnabled) && !signal.aborted && finalContent.trim()) {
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
    [activeModel, activeProvider, activeGenPreset, runSceneAnalysis, isCurrentSession, updateMessagesForSession],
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
          } as ApiMessage);
          for (const tr of toolResults) {
            transcript.push({ role: "tool", content: tr.content, tool_call_id: tr.tool_call_id } as ApiMessage);
          }

          result = await startStream(sessionId, transcript, tools.length ? tools : undefined, ac.signal);
        }
        // 长故事自动整理（到自动阈值时由 maybePromptCompress 记账）：本轮正常结束后才整理，不打断叙事
        if (!ac.signal.aborted && consumePendingAutoCompress(sessionId)) {
          useUIStore.getState().notify("故事很长了，正在整理成新的一卷……");
          void runCompression(sessionId);
        }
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
        const sessionIsBlank = (session?.kind ?? "adventure") === "blank";
        // 长故事检查（不拦截发送）：提示阈值起挂提示条，自动阈值记一笔"本轮结束后自动整理"；只有正在整理时才放弃本次发送
        if (!sessionIsBlank && maybePromptCompress(sessionId, messagesRef.current)) return;
      if (useUIStore.getState().compressing) return;

      // 随机世界事件（插件开关，默认关闭）：每经过 4 条 user 消息尝试一次。
      // 尝试后无论是否抽中，间隔都重置（抽中→冷却 4 轮；未抽中→4 轮后重新尝试新事件）。
      // 每轮只抽一次（存 ref），buildApiMessages 消费注入；重试复用同一条
      pendingRandomEventRef.current = null;
      const uiState = useUIStore.getState();
      if (uiState.randomWorldEventOn && !sessionIsBlank && activeWorldBook && activeWorldBook.entries.length > 0) {
        // user 消息计数（含本次正要发送的一条）：4 条 user 消息为一个节奏周期
        const userCount = messagesRef.current.filter((m) => m.role === "user").length + 1;
        const state = randomEventStateRef.current.get(sessionId) || { lastTurn: 0, pickedIds: [] };
        if (userCount - state.lastTurn >= 4) {
          const recentText = [...messagesRef.current.slice(-2).map((m) => m.content), content].join("\n");
          const matchedIds = findMatchingEntries(activeWorldBook.entries, recentText).map((e) => e.id);
          const entry = pickRandomEventEntry(activeWorldBook.entries, matchedIds, state.pickedIds);
          const next = { lastTurn: userCount, pickedIds: state.pickedIds };
          if (entry) {
            const line = `【世界事件·${entry.title}】${entry.content}（可将此设定自然引入本段剧情，作为新进展、转折或悬念；不必强行出现）`;
            pendingRandomEventRef.current = { sessionId, line };
            next.pickedIds = [...state.pickedIds, entry.id].slice(-32);
          }
          randomEventStateRef.current.set(sessionId, next);
        }
      }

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
    [activeProvider, activeModel, activeSession, activeWorldBook, buildApiMessages, runTurn, claimTurn, releaseClaim, isCurrentSession, updateMessagesForSession],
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
