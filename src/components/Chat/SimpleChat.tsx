import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { X } from "lucide-react";
import { useChat } from "@/hooks/useChat";
import { useSessionStore } from "@/stores/sessionStore";
import { useUIStore } from "@/stores/uiStore";
import { useProviderStore } from "@/stores/providerStore";
import { diffNewIds } from "@/lib/motion/newMessages";
import { subscribeKeyboard } from "@/lib/motion/keyboardInset";
import { openExternalUrl, topupUrlOf } from "@/lib/friendlyError";
import { MessageRow, type MessageRowApi } from "./MessageRow";
import { sessionProfile } from "@/lib/sessionProfile";
import { ReadingSheet } from "./ReadingSheet";
import { ChatHeader } from "./ChatHeader";
import { SearchPanel } from "./SearchPanel";
import { storyGroupKey } from "@/lib/storyGroups";
import { setChatBusy, setChatReady } from "@/lib/motion/chatReady";
import { Composer } from "./Composer";
import { StoryPanel } from "./StoryPanel";
import { ChatScrubRail } from "./ChatScrubRail";
import { HeroIntroOverlay } from "./HeroIntroOverlay";
import { ChatTips } from "./ChatTips";
import { ModelSheet } from "./ModelSheet";
import type { Attachment } from "./AttachmentPicker";
import { ConfirmDialog } from "@/components/Layout/ConfirmDialog";
import { Sheet, Toast } from "@/components/motion";
import { parseSceneAnalysis, type SceneAnalysis } from "@/lib/sceneAnalyzer";
import { buildReplyAnchors, cachedChapterTitle } from "@/lib/replyIndex";
import { writeClipboard } from "@/lib/clipboard";
import { groupSessions } from "@/lib/storyGroups";
import { exportStoryToFile } from "@/lib/exportStory";
import { setPendingGroupUndo } from "@/lib/groupUndo";
import { stopCompress, runCompression, declineCompressHint, COMPRESS_HINT_TEXT, estimateOccupancyTokens, getContextWindowTokens } from "@/services/contextCompress";
import { registerPendingWrite } from "@/lib/pendingWrites";
import { modelSupportsImages } from "@/lib/vision";
import { modelCaps } from "@/lib/modelCaps";
import { normalizeThinkingLevel } from "@/lib/thinkingParams";
import { ringPct } from "@/lib/contextRing";
import { registerBackHandler } from "@/lib/androidBack";
import { FREE_CHAT_EMPTY_TITLE, FREE_CHAT_EMPTY_SUB } from "@/components/Chat/freeChatCopy";
import type { Message } from "@/types";

const FONT_SIZE_MAP: Record<string, number> = { xs: 13, sm: 15, md: 17, lg: 19, xl: 21 };
/** 非最后一条消息固定传空数组，避免每帧新建 [] 让行组件的 memo 失效 */
const EMPTY_SUGGESTIONS: readonly string[] = [];

/** 简洁模式对话页（规范第 4 批）：常驻控件只剩 +、输入框、发送/停止 */
export function SimpleChat() {
  const activeSession = useSessionStore((s) =>
    s.activeId ? s.sessions.find((ss) => ss.id === s.activeId) : null,
  );
  const sessions = useSessionStore((s) => s.sessions);
  const favorites = useSessionStore((s) => s.favorites);
  const setActive = useSessionStore((s) => s.setActive);
  const rename = useSessionStore((s) => s.rename);
  const renameGroup = useSessionStore((s) => s.renameGroup);
  const removeGroup = useSessionStore((s) => s.removeGroup);
  const setSessionWebSearch = useSessionStore((s) => s.setSessionWebSearch);
  const setThinkingLevel = useSessionStore((s) => s.setThinkingLevel);
  const branchFromMessage = useSessionStore((s) => s.branchFromMessage);
  const targetMessageId = useSessionStore((s) => s.targetMessageId);
  const targetKeyword = useSessionStore((s) => s.targetKeyword);
  const clearTargetMessage = useSessionStore((s) => s.clearTargetMessage);

  const ui = useUIStore();
  const messageFontSize = useUIStore((s) => s.messageFontSize);
  const openSettings = useUIStore((s) => s.openSettings);
  const setSimpleRoute = useUIStore((s) => s.setSimpleRoute);
  const longStoryHint = useUIStore((s) => s.longStoryHint);
  const compressing = useUIStore((s) => s.compressing);
  const compressStage = useUIStore((s) => s.compressStage);
  const notify = useUIStore((s) => s.notify);
  const chatTipsSeen = useUIStore((s) => s.chatTipsSeen);
  const setChatTipsSeen = useUIStore((s) => s.setChatTipsSeen);
  const pendingHeroIntro = useUIStore((s) => s.pendingHeroIntro);
  const setPendingHeroIntro = useUIStore((s) => s.setPendingHeroIntro);
  const onChatRoute = useUIStore((s) => s.simpleRoute === "chat");

  const providers = useProviderStore((s) => s.providers);
  const activeProviderId = useProviderStore((s) => s.activeProviderId);
  const activeModel = useProviderStore((s) => s.activeModel);

  const { messages, streaming, busy, loadingMessages, getDeletePairIds, commitDeleteMessages, regenerate, editMessage, editAndSend, sendMessage, stopStreaming } = useChat();

  const seenMsgIdsRef = useRef<Set<string>>(new Set());
  const seenSessionRef = useRef<string | null>(null);
  const firstLoadDoneRef = useRef(false);
  const [newMsgIds, setNewMsgIds] = useState<Set<string>>(new Set());
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [storyOpen, setStoryOpen] = useState(false);
  const [modelOpen, setModelOpen] = useState(false);
  const [readingOpen, setReadingOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameValue, setRenameValue] = useState("");
  const [confirmNewVolume, setConfirmNewVolume] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [branchId, setBranchId] = useState<string | null>(null);
  const [menuMsgId, setMenuMsgId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editValue, setEditValue] = useState("");
  const [hiddenIds, setHiddenIds] = useState<string[]>([]);
  const [undo, setUndo] = useState<{ ids: string[]; title: string } | null>(null);
  const [thinkingOpen, setThinkingOpen] = useState<string[]>([]);
  const [thinkingSeconds, setThinkingSeconds] = useState<Record<string, number>>({});
  const [scrubHighlightId, setScrubHighlightId] = useState<string | null>(null);
  const scrubTimerRef = useRef<number | null>(null);
  // UI6-2：首次进入故事对话的 3 步引导（-1=不显示）
  const [tipStep, setTipStep] = useState(-1);
  // UI6-4：生成超过 20 秒时给出“有点慢”的提示与停止入口
  const [waitSlow, setWaitSlow] = useState(false);
  // 停止前确认：手机上停止按钮和发送键同一个位置，避免手指一滑就把生成掐掉
  const [stopConfirm, setStopConfirm] = useState(false);
  const [bookPulse, setBookPulse] = useState(false);
  const bookPulseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const thinkStartRef = useRef<Record<string, number>>({});
  const undoRef = useRef<{ ids: string[]; timer: number; unregister: () => void } | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const jumpTimerRef = useRef<number | null>(null);
  const streamWasRef = useRef(false);
  const longPressRef = useRef<{ timer: number; id: string } | null>(null);

  // 规范 UR2：5 秒撤销期内离开（切会话/回书架/关窗口）时，把待删除项立刻写进数据库
  useEffect(() => {
    const flushPendingDelete = () => {
      const pending = undoRef.current;
      if (!pending) return;
      window.clearTimeout(pending.timer);
      undoRef.current = null;
      pending.unregister();
      void commitDeleteMessages(pending.ids);
    };
    window.addEventListener("beforeunload", flushPendingDelete);
    return () => {
      window.removeEventListener("beforeunload", flushPendingDelete);
      flushPendingDelete();
    };
  }, [commitDeleteMessages, activeSession?.id]);

  // 会话身份（分类展示）只看 kind：isChat 决定文案、改名范围、新手提示；排版由 format 决定
  const profile = sessionProfile(activeSession, null);
  const isChat = (activeSession?.kind ?? "adventure") === "blank";
  const hasFormat = profile.format;
  const heroIntroForSession =
    !isChat && pendingHeroIntro && activeSession && pendingHeroIntro.sessionId === activeSession.id
      ? pendingHeroIntro
      : null;
  const heroIntroActive = !!heroIntroForSession;

  // 切换会话时释放上一会话的思考计时/展开状态，避免长期切换会话后内存缓慢增长
  useEffect(() => {
    thinkStartRef.current = {};
    setThinkingSeconds({});
    setThinkingOpen([]);
    setScrubHighlightId(null);
    if (scrubTimerRef.current !== null) {
      window.clearTimeout(scrubTimerRef.current);
      scrubTimerRef.current = null;
    }
  }, [activeSession?.id]);

  useEffect(() => () => {
    if (bookPulseTimerRef.current) clearTimeout(bookPulseTimerRef.current);
    if (scrubTimerRef.current !== null) window.clearTimeout(scrubTimerRef.current);
  }, []);

  // 上下文占用：与「快满了」提示、整理判定同一口径；只在条数/流式结束/切会话/换模型时重算
  const occupancy = useMemo(() => {
    if (!activeSession || activeSession.locked) return null;
    const used = estimateOccupancyTokens(activeSession, messages);
    const total = getContextWindowTokens();
    if (total <= 0) return null;
    return { used, total, pct: ringPct(used, total) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSession?.id, activeSession?.locked, messages.length, streaming, activeModel]);
  // 正文基础字号：novel 原样、chat 由 MessageBody 自己 −2
  const baseFontSize = FONT_SIZE_MAP[messageFontSize] || 15;
  const fontSize = baseFontSize - 2;
  const volumeNo = activeSession?.chainIndex && activeSession.chainIndex > 0 ? activeSession.chainIndex : 1;
  const readOnly = !!activeSession?.locked;

  const group = useMemo(() => {
    if (!activeSession) return null;
    const groups = groupSessions(sessions, favorites);
    return groups.find((g) => g.key === (activeSession.chainId ?? activeSession.id)) ?? null;
  }, [activeSession, sessions, favorites]);

  const volumes = useMemo(
    () => (group ? group.volumes.map((v) => ({ session: v, volumeNo: v.chainIndex ?? 1 })) : []),
    [group],
  );

  const openingActive = !!messages.find((m) => m.opening);
  const visible = useMemo(
    () => messages.filter((m) => !m.opening && !hiddenIds.includes(m.id)),
    [messages, hiddenIds],
  );
  const lastAssistantId = useMemo(() => {
    for (let i = visible.length - 1; i >= 0; i--) if (visible[i].role === "assistant") return visible[i].id;
    return null;
  }, [visible]);

  const latestScene = useMemo<SceneAnalysis | null>(() => {
    for (let i = visible.length - 1; i >= 0; i--) {
      const m = visible[i];
      if (m.role === "assistant" && m.sceneAnalysis) {
        const a = parseSceneAnalysis(m.sceneAnalysis);
        if (a) return a;
      }
    }
    return null;
  }, [visible]);

  // 推荐 / 章节属于「排版」能力：聊天打开排版后也会出
  const suggestions = hasFormat ? latestScene?.suggestions ?? [] : [];
  const hasVisibleWriting = visible.some((m) => m.role === "assistant" && m.content.trim());
  // 开局标记可能长期保留，只有“还没写出正文”时才算正在开局
  const openingPending = openingActive && !hasVisibleWriting;
  // 已经报了错（连不上服务 / 密钥失效）就不再显示“构思中”，只保留错误卡片
  const hasErrorMsg = visible.some((m) => !!m.error);
  // 思考正在流式产出：这时候别再跳"太慢了"的提示，否则一边在思考一边被说卡
  const thinkingActive = streaming && !!visible.find((m) => m.id === lastAssistantId)?.thinking;

  // 章节分割线要按顺序累计，先算好再交给行组件，使用 WeakMap 缓存避免流式期间反复 JSON.parse 全量历史
  const chapterRows = useMemo(() => {
    let lastChapter: string | null = null;
    let lastChapterNo = 0;
    return visible.map((m) => {
      let chapterTitle: string | null = null;
      if (hasFormat && m.role === "assistant" && m.sceneAnalysis) {
        const title = cachedChapterTitle(m);
        if (title && title !== lastChapter) {
          lastChapter = title;
          lastChapterNo += 1;
          chapterTitle = title;
        }
      }
      return { m, chapterNo: lastChapterNo, chapterTitle };
    });
  }, [visible, hasFormat]);

  // 右边缘滑动预览的轻量索引（WeakMap 复用已解析短摘录，零缓存膨胀、零上下文影响）
  const replyAnchors = useMemo(
    () => buildReplyAnchors(visible, { hasFormat }),
    [visible, hasFormat],
  );

  const handleScrubJump = useCallback((msgId: string) => {
    const el = scrollRef.current?.querySelector<HTMLElement>(`[data-msg-id="${msgId}"]`);
    if (!el) return;
    followBottomRef.current = false;
    el.scrollIntoView({ block: "start", behavior: "auto" });
    // 屏外消息使用 content-visibility: auto，首帧切进视口后高度会结算，下一帧再校准一次落点
    requestAnimationFrame(() => {
      const latest = scrollRef.current?.querySelector<HTMLElement>(`[data-msg-id="${msgId}"]`);
      latest?.scrollIntoView({ block: "start", behavior: "auto" });
    });
    setScrubHighlightId(msgId);
    if (scrubTimerRef.current !== null) window.clearTimeout(scrubTimerRef.current);
    scrubTimerRef.current = window.setTimeout(() => {
      scrubTimerRef.current = null;
      setScrubHighlightId(null);
    }, 1600);
  }, []);

  // 行内回调走 ref：行组件的 props 里只留原始值，流式期间历史行 props 不变
  const rowApiRef = useRef<MessageRowApi | null>(null);

  // UI6-2：AI 写完开局后，首次进入时依次提示推荐 / 故事设定 / 重写
  useEffect(() => {
    if (chatTipsSeen || tipStep >= 0 || heroIntroActive) return;
    if (!onChatRoute || isChat || loadingMessages || openingPending || streaming) return;
    if (!hasVisibleWriting) return;
    // 没有推荐可指向时，从“故事设定”开始
    const first = suggestions.length > 0 ? 0 : 1;
    const t = window.setTimeout(() => setTipStep(first), 700);
    return () => window.clearTimeout(t);
  }, [chatTipsSeen, tipStep, heroIntroActive, onChatRoute, isChat, loadingMessages, openingPending, streaming, hasVisibleWriting, suggestions.length]);

  const finishChatTips = () => {
    setTipStep(-1);
    setChatTipsSeen(true);
  };

  useEffect(() => {
    // 正在思考（思考内容在陆续输出）时不算"卡住"，不提示等待过久
    if (thinkingActive) {
      setWaitSlow(false);
      return;
    }
    if (!(busy || openingPending || streaming)) {
      setWaitSlow(false);
      return;
    }
    const t = window.setTimeout(() => setWaitSlow(true), 20000);
    return () => window.clearTimeout(t);
  }, [busy, openingPending, streaming, thinkingActive]);

  /** UI6-4：停止后告诉用户写出了多少，而不是无声结束 */
  const handleStop = () => {
    const lastA = [...messages].reverse().find((m) => m.role === "assistant");
    const kept = !!lastA?.content?.trim();
    setWaitSlow(false);
    setStopConfirm(false);
    stopStreaming();
    notify(kept ? "已停止，保留了写出的部分" : "已停止");
  };

  /** 防误触：点停止（含“先停下”）先弹确认，键盘 Esc 仍直接停 */
  const requestStop = () => {
    if (!(busy || streaming)) return;
    setStopConfirm(true);
  };

  // 生成自然结束（或被确认停止）后收起确认条
  useEffect(() => {
    if (!(busy || streaming)) setStopConfirm(false);
  }, [busy, streaming]);
  const nextChatTip = () => {
    if (tipStep >= 2) finishChatTips();
    else setTipStep(tipStep + 1);
  };

  // UI6-7：Esc 关闭生成；有弹层/面板/菜单时让它们先处理，不误停正文
  useEffect(() => {
    if (!busy) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (document.querySelector(".nx-panel, .nx-sheet, .nx-msg-menu, .nx-plusmenu, [role='dialog']")) return;
      e.preventDefault();
      const lastA = [...messages].reverse().find((m) => m.role === "assistant");
      setWaitSlow(false);
      stopStreaming();
      notify(lastA?.content?.trim() ? "已停止，保留了写出的部分" : "已停止");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, messages, stopStreaming, notify]);
  const provider = providers.find((p) => p.id === activeProviderId);
  const supportsImages = modelSupportsImages(provider, activeModel);
  const toolsUnsupported = !!provider?.toolsUnsupportedModels?.includes(activeModel);
  const thinkingSupported = !!provider && !!activeModel && modelCaps(provider, activeModel).thinking;
  // 思考档位：旧数据按 thinkingEnabled 换算；缺省走设置里的默认档位
  const thinkingLevel = normalizeThinkingLevel(
    activeSession?.thinkingLevel ?? activeSession?.thinkingEnabled ?? ui.defaultThinkingLevel,
  );
  const webSearchOn = activeSession
    ? activeSession.webSearchOn === undefined || activeSession.webSearchOn === null
      ? ui.webSearchOn || profile.webSearchDefault
      : !!activeSession.webSearchOn
    : ui.webSearchOn;

  // 思考计时：流式开始时记起点，结束时结算秒数（只存内存）
  useEffect(() => {
    if (!streaming || !lastAssistantId) return;
    const msg = messages.find((m) => m.id === lastAssistantId);
    if (!msg?.thinking) return;
    if (!thinkStartRef.current[lastAssistantId]) thinkStartRef.current[lastAssistantId] = Date.now();
  }, [streaming, lastAssistantId, messages]);

  // 思考过程中每秒重渲染一次，让"正在构思 12s"真的在走秒
  const [thinkTick, setThinkTick] = useState(0);
  useEffect(() => {
    if (!thinkingActive) return;
    const t = window.setInterval(() => setThinkTick((n) => n + 1), 1000);
    return () => window.clearInterval(t);
  }, [thinkingActive]);

  /** 当前这一条的思考秒数（进行中走秒，结束后定格） */
  const thinkSecondsOf = (id: string) => {
    if (thinkingSeconds[id] !== undefined) return thinkingSeconds[id];
    const start = thinkStartRef.current[id];
    if (!start) return undefined;
    void thinkTick;
    return Math.max(0, Math.floor((Date.now() - start) / 1000));
  };

  useEffect(() => {
    if (streaming) return;
    for (const [id, start] of Object.entries(thinkStartRef.current)) {
      if (thinkingSeconds[id] === undefined) {
        setThinkingSeconds((prev) => ({ ...prev, [id]: Math.max(1, Math.round((Date.now() - start) / 1000)) }));
      }
    }
  }, [streaming, thinkingSeconds]);

  // 滚到底部
  const stickToBottom = useCallback(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, []);

  // 对话层离开后在页面上隐藏，隐藏期间 scrollHeight 读不到真实高度，
  // 所以显式记下位置，回来时在 useLayoutEffect 里恢复（不能依赖浏览器）。
  const chatScrollMemo = useRef({ top: 0, atBottom: true, streaming: false });
  // 上一次 effect 时是否在对话页：只在「离开」「回来」那一刻记录 / 恢复。
  // 一直停在对话页时，开始或结束生成（streaming 变化）不能再恢复一次，
  // 否则会把滚动拉回上次离开对话页时的位置（表现为每次回复完都跳回开局那段）。
  const wasOnChatRouteRef = useRef(false);
  // 流式传输开始先不跟随，等用户手动滑到底部（长内容）才跟
  const followBottomRef = useRef(false);
  // 贴底写入合并到帧：同一帧只写一次 scrollTop，避免流式期间反复强制排版
  const bottomRafRef = useRef<number | null>(null);
  const handleChatScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (heroIntroActive || openingPending) {
      followBottomRef.current = false;
      return;
    }
    followBottomRef.current = el.scrollTop > 0 && el.scrollHeight - el.scrollTop - el.clientHeight < 60;
  }, [heroIntroActive, openingPending]);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    const wasOnChatRoute = wasOnChatRouteRef.current;
    wasOnChatRouteRef.current = onChatRoute;
    if (!el) return;
    if (!onChatRoute) {
      if (wasOnChatRoute) {
        chatScrollMemo.current = {
          top: el.scrollTop,
          atBottom: el.scrollHeight - el.scrollTop - el.clientHeight < 120,
          streaming,
        };
      }
      return;
    }
    if (wasOnChatRoute) return;
    const m = chatScrollMemo.current;
    const isOpening = heroIntroActive || openingPending;
    const toBottom = !isOpening && !streaming && m.atBottom;
    el.scrollTop = isOpening ? 0 : toBottom ? el.scrollHeight : m.top;
    followBottomRef.current = false;
  }, [onChatRoute, streaming, heroIntroActive, openingPending]);

  // 流式一旦开始，先暂停自动跟随，让用户停在当前视野 / 开局提示位置
  useEffect(() => {
    if (streaming || heroIntroActive || openingPending) {
      followBottomRef.current = false;
    }
  }, [streaming, heroIntroActive, openingPending]);

  // M3-6：新到的最后几条播一次进场；载入历史、切会话都不播
  useEffect(() => {
    if (loadingMessages) return;
    const ids = messages.map((m) => m.id);
    const sid = activeSession?.id ?? null;
    if (sid !== seenSessionRef.current) {
      // 切会话（或首次进入）：把当前这批当基线，并标记「首次加载已结束」
      seenSessionRef.current = sid;
      seenMsgIdsRef.current = new Set(ids);
      firstLoadDoneRef.current = true;
      if (newMsgIds.size) setNewMsgIds(new Set());
      return;
    }
    const fresh = diffNewIds(seenMsgIdsRef.current, ids, undefined, firstLoadDoneRef.current);
    seenMsgIdsRef.current = new Set(ids);
    if (fresh.length) setNewMsgIds((cur) => new Set([...cur, ...fresh]));
  }, [messages, loadingMessages, activeSession, newMsgIds.size]);

  // M2b-3.6：告诉过渡控制“现在打开的是哪本书、消息是否已经加载完”
  useLayoutEffect(() => {
    setChatReady(activeSession ? storyGroupKey(activeSession) : null, !!onChatRoute && !loadingMessages);
  }, [activeSession, loadingMessages, onChatRoute]);

  // M2b：正在生成回复时不做共享元素过渡（过渡期间画面是静止截图）
  useEffect(() => {
    setChatBusy(streaming || busy);
  }, [streaming, busy]);

  // 正文变化（含流式每帧变长）时跟进到底：只在用户还贴着底时才跟，手动上滑就不抢滚动
  useEffect(() => {
    if (loadingMessages) return;    // 对话页隐藏时滚动没有意义（高度也不对），统一交给上面的恢复逻辑
    if (!onChatRoute) return;
    const el = scrollRef.current;
    if (!el) return;
    if (!followBottomRef.current) return;   // 用户已经上滑走开：保持他看的位置，不再跟随
    // 同一帧最多写一次：流式每帧正文变长都会进这个 effect，逐次同步写会反复强制排版
    if (bottomRafRef.current !== null) return;
    bottomRafRef.current = requestAnimationFrame(() => {
      bottomRafRef.current = null;
      const box = scrollRef.current;
      if (!box || !followBottomRef.current) return;
      if (Math.abs(box.scrollTop + box.clientHeight - box.scrollHeight) < 1) return;
      box.scrollTop = box.scrollHeight;
    });
  }, [messages, streaming, loadingMessages, onChatRoute]);

  useEffect(() => () => {
    if (bottomRafRef.current !== null) cancelAnimationFrame(bottomRafRef.current);
  }, []);

  // 生成开始就把长按残留清掉：生成中被按住的正文会留下一条待弹菜单，
  // MessageActions 在 streaming 期间不渲染，于是「输出完」那一刻弹层才冒出来（看着像自己弹的）
  useEffect(() => {
    if (!streaming) return;
    if (longPressRef.current) window.clearTimeout(longPressRef.current.timer);
    longPressRef.current = null;
    setMenuMsgId(null);
  }, [streaming]);

  // 生成结束后仅在用户原本跟底时才补贴底；流式开始未跟随时不抢滚
  useEffect(() => {
    if (streaming || loadingMessages || !onChatRoute || !followBottomRef.current) return;
    const el = scrollRef.current;
    if (!el) return;
    const id = window.setTimeout(() => {
      if (!followBottomRef.current) return;
      const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 200;
      if (nearBottom) el.scrollTop = el.scrollHeight;
    }, 120);
    return () => window.clearTimeout(id);
  }, [streaming, loadingMessages, onChatRoute]);

  // M4-3：键盘弹出/收起时，原本停在底部的仍然贴着底部（不额外跳一次）
  useEffect(() => {
    return subscribeKeyboard(() => {
      const el = scrollRef.current;
      if (!el) return;
      const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
      if (nearBottom) stickToBottom();
    });
  }, [stickToBottom]);
  // 收尾再贴一次：流式结束后组件可能因工具栏/推荐位出现而重排，
  // 浏览器滚动锚定会留下几十到几百像素的缺口。只在原本就跟底时补。
  useEffect(() => {
    const was = streamWasRef.current;
    streamWasRef.current = streaming;
    if (was && !streaming && followBottomRef.current) {
      const raf = requestAnimationFrame(() => stickToBottom());
      return () => cancelAnimationFrame(raf);
    }
  }, [streaming, stickToBottom]);
  // 搜索跳转：滚到目标消息并短暂高亮
  useEffect(() => {
    if (!targetMessageId) return;
    const el = scrollRef.current?.querySelector<HTMLElement>(`[data-msg-id="${targetMessageId}"]`);
    if (el) {
      el.scrollIntoView({ block: "center" });
      // 高亮 class 由 targetMessageId 渲染（nx-msg-highlight），保留 2 秒再清；
      // 立即清 target 会在下一帧把高亮冲掉，用户根本看不到。
      if (jumpTimerRef.current) window.clearTimeout(jumpTimerRef.current);
      jumpTimerRef.current = window.setTimeout(() => {
        jumpTimerRef.current = null;
        clearTargetMessage();
      }, 2000);
    }
    return () => {
      if (jumpTimerRef.current) window.clearTimeout(jumpTimerRef.current);
    };
  }, [targetMessageId, clearTargetMessage]);

  // Android 返回：面板/菜单逐层关闭，最后回书架
  useEffect(() =>
    registerBackHandler(() => {
      // 对话页在别的页面上隐藏时，别让它的面板偷走返回键
      if (!onChatRoute) return false;
      if (readingOpen) {
        setReadingOpen(false);
        return true;
      }
      if (storyOpen) {
        setStoryOpen(false);
        return true;
      }
      if (modelOpen) {
        setModelOpen(false);
        return true;
      }
      if (renameOpen) {
        setRenameOpen(false);
        return true;
      }
      if (menuMsgId) {
        setMenuMsgId(null);
        return true;
      }
      // 路由级返回交给 AppShell：否则设置/连接等覆盖层打开时，会被这里抢先退回书架
      return false;
    }),
  [storyOpen, modelOpen, readingOpen, renameOpen, menuMsgId, setSimpleRoute, onChatRoute]);

  const handleSend = (rawText: string) => {
    if (!activeSession || busy || readOnly) return;
    const text = rawText.trim();
    const images = attachments.filter((a) => a.type === "image").map((a) => a.dataUrl);
    const files = attachments.filter((a) => a.type === "file").map((a) => ({ name: a.name, content: a.dataUrl }));
    if (!text && images.length === 0 && files.length === 0) return;
    // 自由聊天自动标题（规范 UI4-8）：第一条用户消息发出后，把默认标题改成前 16 个字
    if (isChat && messages.filter((m) => m.role === "user").length === 0) {
      const t = activeSession.title.trim();
      if (!t || t === "新的聊天" || t === "新聊天" || t === "空白会话") {
        const next = (text || "带附件的一次聊天").slice(0, 16);
        rename(activeSession.id, next);
      }
    }
    // 发送后不抢滚（流式开始先不跟随）
    followBottomRef.current = false;
    setAttachments([]);
    void sendMessage(text || "（见附件）", images.length ? images : undefined, files.length ? files : undefined);
  };

  const handleSuggest = (text: string) => {
    if (busy || readOnly) return;
    followBottomRef.current = false;
    void sendMessage(text);
  };

  const handleSaveRename = () => {
    if (!activeSession) return;
    const v = renameValue.trim();
    if (!v) return;
    if (!isChat && group && group.volumes.length > 1) renameGroup(group.key, v);
    else rename(activeSession.id, v);
    setRenameOpen(false);
  };

  const handleDeleteMessage = (id: string) => {
    // 上一次的待删除项先立即提交（批量删除时不丢）
    if (undoRef.current) {
      window.clearTimeout(undoRef.current.timer);
      undoRef.current.unregister();
      void commitDeleteMessages(undoRef.current.ids);
      undoRef.current = null;
    }
    // 规范 UR2：删除按成对规则一起隐藏（删 AI 回复时连同前一条用户消息），撤销一起恢复
    const ids = getDeletePairIds(id);
    setHiddenIds((h) => Array.from(new Set([...h, ...ids])));
    setUndo({ ids, title: "这条消息" });
    const unregister = registerPendingWrite(`message:${ids.join(",")}`, () => commitDeleteMessages(ids));
    const timer = window.setTimeout(() => {
      undoRef.current = null;
      setUndo(null);
      unregister();
      void commitDeleteMessages(ids);
    }, 5000);
    undoRef.current = { ids, timer, unregister };
  };

  const handleUndoDelete = () => {
    if (!undoRef.current) return;
    const ids = undoRef.current.ids;
    window.clearTimeout(undoRef.current.timer);
    undoRef.current.unregister();
    undoRef.current = null;
    setHiddenIds((h) => h.filter((x) => !ids.includes(x)));
    setUndo(null);
  };

  const handleDeleteStory = () => {
    if (!activeSession) return;
    const key = activeSession.chainId ?? activeSession.id;
    const ids = removeGroup(key);
    setDeleting(false);
    if (ids.length === 0) return;
    setPendingGroupUndo({ ids, key, title: activeSession.title, hadFavorite: !!group?.favorite });
    setSimpleRoute("home");
  };

  const handleExport = async () => {
    if (!group) return;
    try {
      const path = await exportStoryToFile(group.title, group.volumes.map((v) => ({ session: v, volumeNo: v.chainIndex ?? 1 })));
      if (path) notify("已导出");
    } catch (e) {
      notify(`导出失败：${String(e)}`);
    }
  };

  const startLongPress = (id: string) => {
    // 生成中不接长按：手指按在正文上读/想停时，450ms 一到就会弹出消息菜单，
    // 看起来像"回复成功后自己弹出来的"（正文在流式刷新，按压也容易被判成长按）
    if (streaming || busy) return;
    longPressRef.current = {
      id,
      timer: window.setTimeout(() => setMenuMsgId(id), 450),
    };
  };
  const endLongPress = () => {
    if (longPressRef.current) window.clearTimeout(longPressRef.current.timer);
    longPressRef.current = null;
  };

  if (!activeSession) {
    return (
        <div className="nx-chat" data-vt-chat="surface">
        <div className="nx-chat-head">
          <div className="nx-chat-head-row">
            <button type="button" className="nx-iconbtn" onClick={() => setSimpleRoute("home")} aria-label="返回书架">
              <X size={18} />
            </button>
            <div className="nx-chat-head-title"><span className="nx-chat-title" data-vt-chat="title">没有打开的故事</span></div>
          </div>
        </div>
        <div className="nx-chat-empty">回书架挑一本书，或者开始一个新故事。</div>
      </div>
    );
  }

  const menuItemsFor = (m: Message) => {
    if (m.role === "user") {
      return [
        { label: "改一下再发", onClick: () => { setEditingId(m.id); setEditValue(m.content); } },
        {
          label: "复制",
          onClick: () => {
            void writeClipboard(m.content).then((ok) => notify(ok ? "已复制" : "复制失败"));
          },
        },
        { label: "删除", danger: true, onClick: () => handleDeleteMessage(m.id) },
      ];
    }
    return [
      {
        label: "复制",
        onClick: () => {
          void writeClipboard(m.content).then((ok) => notify(ok ? "已复制" : "复制失败"));
        },
      },
      { label: "改这段", onClick: () => { setEditingId(m.id); setEditValue(m.content); } },
      {
        label: "重新生成",
        disabled: streaming,
        note: "用这一条之前的对话，让 AI 重写这一条。",
        onClick: () => void regenerate(m.id),
      },
      {
        label: "从这里分出新故事线",
        note: "把到这里为止的内容复制成一条新的故事线，原来的故事不受影响。",
        onClick: () => setBranchId(m.id),
      },
      { label: "删除", danger: true, onClick: () => handleDeleteMessage(m.id) },
    ];
  };

  rowApiRef.current = {
    regenerate: (id) => void regenerate(id),
    onErrorAction: (action, id) => {
      if (action === "retry") void regenerate(id);
      else if (action === "reenterKey") openSettings("chat");
      else if (action === "switchModel" || action === "switchVisionModel") setModelOpen(true);
      else if (action === "topup") {
        const url = topupUrlOf(provider?.type);
        if (url) void openExternalUrl(url);
      }
    },
    setMenuOpen: setMenuMsgId,
    setEditingId,
    setEditValue,
    editAndSend: (id, value) => void editAndSend(id, value),
    editMessage: (id, value) => void editMessage(id, value),
    toggleThink: (id, open) => setThinkingOpen((o) => (open ? o.filter((x) => x !== id) : [...o, id])),
    thinkSecondsOf,
    menuItemsFor,
    startLongPress,
    endLongPress,
    clearNew: (id) => setNewMsgIds((cur) => {
      const n = new Set(cur);
      n.delete(id);
      return n;
    }),
    handleSuggest,
  };

  return (
    <div className="nx-chat" data-vt-chat="surface">
      <ChatHeader
        session={activeSession}
        volumes={volumes}
        isChat={isChat}
        onBack={() => setSimpleRoute("home")}
        onRenameRequest={() => {
          setRenameValue(activeSession.title);
          setRenameOpen(true);
        }}
        onSwitchVolume={(id) => setActive(id)}
        onOpenReading={() => setReadingOpen(true)}
        onOpenSetup={() => setStoryOpen(true)}
        bookPulse={bookPulse}
        occupancy={occupancy}
        canCompress={hasFormat && !compressing}
        onNewVolume={() => setConfirmNewVolume(true)}
        tipStep={tipStep}
      />

      <ReadingSheet
        open={readingOpen}
        session={activeSession}
        styleBlank={profile.styleBlank}
        onClose={() => setReadingOpen(false)}
        onOpenSetup={() => { setReadingOpen(false); setStoryOpen(true); }}
        onOpenModel={() => { setReadingOpen(false); setModelOpen(true); }}
        onNewVolume={() => { setReadingOpen(false); setConfirmNewVolume(true); }}
        onRename={() => { setReadingOpen(false); setRenameValue(activeSession.title); setRenameOpen(true); }}
        onSearch={() => { setReadingOpen(false); setSearchOpen(true); }}
        onExport={() => { setReadingOpen(false); void handleExport(); }}
        onOpenSettings={() => { setReadingOpen(false); openSettings("chat"); }}
        onDelete={() => { setReadingOpen(false); setDeleting(true); }}
        isChat={isChat}
      />

      <SearchPanel open={searchOpen} onClose={() => setSearchOpen(false)} />

      {compressing && (
        <div className="nx-chat-progress">
          <span data-motion-essential className="nx-chat-progress-dot" />
          <span>
            正在整理成第 {volumeNo + 1} 卷……{compressStage === "extracting" ? "（记录角色中）" : compressStage === "summarizing" ? "（生成摘要中）" : ""}
          </span>
          <button type="button" className="nx-link" onClick={stopCompress}>停止</button>
        </div>
      )}

      <div className="nx-chat-stage">
        <div className="nx-chat-scroll" ref={scrollRef} data-chat-scroll onScroll={handleChatScroll}>
          <div className="nx-chat-body">
            {volumeNo > 1 && <div className="nx-vol-divider">第 {volumeNo} 卷</div>}

            {loadingMessages && <p className="nx-muted nx-chat-loading">正在载入……</p>}

            {!loadingMessages && visible.length === 0 && !openingActive && (
              <div className="nx-chat-empty">
                {isChat ? (
                  <>
                    <h2>{FREE_CHAT_EMPTY_TITLE}</h2>
                    <p>{FREE_CHAT_EMPTY_SUB}</p>
                  </>
                ) : (
                  <>
                    <h2>故事开始了</h2>
                    <p>写下你接下来要做的事，或者直接点推荐</p>
                  </>
                )}
              </div>
            )}

            {chapterRows.map(({ m, chapterNo, chapterTitle }, index) => (
              <MessageRow
                key={m.id}
                m={m}
                api={rowApiRef}
                isLast={m.id === lastAssistantId}
                streaming={streaming}
                busy={busy}
                hasFormat={hasFormat}
                highlight={targetMessageId === m.id && targetKeyword ? targetKeyword : ""}
                jumped={scrubHighlightId === m.id}
                isNew={newMsgIds.has(m.id)}
                menuOpen={menuMsgId === m.id}
                editing={editingId === m.id}
                editValue={editingId === m.id ? editValue : ""}
                thinkOpen={thinkingOpen.includes(m.id)}
                fontSize={fontSize}
                baseFontSize={baseFontSize}
                tipStep={m.id === lastAssistantId ? tipStep : -1}
                suggestions={m.id === lastAssistantId ? suggestions : EMPTY_SUGGESTIONS}
                chapterNo={chapterNo}
                chapterTitle={chapterTitle}
                skipLayout={index < chapterRows.length - 3}
              />
            ))}

            {/* 占位消息本身已经在冒打字点（"AI 正在构思"），这里只在没有占位消息时兜底一条，
                否则开局会同时出现两条一模一样的提示 */}
            {openingPending && !hasErrorMsg && !(streaming || busy) && (
              <div className="nx-opening">
                <span data-motion-essential className="nx-opening-spinner" />
                AI 正在构思……
                {waitSlow && <span className="nx-wait-slow">有点慢，请再等一会儿</span>}
              </div>
            )}
          </div>
        </div>
        <ChatScrubRail anchors={replyAnchors} scrollRef={scrollRef} onJump={handleScrubJump} />
      </div>

      {longStoryHint && longStoryHint.sessionId === activeSession.id && hasFormat && !compressing && (
        <div className="nx-longtip">
          <span>{COMPRESS_HINT_TEXT[longStoryHint.kind]}</span>
          <div className="nx-longtip-ops">
            <button
              type="button"
              className="nx-btn nx-btn--primary"
              onClick={() => {
                useUIStore.getState().setLongStoryHint(null);
                void runCompression(activeSession.id);
              }}
            >
              整理成新卷
            </button>
            <button
              type="button"
              className="nx-btn"
              onClick={() => declineCompressHint(activeSession.id, longStoryHint.kind)}
            >
              以后再说
            </button>
          </div>
        </div>
      )}

      {waitSlow && !hasErrorMsg && !thinkingActive && (busy || openingPending) && (
        <Toast open={!!waitSlow} className="nx-slowbar" role="status">
          <span>还在想，网络或 AI 服务可能有点慢……</span>
          <button type="button" className="nx-linkbtn" onClick={requestStop}>先停下</button>
        </Toast>
      )}

      {stopConfirm && (busy || streaming) && (
        <div className="nx-stopconfirm" role="alertdialog" aria-label="停止生成">
          <span className="nx-stopconfirm-txt">要停在这里吗？已经写出的内容会保留，接着写也能续上。</span>
          <div className="nx-stopconfirm-ops">
            <button type="button" className="nx-stopconfirm-cancel" onClick={() => setStopConfirm(false)}>继续写</button>
            <button type="button" className="nx-stopconfirm-ok" onClick={handleStop}>停止</button>
          </div>
        </div>
      )}

      <Composer
        key={activeSession.id}
        isChat={isChat}
        onSend={handleSend}
        onStop={requestStop}
        busy={busy}
        disabled={readOnly || compressing}
        attachments={attachments}
        onAttachmentsChange={setAttachments}
        webSearchOn={webSearchOn}
        onToggleWebSearch={(on) => setSessionWebSearch(activeSession.id, on)}
        supportsImages={supportsImages}
        toolsUnsupported={toolsUnsupported}
        thinkingSupported={thinkingSupported}
        thinkingLevel={thinkingLevel}
        onSetThinkingLevel={(lv) => {
          if (activeSession) setThinkingLevel(activeSession.id, lv);
        }}
        readOnly={readOnly}
        readOnlyVolume={volumeNo}
        onGoLatest={() => {
          const latest = group?.latest;
          if (latest) setActive(latest.id);
        }}
      />

      {tipStep >= 0 && (
        <ChatTips step={tipStep} onNext={nextChatTip} onSkip={finishChatTips} />
      )}

      <Toast open={!!undo} toastKey={undo?.title ?? ""} className="nx-toast" role="status">
        {undo && (
          <>
            <span>已删除「{undo.title}」</span>
            <button type="button" className="nx-toast-undo" onClick={handleUndoDelete}>撤销</button>
          </>
        )}
      </Toast>

      <Sheet
        open={renameOpen}
        onClose={() => setRenameOpen(false)}
        className="nx-sheet"
        maskClassName="nx-panel-mask"
        labelledBy="nr-rename-title"
      >
        <div className="nx-panel-head">
          <span id="nr-rename-title" className="nx-panel-title">重命名</span>
          <button type="button" className="nx-iconbtn" aria-label="关闭" onClick={() => setRenameOpen(false)}><X size={18} /></button>
        </div>
        <input
          className="nx-input nx-rename-input"
          value={renameValue}
          autoFocus
          onChange={(e) => setRenameValue(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") handleSaveRename(); }}
        />
        <div className="nx-sheet-ops">
          <button type="button" className="nx-btn" onClick={() => setRenameOpen(false)}>取消</button>
          <button type="button" className="nx-btn nx-btn--primary" onClick={handleSaveRename} disabled={!renameValue.trim()}>
            保存
          </button>
        </div>
      </Sheet>

      <ConfirmDialog
        open={!!deleting}
        title="删除这个故事"
        message="删除后会回到书架，5 秒内可以撤销。"
        confirmLabel="删除"
        cancelLabel="取消"
        onConfirm={handleDeleteStory}
        onCancel={() => setDeleting(false)}
      />

      <ConfirmDialog
        open={!!confirmNewVolume}
        title="整理成新卷"
        message="会把前面的剧情整理成新的一卷，原来的这一卷会变成只读。整理期间无法发送消息。"
        confirmLabel="开始整理"
        cancelLabel="取消"
        onConfirm={() => {
          setConfirmNewVolume(false);
          void runCompression(activeSession.id);
        }}
        onCancel={() => setConfirmNewVolume(false)}
      />

      <ConfirmDialog
        open={!!branchId}
        title="从这里分出新故事线"
        message="把到这里为止的内容复制成一条新的故事线，原来的故事不受影响。"
        confirmLabel="创建分支"
        cancelLabel="取消"
        onConfirm={() => {
          const id = branchId;
          setBranchId(null);
          if (id) void branchFromMessage(activeSession.id, id);
        }}
        onCancel={() => setBranchId(null)}
      />

      <StoryPanel open={storyOpen} session={activeSession} messages={messages} onClose={() => setStoryOpen(false)} />
      {heroIntroForSession && (
        <HeroIntroOverlay
          info={heroIntroForSession}
          onDocked={() => {
            setPendingHeroIntro(null);
            setBookPulse(true);
            if (bookPulseTimerRef.current) clearTimeout(bookPulseTimerRef.current);
            bookPulseTimerRef.current = setTimeout(() => setBookPulse(false), 420);
          }}
        />
      )}
      <ModelSheet open={modelOpen} session={activeSession} onClose={() => setModelOpen(false)} />
    </div>
  );
}
