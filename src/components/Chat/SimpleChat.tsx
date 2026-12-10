import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { X, RotateCcw, Sparkles } from "lucide-react";
import { useChat } from "@/hooks/useChat";
import { useSessionStore } from "@/stores/sessionStore";
import { useUIStore } from "@/stores/uiStore";
import { useProviderStore } from "@/stores/providerStore";
import { ErrorCard } from "./ErrorCard";
import { diffNewIds } from "@/lib/motion/newMessages";
import { subscribeKeyboard } from "@/lib/motion/keyboardInset";
import { openExternalUrl, topupUrlOf } from "@/lib/friendlyError";
import { StreamingText } from "./StreamingText";
import { MessageBody } from "./MessageBody";
import { sessionProfile } from "@/lib/sessionProfile";
import { ReadingSheet } from "./ReadingSheet";
import { MessageActions, previewSnippet } from "./MessageActions";
import { ctxHandler } from "@/lib/contextMenu";
import { ChatHeader } from "./ChatHeader";
import { storyGroupKey } from "@/lib/storyGroups";
import { setChatBusy, setChatReady } from "@/lib/motion/chatReady";
import { Composer } from "./Composer";
import { StoryPanel } from "./StoryPanel";
import { ChatTips } from "./ChatTips";
import { ModelSheet } from "./ModelSheet";
import type { Attachment } from "./AttachmentPicker";
import { ConfirmDialog } from "@/components/Layout/ConfirmDialog";
import { Sheet, Toast } from "@/components/motion";
import { parseSceneAnalysis, type SceneAnalysis } from "@/lib/sceneAnalyzer";
import { groupSessions } from "@/lib/storyGroups";
import { exportStoryToFile } from "@/lib/exportStory";
import { setPendingGroupUndo } from "@/lib/groupUndo";
import { stopCompress, runCompression } from "@/lib/contextCompress";
import { registerPendingWrite } from "@/lib/pendingWrites";
import { modelSupportsImages } from "@/lib/vision";
import { modelCaps } from "@/lib/modelCaps";
import { normalizeThinkingLevel } from "@/lib/thinkingParams";
import { registerBackHandler } from "@/lib/androidBack";
import { FREE_CHAT_EMPTY_TITLE, FREE_CHAT_EMPTY_SUB } from "@/components/Chat/freeChatCopy";
import type { Message } from "@/types";

const FONT_SIZE_MAP: Record<string, number> = { xs: 13, sm: 15, md: 17, lg: 19, xl: 21 };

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
  const compressPrompt = useUIStore((s) => s.compressPrompt);
  const compressPromptCallbacks = useUIStore((s) => s.compressPromptCallbacks);
  const notify = useUIStore((s) => s.notify);
  const chatTipsSeen = useUIStore((s) => s.chatTipsSeen);
  const setChatTipsSeen = useUIStore((s) => s.setChatTipsSeen);
  const onChatRoute = useUIStore((s) => s.simpleRoute === "chat");

  const providers = useProviderStore((s) => s.providers);
  const activeProviderId = useProviderStore((s) => s.activeProviderId);
  const activeModel = useProviderStore((s) => s.activeModel);

  const { messages, streaming, busy, loadingMessages, getDeletePairIds, commitDeleteMessages, regenerate, editMessage, editAndSend, sendMessage, stopStreaming } = useChat();

  const seenMsgIdsRef = useRef<Set<string>>(new Set());
  const seenSessionRef = useRef<string | null>(null);
  const firstLoadDoneRef = useRef(false);
  const [newMsgIds, setNewMsgIds] = useState<Set<string>>(new Set());
  const [input, setInput] = useState("");
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [storyOpen, setStoryOpen] = useState(false);
  const [modelOpen, setModelOpen] = useState(false);
  const [readingOpen, setReadingOpen] = useState(false);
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
  // UI6-2：首次进入故事对话的 3 步引导（-1=不显示）
  const [tipStep, setTipStep] = useState(-1);
  // UI6-4：生成超过 20 秒时给出“有点慢”的提示与停止入口
  const [waitSlow, setWaitSlow] = useState(false);
  // 停止前确认：手机上停止按钮和发送键同一个位置，避免手指一滑就把生成掐掉
  const [stopConfirm, setStopConfirm] = useState(false);
  const thinkStartRef = useRef<Record<string, number>>({});
  const undoRef = useRef<{ ids: string[]; timer: number; unregister: () => void } | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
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
  const visible = messages.filter((m) => !m.opening && !hiddenIds.includes(m.id));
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

  // UI6-2：AI 写完开局后，首次进入时依次提示推荐 / 故事设定 / 重写
  useEffect(() => {
    if (chatTipsSeen || tipStep >= 0) return;
    if (!onChatRoute || isChat || loadingMessages || openingPending || streaming) return;
    if (!hasVisibleWriting) return;
    // 没有推荐可指向时，从“故事设定”开始
    const first = suggestions.length > 0 ? 0 : 1;
    const t = window.setTimeout(() => setTipStep(first), 700);
    return () => window.clearTimeout(t);
  }, [chatTipsSeen, tipStep, onChatRoute, isChat, loadingMessages, openingPending, streaming, hasVisibleWriting, suggestions.length]);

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
  // 思考档位：旧数据按 thinkingEnabled 换算（true → auto，false → off）
  const thinkingLevel = normalizeThinkingLevel(activeSession?.thinkingLevel ?? activeSession?.thinkingEnabled ?? true);
  const webSearchOn = activeSession
    ? activeSession.webSearchOn === undefined || activeSession.webSearchOn === null
      ? isChat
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
  // 用户是否还在贴着底：贴底时为 true，手动上滑就置 false；流式期间据此决定要不要跟着正文往下走
  const followBottomRef = useRef(true);
  // 用 JSX 的 onScroll 记状态：native addEventListener 在组件挂载顺序不稳时会挂不上，
  // 表现为「流式里手动上滑还是被拉回底部」。
  const handleChatScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    followBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
  }, []);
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
      } else if (streaming) {
        // 隐藏期间开始生成：回来时直接到底
        chatScrollMemo.current.streaming = true;
      }
      return;
    }
    if (wasOnChatRoute) return;
    const m = chatScrollMemo.current;
    // 离开时就在底部、或者当时还在流式输出（期间可能来了新内容）→ 直接回到底部
    const toBottom = m.atBottom || m.streaming;
    el.scrollTop = toBottom ? el.scrollHeight : m.top;
    followBottomRef.current = toBottom;
  }, [onChatRoute, streaming]);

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
    if (followBottomRef.current) {
      el.scrollTop = el.scrollHeight;
      followBottomRef.current = true;
    } else if (streaming) {
      // 用户已经上滑走开：保持他看的位置，不再跟随
      return;
    }
  }, [messages, streaming, loadingMessages, onChatRoute]);

  // 生成开始就把长按残留清掉：生成中被按住的正文会留下一条待弹菜单，
  // MessageActions 在 streaming 期间不渲染，于是「输出完」那一刻弹层才冒出来（看着像自己弹的）
  useEffect(() => {
    if (!streaming) return;
    if (longPressRef.current) window.clearTimeout(longPressRef.current.timer);
    longPressRef.current = null;
    setMenuMsgId(null);
  }, [streaming]);

  // 生成结束后等布局稳定再贴一次底（正文块最后一帧会补高度，否则会停在半截/被顶上去）
  useEffect(() => {
    if (streaming || loadingMessages || !onChatRoute) return;
    const el = scrollRef.current;
    if (!el) return;
    const id = window.setTimeout(() => {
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
  // 搜索跳转：滚到目标消息并短暂高亮
  useEffect(() => {
    if (!targetMessageId) return;
    const el = scrollRef.current?.querySelector<HTMLElement>(`[data-msg-id="${targetMessageId}"]`);
    if (el) {
      el.scrollIntoView({ block: "center" });
      clearTargetMessage();
      el.classList.add("nx-msg-jump");
      window.setTimeout(() => el.classList.remove("nx-msg-jump"), 2000);
    }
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

  const handleSend = () => {
    if (!activeSession || busy || readOnly) return;
    const text = input.trim();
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
    setInput("");
    // 主动发送＝要看新内容，恢复跟随
    followBottomRef.current = true;
    setAttachments([]);
    void sendMessage(text || "（见附件）", images.length ? images : undefined, files.length ? files : undefined);
  };

  const handleSuggest = (text: string) => {
    if (busy || readOnly) return;
    // 点推荐和主动发送一样：要看新内容，恢复跟随
    followBottomRef.current = true;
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
            void navigator.clipboard.writeText(m.content);
            notify("已复制");
          },
        },
        { label: "删除", danger: true, onClick: () => handleDeleteMessage(m.id) },
      ];
    }
    return [
      {
        label: "复制",
        onClick: () => {
          void navigator.clipboard.writeText(m.content);
          notify("已复制");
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
      />

      <ReadingSheet
        open={readingOpen}
        onClose={() => setReadingOpen(false)}
        onOpenSetup={() => { setReadingOpen(false); setStoryOpen(true); }}
        onOpenModel={() => { setReadingOpen(false); setModelOpen(true); }}
        onNewVolume={() => { setReadingOpen(false); setConfirmNewVolume(true); }}
        onRename={() => { setReadingOpen(false); setRenameValue(activeSession.title); setRenameOpen(true); }}
        onExport={() => { setReadingOpen(false); void handleExport(); }}
        onDelete={() => { setReadingOpen(false); setDeleting(true); }}
        isChat={isChat}
      />

      {compressing && (
        <div className="nx-chat-progress">
          <span data-motion-essential className="nx-chat-progress-dot" />
          <span>
            正在整理成第 {volumeNo + 1} 卷……{compressStage === "extracting" ? "（记录角色中）" : compressStage === "summarizing" ? "（生成摘要中）" : ""}
          </span>
          <button type="button" className="nx-link" onClick={stopCompress}>停止</button>
        </div>
      )}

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

          {(() => {
            let lastChapter: string | null = null;
            let lastChapterNo = 0;
            return visible.map((m) => {
              const isLastAssistant = m.id === lastAssistantId;
              const highlight = targetMessageId === m.id && targetKeyword ? targetKeyword : "";

              let divider: React.ReactNode = null;
              if (m.role === "assistant" && m.sceneAnalysis && hasFormat) {
                const title = parseSceneAnalysis(m.sceneAnalysis)?.chapterTitle?.trim() || null;
                if (title && title !== lastChapter) {
                  lastChapter = title;
                  lastChapterNo += 1;
                  divider = (
                    <div className="nx-chapter-divider" key={`ch-${m.id}`}>
                      <span>第 {lastChapterNo} 章 · {title}</span>
                    </div>
                  );
                }
              }

              if (m.role === "assistant" && m.error) {
                return (
                  <div key={m.id}>
                    {divider}
                    <ErrorCard error={m.error} allowAutoRetry={!!m.errorAutoRetry} onAction={(action) => {
                      if (action === "retry") void regenerate(m.id);
                      else if (action === "reenterKey") {
                        openSettings("chat");
                      } else if (action === "switchModel" || action === "switchVisionModel") {
                        setModelOpen(true);
                      } else if (action === "topup") {
                        const url = topupUrlOf(provider?.type);
                        if (url) void openExternalUrl(url);
                      }
                    }} />
                  </div>
                );
              }

              if (m.role === "assistant" && !m.content && !(m.tools && m.tools.length > 0)) {
                // 本轮正在生成、正文还没开始输出：保留占位消息，由下面的打字点提示“AI 正在构思”，
                // 否则发完消息界面毫无反应，用户不知道请求是否发出去了
                if (!(isLastAssistant && (streaming || busy))) return null;
              }

              if (editingId === m.id) {
                return (
                  <div key={m.id} className="nx-edit">
                    <textarea
                      className="nx-edit-area"
                      value={editValue}
                      onChange={(e) => setEditValue(e.target.value)}
                      autoFocus
                      rows={Math.max(2, editValue.split("\n").length)}
                    />
                    <div className="nx-edit-ops">
                      <button type="button" className="nx-btn" onClick={() => setEditingId(null)}>取消</button>
                      {m.role === "user" && (
                        <button
                          type="button"
                          className="nx-btn nx-btn--primary"
                          onClick={() => {
                            setEditingId(null);
                            void editAndSend(m.id, editValue);
                          }}
                          disabled={!editValue.trim()}
                        >
                          发送
                        </button>
                      )}
                      <button
                        type="button"
                        className="nx-btn"
                        onClick={() => {
                          setEditingId(null);
                          void editMessage(m.id, editValue);
                        }}
                        disabled={!editValue.trim()}
                      >
                        保存
                      </button>
                    </div>
                  </div>
                );
              }

              const showActions = menuMsgId === m.id;
              const thinking = m.thinking;
              const thinkOpen = thinkingOpen.includes(m.id);

              return (
                <div
                  key={m.id}
                  data-msg-id={m.id}
                  data-msg-new={newMsgIds.has(m.id) ? "" : undefined}
                  onAnimationEnd={(e) => {
                    if (e.target !== e.currentTarget) return;
                    if (newMsgIds.has(m.id)) setNewMsgIds((cur) => { const n = new Set(cur); n.delete(m.id); return n; });
                  }}
                  className={"nx-msg nx-msg--" + m.role + (highlight ? " nx-msg-highlight" : "")}
                  onMouseEnter={() => { if (!showActions) setMenuMsgId((cur) => (cur === null ? cur : cur)); }}
                  onContextMenu={ctxHandler(() => menuItemsFor(m))}
                  onTouchStart={() => startLongPress(m.id)}
                  onTouchEnd={endLongPress}
                  onTouchMove={endLongPress}
                >
                  {divider}
                  {m.role === "assistant" ? (
                    <div className="nx-msg-ai">
                      {(thinking || (isLastAssistant && (streaming || busy))) && (
                        <div className="nx-msg-head">
                          <button
                            type="button"
                            className="nx-think-toggle"
                            onClick={() => setThinkingOpen((o) => (thinkOpen ? o.filter((x) => x !== m.id) : [...o, m.id]))}
                          >
                            {(() => {
                              const sec = thinkSecondsOf(m.id);
                              const thinkingNow = streaming && isLastAssistant && !m.content;
                              if (thinkingNow) return `AI 正在构思${sec ? ` ${sec}s` : ""}`;
                              if (sec) return `AI 构思了 ${sec} 秒`;
                              return thinking ? "AI 的构思过程" : "AI 正在构思";
                            })()}
                            <span className="nx-think-caret">{thinkOpen ? "▾" : "▸"}</span>
                          </button>
                        </div>
                      )}

                      {thinkOpen && (thinking || (isLastAssistant && (streaming || busy))) && (
                        <div className="nx-think-body">{thinking || "正在思考，稍等…"}</div>
                      )}

                      {m.content ? (
                        hasFormat ? (
                          // 故事：衬线正文；流式走打字机，已写出的部分按段落 Markdown 渲染
                          streaming && isLastAssistant ? (
                            <StreamingText
                              content={m.content}
                              active
                              render={(text) => (
                                <MessageBody
                                  content={text}
                                  mode="novel"
                                  streaming
                                  highlight={highlight}
                                  fontSize={baseFontSize}
                                />
                              )}
                            />
                          ) : (
                            <MessageBody content={m.content} mode="novel" highlight={highlight} fontSize={baseFontSize} />
                          )
                        ) : (
                          // 自由聊天：正文全程按 Markdown 渲染（生成中也渲染，避免先看到一堆 ### / ** 再跳变）
                          <MessageBody content={m.content} mode="chat" highlight={highlight} fontSize={baseFontSize} />
                        )
                      ) : (
                        <div className="nx-typing">AI 正在构思<span className="nx-dots"><i data-motion-essential /><i data-motion-essential /><i data-motion-essential /></span></div>
                      )}

                      {m.tools && m.tools.length > 0 && (
                        <p className="nx-msg-tools">用了工具：{m.tools.join("、")}</p>
                      )}

                      {m.images && m.images.length > 0 && (
                        <div className="nx-msg-images">
                          {m.images.map((img, i) => <img key={i} src={img} alt={`附件 ${i + 1}`} />)}
                        </div>
                      )}

                      <div className="nx-msg-bar">
                        {isLastAssistant && !streaming && m.content && (
                          <button type="button" className={"nx-rewrite" + (tipStep === 2 ? " nx-tip-target" : "")} onClick={() => void regenerate(m.id)}>
                            <RotateCcw size={13} /> 重写
                          </button>
                        )}
                        {!streaming && (
                          <MessageActions items={menuItemsFor(m)} open={menuMsgId === m.id} onOpenChange={(v) => setMenuMsgId(v ? m.id : null)} preview={previewSnippet(m.content)} />
                        )}
                      </div>

                      {isLastAssistant && suggestions.length > 0 && !streaming && (
                        <div className={"nx-suggest" + (tipStep === 0 ? " nx-tip-target" : "")}>
                          <span className="nx-suggest-title"><Sparkles size={13} /> 你可以：</span>
                          <div className="nx-suggest-list">
                            {suggestions.map((s, i) => (
                              <button key={i} type="button" className="nx-suggest-btn" onClick={() => handleSuggest(s)}>
                                {s}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="nx-msg-user-wrap">
                      <div className="nx-msg-user" style={{ fontSize: fontSize }}>
                        {m.images && m.images.length > 0 && (
                          <div className="nx-msg-images">
                            {m.images.map((img, i) => <img key={i} src={img} alt={`附件 ${i + 1}`} />)}
                          </div>
                        )}
                        {/* 用户消息一律按 chat 排版渲染（故事里也认 Markdown） */}
                        <MessageBody content={m.content} mode="chat" highlight={highlight} typography={false} />
                      </div>
                      {!streaming && (
                        <MessageActions items={menuItemsFor(m)} open={menuMsgId === m.id} onOpenChange={(v) => setMenuMsgId(v ? m.id : null)} preview={previewSnippet(m.content)} />
                      )}
                    </div>
                  )}
                </div>
              );
            });
          })()}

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

      {longStoryHint && longStoryHint.sessionId === activeSession.id && hasFormat && !compressing && (
        <div className="nx-longtip">
          <span>故事很长了，要不要把前面的剧情整理成新的一卷？（整理时会记住剧情，原来的这一卷会变成只读）</span>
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
              onClick={() => {
                useUIStore.getState().setLongStoryHint(null);
                useUIStore.getState().markCompressDeclined();
              }}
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
        isChat={isChat}
        value={input}
        onChange={setInput}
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
        <button type="button" className="nx-btn nx-btn--primary" onClick={handleSaveRename} disabled={!renameValue.trim()}>
          保存
        </button>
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

      <ConfirmDialog
        open={!!(compressPrompt && compressPromptCallbacks)}
        title="故事很长了，要整理成新的一卷吗？"
        message={`这一段已经有约 ${compressPrompt?.count ?? 0} 条消息。整理时会记住剧情，原来的这一卷会变成只读。`}
        confirmLabel="整理"
        cancelLabel="暂不"
        onConfirm={() => compressPromptCallbacks?.onConfirm()}
        onCancel={() => compressPromptCallbacks?.onCancel()}
      />

      <StoryPanel open={storyOpen} session={activeSession} messages={messages} onClose={() => setStoryOpen(false)} />
      <ModelSheet open={modelOpen} session={activeSession} onClose={() => setModelOpen(false)} />
    </div>
  );
}
