import { useEffect, useState, useRef } from "react";
import { Library, Plus, User, BookOpen } from "lucide-react";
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
import { groupSessions } from "@/lib/storyGroups";
import { DialogueNovel } from "@/components/Chat/DialogueNovel";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { ConfirmDialog } from "@/components/Layout/ConfirmDialog";
import { isAndroid, registerBackHandler, dispatchBack } from "@/lib/androidBack";
import { useAnimatedVisibility } from "@/hooks/useAnimatedVisibility";
import { TitleBar } from "@/components/Layout/TitleBar";
import { CreateModeView } from "@/components/Create/CreateModeView";
import { ConnectAI } from "@/components/Connect/ConnectAI";
import { Bookshelf } from "@/components/Home/Bookshelf";
import { QuickStart } from "@/components/Home/QuickStart";
import { Library as LibraryView } from "@/components/Library/Library";
import { SimpleSettings } from "@/components/Settings/SimpleSettings";
import { ModeIntroSheet } from "@/components/Settings/ModeIntroSheet";
import { ContextMenuHost } from "@/components/Layout/ContextMenu";
import { installContextMenuGuard } from "@/lib/contextMenu";

/** 底部导航的四个去处（原型：书架 / 新故事 / 素材 / 我的） */
type NavKey = "home" | "quickstart" | "library" | "settings";
const NAV_ITEMS: Array<{ key: NavKey; label: string; icon: typeof Library }> = [
  { key: "home", label: "书架", icon: BookOpen },
  { key: "quickstart", label: "新故事", icon: Plus },
  { key: "library", label: "素材", icon: Library },
  { key: "settings", label: "我的", icon: User },
];

/** 非 Tauri 环境（浏览器里跑前端）没有窗口 API，拿不到窗口时返回 null */
function currentWin() {
  try {
    return getCurrentWindow();
  } catch {
    return null;
  }
}

export function AppShell() {
  const settingsOpen = useUIStore((s) => s.settingsOpen);
  const theme = useUIStore((s) => s.theme);
  const effectiveTheme = useUIStore((s) => s.effectiveTheme);
  const setWebSearchOn = useUIStore((s) => s.setWebSearchOn);
  const setMcpActive = useUIStore((s) => s.setMcpActive);
  const createMode = useUIStore((s) => s.createMode);
  const showModeIntro = useUIStore((s) => s.showModeIntro);
  const readerFont = useUIStore((s) => s.readerFont);
  const uiToast = useUIStore((s) => s.toast);
  const simpleRoute = useUIStore((s) => s.simpleRoute);
  const setSimpleRoute = useUIStore((s) => s.setSimpleRoute);
  const openSettings = useUIStore((s) => s.openSettings);
  const connectSkipped = useUIStore((s) => s.connectSkipped);
  const connectRequest = useUIStore((s) => s.connectRequest);
  const needConnectOpen = useUIStore((s) => s.needConnectOpen);

  const loadFromDb = useSessionStore((s) => s.loadFromDb);
  const sessions = useSessionStore((s) => s.sessions);
  const favorites = useSessionStore((s) => s.favorites);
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
  const providerCount = useProviderStore((s) => s.providers.length);

  // 全局禁用 WebView 原生右键菜单；输入框弹出精简编辑菜单
  useEffect(
    () =>
      installContextMenuGuard({
        notify: (msg) => useUIStore.getState().notify(msg),
      }),
    [],
  );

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
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  });

  const connectOpen = !!connectRequest;
  const settingsAnim = useAnimatedVisibility(settingsOpen, 300);
  const [dbReady, setDbReady] = useState<boolean | null>(null);
  const [showExitConfirm, setShowExitConfirm] = useState(false);
  const exitConfirmRef = useRef(false);
  const lastBackRef = useRef(0);
  // 对话层一旦进入就保持挂载（回书架时隐藏），避免再次进入时消息重新加载闪烁
  const [chatMounted, setChatMounted] = useState(false);

  // 全局快捷键：Ctrl/⌘+K 搜索、Ctrl/⌘+N 开始新故事
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const ui = useUIStore.getState();
      if (ui.settingsOpen || ui.connectRequest || ui.createMode) return;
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

  const exitConfirmAnim = useAnimatedVisibility(showExitConfirm, 220);
  const createAnim = useAnimatedVisibility(!!createMode, 300);
  const connectAnim = useAnimatedVisibility(connectOpen, 300);
  const needConnectAnim = useAnimatedVisibility(needConnectOpen, 240);
  const showConnectBanner = dbReady === true && providerCount === 0 && connectSkipped && !connectOpen && !settingsOpen && (simpleRoute === "home" || simpleRoute === "library");

  // 应用启动：初始化 SQLite 并加载历史会话
  useEffect(() => {
    (async () => {
      try {
        await initDb({
          // db.ts 是纯工具层，不直接依赖 store；迁移失败的提示在这里注入
          onMigrationError: (msg) => useUIStore.getState().notify(msg, "settings"),
        });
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

        try {
          await migrateStyleScopeOnce();
        } catch (e) {
          console.error("[startup] style scope migration failed:", e);
        }

        try {
          const { getAppSetting, setAppSetting } = await import("@/lib/db");
          const webSearchOn = await getAppSetting("web_search_enabled");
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

        // 有历史会话则激活最近一条，避免回到空白对话
        const { sessions: loaded, activeId } = useSessionStore.getState();
        const hasActive = activeId && loaded.some((s) => s.id === activeId);
        if (!hasActive && loaded.length > 0) {
          const latest = [...loaded].sort((a, b) => b.updatedAt - a.updatedAt)[0];
          if (latest) useSessionStore.getState().setActive(latest.id);
        }

        // 启动落点：无 AI 服务且没点过“先逛逛” → 连接页；否则有故事回书架，没有去新故事
        {
          const ui = useUIStore.getState();
          const hasProvider = useProviderStore.getState().providers.length > 0;
          const route =
            !hasProvider && !ui.connectSkipped
              ? "connect"
              : useSessionStore.getState().sessions.length === 0
                ? "quickstart"
                : "home";
          ui.setSimpleRoute(route);
          if (route === "connect") ui.openConnect({ from: "first" });
        }

        setDbReady(true);
      } catch (e) {
        console.error("[db] init failed:", e);
        setDbReady(false);
      }
    })();
  }, [loadFromDb, loadTemplates, loadCharacters, loadMcps, loadWorldRules, loadTrashFromDb, clearExpiredTrash, loadCardTrash, clearCardTrash, loadWorldTrash, clearWorldTrash, setMcpActive, setWebSearchOn]);

  useEffect(() => {
    const currentTheme = effectiveTheme();
    setEff(currentTheme);
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const handler = () => { if (theme === "system") setEff(mq.matches ? "dark" : "light"); };
    mq.addEventListener("change", handler);
    const android = typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent);
    let poll: ReturnType<typeof setInterval> | null = null;
    if (android) {
      poll = setInterval(() => {
        if (theme === "system") setEff(mq.matches ? "dark" : "light");
      }, 1500);
    }
    return () => {
      mq.removeEventListener("change", handler);
      if (poll) clearInterval(poll);
    };
  }, [theme, effectiveTheme]);

  useEffect(() => {
    document.documentElement.style.setProperty("--reader-font", readerFontStack(readerFont));
  }, [readerFont]);

  useEffect(() => {
    currentWin()?.setTheme(eff).catch(() => {});
    // 主题类同时挂在 html 上：createPortal 到 body 的弹层也要拿到同一套颜色变量
    const root = document.documentElement;
    root.classList.remove("theme-light", "theme-dark");
    root.classList.add(`theme-${eff}`);
    root.style.colorScheme = eff;
  }, [eff]);

  // Android 返回手势：分层消费，未消费则交给根级「两次返回退出」
  useEffect(() => {
    const unregister = registerBackHandler(() => {
      const s = useUIStore.getState();
      if (s.needConnectOpen) {
        s.setNeedConnectOpen(false);
        return true;
      }
      if (s.createMode) {
        s.setCreateMode(null);
        return true;
      }
      if (s.showModeIntro) {
        s.setShowModeIntro(false);
        return true;
      }
      if (showExitConfirm) {
        setShowExitConfirm(false);
        return true;
      }
      if (s.settingsOpen) {
        if (s.settingsView !== "main") {
          s.setSettingsView("main");
          return true;
        }
        s.closeSettings();
        return true;
      }
      if (s.simpleRoute === "chat") {
        s.setSimpleRoute("home");
        return true;
      }
      if (s.simpleRoute === "library" || s.simpleRoute === "quickstart") {
        s.setSimpleRoute("home");
        return true;
      }
      if (s.simpleRoute === "connect") {
        s.closeConnect();
        s.setSimpleRoute(useSessionStore.getState().sessions.length > 0 ? "home" : "quickstart");
        return true;
      }
      return false;
    });
    return unregister;
  }, [showExitConfirm]);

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
        else unlisten = () => { listener.unregister().catch(() => {}); };
      });
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  // 窗口关闭确认
  useEffect(() => {
    const win = currentWin();
    if (!win) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    win.onCloseRequested(async (event) => {
      event.preventDefault();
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
    currentWin()?.destroy();
  };

  const handleExitCancel = () => {
    exitConfirmRef.current = false;
    setShowExitConfirm(false);
  };

  // 无 AI 服务时的连接引导（来自首页提示条 / 需要 AI 弹层）
  const handleNeedConnectGo = () => {
    const ui = useUIStore.getState();
    ui.setNeedConnectOpen(false);
    const hasActive = !!useSessionStore.getState().activeId;
    const route = ui.simpleRoute;
    ui.openConnect({ from: route === "quickstart" ? "later" : hasActive ? "chat" : "later" });
  };

  const handleConnectFinished = () => {
    const ui = useUIStore.getState();
    const from = ui.connectRequest?.from;
    ui.closeConnect();
    ui.setConnectPendingStart(false);
    if (from === "first" || ui.simpleRoute === "connect") {
      ui.setSimpleRoute(useSessionStore.getState().sessions.length > 0 ? "home" : "quickstart");
    }
  };

  const handleConnectCancel = () => {
    const ui = useUIStore.getState();
    ui.closeConnect();
    if (!useSessionStore.getState().activeId) {
      ui.setSimpleRoute(useSessionStore.getState().sessions.length > 0 ? "home" : "quickstart");
    }
  };

  useEffect(() => {
    if (simpleRoute === "chat") setChatMounted(true);
  }, [simpleRoute]);

  useEffect(() => {
    if (simpleRoute === "settings" && !settingsOpen) setSimpleRoute("home");
  }, [simpleRoute, settingsOpen, setSimpleRoute]);

  const navKey: NavKey = settingsOpen
    ? "settings"
    : simpleRoute === "quickstart"
      ? "quickstart"
      : simpleRoute === "library"
        ? "library"
        : "home";

  const goNav = (key: NavKey) => {
    if (key === "settings") {
      openSettings(simpleRoute === "chat" ? "chat" : "home");
      return;
    }
    // 设置是覆盖层：不先关闭的话，点侧栏其他项只是换底下的页面，设置层仍盖在上面
    if (settingsOpen) useUIStore.getState().closeSettings();
    setSimpleRoute(key);
  };

  const recent = groupSessions(sessions, favorites).slice(0, 3);
  /** 侧栏「最近」：和书架里的行一样打开会话；找不到会话时明确提示，不要静默不动 */
  const openRecent = (group: ReturnType<typeof groupSessions>[number]) => {
    const st = useSessionStore.getState();
    const target =
      st.sessions.find((x) => x.id === group.latest.id) ??
      group.volumes.slice().reverse().find((s) => st.sessions.some((x) => x.id === s.id));
    if (!target) {
      useUIStore.getState().notify("这个会话已经不在了，可能被删除了");
      return;
    }
    if (settingsOpen) useUIStore.getState().closeSettings();
    st.setActive(target.id);
    setSimpleRoute("chat");
  };
  const chatRoute = simpleRoute === "chat";
  const connectLayers = (
    <>
      {showConnectBanner && (
        <div className="nx-connectbanner">
          <span>还没连接 AI，故事暂时写不了。</span>
          <button className="nx-connectbanner-btn" onClick={handleNeedConnectGo}>去连接</button>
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
            className={"nx-sheet " + (needConnectAnim.phase === "in" ? "nx-sheet-in" : needConnectAnim.phase === "out" ? "nx-sheet-out" : "")}
            role="dialog"
            aria-label="先连接一个 AI"
            onClick={(e) => e.stopPropagation()}
          >
            <h3>先连接一个 AI</h3>
            <p>故事需要 AI 来写。连接一次就好，大约 1 分钟，你刚才选的题材会保留。</p>
            <div className="nx-sheet-ops">
              <button className="nx-btn nx-btn--ghost" onClick={() => useUIStore.getState().setNeedConnectOpen(false)}>再看看</button>
              <button className="nx-btn nx-btn--primary" onClick={handleNeedConnectGo}>去连接</button>
            </div>
          </div>
        </div>
      )}
      {connectAnim.mounted && connectRequest && (
        <div
          className={connectAnim.phase === "in" ? "anim-sheet-in" : connectAnim.phase === "out" ? "anim-sheet-out" : "anim-init"}
          style={{ position: "fixed", inset: 0, zIndex: 2450 }}
        >
          <ConnectAI request={connectRequest} onFinished={handleConnectFinished} onCancel={handleConnectCancel} />
        </div>
      )}
    </>
  );

  if (dbReady === null) {
    return (
      <div className={`theme-${eff}`} style={{ height: "100vh", width: "100vw", display: "flex", alignItems: "center", justifyContent: "center", background: "var(--seed-bg)" }}>
        <TitleBar />
        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 16 }}>
          <div style={{
            width: 30, height: 30, borderRadius: "50%",
            border: "2px solid var(--seed-accent)",
            borderTopColor: "transparent",
            animation: "spin 0.8s linear infinite",
          }} />
          <span style={{ fontSize: 12.5, color: "var(--seed-muted)", letterSpacing: "0.06em" }}>正在加载…</span>
        </div>
        <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
      </div>
    );
  }

  return (
    <div data-platform={isAndroid ? "android" : "desktop"} className={`nr-app theme-${eff}`}>
      <TitleBar />
      {connectLayers}

      {/* 桌面侧栏 */}
      <aside className="nr-rail">
        <nav className="nr-rail-nav">
          {NAV_ITEMS.map(({ key, label, icon: Icon }) => (
            <button key={key} className={navKey === key ? "on" : ""} onClick={() => goNav(key)}
              onMouseDown={(e) => e.button === 1 && e.preventDefault()}>
              <Icon size={19} strokeWidth={1.7} />
              {label}
            </button>
          ))}
        </nav>
        {recent.length > 0 && (
          <div className="nr-rail-recent">
            <h4>最近</h4>
            {recent.map((g) => (
              <button key={g.key} type="button" onClick={() => openRecent(g)}>
                <b>{g.title}</b>
                <span>{g.kind === "chat" ? "聊天" : `${g.volumes.length} 卷`} · {g.latest.genre || "故事"}</span>
              </button>
            ))}
          </div>
        )}
        <div className="nr-rail-foot" />
      </aside>

      <main className="nr-main" style={{ paddingBottom: chatRoute ? 0 : undefined }}>
        {chatMounted && (
          <div style={{ display: chatRoute ? "block" : "none", height: "100%", position: "relative" }}>
            <DialogueNovel />
          </div>
        )}

        {!chatRoute && (
          <>
            {simpleRoute === "home" && (
              <div className="nr-screen" key="home"><Bookshelf /></div>
            )}
            {simpleRoute === "quickstart" && (
              <div className="nr-screen" key="quickstart"><QuickStart /></div>
            )}
            {simpleRoute === "library" && (
              <div className="nr-screen" key="library"><LibraryView /></div>
            )}
            {(simpleRoute === "connect" || simpleRoute === "settings") && (
              <div className="nr-screen" key="home-cover"><Bookshelf /></div>
            )}
          </>
        )}

        {settingsAnim.mounted && (
          <div className="nr-screen nr-screen--overlay" style={{ zIndex: 45 }}>
            <SimpleSettings phase={settingsAnim.phase} />
          </div>
        )}

        {(!chatRoute || settingsOpen) && (
          <nav className="nr-tabbar" aria-label="主导航">
            {NAV_ITEMS.map(({ key, label, icon: Icon }) => (
              <button key={key} className={navKey === key ? "on" : ""} onClick={() => goNav(key)}>
                <span className="nr-tab-icon"><Icon size={21} strokeWidth={navKey === key ? 2 : 1.7} /></span>
                {label}
              </button>
            ))}
          </nav>
        )}

        {uiToast && <div className="nx-globaltoast" role="status">{uiToast}</div>}
      </main>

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
      {/* 全应用右键菜单：桌面跟随鼠标，触屏长按走底部弹层 */}
      <ContextMenuHost />
    </div>
  );
}
