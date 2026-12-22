import { useSessionStore } from "@/stores/sessionStore";
import { useProviderStore } from "@/stores/providerStore";
import { useWorldStore } from "@/stores/worldStore";
import { useGenerationStore } from "@/stores/generationStore";
import { bookForSession, sessionProfile } from "@/lib/sessionProfile";
import { useUIStore } from "@/stores/uiStore";
import { usePromptInjectionStore } from "@/stores/promptInjectionStore";
import { loadMessages, loadSessionCharacterCards, loadCharacterStates, loadStageState } from "@/lib/db";
import { buildAnalyzePrompt } from "@/lib/sceneAnalyzer";
import { normalizePacing, PHASE_LABEL } from "@/lib/pacing";
import { normalizePeople } from "@/lib/people";
import { estimateTokens } from "@/lib/characterExtract";
import { buildApiMessageList, toolsOnForSession, UNLABELED_SYSTEM_SOURCE } from "@/services/apiMessageBuilder";
import { resolveGenerationPreset } from "@/lib/generationPreset";
import { generationParamsOf } from "@/lib/simpleSettingsMap";
import { formatLogLine, readAllLogsChronological } from "@/lib/appLog";
import type { ApiMessage } from "@/providers/openai";
import type { Message } from "@/types";

/** 检测文本中的重复模式（单字连续重复 / 短语高频重复） */
function detectRepetition(text: string): string[] {
  const hits: string[] = [];
  const m1 = text.match(/(.)\1{3,}/g);
  if (m1) hits.push(...m1.slice(0, 5).map((s) => `单字重复「${s.slice(0, 8)}」`));
  if (hits.length < 5) {
    for (let len = 8; len >= 3; len--) {
      const seen = new Map<string, number>();
      for (let i = 0; i + len <= text.length; i++) {
        const sub = text.slice(i, i + len);
        const n = (seen.get(sub) ?? 0) + 1;
        seen.set(sub, n);
        if (n >= 3) {
          hits.push(`短语重复 x${n}「${sub}」`);
          break;
        }
      }
      if (hits.length >= 6) break;
    }
  }
  return hits.slice(0, 8);
}

/**
 * 当前会话下一次正文请求的预览。直接调用聊天主链路同一条组装逻辑（services/apiMessageBuilder），
 * 不再手工模拟——否则预览会和真实发送的内容悄悄不一致。不含密钥。
 */
export async function buildRequestPreview(): Promise<{
  systems: { source: string; chars: number; content: string }[];
  history: { role: string; cleaned: boolean; chars: number; content: string }[];
  params: Record<string, unknown>;
  totalChars: number;
  estimatedTokens: number;
}> {
  const ss = useSessionStore.getState();
  const ps = useProviderStore.getState();
  const ui = useUIStore.getState();
  const gen = useGenerationStore.getState();
  const session = ss.activeId ? ss.sessions.find((s) => s.id === ss.activeId) : null;
  const provider = ps.providers.find((p) => p.id === ps.activeProviderId) ?? null;
  const hist: Message[] = session ? await loadMessages(session.id) : [];
  // 最后一条是用户消息时，预览「重发这一条」；否则预览「接着再发一条新消息」
  const resend = hist.length > 0 && hist[hist.length - 1].role === "user";
  const historySource = resend ? hist.slice(0, -1) : hist;
  const lastUserContent = resend ? String(hist[hist.length - 1].content ?? "") : "(用户最新消息)";
  const profile = sessionProfile(session, useWorldStore.getState().activeBook?.id ?? null);
  const sessionBook = bookForSession(profile, useWorldStore.getState().books, useWorldStore.getState().activeBook);

  const labeled: { source: string; content: string }[] = [];
  let messages: ApiMessage[] = [];
  let stageState: Awaited<ReturnType<typeof loadStageState>> = null;
  if (session) {
    const injections = usePromptInjectionStore
      .getState()
      .items.filter((i) => i.applied && (!i.modelIds?.length || i.modelIds.includes(ps.activeModel || "")))
      .map((i) => i.text.trim())
      .filter(Boolean);
    const [cardRows, characterStates, parentMessages, loadedStageState] = await Promise.all([
      loadSessionCharacterCards(session.id),
      loadCharacterStates(session.id),
      session.parentId ? loadMessages(session.parentId) : Promise.resolve([] as Message[]),
      loadStageState(session.id),
    ]);
    stageState = loadedStageState;
    messages = buildApiMessageList({
      sessionId: session.id,
      history: historySource,
      lastUserContent,
      toolHint: toolsOnForSession(session.id),
      fallbackSession: session,
      activeWorldBook: sessionBook,
      activeGenPreset: gen.activePresetId === "none" ? undefined : gen.presets.find((p) => p.id === gen.activePresetId) || gen.presets[0],
      activeInjections: injections,
      sessionCards: cardRows.map((r) => ({
        characterCardId: r.characterCardId,
        name: r.name,
        triggerWords: r.triggerWords ?? "[]",
        systemPrompt: r.systemPrompt,
        description: r.description,
      })),
      sessionStates: characterStates,
      stageState,
      parentMessages,
      onSystem: (source, content) => labeled.push({ source, content }),
    });
  }

  // 回复长度指令会追加在首条 system 末尾，所以按「以此段开头」匹配来源
  const systems = messages
    .filter((m) => m.role === "system" && typeof m.content === "string")
    .map((m) => {
      const content = m.content as string;
      const source = labeled.find((l) => content.startsWith(l.content))?.source ?? UNLABELED_SYSTEM_SOURCE;
      return { source, chars: content.length, content };
    });

  // 历史消息：与数据库原文逐条比对，内容被清洗过（剥标签等）的标出来
  const history: { role: string; cleaned: boolean; chars: number; content: string }[] = [];
  let cursor = 0;
  for (const m of messages) {
    if (m.role === "system") continue;
    const content = typeof m.content === "string" ? m.content : JSON.stringify(m.content);
    const original = historySource[cursor];
    const cleaned = !!original && original.content !== content;
    if (original) cursor += 1;
    history.push({ role: m.role, cleaned, chars: content.length, content });
  }

  // 采样参数：与正文请求同源（故事绑定文风时读故事预设，未绑定才回落全局）
  const params: Record<string, unknown> = {
    model: ps.activeModel || "",
    provider: provider?.name || "",
    baseUrl: provider?.baseUrl || "",
    fastModel: provider?.fastModel || "",
    thinkingEnabled: session?.thinkingEnabled ?? true,
    ...generationParamsOf({
      uiMode: ui.uiMode,
      creativity: ui.creativity,
      replyLength: ui.replyLength,
      preset: resolveGenerationPreset({
        session,
        presets: gen.presets,
        activePreset: gen.activePresetId === "none" ? undefined : gen.presets.find((p) => p.id === gen.activePresetId) || gen.presets[0],
        stageState,
        worldBaseId: sessionBook?.worldBaseId ?? null,
      }),
      styleBlank: profile.styleBlank,
      presets: gen.presets,
    }),
  };

  const totalChars = systems.reduce((t, s) => t + s.chars, 0) + history.reduce((t, h) => t + h.chars, 0);
  const estimatedTokens = estimateTokens(
    [...systems.map((s) => s.content), ...history.map((h) => h.content)].join("\n"),
  );
  return {
    systems,
    history,
    params,
    totalChars,
    estimatedTokens,
  };
}

/** 生成完整诊断数据（不含任何密钥） */
export async function buildDebugExport(): Promise<Record<string, unknown>> {
  const ss = useSessionStore.getState();
  const ps = useProviderStore.getState();
  const ui = useUIStore.getState();
  const session = ss.activeId ? ss.sessions.find((s) => s.id === ss.activeId) : null;
  const hist: Message[] = session ? await loadMessages(session.id) : [];

  // 历史统计 + 重复检测
  const totalChars = hist.reduce((t, m) => t + m.content.length, 0);
  const stats = {
    messageCount: hist.length,
    assistantCount: hist.filter((m) => m.role === "assistant").length,
    userCount: hist.filter((m) => m.role === "user").length,
    totalChars,
    estimatedTokens: estimateTokens(hist.map((m) => m.content).join("\n")),
    duplicateMessages: [] as string[],
    repetitionFindings: [] as { messageId: string; hits: string[] }[],
  };
  // 相邻消息重复检测（前 40 字相同）
  for (let i = 1; i < hist.length; i++) {
    const a = hist[i - 1].content.trim().slice(0, 40);
    const b = hist[i].content.trim().slice(0, 40);
    if (a && a === b) {
      stats.duplicateMessages.push(`消息 ${i - 1} 与 ${i} 开头相同：「${a}」`);
    }
  }
  // 每条 assistant 消息的重复模式检测
  for (const m of hist.slice(-15)) {
    if (m.role !== "assistant" || !m.content) continue;
    const hits = detectRepetition(m.content);
    if (hits.length > 0) {
      stats.repetitionFindings.push({ messageId: m.id.slice(0, 8), hits });
    }
  }

  const preview = await buildRequestPreview();
  const runtimeEntries = await readAllLogsChronological("all").catch(() => []);
  const runtimeLogs = runtimeEntries.slice(-80).map(formatLogLine);

  return {
    meta: {
      app: "Narra",
      device: /Android/i.test(navigator.userAgent) ? "android" : "desktop",
      exportedAt: new Date().toISOString(),
      sessionId: session?.id ?? null,
      sessionTitle: session?.title ?? null,
      kind: session?.kind ?? null,
      chainIndex: session?.chainIndex ?? null,
      locked: session?.locked ?? false,
      providerId: ps.activeProviderId,
      model: ps.activeModel,
    },
    config: {
      pacingOn: ui.pacingOn,
      peopleOn: ui.peopleOn,
      hiddenProgressOn: ui.hiddenProgressOn,
      randomWorldEventOn: ui.randomWorldEventOn,
      webSearchOn: ui.webSearchOn,
      formatModel: ui.formatModel,
      formatAnalyzePromptPreview: buildAnalyzePrompt("（正文占位）", undefined, ui.hiddenProgressOn).slice(0, 500),
    },
    // 卷纲不给玩家看，只在这里导出（N4c）
    volumePlan: session?.storyArc?.current ?? null,
    storyArc: session?.storyArc ?? null,
    // 叙事节奏（0.3.6）：整份状态 + 每轮的「目标 / 实际 / 节拍卡」
    pacing: session?.pacing ? normalizePacing(session.pacing, { volume: session.chainIndex ?? 1 }) : null,
    pacingTimeline: session?.pacing
      ? normalizePacing(session.pacing, { volume: session.chainIndex ?? 1 }).rounds.map(
          (r) =>
            `第 ${r.turn} 轮 · ${PHASE_LABEL[r.phase]} · 目标 ${r.target} / 实际 ${r.tension ?? r.actual} · ` +
            `${r.card ? `节拍卡「${r.card}」` : "无节拍卡"}（${r.reason}）`,
        )
      : [],
    // 人物表（N2）：心思字段 / 别称 / 删除名单全在这里（界面上不显示）
    people: session ? normalizePeople(session.people) : null,
    historyStats: stats,
    runtimeLogs,
    requestPreview: preview,
  };
}

