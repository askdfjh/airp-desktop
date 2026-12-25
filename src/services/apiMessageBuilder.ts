import type { Message, PeopleState, Session, GenerationPreset } from "@/types";
import type { ApiMessage } from "@/providers/openai";
import type { InjectionBlock } from "@/lib/promptInjectionEngine";
import type { LoadedExtractedCard } from "@/lib/characterExtract";
import type { CharacterState } from "@/lib/randomness/characterState";
import { parseSceneAnalysis } from "@/lib/sceneAnalyzer";
import { parseSceneReply } from "@/lib/sceneTemplate";
import { buildCharacterContext, estimateTokens } from "@/lib/characterExtract";
import { normalizeNativeReply } from "@/lib/nativeReplyCleaner";
import { applyAbsolutePromptInjections, buildRelativePromptMessages, presetInjectionBlocks } from "@/lib/promptInjectionEngine";
import { useSessionStore } from "@/stores/sessionStore";
import { useUIStore } from "@/stores/uiStore";
import { buildAnchorBlock } from "@/lib/randomness/characterState";
import { buildOnstageBlock, normalizePeople } from "@/lib/people";
import { resolveStoryVoiceMode } from "@/lib/randomness/npcVoiceLayer";
import { buildOffstageLines, buildRumorLines } from "@/lib/offstage";
import { splitCastPersons } from "@/lib/castWatch";
import { buildStageAnchor, resolveStatePack, type StageState } from "@/lib/randomness/stageState";
import { buildWorldContextSplit, resolveActiveWorldScopes } from "@/lib/worldBookEngine";
import { useGenerationStore } from "@/stores/generationStore";
import { resolveGenerationPreset, resolveSessionAutoProse, resolveSessionChannelCraft, resolveSessionNaturalProseBaseline } from "@/lib/generationPreset";
import { sessionProfile } from "@/lib/sessionProfile";
import { useWorldStore } from "@/stores/worldStore";
import { estimateOccupancyTokens, getContextWindowTokens, getRawContextWindowTokens } from "@/services/contextCompress";
import { pickCollapsibleToolIds, toolPlaceholder, dedupeParagraphs } from "@/lib/contextPrune";

/** 回复长度指令（追加到第一条 system 消息末尾，并注明"以本条为准"）；medium 不追加 */
function replyLengthInstruction(len: "short" | "medium" | "long"): string {
  if (len === "short") return "本次回复控制在约 300 字以内。（以本条为准）";
  if (len === "long") return "本次回复可以充分展开，约 1500 字。（以本条为准）";
  return "";
}

/**
 * 按会话解析"是否联网查资料"（规范 UI4-1）：
 * 会话单独设置过优先用会话值；未设置时跟随全局「联网搜索」默认开关（默认关闭）。
 */
export function toolsOnForSession(sessionId: string): boolean {
  const st = useSessionStore.getState();
  const s = st.sessions.find((x) => x.id === sessionId);
  const globalOn = useUIStore.getState().webSearchOn;
  if (!s) return globalOn;
  if (s.webSearchOn === undefined || s.webSearchOn === null) {
    return globalOn || sessionProfile(s, useWorldStore.getState().activeBook?.id ?? null).webSearchDefault;
  }
  return !!s.webSearchOn;
}

/** 文风预设的相对位置注入与规则书深度注入不经过这里，诊断导出按「未标注」兜底 */
export const UNLABELED_SYSTEM_SOURCE = "文风预设 / 规则书深度注入";

/**
 * 【在场人物】块按行裁剪：标题保留，正文按人头行收进预算，
 * 但至少留下前 minLines 行（保底 2 位在场人物），避免整块被提示预算丢掉。
 */
export function trimCastBlock(block: string, budget: number, minLines = 2): string {
  const lines = block.split("\n");
  if (lines.length <= 1) return block;
  const header = lines[0];
  const body = lines.slice(1).filter((line) => line.trim());
  const kept: string[] = [];
  let used = header.length;
  for (const line of body) {
    if (kept.length >= minLines && used + line.length + 1 > budget) break;
    kept.push(line);
    used += line.length + 1;
  }
  return kept.length > 0 ? `${header}\n${kept.join("\n")}` : "";
}

export interface ApiMessageInput {
  sessionId: string;
  history: Message[];
  lastUserContent: string;
  images?: string[];
  toolHint?: boolean;
  forceCharacterCards?: boolean;
  /** 当前会话在 store 里找不到时的兜底（通常是 activeSession） */
  fallbackSession: Session | null | undefined;
  activeWorldBook: Parameters<typeof buildWorldContextSplit>[0];
  activeGenPreset: GenerationPreset | undefined;
  activeInjections: string[];
  sessionCards: LoadedExtractedCard[];
  sessionStates: CharacterState[];
  /** 人物表（N2）：有它就用【在场人物】取代旧的「角色状态」锚点 */
  people?: PeopleState;
  /** 当前会话的舞台局势（只有随机开局有）；每轮注入一段薄锚点 */
  stageState?: StageState | null;
  /** 上一卷（locked 原卷）的消息，用于生成「故事脉络摘要」 */
  parentMessages: Message[];
  /** 本轮的世界事件（lib/worldPulse 的产物），注入一次后由调用方清空 */
  worldEventLine?: string;
  /** 上一条回复被判定复读时置真，注入一次提醒后由调用方复位 */
  antiRepeat?: boolean;
  /** 本轮节拍卡（lib/director 的产物）；没有就让程序保持沉默 */
  pacingHint?: string;
  /** 诊断用：每段系统提示生成时回调（文风预设的相对位置注入与深度注入不经过这里） */
  onSystem?: (source: string, content: string) => void;
}

/**
 * 组装一次正文请求的 messages。只做纯组装，不发请求、不读 ref：
 * 聊天主链路和「导出诊断」共用这一份，保证诊断看到的就是实际发送的内容。
 */
export function buildApiMessageList(input: ApiMessageInput): ApiMessage[] {
  const result: ApiMessage[] = [];
  const absoluteInjections: InjectionBlock[] = [];
  /** 系统提示统一入口：诊断导出靠它拿到每段的来源 */
  const pushSystem = (source: string, content: string) => {
    input.onSystem?.(source, content);
    result.push({ role: "system", content });
  };
  let hist = input.history;
  // 取 store 中的最新会话：await ensureSessionHydrated 之后，组件闭包里的会话仍是加载前的旧对象，
  // 直接用它会丢掉刚加载的 archive / contextSummary / sessionEntries（H2）
  const session = useSessionStore.getState().sessions.find((s) => s.id === input.sessionId) ?? input.fallbackSession;
  const profile = sessionProfile(session, input.activeWorldBook?.id ?? null);
  const basePrompt = session?.systemPrompt || "";
  // 正文单独输出：不注入【场景信息】【对话推荐】模板（章节/场景/推荐由独立格式分析请求生成）
  const sceneTemplate = profile.format
    ? `\n\n【输出要求】直接输出故事正文本身。不要输出章节名、场景信息、对话推荐等任何区块标签，不要添加任何格式说明或前后缀。\n不替玩家角色做决定和行动。`
    : "";
  // 模型提示词注入：已应用且绑定当前模型的注入词，合并注入到 system prompt 最开头
  if (profile.baseId !== null && input.activeInjections.length > 0) {
    pushSystem("模型提示词注入", input.activeInjections.join("\n\n"));
  }
  // 文风预设按会话（UI4-1）：显式绑定优先；未绑定（stylePresetId 为空）时按题材 × 舞台动态匹配预设与题材笔触；
  // 切换手动预设或「文风空白」时立即干净切换，不在 systemPrompt 里留下残留。
  const genState = useGenerationStore.getState();
  const bookBaseId = (input.activeWorldBook as { worldBaseId?: string } | null | undefined)?.worldBaseId ?? null;
  const sessionPreset = resolveGenerationPreset({
    session,
    presets: genState.presets,
    activePreset: input.activeGenPreset,
    stageState: input.stageState,
    worldBaseId: bookBaseId,
  });
  const presetBlocks = presetInjectionBlocks(sessionPreset?.promptBlocks);
  const hasPresetPrompt = presetBlocks.some((block) => block.content.trim());
  const proseCtx = {
    stageId: input.stageState?.stageId,
    castPack: input.stageState?.castPack,
    worldBaseId: bookBaseId,
    audience: input.stageState?.audience,
  };
  const autoProse = !profile.styleBlank && !hasPresetPrompt
    ? resolveSessionAutoProse(session, proseCtx)
    : null;
  const channelCraft = !profile.styleBlank && !hasPresetPrompt
    ? resolveSessionChannelCraft(session, proseCtx)
    : null;
  const naturalProseBaseline = !profile.styleBlank && !hasPresetPrompt
    ? resolveSessionNaturalProseBaseline(session)
    : null;
  const styleParts: string[] = [];
  if (!profile.styleBlank && !hasPresetPrompt && sessionPreset?.outputStyle?.trim()) {
    styleParts.push(`【输出风格】${sessionPreset.outputStyle.trim()}`);
  }
  if (autoProse) {
    styleParts.push(`【题材文风·${autoProse.label}】${autoProse.craft}`);
  }
  if (channelCraft) {
    styleParts.push(`【${channelCraft.label}】${channelCraft.craft}`);
  }
  if (naturalProseBaseline) {
    styleParts.push(`【自然笔触】${naturalProseBaseline}`);
  }
  const styleInstr = styleParts.join("\n\n");
  const promptTail = [basePrompt, styleInstr, sceneTemplate].filter(Boolean).join("\n\n");
  if (input.toolHint) {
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
  if (session?.contextSummary) {
    pushSystem("故事脉络摘要", `【故事脉络摘要】以下为早前对话的自动摘要（摘要之前的细节已省略，角色设定以角色卡为准，剧情以摘要为最新依据）：\n${session.contextSummary}`);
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
    // 触发片段 + 最近进展：无论关键词索引是否存在，只要有父卷消息都保留卷末衔接，且全部按时间正序输出
    const parentMsgs = input.parentMessages;
    if (parentMsgs.length > 0) {
      const clean = (m: Message, max: number) =>
        (parseSceneReply(m.content).body || m.content).slice(0, max);
      // 1. 卷末最近进展（最近 4 条非系统消息，恢复时间正序）
      const tailIds = new Set<string>();
      const recentTail: Message[] = [];
      for (let i = parentMsgs.length - 1; i >= 0 && recentTail.length < 4; i--) {
        const m = parentMsgs[i];
        if (m.role !== "system" && !m.error && m.content) {
          tailIds.add(m.id);
          recentTail.push(m);
        }
      }
      recentTail.reverse();

      // 2. 关键词相关回忆：优先读父卷的 contextIndex；兼容旧数据（曾误写在当前续集上的 contextIndex）
      const rawIndex = parent?.contextIndex || session.contextIndex;
      const triggerMsgs: Message[] = [];
      if (rawIndex) {
        let index: Record<string, string[]> = {};
        try {
          index = JSON.parse(rawIndex);
        } catch {
          index = {};
        }
        const recentText = [...hist.slice(-2).map((m) => m.content), input.lastUserContent].join("\n");
        const matchedIds = new Set<string>();
        for (const kw of Object.keys(index)) {
          if (!recentText.includes(kw)) continue;
          for (const mid of index[kw]) {
            if (!tailIds.has(mid)) matchedIds.add(mid);
          }
        }
        if (matchedIds.size > 0) {
          // 按父卷原文时间顺序收集，避免倒序/乱序干扰剧情衔接
          for (const m of parentMsgs) {
            if (matchedIds.has(m.id) && m.role !== "system" && !m.error && m.content) {
              triggerMsgs.push(m);
              if (triggerMsgs.length >= 3) break;
            }
          }
        }
      }

      if (triggerMsgs.length > 0) {
        addedTrigger = true;
        parts.push(
          `【旧卷片段·相关回忆】以下为旧卷中与当前对话相关的片段：\n` +
            triggerMsgs.map((m) => `${m.role === "user" ? "主角" : "AI"}：${clean(m, 600)}`).join("\n"),
        );
      }
      if (recentTail.length > 0) {
        addedFallback = true;
        parts.push(
          `【旧卷片段·最近进展】\n` +
            recentTail.map((m) => `${m.role === "user" ? "主角" : "AI"}：${clean(m, 500)}`).join("\n"),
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
    pushSystem("剧情档案与旧卷片段", joined);
  }
  /** 每轮可能变、但要放在历史之后的设定块（前缀缓存友好，见「本轮设定」） */
  const turnBlocks: { source: string; text: string }[] = [];
  if (profile.baseId !== null && input.activeWorldBook) {
    const recentContext = [
      ...hist.slice(-2).map((m) => m.content),
      input.lastUserContent,
    ].join("\n");
    const activeScopes = resolveActiveWorldScopes(input.activeWorldBook, {
      systemPrompt: session?.systemPrompt,
      archive: session?.archive,
      contextSummary: session?.contextSummary,
      historyTexts: [
        ...(input.parentMessages ?? []).filter((m) => m.role !== "system" && !m.error && m.content).map((m) => m.content),
        ...hist.map((m) => m.content),
      ],
      recentText: input.lastUserContent,
    });
    const world = buildWorldContextSplit(input.activeWorldBook, recentContext, { activeScopes });
    if (world.constantText) {
      pushSystem("世界设定", world.constantText);
    }
    if (world.matchedText) {
      turnBlocks.push({ source: "世界设定·本轮命中", text: world.matchedText });
    }
    absoluteInjections.push(...world.injections);
  }
  // 会话临时世界条目（压缩提取，仅本会话及续集生效）：≤3 条全量注入；超过按触发词匹配最近文本
  if (session?.sessionEntries && session.sessionEntries.length > 0) {
    const entries = session.sessionEntries;
    const recentText = [
      ...hist.slice(-2).map((m) => m.content),
      input.lastUserContent,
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
        turnBlocks.push({
          source: "会话临时设定",
          text:
            "【会话临时设定】以下设定仅在本次故事会话及续集中生效（不写入规则书），用于保持本卷新增设定的连贯；可继续发展，但不得与规则书基础设定冲突：\n" +
            lines.join("\n"),
        });
      }
    }
  }
  // 人物（N2 第 5 节）：先解析上一轮场景分析与本轮【在场人物】名单，供提取角色卡自动去重「想要的/底线/分歧时会」
  const peopleState = input.people ? normalizePeople(input.people) : null;
  const useOnstage = !!peopleState && peopleState.people.length > 0 && useUIStore.getState().peopleOn;
  let prevAnalysis: ReturnType<typeof parseSceneAnalysis> | null = null;
  if (profile.format) {
    for (let i = hist.length - 1; i >= 0; i--) {
      const sa = hist[i]?.sceneAnalysis;
      if (sa) {
        prevAnalysis = parseSceneAnalysis(sa);
        break;
      }
    }
  }
  const onstageNames = (() => {
    if (!useOnstage || !peopleState || !prevAnalysis) return [] as string[];
    const whitelist = [
      ...peopleState.people.map((p) => p.name),
      ...peopleState.people.flatMap((p) => p.aliases),
      ...input.sessionCards.map((c) => c.name),
    ];
    return splitCastPersons(
      (prevAnalysis.cast ?? []).map((c) => c.name),
      prevAnalysis.extras ?? [],
      { whitelist },
    ).names;
  })();

  // 世界事件（N3）：由 lib/worldPulse 决定，挪进「本轮提示」（见 hintItems 的 event 项）
  // 提取角色卡注入（规则书同机制）：角色出场触发词命中 → 注入；压缩后首条 forceAll 全量；在场角色自动去重心思行
  if (input.sessionCards.length > 0) {
    const charRecent = [
      ...hist.slice(-2).map((m) => m.content),
      input.lastUserContent,
    ].join("\n");
    const charCtx = buildCharacterContext(input.sessionCards, charRecent, {
      forceAll: input.forceCharacterCards,
      onstageNames,
    });
    if (charCtx) {
      turnBlocks.push({ source: "提取角色卡", text: charCtx });
    }
  }
  // 舞台局势锚点：资源存量 / 压力档位 / 场上筹码（代码抽取 + 辅助模型刷新的产物）
  if (input.stageState) {
    const stageAnchor = buildStageAnchor(input.stageState);
    if (stageAnchor) turnBlocks.push({ source: "局势状态", text: stageAnchor });
  }
  // 这里只在人物表还没建起来 / 开关关掉时，退回旧的「角色状态」锚点
  if (!useOnstage && input.sessionStates.length > 0) {
    const recentBlob = [...hist.slice(-6).map((m) => m.content), input.lastUserContent].join("\n");
    let present = input.sessionStates.filter((s) => recentBlob.includes(s.name));
    if (present.length === 0) present = input.sessionStates.slice(0, 2);
    const anchor = buildAnchorBlock(present.slice(0, 2));
    if (anchor) turnBlocks.push({ source: "角色状态", text: anchor });
  }
  // 本轮提示的素材：当前场景 / 幕后进展 / 防重复（位置在最后一条 user 之前，见循环之后）
  const hintItems: Array<{ key: string; text: string; priority: number }> = [];
  // N2 第 4 节【幕后动向】先算：程序跟踪的议程非空时，不再同时注入场景分析自由发挥的「幕后进展」，
  // 否则同一段提示里会出现两个标题相近、内容各说各话的【幕后动向】。
  const lastTurn = (() => {
    const rounds = session?.pacing?.rounds ?? [];
    return rounds[rounds.length - 1]?.turn ?? 0;
  })();
  const offstageLines =
    useOnstage && peopleState && useUIStore.getState().peopleOn
      ? (() => {
          const stagePack = input.stageState ? resolveStatePack(input.stageState) : undefined;
          return [...buildOffstageLines(peopleState.people, lastTurn), ...buildRumorLines(peopleState.people, lastTurn, 1, stagePack)];
        })()
      : [];
  if (profile.format) {
    const ui = useUIStore.getState();
    if (prevAnalysis) {
      const sceneBits = [prevAnalysis.location, prevAnalysis.time, prevAnalysis.characters].filter(Boolean);
      if (sceneBits.length > 0) {
        hintItems.push({
          key: "scene",
          priority: 5,
          text: `【当前场景】${sceneBits.join(" · ")}${prevAnalysis.cause ? `（起因：${prevAnalysis.cause}）` : ""}`,
        });
      }
      // 场景暗线：有【幕后动向】时不再互斥，而是降级为次级补充（优先级低于 offstage，
      // 预算不足时先裁掉它、保【幕后动向】）；标题与【幕后动向】区分开，避免两个同名块
      if (ui.hiddenProgressOn && prevAnalysis.hiddenProgress) {
        hintItems.push({
          key: "hidden",
          priority: offstageLines.length > 0 ? 4.5 : 4,
          text: `【场景暗线·正文勿直接写出】${prevAnalysis.hiddenProgress}`,
        });
      }
      // N2 第 5 节：【在场人物】只写这一段 cast 里的人（第三人称、处境与利益，不给分数）
      if (useOnstage && peopleState && ui.peopleOn) {
        const voiceMode = resolveStoryVoiceMode({
          genre: session?.genre,
          isInfinite: /无限流|本局副本随机落入/.test(session?.systemPrompt ?? ""),
          hooks: /穿越|穿书|系统|规则怪谈|怪谈/.test(session?.systemPrompt ?? "")
            ? [session?.systemPrompt ?? ""]
            : undefined,
        });
        const block = buildOnstageBlock(
          peopleState,
          onstageNames,
          input.sessionStates.map((s) => ({ name: s.name, address: s.address, known: s.known, pending: s.pending })),
          5,
          voiceMode,
          lastTurn,
        );
        if (block) hintItems.push({ key: "cast", priority: 3, text: block });
      }
    }
  }
  // N2 第 4 节：【幕后动向】只给最近两轮真的推进过、没被判定安静的人（最多 2 条）；
  // N3 补风声：议程走到倒数第二步的人给一行「有风声说…」，不算世界事件、不占事件间隔。
  if (offstageLines.length > 0) {
    hintItems.push({ key: "offstage", priority: 2.5, text: `【幕后动向】\n${offstageLines.join("\n")}` });
  }
  if (input.antiRepeat) {
    hintItems.push({
      key: "antiRepeat",
      priority: 2,
      text: "【防重复】上一段回复与前文措辞重复过多。本轮换一种表达，避免复用相同的句式、比喻和开场方式。",
    });
  }
  // R33：世界事件只看开关——空白底座的故事也能靠局势 / 议程 / 风声出事件
  if (input.worldEventLine) {
    hintItems.push({
      key: "event",
      priority: 2,
      text: `【世界事件】${input.worldEventLine}`,
    });
  }
  if (input.pacingHint) {
    hintItems.push({ key: "beat", priority: 1, text: `【本段节拍】${input.pacingHint}` });
  }
  // 上下文硬溢出安全兜底：若用户拒绝压缩或在无整理入口的自由聊天里写超模型真实窗口，
  // 自动从最旧的历史消息开始裁剪，防止请求永久 400 context_length_exceeded 死锁。
  const rawWin = Math.max(16_000, getRawContextWindowTokens());
  const hardTrigger = Math.floor(rawWin * 0.92);
  const hardTarget = Math.floor(rawWin * 0.80);
  const preTokens = estimateOccupancyTokens(session, hist) + estimateTokens(input.lastUserContent || "");
  if (preTokens > hardTrigger && hist.length > 4) {
    let trimmedTokens = preTokens;
    let dropCount = 0;
    while (hist.length - dropCount > 4 && trimmedTokens > hardTarget) {
      trimmedTokens -= estimateTokens(hist[dropCount]?.content || "");
      dropCount += 1;
    }
    // 尽量对齐到 user 轮次边界，避免裁剪后剩下孤立的 assistant 回复开头
    if (hist.length - dropCount > 4 && hist[dropCount]?.role === "assistant") {
      dropCount += 1;
    }
    if (dropCount > 0) {
      hist = hist.slice(dropCount);
      pushSystem(
        "上下文安全裁剪",
        `【上下文安全裁剪】较早的 ${dropCount} 条对话超出当前模型窗口上限已自动省略，请自然衔接后续对话。`,
      );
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
        pushSystem("工具结果（已折叠）", toolPlaceholder(m));
        continue;
      }
      pushSystem("工具结果", `[工具 ${m.toolName ?? ""} 返回]\n${m.content}`.slice(0, 6000 + 64));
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
  if (!profile.styleBlank) {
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
  // 本轮设定：每轮可能变（关键词命中的世界条目、临时设定、出场角色卡、局势 / 角色状态），
  // 统一放到历史之后、最后一条 user 之前。它们排在历史前面会让整段历史每轮都命中不了缓存。
  // 不做「本轮提示」那种 600 字裁剪：各自原来的长度限制已经在生成时生效。
  if (turnBlocks.length > 0) {
    for (const b of turnBlocks) input.onSystem?.(b.source, b.text);
    result.push({ role: "system", content: turnBlocks.map((b) => b.text).join("\n\n") });
  }
  // 本轮提示：放在历史之后、最后一条 user 之前（原生协议里会落到最后一条 user 消息里，
  // 不会被并进开头的 system，前缀因此逐字不变，缓存能命中）。
  // 总预算 900 字：600 字时「节拍卡 + 世界事件 + 300 字的【在场人物】」会把在场人物整块丢掉，
  // 模型因此不知道谁在场、谁要什么。超出仍按「节拍卡 > 世界事件 > 在场人物 > 幕后动向 > 当前场景」保留，
  // 但【在场人物】有独立保底：预算不够时按人头行裁剪，至少留下前 2 位。
  if (hintItems.length > 0) {
    const TURN_HINT_MAX = 1200;
    const CAST_MIN_PEOPLE = 2;
    // 块内展示顺序（节拍卡在最前，世界事件紧随其后）
    const DISPLAY_ORDER = ["scene", "beat", "event", "cast", "hidden", "offstage", "antiRepeat"];
    const byPriority = [...hintItems].sort((a, b) => a.priority - b.priority);
    const keep = new Set<string>();
    const trimmed = new Map<string, string>();
    let used = 0;
    for (const item of byPriority) {
      // 最高优先级的一项永远保留（一句话的节拍卡自己就有价值），其余按剩余预算收
      if (keep.size === 0) {
        keep.add(item.key);
        used += item.text.length + 1;
        continue;
      }
      if (used + item.text.length + 1 <= TURN_HINT_MAX) {
        keep.add(item.key);
        used += item.text.length + 1;
        continue;
      }
      // 【在场人物】不整块丢弃：按行裁到剩余预算，至少保留前 2 位
      if (item.key === "cast") {
        const fitted = trimCastBlock(item.text, TURN_HINT_MAX - used, CAST_MIN_PEOPLE);
        if (fitted) {
          trimmed.set(item.key, fitted);
          keep.add(item.key);
          used += fitted.length + 1;
        }
      }
    }
    const text = hintItems
      .filter((i) => keep.has(i.key))
      .sort((a, b) => DISPLAY_ORDER.indexOf(a.key) - DISPLAY_ORDER.indexOf(b.key))
      .map((i) => trimmed.get(i.key) ?? i.text)
      .join("\n");
    if (text) pushSystem("本轮提示", text);
  }
  if (input.images && input.images.length > 0) {
    result.push({
      role: "user",
      content: [
        { type: "text", text: input.lastUserContent },
        ...input.images.map((url) => ({ type: "image_url", image_url: { url } })),
      ],
    });
  } else {
    result.push({ role: "user", content: input.lastUserContent });
  }
  return applyAbsolutePromptInjections(result, absoluteInjections);
}

