import { useRef, useEffect, useLayoutEffect, useState, useCallback, useMemo } from "react";
import { X, FileText } from "lucide-react";
import { useChat, getSendBlocker } from "@/hooks/useChat";
import { useSessionStore } from "@/stores/sessionStore";
import { useUIStore } from "@/stores/uiStore";
import { useProviderStore } from "@/stores/providerStore";
import { useWorldStore } from "@/stores/worldStore";
import { sessionProfile } from "@/lib/sessionProfile";
import { ErrorCard } from "./ErrorCard";
import { openExternalUrl, topupUrlOf, type ChatErrorAction } from "@/lib/friendlyError";
import { pickStoryModel } from "@/lib/smartDefaults";
import { visionModelsOf } from "@/lib/vision";
import { StreamingText } from "./StreamingText";
import { FunctionBar } from "./FunctionBar";
import { ConfirmDialog } from "@/components/Layout/ConfirmDialog";
import { MessageBody } from "./MessageBody";
import { parseSceneAnalysis, type SceneAnalysis } from "@/lib/sceneAnalyzer";
import { deriveChapterInfo } from "@/lib/chapterInfo";
import type { SceneInfo } from "@/lib/sceneTemplate";
import { stopCompress, estimateOccupancyTokens, runCompression } from "@/lib/contextCompress";
import { bg } from "@/lib/bg";
import { registerBackHandler } from "@/lib/androidBack";
import { fitTextarea } from "@/lib/autoGrow";
import { AttachmentPicker, type Attachment } from "./AttachmentPicker";
import { SimpleChat } from "./SimpleChat";
import { ctxHandler } from "@/lib/contextMenu";
import { longPressHandlers } from "@/hooks/useLongPress";
import { previewSnippet } from "./MessageActions";

function ClassicDialogue() {
  const { messages, sendMessage, streaming, busy, stopStreaming, regenerate, editAndSend, editMessage, deleteMessage, analysingScene } = useChat();
  const activeSession = useSessionStore((s) =>
    s.activeId ? s.sessions.find((ss) => ss.id === s.activeId) : null
  );
  const branchFromMessage = useSessionStore((s) => s.branchFromMessage);
  const activeWorldBookId = useWorldStore((s) => s.activeBook?.id ?? null);
  const targetMessageId = useSessionStore((s) => s.targetMessageId);
  const targetKeyword = useSessionStore((s) => s.targetKeyword);
  const clearTargetMessage = useSessionStore((s) => s.clearTargetMessage);
  const { selectedWorldName, selectedCharacterName, selectedMode, messageFontSize, notify } = useUIStore();
  const compressing = useUIStore((s) => s.compressing);
  const longStoryHint = useUIStore((s) => s.longStoryHint);
  const compressStage = useUIStore((s) => s.compressStage);
  const compressPrompt = useUIStore((s) => s.compressPrompt);
  const compressPromptCallbacks = useUIStore((s) => s.compressPromptCallbacks);
  // 对话页是否在显示（隐藏时滚动位置不可信，交给下面的恢复逻辑）
  const onChatRoute = useUIStore((s) => s.simpleRoute === "chat");
  const [inputValue, setInputValue] = useState("");
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  // 长故事提示条只对当前会话生效
  const longStoryHintForThis = !!longStoryHint && !!activeSession && longStoryHint.sessionId === activeSession.id;
  const scrollRef = useRef<HTMLDivElement>(null);
  const [isAtBottom, setIsAtBottom] = useState(true);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editValue, setEditValue] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const [branchTarget, setBranchTarget] = useState<typeof messages[0] | null>(null);
  const [sceneBarOpen, setSceneBarOpen] = useState(true);
  const [suggestBarOpen, setSuggestBarOpen] = useState(false);
  const [sceneOverflow, setSceneOverflow] = useState(false);
  const sceneMeasureRef = useRef<HTMLDivElement>(null);
  const sceneUserToggledRef = useRef(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  // 动态章节名/章节号：由消息历史推导（标题变化即 +1），重启或切换会话后保持一致
  // 重新生成时只是替换该位置的消息，章节号会随历史自动修正，无需额外锁定
  // 流式完成过渡动画：正文从模板全文切换到解析 body 时淡入，避免「突然截断」的突兀感
  const [settlingId, setSettlingId] = useState<string | null>(null);
  const lastStreamingRef = useRef(false);
  const scrollRafRef = useRef(0);

  // Android 返回手势：压缩确认框打开时先取消
  useEffect(() => {
    const unregister = registerBackHandler(() => {
      const prompt = useUIStore.getState().compressPrompt;
      const callbacks = useUIStore.getState().compressPromptCallbacks;
      if (prompt && callbacks) {
        callbacks.onCancel();
        return true;
      }
      return false;
    });
    return unregister;
  }, []);

  // 会话身份（分类展示）只看 kind：聊天会话用对话文案，故事会话用小说文案；排版由 format 决定
  const profile = sessionProfile(activeSession, activeWorldBookId);
  const isChat = (activeSession?.kind ?? "adventure") === "blank";
  // 格式可用：由会话的「排版」决定（旧数据里冒险会话恒开，空白会话看 formatEnabled）
  const hasFormat = profile.format;

  // Auto-scroll when at bottom
  const [inputHidden, setInputHidden] = useState(false);
  const lastScrollTopRef = useRef(0);
  const handleScroll = useCallback(() => {
    if (!scrollRef.current) return;
    // 隐藏中（转场/回书架）收到的滚动事件没有参考价值
    if (!onChatRoute) return;
    const el = scrollRef.current;
    const threshold = 100;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < threshold;
    setIsAtBottom(atBottom);
    // 输入框自动隐藏：下滑看历史 → 隐藏；上滑回底 / 滚到底 / 正在输入或流式 → 显示
    const dir = el.scrollTop - lastScrollTopRef.current;
    lastScrollTopRef.current = el.scrollTop;
    const ae = document.activeElement;
    const typing = !!ae && (ae.tagName === "TEXTAREA" || ae.tagName === "INPUT");
    if (atBottom || typing || streaming) {
      setInputHidden(false);
      return;
    }
    if (dir > 10) setInputHidden(true);
    else if (dir < -10) setInputHidden(false);
  }, [streaming, onChatRoute]);

  // 切换会话时重置隐藏状态与滚动记录
  useEffect(() => {
    setInputHidden(false);
    lastScrollTopRef.current = 0;
  }, [activeSession?.id]);

  // 对话页隐藏期间 scrollHeight 不可信：显式记位置，回来时在 useLayoutEffect 里恢复
  const chatScrollMemo = useRef({ top: 0, atBottom: true, streaming: false });
  // 只在离开 / 回到对话页那一刻记录、恢复；停在对话页时开始或结束生成不恢复（否则会跳回旧位置）
  const wasOnChatRouteRef = useRef(false);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    const wasOnChatRoute = wasOnChatRouteRef.current;
    wasOnChatRouteRef.current = onChatRoute;
    if (!el) return;
    if (!onChatRoute) {
      if (wasOnChatRoute) {
        chatScrollMemo.current = {
          top: el.scrollTop,
          atBottom: el.scrollHeight - el.scrollTop - el.clientHeight < 100,
          streaming,
        };
      } else if (streaming) {
        chatScrollMemo.current.streaming = true;
      }
      return;
    }
    if (wasOnChatRoute) return;
    const m = chatScrollMemo.current;
    if (m.atBottom || m.streaming) {
      el.scrollTop = el.scrollHeight;
      setIsAtBottom(true);
    } else {
      el.scrollTop = m.top;
      setIsAtBottom(false);
    }
    lastScrollTopRef.current = el.scrollTop;
  }, [onChatRoute, streaming]);

  useEffect(() => {
    if (!isAtBottom || !scrollRef.current) return;
    // 隐藏中不滚：高度是错的，等重新进入时统一恢复
    if (!onChatRoute) return;
    const el = scrollRef.current;
    // 流式期间用即时滚动 + rAF 节流，结束后再平滑滚底（避免动画叠加卡顿）
    if (scrollRafRef.current) return;
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = 0;
      el.scrollTo({ top: el.scrollHeight, behavior: streaming ? "auto" : "smooth" });
    });
    return () => {
      if (scrollRafRef.current) {
        cancelAnimationFrame(scrollRafRef.current);
        scrollRafRef.current = 0;
      }
    };
  }, [messages, isAtBottom, streaming, onChatRoute]);

  // 搜索结果跳转：切换到目标会话后，等消息加载完成再滚动到目标消息并高亮
  useEffect(() => {
    if (!targetMessageId) return;
    const el = document.querySelector(`[data-msg-id="${targetMessageId}"]`) as HTMLElement | null;
    const content = document.querySelector(".seed-dialogue-content") as HTMLElement | null;
    const done = () => {
      if (el) {
        setIsAtBottom(false);
        el.scrollIntoView({ behavior: "smooth", block: "center" });
        setHighlightId(targetMessageId);
      } else if (content) {
        setIsAtBottom(false);
        content.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    };
    // 双 rAF：等待消息渲染与布局稳定后再滚动，避免与自动滚底冲突
    const raf = requestAnimationFrame(() => requestAnimationFrame(done));
    const timer = setTimeout(() => clearTargetMessage(), 2500);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetMessageId, messages]);

  // 高亮 2.2s 后自动清除
  useEffect(() => {
    if (!highlightId) return;
    const t = setTimeout(() => setHighlightId(null), 2200);
    return () => clearTimeout(t);
  }, [highlightId]);

  // 组件卸载（切会话/关闭对话）时中止仍在进行的请求，避免后台流继续消耗与写库
  useEffect(() => () => stopStreaming(), [stopStreaming]);

  const handleSend = () => {
    const text = inputValue.trim();
    if ((!text && attachments.length === 0) || busy) return;
    const blocker = getSendBlocker();
    if (blocker) {
      notify(blocker, "settings");
      return;
    }
    // 新轮次：无需清理章节锁定（章节号由消息历史推导）
    setInputValue("");
    
    // 提取图片和文件内容
    const images = attachments
      .filter((a) => a.type === "image")
      .map((a) => a.dataUrl);
    const files = attachments.filter((a) => a.type === "file");
    
    // 清空附件
    setAttachments([]);
    
    // 如果有文件，将文件内容拼接到文本
    let finalText = text;
    if (files.length > 0) {
      const fileContents = files.map((f) => `【文件: ${f.name}】\n${f.dataUrl}`).join("\n\n");
      finalText = text ? `${text}\n\n${fileContents}` : fileContents;
    }
    
    sendMessage(finalText, images.length > 0 ? images : undefined);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    requestAnimationFrame(() => fitTextarea(el, 160));
  }, [inputValue, activeSession?.id]);

  // Copy message content
  const handleCopy = (msg: typeof messages[0]) => {
    navigator.clipboard.writeText(msg.content);
    setCopiedId(msg.id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  /**
   * 错误卡片上的按钮：
   * - 重试 → 重新生成（沿用失败那条消息前面的用户输入）
   * - 重新填写密钥 → 打开设置（模型服务）
   * - 打开充值页 → 用系统浏览器打开服务商充值页
   * - 自动换一个 → 换一个同样适合写故事的模型后重试
   * - 换一个能看图的 AI → 换一个支持图片的模型后重试
   */
  const handleErrorAction = async (msgId: string, action: ChatErrorAction) => {
    const ps = useProviderStore.getState();
    const provider = ps.providers.find((p) => p.id === ps.activeProviderId);
    const session = useSessionStore.getState();
    const sid = activeSession?.id;

    if (action === "retry") {
      handleRegenerate(msgId);
      return;
    }
    if (action === "reenterKey") {
      // 规范 UI2-5：简洁模式下“重新填写密钥”直接进连接页（第二屏重贴密钥）；classic 保持原行为
      const ui = useUIStore.getState();
      if (ui.uiMode === "simple") {
        ui.openConnect({ from: "chat", presetType: provider?.type ?? "custom", rekey: true });
        return;
      }
      ui.setSettingsOpen(true);
      ui.notify("请在模型服务里重新填写密钥");
      return;
    }
    if (action === "topup") {
      const url = topupUrlOf(provider?.type);
      if (!url) {
        useUIStore.getState().notify("这个服务没有找到充值页，请到官网控制台充值");
        return;
      }
      const ok = await openExternalUrl(url);
      if (!ok) useUIStore.getState().notify("打开充值页失败，请手动复制链接到浏览器");
      return;
    }
    if (action === "switchModel" || action === "switchVisionModel") {
      if (!provider) return;
      const candidates =
        action === "switchVisionModel"
          ? visionModelsOf(provider).filter((m) => provider.models.includes(m) && m !== ps.activeModel)
          : provider.models.filter((m) => m !== ps.activeModel);
      const next =
        action === "switchVisionModel"
          ? candidates[0]
          : pickStoryModel(candidates, provider.type) ?? candidates[0];
      if (!next) {
        useUIStore
          .getState()
          .notify(
            action === "switchVisionModel"
              ? "这批模型里没有能看图的，请到设置里添加一个支持图片的模型"
              : "这个服务下没有别的模型可换，请在设置里添加模型",
          );
        return;
      }
      ps.setActiveModel(next);
      if (sid) session.updateSessionModel(sid, provider.id, next);
      useUIStore.getState().notify(`已换成 ${next}，正在重试`);
      handleRegenerate(msgId);
    }
  };

  // Start editing a user message
  const handleStartEdit = (msg: typeof messages[0]) => {
    setEditingId(msg.id);
    setEditValue(msg.content);
  };

  // 保存编辑内容（原地保存，不重新触发 AI 回复）
  const handleSaveEdit = () => {
    if (!editingId || !editValue.trim()) return;
    editMessage(editingId, editValue.trim());
    setEditingId(null);
    setEditValue("");
  };

  // 编辑并发送（保存修改后重新生成 AI 回复）
  const handleEditAndSend = () => {
    if (!editingId || !editValue.trim()) return;
    editAndSend(editingId, editValue.trim());
    setEditingId(null);
    setEditValue("");
  };

  // 创建分支话题：以当前消息为分叉点另建新会话
  const handleBranchConfirm = async () => {
    if (!branchTarget || !activeSession) return;
    const ok = await branchFromMessage(activeSession.id, branchTarget.id);
    notify(ok ? "已创建分支话题，已切换到新话题" : "创建分支失败，请重试");
    setBranchTarget(null);
  };

  // Cancel edit
  const handleCancelEdit = () => {
    setEditingId(null);
    setEditValue("");
  };

  // Regenerate assistant message
  const handleRegenerate = (msgId: string) => {
    if (!streaming) {
      regenerate(msgId);
    }
  };

  // Info badge text
  const infoParts: string[] = [];
  if (selectedWorldName) infoParts.push(selectedWorldName);
  if (selectedCharacterName) infoParts.push(selectedCharacterName);
  if (selectedMode) {
    infoParts.push(selectedMode === "novel" ? "小说视角" : selectedMode === "player" ? "玩家视角" : "自定义");
  }

  // Font size mapping
  const fontSizeMap: Record<string, number> = { xs: 13, sm: 15, md: 17, lg: 19, xl: 21 };
  const msgFontSize = fontSizeMap[messageFontSize] || 15;

  // Filter visible messages (user + assistant + 工具结果)
  // 工具结果：新数据为 system + “[工具 X 返回]” 前缀，旧数据为 role:"tool"；其余 system 提示不展示
  const allVisible = messages.filter(
    (m) => m.role !== "system" || m.content.startsWith("[工具"),
  );
  // 开局消息（自动发送的指令）不展示在对话流中
  const openingMsg = allVisible.find((m) => m.opening);
  const visibleMessages = allVisible.filter((m) => !m.opening);
  const lastMsg = visibleMessages[visibleMessages.length - 1];

  // 版面数据（章节/场景/推荐）：读最新一条 assistant 消息的 sceneAnalysis（独立格式分析请求结果）
  const lastAssistantMsg = (() => {
    for (let i = visibleMessages.length - 1; i >= 0; i--) {
      const m = visibleMessages[i];
      if (m.role === "assistant" && m.content) return m;
    }
    return null;
  })();
  const isParsingLive = streaming && lastMsg === lastAssistantMsg;
  // 分析进行中（正文已完成、格式请求未返回）：正文流式期 + 分析期都视为"推荐生成中"
  const analysisPending = (isParsingLive || analysingScene) && lastMsg === lastAssistantMsg;
  const sceneAnalysisData = useMemo<SceneAnalysis | null>(() => {
    if (!lastAssistantMsg?.sceneAnalysis) return null;
    return parseSceneAnalysis(lastAssistantMsg.sceneAnalysis);
  }, [lastAssistantMsg?.sceneAnalysis]);
  const sceneInfo = sceneAnalysisData
    ? { location: sceneAnalysisData.location ?? "", time: sceneAnalysisData.time ?? "", characters: sceneAnalysisData.characters ?? "", cause: sceneAnalysisData.cause ?? "" }
    : null;
  const suggestions = sceneAnalysisData?.suggestions ?? [];
  const hasSceneAnalysis = !!sceneAnalysisData;

  // 章节名/章节号由历史推导（规范 UI3-4：逻辑抽到 lib/chapterInfo，书架与对话页共用）
  const { chapterName, chapterNo } = useMemo(
    () => deriveChapterInfo(messages, hasFormat),
    [messages, hasFormat],
  );

  // 开局生成状态：已有开局消息且第一条 AI 回复尚未完成 → 显示「规则书生成中...」/「完成规划」
  // 用 ref 记忆「开局已完成」，避免每次发送消息时（全局 streaming 变化）状态条反复出现
  const [openingDone, setOpeningDone] = useState(false);
  const openingDoneRef = useRef(false);
  useEffect(() => {
    if (openingDoneRef.current) return;
    // 正文已写出，或这一轮已经报了错（连不上服务/密钥失效等）都要收掉开局状态条，
    // 否则失败后「世界生成中」会一直挂着
    const hasContent = allVisible.some((m) => m.role === "assistant" && m.content);
    const hasError = allVisible.some((m) => !!m.error);
    if ((hasError && !streaming) || (hasContent && !streaming)) {
      openingDoneRef.current = true;
      setOpeningDone(true);
    }
  }, [allVisible, streaming]);
  const openingActive = !isChat && !!openingMsg && !openingDone;
  const assistantStarted = openingActive && !!lastAssistantMsg?.content;

  // 回复等待计时：流式且尚无正文时点点点旁显示读秒（思考模式显示「规划中」）；完成/中断即停止
  const typingActive = streaming && lastMsg?.role === "assistant" && !lastMsg.content && !openingActive;
  const [typingSec, setTypingSec] = useState(0);
  const typingStartRef = useRef(0);
  const thinkingMiniRef = useRef<HTMLDivElement>(null);
  // 思考阶段主滚动即时跟随：规划中迷你窗口在消息流末尾持续增长，
  // smooth 滚动会被高频更新反复打断追不上，改用逐帧即时滚底（与迷你窗口同步）
  useEffect(() => {
    if (!typingActive) return;
    const el = scrollRef.current;
    if (!el) return;
    let raf: number;
    const tick = () => {
      el.scrollTop = el.scrollHeight;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [typingActive]);
  // 迷你思考窗口持续滚动到底部：打字机逐帧推进内容，滚动也必须逐帧跟随；
  // 每次 thinking 更新重启循环，思考结束后循环继续空转（内容不再增长即稳定在底部）
  useEffect(() => {
    const el = thinkingMiniRef.current;
    if (!el) return;
    let raf: number;
    const tick = () => {
      el.scrollTop = el.scrollHeight;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [lastMsg?.thinking]);
  useEffect(() => {
    if (!typingActive) {
      setTypingSec(0);
      return;
    }
    typingStartRef.current = Date.now();
    setTypingSec(0);
    const t = setInterval(() => {
      setTypingSec(Math.floor((Date.now() - typingStartRef.current) / 1000));
    }, 200);
    return () => clearInterval(t);
  }, [typingActive]);

  // 停止生成时若开局流尚未产出任何内容 → 删除开局消息，避免状态条永久卡在「规则书生成中...」（表现为界面挂起）
  useEffect(() => {
    if (streaming) return;
    if (openingMsg && !allVisible.some((m) => m.role === "assistant" && m.content)) {
      const msg = openingMsg;
      bg(deleteMessage(msg.id), "DialogueNovel:deleteMessage");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [streaming, openingMsg?.id]);

  // 场景条一行自适应：用隐藏测量行检测单行是否放得下（测量与显示解耦，避免结构切换震荡）；
  // 依赖 sceneAnalysis——场景数据由格式分析异步到达，到达后需重新测量（正文流式期 scene 为空）
  useEffect(() => {
    const el = sceneMeasureRef.current;
    if (!el) return;
    const check = () => {
      const over = el.scrollWidth > el.clientWidth + 8;
      setSceneOverflow(over);
      if (over && !sceneUserToggledRef.current) setSceneBarOpen(false);
    };
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    window.addEventListener("resize", check);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", check);
    };
  }, [lastAssistantMsg?.content, lastAssistantMsg?.sceneAnalysis, isChat]);

  // 新场景内容到来时，重新允许自动折叠判断
  useEffect(() => {
    sceneUserToggledRef.current = false;
  }, [lastAssistantMsg?.content, lastAssistantMsg?.sceneAnalysis]);

  // 流式完成过渡：streaming 由 true → false 时，对刚完成的 assistant 消息做淡入（掩盖模板区块被裁剪的突兀）
  useEffect(() => {
    if (lastStreamingRef.current && !streaming && lastAssistantMsg?.content) {
      setSettlingId(lastAssistantMsg.id);
    }
    lastStreamingRef.current = streaming;
  }, [streaming, lastAssistantMsg?.id, lastAssistantMsg?.content]);

  const handleSuggest = (text: string) => {
    if (!text.trim() || streaming) return;
    const blocker = getSendBlocker();
    if (blocker) {
      notify(blocker, "settings");
      return;
    }
    setInputValue(text.trim());
    // 选择推荐后自动收回推荐条
    setSuggestBarOpen(false);
    if (inputRef.current) {
      inputRef.current.focus();
      inputRef.current.scrollIntoView({ block: "nearest" });
    }
  };

  // Floating particles
  const particles = Array.from({ length: 5 }, (_, i) => (
    <div
      key={i}
      className="seed-particle"
      style={{
        width: 2 + Math.random() * 2,
        height: 2 + Math.random() * 2,
        left: `${15 + i * 16}%`,
        animationDuration: `${14 + i * 3}s`,
        animationDelay: `${i * 2}s`,
      }}
    />
  ));

  // 会话占用估算（含档案等注入内容），与压缩触发判定同一口径
  const historyTokens = useMemo(
    () => estimateOccupancyTokens(activeSession, messages),
    [activeSession, messages],
  );

  return (
    <div className="seed-dialogue">
      {/* Atmospheric background particles */}
      <div className="seed-particles" style={{ position: "absolute" }}>
        {particles}
      </div>

      {/* Info badge：[紫色圆点] 世界 · 角色 · 模式（贴合设计稿） */}
      {infoParts.length > 0 && (
        <div className="seed-info-badge">
          <span className="seed-info-dot" />
          <span>{infoParts.join(" · ")}</span>
        </div>
      )}

      {/* 开局生成状态：世界生成中 → 完成规划（流内占位在顶部，不随正文滚动，不与场景栏重叠） */}
      {openingActive && (
        <div className="seed-opening">
          {assistantStarted ? (
            <>
              <span className="seed-opening-check">
                <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="20 6 9 17 4 12" />
                </svg>
              </span>
              完成规划
            </>
          ) : (
            <>
              <span className="seed-opening-spinner" />
              规则书生成中...
            </>
          )}
        </div>
      )}

      {/* 长对话压缩状态条：保存记忆中（记录角色 → 生成摘要），可停止 */}
      {compressing && (
        <div className="seed-compress-bar">
          <span className="seed-opening-spinner" />
          <span>
            正在保存记忆…
            {compressStage === "extracting" ? "（记录角色中）" : compressStage === "summarizing" ? "（生成摘要中）" : ""}
          </span>
          <button className="seed-compress-stop" onClick={stopCompress} data-tooltip="停止整理（不保存任何变更）">停止</button>
        </div>
      )}

      {/* 场景信息条（顶部，一行自适应：放得下直接显示，放不下折叠；仅格式分析可用时显示） */}
      {/* 场景信息条（顶部，一行自适应：放得下直接显示，放不下折叠；仅冒险会话显示，空白格式会话不启用场景条） */}
      {!isChat && visibleMessages.length > 0 && (hasSceneAnalysis || analysisPending) && (
        <div className="seed-scene-bar">
          <div className="seed-scene-measure" aria-hidden="true">
            <SceneInfoBar innerRef={sceneMeasureRef} scene={sceneInfo} streaming={false} />
          </div>
          {sceneOverflow ? (
            <>
              <div className="seed-scene-bar-head" onClick={() => { sceneUserToggledRef.current = true; setSceneBarOpen((v) => !v); }}>
                <span className="seed-scene-bar-title">场景</span>
                {!sceneBarOpen && sceneInfo && (
                  <span className="seed-scene-bar-summary">
                    {[sceneInfo.location, sceneInfo.time, sceneInfo.characters].filter(Boolean).join(" · ") || "暂无信息"}
                  </span>
                )}
                <svg
                  className={`seed-scene-chevron${sceneBarOpen ? " is-open" : ""}`}
                  width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
                >
                  <polyline points="6 9 12 15 18 9" />
                </svg>
              </div>
              {sceneBarOpen && (
                <SceneInfoBar scene={sceneInfo} streaming={analysisPending} wrap />
              )}
            </>
          ) : (
            <SceneInfoBar scene={sceneInfo} streaming={analysisPending} />
          )}
        </div>
      )}

      {/* Scrollable content */}
      <div className="seed-dialogue-scroll" ref={scrollRef} onScroll={handleScroll} style={{ paddingBottom: inputHidden ? 8 : 152 }}>
        <div className="seed-dialogue-content">
          {/* Chapter divider：第 N 章 · 章节名（格式分析动态更新，仅冒险会话；无分析数据固定第一章） */}
          {visibleMessages.length > 0 && hasFormat && (
            <div key={chapterNo + ":" + (chapterName || "")} className="seed-chapter-divider seed-chapter-divider--transition">
              <span>{chapterName ? `第 ${chapterNo} 章 · ${chapterName}` : "第一章"}</span>
              <span className="seed-chapter-line" />
            </div>
          )}

          {/* Messages as paragraphs */}
          {(() => {
            // 找到第一个 assistant 消息的 id，用于首字下沉
            const firstAssistantId = visibleMessages.find((m) => m.role === "assistant")?.id;
            return visibleMessages.map((msg, idx) => {
              // 搜索结果跳转：目标消息正文内高亮匹配关键词
              const hl = highlightId === msg.id && targetKeyword ? targetKeyword : "";
              // 空内容的 assistant 消息（未完成的流式占位）不渲染，避免空白条；工具调用/错误消息除外
              if (msg.role === "assistant" && !msg.content && !msg.error && !(msg.tools && msg.tools.length > 0)) return null;
              // 请求失败：显示"人话"错误卡片（错误不进故事、不入库，重新加载会话后自动消失）
              if (msg.role === "assistant" && msg.error) {
                return (
                  <ErrorCard
                    key={msg.id}
                    error={msg.error}
                    allowAutoRetry={!!msg.errorAutoRetry}
                    onAction={(action) => void handleErrorAction(msg.id, action)}
                  />
                );
              }
              if (msg.role === "user") {
                if (editingId === msg.id) {
                  return (
                    <div key={msg.id} className="seed-edit-block" style={{ animationDelay: `${Math.min(idx * 0.05, 0.5)}s` }}>
                      <textarea
                        className="seed-edit-textarea"
                        value={editValue}
                        onChange={(e) => setEditValue(e.target.value)}
                        autoFocus
                        rows={Math.max(2, editValue.split("\n").length)}
                        style={{ fontSize: msgFontSize - 1 }}
                      />
                      <div className="seed-edit-actions">
                        <button className="seed-edit-btn seed-edit-btn--cancel" onClick={handleCancelEdit}>取消</button>
                        <button className="seed-edit-btn" onClick={handleEditAndSend} disabled={!editValue.trim()}>发送</button>
                        <button className="seed-edit-btn seed-edit-btn--save" onClick={handleSaveEdit} disabled={!editValue.trim()}>保存</button>
                      </div>
                    </div>
                  );
                }
                return (
                  <div
                    key={msg.id}
                    data-msg-id={msg.id}
                    className={"seed-msg-wrapper" + (highlightId === msg.id ? " seed-msg-highlight" : "")}
                    style={{ animationDelay: `${Math.min(idx * 0.05, 0.5)}s` }}
                    onContextMenu={ctxHandler(() => [
                      { label: "复制", onClick: () => handleCopy(msg) },
                      { label: "编辑", disabled: streaming, onClick: () => handleStartEdit(msg) },
                      { label: "创建分支", disabled: streaming, onClick: () => setBranchTarget(msg) },
                    ])}
                    {...longPressHandlers(() => [
                      { label: "复制", onClick: () => handleCopy(msg) },
                      { label: "编辑", onClick: () => handleStartEdit(msg) },
                      { label: "创建分支", onClick: () => setBranchTarget(msg) },
                    ], 500, () => previewSnippet(msg.content))}
                  >
                    {/* 显示用户上传的图片 */}
                    {msg.images && msg.images.length > 0 && (
                      <div className="seed-msg-images">
                        {msg.images.map((img, i) => (
                          <img key={i} src={img} alt={`附件图片 ${i + 1}`} className="seed-msg-image" />
                        ))}
                      </div>
                    )}
                    <div className="seed-user-input" style={{ fontSize: msgFontSize - 1 }}>
                      <MessageBody content={msg.content} mode="chat" highlight={hl || undefined} typography={false} />
                    </div>
                    <div className="seed-msg-actions">
                      <button className="seed-msg-action-btn" data-tooltip="复制" onClick={() => handleCopy(msg)}>
                        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                          <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                          <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                        </svg>
                      </button>
                      {!streaming && <button className="seed-msg-action-btn" data-tooltip="编辑" onClick={() => handleStartEdit(msg)}>
                        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M12 20h9" />
                          <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
                        </svg>
                      </button>}
                      {!streaming && <button className="seed-msg-action-btn" data-tooltip="创建分支" onClick={() => setBranchTarget(msg)}>
                        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                          <line x1="6" y1="3" x2="6" y2="15" />
                          <circle cx="18" cy="6" r="3" />
                          <circle cx="6" cy="18" r="3" />
                          <path d="M18 9a9 9 0 0 1-9 9" />
                        </svg>
                      </button>}
                    </div>
                    {copiedId === msg.id && <span className="seed-copied-toast">已复制</span>}
                  </div>
                );
              }
              // 工具结果卡片：可折叠，默认收起，避免搜索结果打断阅读
              if (msg.role === "system" || msg.role === "tool") {
                const toolBody = msg.content.replace(/^\[工具 .*? 返回\]\n?/, "");
                const toolLabel = msg.toolName ?? msg.content.match(/^\[工具 (.*?) 返回\]/)?.[1] ?? "";
                return (
                  <details key={msg.id} className="seed-tool-done" style={{ display: "block" }}>
                    <summary style={{ cursor: "pointer" }}>
                      {toolLabel ? `工具返回：${toolLabel}` : "工具返回"}
                    </summary>
                    <div
                      style={{
                        whiteSpace: "pre-wrap",
                        wordBreak: "break-word",
                        marginTop: 6,
                        maxHeight: 320,
                        overflowY: "auto",
                        opacity: 0.85,
                      }}
                    >
                      {toolBody}
                    </div>
                  </details>
                );
              }
              // 工具调用消息：running/aborted 显示徽章；完成后显示轻量提示（tools 已持久化，刷新后仍可见）
              if (msg.tools && msg.tools.length > 0) {
                if (msg.toolStatus === "running" || msg.toolStatus === "aborted") {
                  return (
                    <ToolCallBadge
                      key={msg.id}
                      status={msg.toolStatus || "done"}
                      startTime={msg.createdAt}
                      toolNames={msg.toolCalls ? msg.toolCalls.map((tc) => tc.function.name) : msg.tools}
                    />
                  );
                }
                return (
                  <div key={msg.id} className="seed-tool-done">
                    <svg className="seed-tool-done-icon" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <circle cx="11" cy="11" r="8" />
                      <path d="m21 21-4.3-4.3" />
                    </svg>
                    <span>{toolDoneLabel(msg.tools)}</span>
                  </div>
                );
              }
              // Assistant message：首段加 drop-cap class
              const isStreaming = streaming && msg === lastMsg && msg.role === "assistant";
              const isDropCap = !isChat && msg.id === firstAssistantId;
              if (editingId === msg.id) {
                return (
                  <div key={msg.id} className="seed-edit-block" style={{ animationDelay: `${Math.min(idx * 0.05, 0.5)}s` }}>
                    <textarea
                      className="seed-edit-textarea"
                      value={editValue}
                      onChange={(e) => setEditValue(e.target.value)}
                      autoFocus
                      rows={Math.max(2, editValue.split("\n").length)}
                      style={{ fontSize: msgFontSize - 1 }}
                    />
                    <div className="seed-edit-actions">
                      <button className="seed-edit-btn seed-edit-btn--cancel" onClick={handleCancelEdit}>取消</button>
                      <button className="seed-edit-btn seed-edit-btn--save" onClick={handleSaveEdit} disabled={!editValue.trim()}>保存</button>
                    </div>
                  </div>
                );
              }
              return (
                <div
                  key={msg.id}
                  data-msg-id={msg.id}
                  className={"seed-msg-wrapper" + (highlightId === msg.id ? " seed-msg-highlight" : "")}
                  style={{ animationDelay: `${Math.min(idx * 0.05, 0.5)}s` }}
                  onContextMenu={ctxHandler(() => [
                    { label: "复制", onClick: () => handleCopy(msg) },
                    { label: "重新回答", disabled: streaming || isStreaming, onClick: () => handleRegenerate(msg.id) },
                    { label: "创建分支", disabled: streaming, onClick: () => setBranchTarget(msg) },
                  ])}
                  {...longPressHandlers(() => [
                    { label: "复制", onClick: () => handleCopy(msg) },
                    { label: "重新回答", onClick: () => handleRegenerate(msg.id) },
                    { label: "创建分支", onClick: () => setBranchTarget(msg) },
                  ], 500, () => previewSnippet(msg.content))}
                >
                  <div
                    className={
                      (hasFormat
                        ? `seed-narration${isDropCap ? " seed-narration--drop-cap" : ""}`
                        : "seed-chat-assistant") +
                      (settlingId === msg.id ? " seed-narration--settle" : "")
                    }
                    style={{ fontSize: msgFontSize }}
                    onAnimationEnd={(e) => {
                      if (e.animationName === "seed-settle-in" && settlingId === msg.id) setSettlingId(null);
                    }}
                  >
                    {isStreaming ? (
                      <StreamingText
                        content={msg.content}
                        active={isStreaming}
                        render={(text) => (
                          <MessageBody
                            content={text}
                            mode={hasFormat ? "novel" : "chat"}
                            streaming
                            highlight={hl || undefined}
                            typography={false}
                          />
                        )}
                      />
                    ) : (
                      <MessageBody
                        content={msg.content}
                        mode={hasFormat ? "novel" : "chat"}
                        highlight={hl || undefined}
                        typography={false}
                      />
                    )}
                  </div>
                  {/* AI 生成合规标识 + token 消耗（低调展示；↑上传/输入 ↓下载/输出） */}
                  {!isStreaming && msg.role === "assistant" && msg.tokenUsage && (
                    <div className="seed-ai-meta">
                      <div>本回答由 AI 生成，内容仅供参考，请仔细甄别</div>
                      <div style={{ fontVariantNumeric: "tabular-nums" }}>
                        ↑{fmtTokens(msg.tokenUsage.input)}&nbsp;&nbsp;↓{fmtTokens(msg.tokenUsage.output)}
                      </div>
                    </div>
                  )}
                  {!isStreaming && msg.content && (
                    <div className="seed-msg-actions">
                      <button className="seed-msg-action-btn" data-tooltip="复制" onClick={() => handleCopy(msg)}>
                        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                          <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                          <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                        </svg>
                      </button>
                      {!streaming && <button className="seed-msg-action-btn" data-tooltip="编辑" onClick={() => handleStartEdit(msg)}>
                        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M12 20h9" />
                          <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
                        </svg>
                      </button>}
                      {!streaming && <button className="seed-msg-action-btn" data-tooltip="重新回答" onClick={() => handleRegenerate(msg.id)}>
                        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M3 12a9 9 0 1 0 9-9" />
                          <path d="M3 4v5h5" />
                        </svg>
                      </button>}
                      {!streaming && <button className="seed-msg-action-btn" data-tooltip="创建分支" onClick={() => setBranchTarget(msg)}>
                        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                          <line x1="6" y1="3" x2="6" y2="15" />
                          <circle cx="18" cy="6" r="3" />
                          <circle cx="6" cy="18" r="3" />
                          <path d="M18 9a9 9 0 0 1-9 9" />
                        </svg>
                      </button>}
                    </div>
                  )}
                  {copiedId === msg.id && <span className="seed-copied-toast">已复制</span>}
                </div>
              );
            });
          })()}

          {/* Typing indicator when streaming but no content yet */}
          {typingActive && (
            <div className="seed-typing">
              <span /><span /><span />
              <span className="seed-typing-label">
                {typingSec >= 60
                  ? `${Math.floor(typingSec / 60)}m ${typingSec % 60}s`
                  : `${typingSec}s`}
                {activeSession?.thinkingEnabled ? " · 规划中" : ""}
              </span>
              {/* 规划中迷你思考窗口：小字低对比，实时显示思考过程（防误以为卡住）；思考完成后随指示器隐藏 */}
              {activeSession?.thinkingEnabled && lastMsg?.thinking ? (
                <div ref={thinkingMiniRef} className="seed-thinking-mini">
                  <StreamingText content={lastMsg.thinking} active={streaming} live />
                </div>
              ) : null}
            </div>
          )}

          {/* Empty state */}
          {!openingActive && visibleMessages.length === 0 && (
            <div style={{ textAlign: "center", padding: "80px 0", color: "var(--seed-muted)" }}>
              <p style={{ fontSize: 16, marginBottom: 8 }}>{isChat ? "开始对话" : "故事即将开始"}</p>
              <p style={{ fontSize: 14, opacity: 0.7 }}>
                {isChat ? "输入你的问题，开始交流" : "输入你的第一句话，开启冒险之旅"}
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Bottom input area：下滑看历史时自动隐藏（含推荐条），上滑/滚到底/输入中自动显示 */}
      <div
        className="seed-input-area"
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          bottom: 0,
          transform: inputHidden ? "translateY(calc(100% + 2px))" : "none",
        }}
      >
        {/* 长故事提示条（约 65% 起，不拦截发送）：整理成新的一卷 / 以后再说 */}
        {longStoryHintForThis && hasFormat && !compressing && (
          <div className="nx-longtip">
            <span>故事很长了，要不要把前面的剧情整理成新的一卷？（整理时会记住剧情，原会话只读）</span>
            <div className="nx-longtip-ops">
              <button
                type="button"
                className="nx-errbtn nx-errbtn--primary"
                onClick={() => {
                  useUIStore.getState().setLongStoryHint(null);
                  void runCompression(activeSession?.id);
                }}
              >
                整理成新卷
              </button>
              <button
                type="button"
                className="nx-errbtn nx-errbtn--ghost"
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

        {/* 对话推荐条（输入框上方，可折叠）：与输入区同属底部浮层，一起隐藏/显示；
            仅格式分析可用时显示（无分析数据直接隐藏，不做兜底） */}
        {!isChat && (suggestions.length > 0 || analysisPending) && (
          <div className="seed-suggest-bar">
            <div className="seed-suggest-head" onClick={() => setSuggestBarOpen((v) => !v)}>
              <span className="seed-suggest-head-title">
                {suggestions.length > 0 ? `对话推荐 (${suggestions.length})` : "正在生成场景与推荐…"}
              </span>
              <svg
                className={`seed-scene-chevron${suggestBarOpen ? " is-open" : ""}`}
                width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
              >
                <polyline points="6 9 12 15 18 9" />
              </svg>
            </div>
            {suggestBarOpen && (
              <SuggestBar suggestions={suggestions} streaming={analysisPending} onPick={handleSuggest} />
            )}
          </div>
        )}
        <div className="seed-input-inner">
          <div className="seed-input-row">
            {/* 左侧附件按钮 */}
            <AttachmentPicker
              attachments={attachments}
              onChange={setAttachments}
              disabled={busy}
              compact
            />
            <textarea
              ref={inputRef}
              className="seed-text-input"
              placeholder={busy ? "AI 正在回复..." : "可以描述行为，也可以直接对话…"}
              value={inputValue}
              onChange={(e) => setInputValue(e.target.value)}
              onKeyDown={handleKeyDown}
              onInput={(e) => fitTextarea(e.currentTarget, 160)}
              onFocus={() => setInputHidden(false)}
              rows={1}
              disabled={busy}
              style={{ resize: "none" }}
            />
            {busy ? (
              <button className="seed-send-btn" onClick={stopStreaming} style={{ background: "var(--danger, #ef4444)" }}>
                <svg viewBox="0 0 24 24"><rect x="6" y="6" width="12" height="12" rx="2" /></svg>
              </button>
            ) : (
              <button className="seed-send-btn" onClick={handleSend} disabled={!inputValue.trim() && attachments.length === 0}>
                <svg viewBox="0 0 24 24">
                  <line x1="12" y1="19" x2="12" y2="5" />
                  <polyline points="5 12 12 5 19 12" />
                </svg>
              </button>
            )}
          </div>
          
          {/* 附件预览区（输入框下方） */}
          {attachments.length > 0 && (
            <div className="seed-attachment-preview-row">
              {attachments.map((att) => (
                <div key={att.id} className="seed-attachment-item">
                  {att.type === "image" ? (
                    <div className="seed-attachment-image">
                      <img src={att.dataUrl} alt={att.name} />
                      <button
                        className="seed-attachment-remove"
                        onClick={() => setAttachments(attachments.filter((a) => a.id !== att.id))}
                        disabled={streaming}
                      >
                        <X size={12} />
                      </button>
                    </div>
                  ) : (
                    <div className="seed-attachment-file">
                      <FileText size={14} />
                      <span className="seed-attachment-filename">{att.name}</span>
                      <button
                        className="seed-attachment-remove"
                        onClick={() => setAttachments(attachments.filter((a) => a.id !== att.id))}
                        disabled={streaming}
                      >
                        <X size={12} />
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
          
          <FunctionBar mode={isChat ? "blank" : "adventure"} historyTokens={historyTokens} messageCount={visibleMessages.length} />
        </div>
      </div>

      <ConfirmDialog
        open={!!(branchTarget && activeSession)}
        title="创建分支话题"
        message="将以本条消息为分叉点，把本条及以上所有内容复制到一个新话题并切换过去，两个话题之后各自独立。确定创建分支？"
        confirmLabel="创建分支"
        cancelLabel="取消"
        onConfirm={handleBranchConfirm}
        onCancel={() => setBranchTarget(null)}
      />

      {/* 自动压缩确认：对话过长时提示（含 token 估算与保留说明） */}
      <ConfirmDialog
        open={!!(compressPrompt && compressPromptCallbacks)}
        title="对话较长，建议保存记忆"
          message={`当前会话已有 ${compressPrompt?.count ?? 0} 条消息。整理将新建一个续集会话（第 ${(() => {
          const cur = useSessionStore.getState().sessions.find((s) => s.id === compressPrompt?.sessionId);
          return (cur?.chainIndex ?? 1) + 1;
        })()} 卷）：继承本会话的设定与角色卡，自动生成剧情档案带入续集，相关旧消息在后续对话中按需触发注入；原会话将锁定只读（仍可创建分支）。预计消耗约 ${compressPrompt?.estimatedTokens ?? 0} token，整理期间无法操作。是否整理？`}
        confirmLabel="整理"
        cancelLabel="暂不"
        onConfirm={() => compressPromptCallbacks?.onConfirm()}
        onCancel={() => compressPromptCallbacks?.onCancel()}
      />
    </div>
  );
}

// === token 数字格式化：<1000 原数，≥1000 X.Xk，≥10000 整数 k ===
function fmtTokens(n: number): string {
  if (n >= 10000) return `${Math.round(n / 1000)}k`;
  if (n >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, "")}k`;
  return String(n);
}

// === 场景信息条：顶部横条，地点 · 时间 · 出场角色 · 起因 ===
function SceneInfoBar({
  scene,
  streaming,
  wrap,
  innerRef,
}: {
  scene: SceneInfo | null;
  streaming: boolean;
  wrap?: boolean;
  innerRef?: React.Ref<HTMLDivElement>;
}) {
  const fields = [
    { icon: <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" />, label: "地点", value: scene?.location ?? "" },
    { icon: <><circle cx="12" cy="12" r="10" /><polyline points="12 6 12 12 16 14" /></>, label: "时间", value: scene?.time ?? "" },
    { icon: <><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" /></>, label: "出场角色", value: scene?.characters ?? "" },
    { icon: <><circle cx="12" cy="12" r="10" /><path d="M2 12h20" /><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" /></>, label: "起因", value: scene?.cause ?? "" },
  ];
  return (
    <div ref={innerRef} className={`seed-scene-bar-inner${wrap ? " is-wrap" : ""}`}>
      {scene &&
        fields.map((f) => (
          <span key={f.label} className="seed-scene-field">
            <svg className="seed-scene-field-icon" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">{f.icon}</svg>
            <span className="seed-scene-field-label">{f.label}</span>
            <span className="seed-scene-field-value">{f.value || "——"}</span>
          </span>
        ))}
      {streaming && (
        <span className="seed-scene-live">{scene ? "更新中…" : "场景信息生成中…"}</span>
      )}
    </div>
  );
}

// === 对话推荐条：输入框上方横向按钮 ===
function SuggestBar({
  suggestions,
  streaming,
  onPick,
}: {
  suggestions: string[];
  streaming: boolean;
  onPick: (text: string) => void;
}) {
  return (
    <div className="seed-suggest-inner">
      {suggestions.map((s, i) => (
        <button key={i} className="seed-suggest-chip" onClick={() => onPick(s)} disabled={streaming}>
          <span className="seed-suggest-num">{i + 1}</span>
          {s}
        </button>
      ))}
      {streaming && suggestions.length === 0 && (
        <span className="seed-suggest-live">AI 正在推荐下一步…</span>
      )}
    </div>
  );
}

// === 工具完成后轻量提示文案 ===
function toolDoneLabel(tools: string[]) {
  if (tools.includes("web_search")) return "已联网搜索";
  const others = tools.filter((t) => t !== "web_search");
  if (others.length === 0) return "已联网搜索";
  if (others.length === 1) {
    const name = others[0].split(":").pop() || others[0];
    return `已调用工具：${name}`;
  }
  return `已调用 ${others.length} 个工具`;
}

// === 工具调用标识组件 ===
// 不显示调用内容/参数，只显示轻量提示（running 小转圈 + 计时，aborted 停止态）
function ToolCallBadge({
  status,
  startTime,
  toolNames,
}: {
  status: "running" | "done" | "aborted";
  startTime: number;
  toolNames: string[];
}) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (status !== "running") return;
    const tick = () => setElapsed(Date.now() - startTime);
    tick();
    const timer = setInterval(tick, 100);
    return () => clearInterval(timer);
  }, [status, startTime]);

  const formatTime = (ms: number) => {
    const s = Math.floor(ms / 1000);
    const m = Math.floor(s / 60);
    const sec = s % 60;
    return m > 0 ? `${m}m ${sec.toString().padStart(2, "0")}s` : `${sec}.${Math.floor((ms % 1000) / 100)}s`;
  };

  const label = (() => {
    if (toolNames.includes("web_search")) return "正在联网搜索";
    const others = toolNames.filter((t) => t !== "web_search");
    if (others.length === 0) return "正在联网搜索";
    if (others.length === 1) {
      const name = others[0].split(":").pop() || others[0];
      return `正在调用工具：${name}`;
    }
    return `正在调用 ${toolNames.length} 个工具`;
  })();

  return (
    <div className={`seed-tool-badge seed-tool-badge--${status}`}>
      <div className="seed-tool-badge-inner">
        {status === "running" ? (
          <svg className="seed-tool-spinner" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
            <path d="M21 12a9 9 0 1 1-6.219-8.56" />
          </svg>
        ) : (
          <svg className="seed-tool-icon" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" />
          </svg>
        )}
        <span className="seed-tool-label">{label}</span>
        {status === "running" && (
          <span className="seed-tool-timer">{formatTime(elapsed)}</span>
        )}
        {status === "aborted" && (
          <span className="seed-tool-aborted-text">已停止</span>
        )}
      </div>
    </div>
  );
}

/**
 * 对话页分流（规范 UI4-2）：简洁模式渲染本批新壳（SimpleChat），
 * 经典模式保持原来的 DialogueNovel 全部行为不变。
 */
export function DialogueNovel() {
  const uiMode = useUIStore((s) => s.uiMode);
  if (uiMode === "simple") return <SimpleChat />;
  return <ClassicDialogue />;
}
