import { useUIStore } from "@/stores/uiStore";
import { useSessionStore } from "@/stores/sessionStore";
import { useTemplateStore } from "@/stores/templateStore";
import { useCharacterStore } from "@/stores/characterStore";
import { useMcpStore } from "@/stores/mcpStore";
import { useWorldStore } from "@/stores/worldStore";
import { useProviderStore } from "@/stores/providerStore";
import { initDb } from "@/lib/db";
import { migrateStyleScopeOnce } from "@/lib/styleScopeMigration";
import { flushPendingWrites } from "@/lib/pendingWrites";
import { readerFontStack } from "@/lib/simpleSettingsMap";
import { bg } from "@/lib/bg";
import { logError, flushLogsAsync } from "@/lib/appLog";
import { DialogueNovel } from "@/components/Chat/DialogueNovel";
import { OnboardingFlow } from "@/components/Onboarding/OnboardingFlow";
import { ProviderConfigPanel } from "@/components/Settings/ProviderConfig";
import { SessionList } from "@/components/Sidebar/SessionList";
import { useEffect, useState, useRef } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { ConfirmDialog } from "@/components/Layout/ConfirmDialog";
import { isAndroid, registerBackHandler, dispatchBack } from "@/lib/androidBack";
import { useAnimatedVisibility } from "@/hooks/useAnimatedVisibility";
import { TitleBar } from "@/components/Layout/TitleBar";
import { WelcomeScreen } from "@/components/Layout/WelcomeScreen";
import { WelcomeApiSetup } from "@/components/Layout/WelcomeApiSetup";
import { CreateModeView } from "@/components/Create/CreateModeView";
import { ConnectAI } from "@/components/Connect/ConnectAI";
import { Bookshelf } from "@/components/Home/Bookshelf";
import { WideShelfRail } from "@/components/Home/WideShelfRail";
import { QuickStart } from "@/components/Home/QuickStart";
import { Library } from "@/components/Library/Library";
import { SimpleSettings } from "@/components/Settings/SimpleSettings";
import { ModeIntroSheet } from "@/components/Settings/ModeIntroSheet";
import { useCreateStore } from "@/stores/createStore";

export function AppShell() {
  const {
    sidebarOpen,
    settingsOpen,
    theme,
    effectiveTheme,
    setWebSearchOn,
    setMcpActive,
    appPhase,
    setAppPhase,
    createMode,
    showModeIntro,
    readerFont,
  } = useUIStore();
  const uiToast = useUIStore((s) => s.toast);
  const loadFromDb = useSessionStore((s) => s.loadFromDb);
  const removeSession = useSessionStore((s) => s.remove);
  const removeAllSessions = useSessionStore((s) => s.removeAll);
  const loadTemplates = useTemplateStore((s) => s.loadFromDb);
  const loadCharacters = useCharacterStore((s) => s.loadFromDb);
  const loadMcps = useMcpStore((s) => s.loadFromDb);
  const loadWorldRules = useWorldStore((s) => s.loadFromDb);
  const loadTrashFromDb = useSessionStore((s) => s.loadTrashFromDb);
  const clearExpiredTrash = useSessionStore((s) => s.clearExpiredTrash);
  const loadCardTrash = useCharacterStore((s) => s.loadTrashFromDb);
  const clearCardTrash = useCharacterStore((s) => s.clearExpiredTrash);
  const loadWorldTrash = useWorldStore((s) => s.loadTrashFromDb);
  const clearWorldTrash = useWorldStore((s) => s.clearExpiredTrash);
  const [eff, setEff] = useState<"dark" | "light">(() => {
    try {
      const raw = localStorage.getItem("airp-ui-v3") || localStorage.getItem("airp-ui-v2");
      if (raw) {
        const s = JSON.parse(raw)?.state;
        if (s?.theme === "dark") return "dark";
        if (s?.theme === "light") return "light";
        if (s?.theme === "system") return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
      }
    } catch {}
    // 默认跟随系统主题
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  });
  const [welcomeSeen, setWelcomeSeen] = useState<boolean>(() => {
    try {
      return localStorage.getItem("airp-welcome-v1") === "1";
    } catch {
      return true;
    }
  });
  const providerCount = useProviderStore((s) => s.providers.length);
  // ===== 第 2 批：简洁模式外壳（规范 UI2-1/UI2-3/UI2-4）。classic 分支的欢迎页逻辑完全不动 =====
  const uiMode = useUIStore((s) => s.uiMode);
  const connectSkipped = useUIStore((s) => s.connectSkipped);
  const connectRequest = useUIStore((s) => s.connectRequest);
  const needConnectOpen = useUIStore((s) => s.needConnectOpen);
  const simpleRoute = useUIStore((s) => s.simpleRoute);
  const connectOpen = !!connectRequest;
  // 设置面板进出场动画：300ms 与 .anim-sheet-in/out 时长一致（全屏面板档）
  const settingsAnim = useAnimatedVisibility(settingsOpen, 300);
  const [welcomeView, setWelcomeView] = useState<"home" | "setup">("home");
  const [dbReady, setDbReady] = useState<boolean | null>(null);
  // 欢迎页只属于 classic 模式：简洁模式用连接页替代（规范 UI2-3）
  const showWelcome = dbReady === true && !welcomeSeen && providerCount === 0 && !settingsOpen && uiMode === "classic";
  const [showExitConfirm, setShowExitConfirm] = useState(false);
  const exitConfirmRef = useRef(false);
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; title: string } | null>(null);
  const [showRemoveAllConfirm, setShowRemoveAllConfirm] = useState(false);
  // 简洁模式：对话层一旦进入就保持挂载（回书架时隐藏），避免再次进入时消息重新加载闪烁（规范 UI3-1）
  const [chatMounted, setChatMounted] = useState(false);
  // UI6-6：桌面宽屏（≥1100px）对话页左侧常驻书架
  const [wide, setWide] = useState(() => typeof window !== "undefined" && window.matchMedia("(min-width: 1100px)").matches);
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 1100px)");
    const sync = () => setWide(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  // UI6-7：简洁模式全局快捷键（Ctrl/⌘+K 搜索、Ctrl/⌘+N 开始新故事）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const ui = useUIStore.getState();
      if (ui.uiMode !== "simple" || ui.settingsOpen || ui.connectRequest || ui.createMode) return;
      const key = e.key.toLowerCase();
      if (key === "k") {
        e.preventDefault();
        ui.setSimpleRoute("home");
        ui.requestShelfSearch();
      } else if (key === "n") {
        e.preventDefault();
        ui.setSimpleRoute("quickstart");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const phaseInitializedRef = useRef(false);
  const lastBackRef = useRef(0);

  // 其余浮层的进出场动画（时长与对应 CSS 动画一致）
  const exitConfirmAnim = useAnimatedVisibility(showExitConfirm, 220);
  const deleteAnim = useAnimatedVisibility(!!deleteTarget, 220);
  const removeAllAnim = useAnimatedVisibility(showRemoveAllConfirm, 220);
  const createAnim = useAnimatedVisibility(!!createMode, 300);
  const sidebarAnim = useAnimatedVisibility(sidebarOpen && !settingsOpen, 240);
  // 连接页全屏弹层 / “需要 AI”底部引导（不持久化，connectRequest 驱动）
  const connectAnim = useAnimatedVisibility(connectOpen && uiMode === "simple", 300);
  const needConnectAnim = useAnimatedVisibility(needConnectOpen && uiMode === "simple", 240);
  // 简洁模式首页提示条：点过“先逛逛”且仍无服务商（规范 UI2-4）
  const showConnectBanner = uiMode === "simple" && dbReady === true && providerCount === 0 && connectSkipped && !connectOpen;

  // 应用启动：初始化 SQLite 并加载历史会话
  useEffect(() => {
    (async () => {
      try {
        await initDb();
        // 各数据源互不依赖，并行加载（回收站先清理过期项再读列表），缩短启动白屏时间
        // 单项失败只记录日志，不阻塞应用进入（数据库本身可用即可）
        const tasks: Array<[string, () => Promise<unknown>]> = [
          ["sessions", () => loadFromDb()],
          ["templates", () => loadTemplates()],
          ["characters", () => loadCharacters()],
          ["mcp", () => loadMcps()],
          ["worldRules", () => loadWorldRules()],
          ["trash", () => clearExpiredTrash().then(() => loadTrashFromDb())],
          ["cardTrash", () => clearCardTrash().then(() => loadCardTrash())],
          ["worldTrash", () => clearWorldTrash().then(() => loadWorldTrash())],
        ];
        const settled = await Promise.allSettled(tasks.map(([, fn]) => fn()));
        settled.forEach((r, i) => {
          if (r.status === "rejected") {
            logError(`[startup] ${tasks[i][0]} 加载失败`, r.reason instanceof Error ? r.reason.message : String(r.reason), r.reason);
          }
        });

        // V2：升级后一次性把 0.3.0 的玩家视角故事固定住，再恢复全局文风
        try {
          await migrateStyleScopeOnce();
        } catch (e) {
          console.error("[startup] style scope migration failed:", e);
        }

        // Initialize tools enabled flag from DB
        try {
          const { getAppSetting, setAppSetting } = await import("@/lib/db");
          const webSearchOn = await getAppSetting("web_search_enabled");
          // 首次启动默认关闭联网搜索：不支持 tools 的模型会在开启后直接 400
          const isOn = webSearchOn === "1";
          if (webSearchOn === null) {
            bg(setAppSetting("web_search_enabled", "0"), "AppShell:setWebSearchOff");
          }
          setWebSearchOn(isOn);
          const mcpIdsRaw = await getAppSetting("mcp_active_server_ids");
          if (mcpIdsRaw) {
            try {
              const ids: string[] = JSON.parse(mcpIdsRaw);
              if (ids.length > 0) setMcpActive(true);
            } catch {}
          }
        } catch {}

        // 启动阶段判定：有活跃会话则进入对话模式，否则进入开局流程
        // 仅首次启动时判定一次，避免后续切换会话被覆盖
        if (!phaseInitializedRef.current) {
          phaseInitializedRef.current = true;
          const { sessions, activeId } = useSessionStore.getState();
          // 首次启动（无任何会话）不再自动创建空白会话：直接进入开局流程（先选题材再开故事）
          const hasActive = activeId && sessions.some((s) => s.id === activeId);
          // 若无活跃会话且有历史会话，激活最近一条
          if (!hasActive && sessions.length > 0) {
            const latest = [...sessions].sort((a, b) => b.updatedAt - a.updatedAt)[0];
            if (latest) useSessionStore.getState().setActive(latest.id);
          }
          const finalActiveId = useSessionStore.getState().activeId;
          setAppPhase(finalActiveId ? "dialogue" : "onboarding");
        }

        // 规范 UI3-1：简洁模式的启动路由（与 appPhase 互不影响）
        {
          const ui = useUIStore.getState();
          if (ui.uiMode === "simple") {
            const { sessions } = useSessionStore.getState();
            const hasProvider = useProviderStore.getState().providers.length > 0;
            const route =
              !hasProvider && !ui.connectSkipped
                ? "connect"
                : sessions.length === 0
                  ? "quickstart"
                  : "home";
            ui.setSimpleRoute(route);
          }
        }

        setDbReady(true);
      } catch (e) {
        console.error("[db] init failed:", e);
        setDbReady(false);
      }
    })();
  }, [loadFromDb, loadTemplates, loadCharacters, loadMcps, loadWorldRules, loadTrashFromDb, clearExpiredTrash, loadCardTrash, clearCardTrash, loadWorldTrash, clearWorldTrash]);

  useEffect(() => {
    const currentTheme = effectiveTheme();
    setEff(currentTheme);
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const handler = () => { if (theme === "system") setEff(mq.matches ? "dark" : "light"); };
    mq.addEventListener("change", handler);
    // Android WebView 不派发 uiMode 媒体查询变化（matchMedia change 不触发），轮询兜底实现实时跟随
    const isAndroid = typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent);
    let poll: ReturnType<typeof setInterval> | null = null;
    if (isAndroid) {
      poll = setInterval(() => {
        if (theme === "system") setEff(mq.matches ? "dark" : "light");
      }, 1500);
    }
    return () => {
      mq.removeEventListener("change", handler);
      if (poll) clearInterval(poll);
    };
  }, [theme, effectiveTheme]);

  // 正文默认跟随本机系统字体；仅当用户主动选宋体/楷体时换栈
  useEffect(() => {
    document.documentElement.style.setProperty("--reader-font", readerFontStack(readerFont));
  }, [readerFont]);

  // 同步原生窗口标题栏主题
  useEffect(() => {
    getCurrentWindow().setTheme(eff).catch(() => {});
  }, [eff]);

  // Android 返回手势：分层消费（连接页内部 → “需要 AI”引导 → 创建模式 → 确认对话框 → 设置面板 → 开局步骤回退），未消费则交给根级「两次返回退出」
  useEffect(() => {
    const unregister = registerBackHandler(() => {
      const s = useUIStore.getState();
      // 连接页内部的返回（第二屏→第一屏等）由 ConnectAI 自己的 handler 处理（后注册先消费）
      if (s.needConnectOpen) {
        s.setNeedConnectOpen(false);
        return true;
      }
      if (s.createMode) {
        useCreateStore.getState().close();
        s.setCreateMode(null);
        return true;
      }
      if (s.showModeIntro) {
        s.setShowModeIntro(false);
        return true;
      }
      if (welcomeView === "setup") {
        setWelcomeView("home");
        return true;
      }
      if (showExitConfirm) {
        setShowExitConfirm(false);
        return true;
      }
      if (deleteTarget) {
        setDeleteTarget(null);
        return true;
      }
      if (showRemoveAllConfirm) {
        setShowRemoveAllConfirm(false);
        return true;
      }
      if (s.settingsOpen) {
        // 简洁设置：先退内部页（高级/指南/云同步），再关整个设置
        if (s.uiMode === "simple" && s.settingsView !== "main") {
          s.setSettingsView("main");
          return true;
        }
        s.closeSettings();
        return true;
      }
      // 规范 UI3-1：简洁模式的路由返回（chat → home；quickstart/library → home；connect → 取消连接）
      if (s.uiMode === "simple") {
        if (s.simpleRoute === "chat") {
          s.setSimpleRoute("home");
          return true;
        }
        if (s.simpleRoute === "library") {
          s.setSimpleRoute("home");
          return true;
        }
        if (s.simpleRoute === "quickstart") {
          s.setSimpleRoute("home");
          return true;
        }
        if (s.simpleRoute === "connect") {
          s.closeConnect();
          s.setSimpleRoute(useSessionStore.getState().sessions.length > 0 ? "home" : "quickstart");
          return true;
        }
      }
      if (s.uiMode !== "simple" && s.appPhase === "onboarding" && s.onboardingStep > 1) {
        s.setOnboardingStep((s.onboardingStep - 1) as any);
        return true;
      }
      return false;
    });
    return unregister;
  }, [showExitConfirm, deleteTarget, showRemoveAllConfirm, welcomeView]);

  useEffect(() => {
    if (!isAndroid) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    import("@tauri-apps/api/app").then(({ onBackButtonPress }) => {
      if (disposed) return;
      onBackButtonPress(async () => {
        const consumed = await dispatchBack();
        if (consumed) return;
        const now = Date.now();
        if (now - lastBackRef.current < 2000) {
          const { invoke } = await import("@tauri-apps/api/core");
          // V3：退出前把撤销期内的待删项落库，保存未完成时取消退出
          const flushed = await flushPendingWrites();
          if (!flushed) {
            lastBackRef.current = 0;
            useUIStore.getState().notify("数据仍在保存，已取消退出，请稍后重试");
            return;
          }
          await Promise.race([
            flushLogsAsync().catch(() => {}),
            new Promise<void>((resolve) => setTimeout(resolve, 1000)),
          ]);
          invoke("exit_app").catch(() => {});
        } else {
          lastBackRef.current = now;
          useUIStore.getState().notify("再按一次返回退出");
        }
      }).then((listener) => {
          if (disposed) listener.unregister().catch(() => {});
        else
          unlisten = () => {
            listener.unregister().catch(() => {});
          };
      });
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  // 窗口关闭确认
  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    getCurrentWindow().onCloseRequested(async (event) => {
      event.preventDefault();
      // 关闭前先落盘待写日志，避免最后一批丢失（失败不阻塞退出）
      void flushLogsAsync().catch(() => {});
      if (disposed) return;
      if (!exitConfirmRef.current) {
        exitConfirmRef.current = true;
        setShowExitConfirm(true);
      }
    }).then((fn) => {
      if (disposed) fn();
      else unlisten = fn;
    }).catch(() => {});
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  const handleExitConfirm = async () => {
    exitConfirmRef.current = false;
    setShowExitConfirm(false);
    try {
      const flushed = await flushPendingWrites();
      if (!flushed) {
        useUIStore.getState().notify("数据仍在保存，已取消退出，请稍后重试");
        return;
      }
      await Promise.race([
        flushLogsAsync().catch(() => {}),
        new Promise<void>((resolve) => setTimeout(resolve, 1000)),
      ]);
    } catch {
      useUIStore.getState().notify("退出前保存失败，已取消退出，请检查运行日志");
      return;
    }
    getCurrentWindow().destroy();
  };

  const handleExitCancel = () => {
    exitConfirmRef.current = false;
    setShowExitConfirm(false);
  };

  // 开局流程退出：有活跃会话 → 回到对话模式；无会话（首次进入）→ 退出应用确认
  const handleOnboardingExit = () => {
    const ui = useUIStore.getState();
    const { activeId, sessions } = useSessionStore.getState();
    const hasActive = activeId && sessions.some((s) => s.id === activeId);
    if (hasActive) {
      ui.resetOnboarding();
      ui.setAppPhase("dialogue");
    } else {
      setShowExitConfirm(true);
    }
  };

  // 欢迎页：跳过 → 直接进入对话；配置完成（关闭设置面板且已配置 provider）→ 进入正常流程
  const handleWelcomeSkip = () => {
    try {
      localStorage.setItem("airp-welcome-v1", "1");
    } catch {}
    setWelcomeSeen(true);
    setAppPhase("dialogue");
  };

  const handleWelcomeConfigure = () => {
    setWelcomeView("setup");
  };

  // 独立 API 配置页保存完成：标记已见 → 进入世界选择页（开局流程）
  const handleWelcomeApiSaved = () => {
    try {
      localStorage.setItem("airp-welcome-v1", "1");
    } catch {}
    setWelcomeSeen(true);
    setAppPhase("onboarding");
  };

  useEffect(() => {
    if (settingsOpen || welcomeSeen || providerCount === 0) return;
    try {
      localStorage.setItem("airp-welcome-v1", "1");
    } catch {}
    setWelcomeSeen(true);
    setAppPhase(useSessionStore.getState().activeId ? "dialogue" : "onboarding");
  }, [settingsOpen, welcomeSeen, providerCount, setAppPhase]);

  // ===== 第 2 批：连接页自动进入与关闭（规范 UI2-3/UI2-4） =====
  // 简洁模式：数据库就绪后无服务商且没点过“先逛逛” → 自动进入连接页；classic 模式不干预
  useEffect(() => {
    if (dbReady !== true) return;
    const s = useUIStore.getState();
    if (s.uiMode !== "simple") return;
    if (providerCount === 0 && !s.connectSkipped && !connectOpen) {
      s.setSimpleRoute("connect");
      s.openConnect({ from: "first" });
    }
  }, [dbReady, providerCount, uiMode, connectSkipped, connectOpen]);

  // 切回 classic 模式时关掉简洁模式专属的引导/连接层，避免残留
  useEffect(() => {
    if (uiMode === "classic") {
      const s = useUIStore.getState();
      if (s.connectRequest) s.closeConnect();
      if (s.needConnectOpen) s.setNeedConnectOpen(false);
    }
  }, [uiMode]);

  // 规范 UI3-1：简洁模式的对话层保持挂载；设置面板关闭后回到书架
  useEffect(() => {
    if (uiMode === "simple" && simpleRoute === "chat") setChatMounted(true);
  }, [uiMode, simpleRoute]);

  useEffect(() => {
    if (uiMode !== "simple") return;
    if (simpleRoute === "settings" && !settingsOpen) {
      useUIStore.getState().setSimpleRoute("home");
    }
  }, [uiMode, simpleRoute, settingsOpen]);

  // 连接成功（规范 UI2-3）：关闭连接页并回到入口位置；
  // “开始故事”被引导进来的自动续开局由 useChat 监听 connectSucceededAt 完成（规范 UI2-4）
  const handleConnectFinished = () => {
    const ui = useUIStore.getState();
    const from = ui.connectRequest?.from;
    ui.closeConnect();
    ui.setConnectPendingStart(false);
    if (ui.uiMode === "simple") {
      // 规范 UI3-1：连上之后的落点由路由决定（有故事回书架，没有去快速开始）
      if (from === "first") {
        ui.setSimpleRoute(useSessionStore.getState().sessions.length > 0 ? "home" : "quickstart");
      } else if (ui.simpleRoute === "connect") {
        ui.setSimpleRoute(useSessionStore.getState().sessions.length > 0 ? "home" : "quickstart");
      }
      return;
    }
    if (from === "first") {
      setAppPhase(useSessionStore.getState().activeId ? "dialogue" : "onboarding");
    }
    // settings/chat/later：留在原位（设置面板/对话/开局流程都在下层）
  };

  // 连接页第一屏取消：from=first 即“先逛逛”（connectSkipped 已在 ConnectAI 里置位）
  const handleConnectCancel = () => {
    const ui = useUIStore.getState();
    ui.closeConnect();
    if (ui.uiMode === "simple") {
      if (!useSessionStore.getState().activeId) {
        ui.setSimpleRoute(useSessionStore.getState().sessions.length > 0 ? "home" : "quickstart");
      }
      return;
    }
    if (!useSessionStore.getState().activeId && ui.appPhase !== "onboarding") {
      setAppPhase("onboarding");
    }
  };

  // “需要 AI”引导 → 去连接（规范 UI2-4）：记住来源，成功后回原位
  const handleNeedConnectGo = () => {
    const ui = useUIStore.getState();
    ui.setNeedConnectOpen(false);
    const hasActive = !!useSessionStore.getState().activeId;
    // 快速开始页还没建会话：完成后回到快速开始（from=later），页面会留在原位
    const route = ui.uiMode === "simple" ? ui.simpleRoute : null;
    ui.openConnect({ from: route === "quickstart" ? "later" : hasActive ? "chat" : "later" });
  };

  const handleDeleteConfirm = () => {
    if (!deleteTarget) return;
    const result = removeSession(deleteTarget.id);
    if (!result.ok && result.reason) {
      alert(result.reason);
    }
    setDeleteTarget(null);
  };

  const handleDeleteCancel = () => setDeleteTarget(null);

  // ===== 第 2 批：简洁模式专属层（首页提示条 / “需要 AI”引导 / 连接页全屏弹层） =====
  // bannerMode：flow=开局流程顶部（推下内容起点）；float=对话模式悬浮条。classic 模式下全部不渲染
  const renderConnectLayers = (bannerMode: "flow" | "float" | "none") => (
    <>
      {bannerMode !== "none" && showConnectBanner && (
        <div className={`nx-connectbanner nx-connectbanner--${bannerMode}`}>
          <span>还没连接 AI，故事暂时写不了。</span>
          <button className="nx-connectbanner-btn" onClick={handleNeedConnectGo}>
            去连接
          </button>
        </div>
      )}
      {needConnectAnim.mounted && (
        <div
          className={
            needConnectAnim.phase === "in"
              ? "nx-sheetmask anim-overlay-in"
              : needConnectAnim.phase === "out"
                ? "nx-sheetmask anim-overlay-out"
                : "nx-sheetmask anim-init"
          }
          onClick={() => useUIStore.getState().setNeedConnectOpen(false)}
        >
          <div
            className={
              "nx-sheet " +
              (needConnectAnim.phase === "in" ? "nx-sheet-in" : needConnectAnim.phase === "out" ? "nx-sheet-out" : "")
            }
            role="dialog"
            aria-label="先连接一个 AI"
            onClick={(e) => e.stopPropagation()}
          >
            <h3>先连接一个 AI</h3>
            <p>故事需要 AI 来写。连接一次就好，大约 1 分钟，你刚才选的题材会保留。</p>
            <div className="nx-sheet-ops">
              <button className="nx-btn nx-btn--ghost" onClick={() => useUIStore.getState().setNeedConnectOpen(false)}>
                再看看
              </button>
              <button className="nx-btn nx-btn--primary" onClick={handleNeedConnectGo}>
                去连接
              </button>
            </div>
          </div>
        </div>
      )}
      {connectAnim.mounted && connectRequest && (
        <div
          className={
            connectAnim.phase === "in" ? "anim-sheet-in" : connectAnim.phase === "out" ? "anim-sheet-out" : "anim-init"
          }
          style={{ position: "fixed", inset: 0, zIndex: 2450 }}
        >
          <ConnectAI request={connectRequest} onFinished={handleConnectFinished} onCancel={handleConnectCancel} />
        </div>
      )}
    </>
  );

  // DB 初始化完成前显示加载态,避免 persist 的旧状态闪烁
  // uiStore 已用 partialize 排除 appPhase/onboardingStep,但保险起见在 DB ready 前统一不渲染
  if (dbReady === null) {
    return (
      <div className={`theme-${eff}`} style={{ height: "100vh", width: "100vw", display: "flex", alignItems: "center", justifyContent: "center", background: "var(--seed-bg, #0c0c10)" }}>
        <TitleBar />
        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 16 }}>
          <div style={{
            width: 32, height: 32, borderRadius: "50%",
            border: "2px solid var(--seed-accent, #7c6aef)",
            borderTopColor: "transparent",
            animation: "spin 0.8s linear infinite",
          }} />
          <span style={{ fontSize: 13, color: "var(--seed-muted, #6b6880)", letterSpacing: "0.05em" }}>正在加载...</span>
        </div>
        <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
      </div>
    );
  }

  // 简洁模式（规范 UI3-1）：书架 / 快速开始 / 对话 / 素材库，由 simpleRoute 决定当前页面；
  // 经典模式以下的所有分支保持不变
  if (uiMode === "simple") {
    return (
      <div data-platform={isAndroid ? "android" : "desktop"} className={`theme-${eff}`} style={{ height: "100dvh", width: "100vw", position: "relative", overflow: "hidden", background: "var(--seed-bg)" }}>
        <TitleBar />
        {renderConnectLayers("none")}

        {wide && simpleRoute === "chat" && <WideShelfRail />}
        {chatMounted && (
          <div
            className={"nx-chatroute" + (wide && simpleRoute === "chat" ? " nx-chatroute--wide" : "")}
            style={{ display: simpleRoute === "chat" ? "block" : "none", height: "100%", position: "relative" }}
          >
            <DialogueNovel />
          </div>
        )}

        {simpleRoute !== "chat" && (
          <>
            {(simpleRoute === "home" || simpleRoute === "connect" || simpleRoute === "settings") && <Bookshelf />}
            {simpleRoute === "quickstart" && <QuickStart />}
            {simpleRoute === "library" && <Library />}
          </>
        )}

        {/* 全局提示：uiStore.notify 的落点（整理成新卷等后台动作的失败/进度提示靠它可见） */}
        {uiToast && (
          <div className="nx-globaltoast" role="status">
            {uiToast}
          </div>
        )}

        {settingsAnim.mounted && <SimpleSettings phase={settingsAnim.phase} />}
        {showModeIntro && !settingsOpen && <ModeIntroSheet />}
        {exitConfirmAnim.mounted && (
          <ConfirmDialog
            phase={exitConfirmAnim.phase}
            title="退出应用"
            message="确定要退出吗？"
            confirmLabel="退出"
            cancelLabel="取消"
            onConfirm={handleExitConfirm}
            onCancel={handleExitCancel}
          />
        )}
        {createAnim.mounted && <CreateModeView phase={createAnim.phase} />}
      </div>
    );
  }

  // 欢迎页：首次启动且未配置模型服务时展示（配置或跳过后不再出现）
  if (showWelcome) {
    return (
      <div data-platform={isAndroid ? "android" : "desktop"} className={`theme-${eff}`} style={{ height: "100vh", width: "100vw", overflow: "hidden", background: "var(--seed-bg)" }}>
        <TitleBar />
        {welcomeView === "home" ? (
          <WelcomeScreen onSkip={handleWelcomeSkip} onConfigure={handleWelcomeConfigure} />
        ) : (
          <WelcomeApiSetup onBack={() => setWelcomeView("home")} onSaved={handleWelcomeApiSaved} />
        )}
        {settingsAnim.mounted && <ProviderConfigPanel phase={settingsAnim.phase} />}
        {exitConfirmAnim.mounted && (
          <ConfirmDialog
            phase={exitConfirmAnim.phase}
            title="退出应用"
            message="确定要退出吗？"
            confirmLabel="退出"
            cancelLabel="取消"
            onConfirm={handleExitConfirm}
            onCancel={handleExitCancel}
          />
        )}
        {createAnim.mounted && <CreateModeView phase={createAnim.phase} />}
      </div>
    );
  }

  // 开局流程：全屏覆盖，无 sidebar/header
  if (appPhase === "onboarding") {
    return (
      <div data-platform={isAndroid ? "android" : "desktop"} className={`theme-${eff}`} style={{ height: "100vh", width: "100vw", overflow: "hidden", background: "var(--seed-bg)" }}>
        <TitleBar />
        {renderConnectLayers("flow")}
        <OnboardingFlow onExit={handleOnboardingExit} />
        {settingsAnim.mounted && <ProviderConfigPanel phase={settingsAnim.phase} />}
        {exitConfirmAnim.mounted && (
          <ConfirmDialog
            phase={exitConfirmAnim.phase}
            title="退出应用"
            message="确定要退出吗？"
            confirmLabel="退出"
            cancelLabel="取消"
            onConfirm={handleExitConfirm}
            onCancel={handleExitCancel}
          />
        )}
        {createAnim.mounted && <CreateModeView phase={createAnim.phase} />}
      </div>
    );
  }

  // 对话模式：全屏沉浸式小说对话（DialogueNovel 内置 FunctionBar 与会话管理）
  // 设计稿 dialogue 页面无顶部 header，仅靠右上角 info-badge 与底部 FunctionBar
  return (
    <div data-platform={isAndroid ? "android" : "desktop"} className={`theme-${eff}`} style={{ height: "100vh", width: "100vw", position: "relative", overflow: "hidden", background: "var(--seed-bg)" }}>
      {/* 自绘标题栏：无边框窗口的拖拽区 + 窗口控制按钮 */}
      <TitleBar />

      {renderConnectLayers("float")}

      <DialogueNovel />

      {/* 传统 Sidebar：默认不显示，仅当用户从 FunctionBar 外的途径打开时渲染 */}
      {sidebarAnim.mounted && (
        <div
          className={sidebarAnim.phase === "in" ? "anim-drawer-in" : sidebarAnim.phase === "out" ? "anim-drawer-out" : "anim-init"}
          style={{
            position: "absolute", top: 0, left: 0, bottom: 0, zIndex: 150,
            display: "flex", flexDirection: "column",
            width: 240, minWidth: 240,
            background: "var(--seed-glass)", backdropFilter: "blur(20px)",
            borderRight: "1px solid var(--seed-border)",
            boxShadow: "4px 0 24px rgba(0,0,0,0.3)",
          }}
        >
          <div className="glass-sidebar" style={{ flex: 1 }}>
            <SessionList onDeleteRequest={(id, title) => setDeleteTarget({ id, title })} onRemoveAllRequest={() => setShowRemoveAllConfirm(true)} />
          </div>
        </div>
      )}

      {settingsAnim.mounted && <ProviderConfigPanel phase={settingsAnim.phase} />}

      {exitConfirmAnim.mounted && (
        <ConfirmDialog
          phase={exitConfirmAnim.phase}
          title="退出应用"
          message="确定要退出吗？"
          confirmLabel="退出"
          cancelLabel="取消"
          onConfirm={handleExitConfirm}
          onCancel={handleExitCancel}
        />
      )}

      {deleteAnim.mounted && (
        <ConfirmDialog
          phase={deleteAnim.phase}
          title="删除对话"
          message={`确定要删除「${deleteTarget?.title}」吗？删除后可在回收站中恢复。`}
          confirmLabel="删除"
          cancelLabel="取消"
          onConfirm={handleDeleteConfirm}
          onCancel={handleDeleteCancel}
        />
      )}

      {removeAllAnim.mounted && (
        <ConfirmDialog
          phase={removeAllAnim.phase}
          title="清空所有对话"
          message="确定要删除所有对话吗？删除后可在回收站中恢复。"
          confirmLabel="清空"
          cancelLabel="取消"
          onConfirm={() => { removeAllSessions(); setShowRemoveAllConfirm(false); }}
          onCancel={() => setShowRemoveAllConfirm(false)}
        />
      )}

      {createAnim.mounted && <CreateModeView phase={createAnim.phase} />}
    </div>
  );
}
