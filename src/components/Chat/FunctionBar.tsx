import { useState, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { Brain, ChevronDown, Check, Feather, WrapText, Square, Wifi, Settings, Sparkles } from "lucide-react";
import { NarraSession, NarraWorldInfo } from "@/components/icons/NarraIcon";
import { useUIStore } from "@/stores/uiStore";
import { useProviderStore } from "@/stores/providerStore";
import { useSessionStore } from "@/stores/sessionStore";
import { useGenerationStore } from "@/stores/generationStore";
import { useWorldStore } from "@/stores/worldStore";
import { sessionProfile } from "@/lib/sessionProfile";
import { setAppSetting } from "@/lib/db";
import { runCompression, stopCompress, getContextWindowTokens, KEEP_RECENT } from "@/services/contextCompress";
import { SessionPopup } from "./SessionPopup";
import { SearchPanel } from "./SearchPanel";
import { WorldInfoPanel } from "./WorldInfoPanel";
import { Popover } from "@/components/motion";
import { registerBackHandler } from "@/lib/androidBack";
import { THINKING_LEVELS, type ThinkingLevel } from "@/types";
import { normalizeThinkingLevel } from "@/lib/thinkingParams";
import { modelCaps } from "@/lib/modelCaps";

const THINKING_LEVEL_LABEL: Record<ThinkingLevel, string> = {
  off: "关闭",
  auto: "自动",
  low: "低",
  medium: "中",
  high: "高",
  xhigh: "很高",
  max: "最高",
};

type OpenMenu = "provider" | "model" | "style" | null;

type FunctionBarMode = "adventure" | "blank";

export function FunctionBar({ mode = "adventure", historyTokens = 0, messageCount = 0 }: { mode?: FunctionBarMode; historyTokens?: number; messageCount?: number }) {
  const { settingsOpen, setSettingsOpen, webSearchOn: globalWebSearchOn, setWebSearchOn, defaultThinkingLevel, effectiveTheme, toast, toastAction, notify } = useUIStore();
  const { providers, activeProviderId, activeModel, setActiveProvider, setActiveModel, enabledProviders } = useProviderStore();
  const { presets, activePresetId, setActivePreset } = useGenerationStore();
  const activePreset = presets.find((p) => p.id === activePresetId) || null;
  const { activeId, updateSessionModel, toggleThinking, setThinkingLevel, setFormatEnabled, setSessionWebSearch } = useSessionStore();
  const [showLevels, setShowLevels] = useState(false);
  const [levelRect, setLevelRect] = useState<DOMRect | null>(null);
  const activeSession = useSessionStore((s) =>
    s.activeId ? s.sessions.find((ss) => ss.id === s.activeId) : null,
  );
  const activeWorldBookId = useWorldStore((s) => s.activeBook?.id ?? null);
  const [showSessionPopup, setShowSessionPopup] = useState(false);
  const [showSearch, setShowSearch] = useState(false);
  const [showWorldInfo, setShowWorldInfo] = useState(false);
  const compressing = useUIStore((s) => s.compressing);
  const worldBtnRef = useRef<HTMLButtonElement>(null);
  const [openMenu, setOpenMenu] = useState<OpenMenu>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const chipRefs = {
    provider: useRef<HTMLDivElement>(null),
    model: useRef<HTMLDivElement>(null),
    style: useRef<HTMLDivElement>(null),
  };
  const openChipEl = openMenu ? chipRefs[openMenu].current : null;
  const lastMenuRef = useRef<OpenMenu>(null);
  if (openMenu) lastMenuRef.current = openMenu;
  const chipRectRef = useRef<DOMRect | null>(null);
  if (openChipEl) chipRectRef.current = openChipEl.getBoundingClientRect();
  const renderMenuType = openMenu ?? lastMenuRef.current;
  const eff = effectiveTheme();

  const showToast = (msg: string) => notify(msg);

  // 章节排版切换：直接切会话的 formatEnabled（0.3.5 起对故事也是真开关，不再改会话分类）
  const toggleTextFormat = () => {
    if (!activeId) return;
    setOpenMenu(null);
    const s = activeSession;
    if (!s) return;
    if (profile.format) {
      setFormatEnabled(activeId, false);
      notify("已关闭文字排版");
    } else {
      setFormatEnabled(activeId, true);
      notify("已开启文字排版，重新输入后生效");
    }
  };

  const activeProvider = providers.find((p) => p.id === activeProviderId) || null;
  // 当前模型认不出能思考时不显示思考按钮（可在设置的模型列表里手动标记）
  const thinkingSupported = !!activeProvider && !!activeModel && modelCaps(activeProvider, activeModel).thinking;
  const availableProviders = providers.filter(
    (p) => enabledProviders[p.id] !== false || p.id === activeProviderId,
  );
  const models = activeProvider?.models || [];
  // 思考档位：旧数据按 thinkingEnabled 换算；缺省走设置里的默认档位
  const thinkingLevel = normalizeThinkingLevel(
    activeSession?.thinkingLevel ?? activeSession?.thinkingEnabled ?? defaultThinkingLevel,
  );
  const brainWrapRef = useRef<HTMLDivElement>(null);
  const profile = sessionProfile(activeSession, activeWorldBookId);
  // 联网状态与发送链路（toolsOnForSession）同源：未设置时跟随全局默认（默认关闭）
  const webSearchOn = activeSession
    ? activeSession.webSearchOn === undefined || activeSession.webSearchOn === null
      ? globalWebSearchOn || profile.webSearchDefault
      : !!activeSession.webSearchOn
    : globalWebSearchOn;
  // 会话身份只看 kind（mode 由父组件按 kind 传入），文风空白不再代表「是聊天」
  const isChat = mode === "blank";
  // 文本格式开启：由会话的「排版」决定（旧数据里冒险会话恒开，空白会话看 formatEnabled）
  const hasFormat = profile.format;
  // 上下文占用百分比（按当前模型的上下文窗口计算）
  const pct = Math.min(100, Math.round((historyTokens || 0) / getContextWindowTokens() * 100));
  // 手动保存记忆门槛：历史消息超过 KEEP_RECENT 条即可整理（不再卡 90% 阈值）
  const canCompressManually = (messageCount || 0) > KEEP_RECENT;

  // Android back：浮层关闭交由 Overlay 统一处理，这里只兜底收起键盘
  useEffect(() => {
    const unregister = registerBackHandler(() => {
      const ae = document.activeElement as HTMLElement | null;
      if (ae && (ae.tagName === "INPUT" || ae.tagName === "TEXTAREA")) {
        ae.blur();
        return true;
      }
      return false;
    });
    return unregister;
  }, []);

  // Cycle theme
  // Cycle font size
  // Toggle web search
  const toggleWebSearch = () => {
    const next = !webSearchOn;
    if (activeId) setSessionWebSearch(activeId, next);
    setWebSearchOn(next);
    setAppSetting("web_search_enabled", next ? "1" : "0");
    showToast(next ? "联网搜索已开启" : "联网搜索已关闭");
  };

  // 模型/Provider 切换
  const applyModel = (pid: string, model: string) => {
    setActiveProvider(pid);
    setActiveModel(model);
    // 思考模式所有模型默认开启
    if (activeId) updateSessionModel(activeId, pid, model, true);
    setOpenMenu(null);
  };

  const switchProvider = (pid: string) => {
    const p = providers.find((pp) => pp.id === pid);
    if (!p) return;
    const model = p.models.includes(activeModel) ? activeModel : p.models[0] || "";
    applyModel(pid, model);
  };

  const handleModelChip = () => {
    if (!activeProvider) {
      notify("未配置模型服务，请先在设置中配置", "settings");
      return;
    }
    setOpenMenu((m) => (m === "model" ? null : "model"));
  };

  // 文风预设切换（与设置面板同源，实时生效）
  const handleStyleSelect = (id: string) => {
    if (isChat) return;
    setActivePreset(activePresetId === id ? "none" : id);
    const next = presets.find((p) => p.id === id);
    showToast(activePresetId === id ? "文风已关闭" : `已切换文风：${next?.name ?? ""}`);
    setOpenMenu(null);
  };

  const menuStyle: React.CSSProperties = {
    minWidth: 180,
    maxWidth: 240,
    background: "var(--seed-surface)",
    border: "1px solid var(--seed-border)",
    borderRadius: 12,
    boxShadow: "0 8px 32px rgba(0,0,0,0.45)",
    padding: 4,
  };

  const itemStyle = (active: boolean): React.CSSProperties => ({
    display: "flex",
    alignItems: "center",
    gap: 8,
    padding: "7px 10px",
    borderRadius: 8,
    fontSize: 12,
    cursor: "pointer",
    background: active ? "var(--seed-accent-bg)" : "transparent",
    color: active ? "var(--seed-accent)" : "var(--seed-muted)",
    whiteSpace: "nowrap",
    overflow: "hidden",
    textOverflow: "ellipsis",
  });

  return (
    <>
      <div className="seed-func-bar" ref={barRef}>
        {/* 上下文占用百分比（保存记忆入口）：放最前，历史消息超过 KEEP_RECENT 条即可手动整理 */}
        <button
          className={"seed-func-btn seed-func-pct" + (compressing ? " seed-compress-btn" : "")}
          disabled={false}
          data-tooltip={compressing ? "停止保存记忆（不保存任何变更）" : `上下文占用 ${pct}% · 保存记忆（历史消息超过 ${KEEP_RECENT} 条后可整理）`}
          onClick={compressing
            ? stopCompress
            : () => {
                if (activeSession?.locked) {
                  notify("该会话已锁定只读，无法再整理；请切换到续集会话继续");
                  return;
                }
                if (!canCompressManually) {
                  notify(`历史消息还没超过 ${KEEP_RECENT} 条，暂时不需要整理`);
                  return;
                }
                void runCompression();
              }}
        >
          {compressing ? <Square size={14} fill="currentColor" /> : (
            <>
              <WrapText size={13} style={{ flexShrink: 0 }} />
              <span style={{ fontSize: 11, fontWeight: 600, fontVariantNumeric: "tabular-nums", lineHeight: 1 }}>{pct}%</span>
            </>
          )}
        </button>

        {/* Provider 切换 */}
        <div ref={chipRefs.provider} style={{ position: "relative" }}>
          <button
            className="seed-func-chip" disabled={compressing}
            data-tooltip={activeProvider ? activeProvider.name : "未配置服务"}
            onClick={() => setOpenMenu((m) => (m === "provider" ? null : "provider"))}
          >
            <span>{activeProvider ? activeProvider.name : "未配置服务"}</span>
            <ChevronDown size={12} style={{ flexShrink: 0 }} />
          </button>
        </div>

        {/* 模型切换 */}
        <div ref={chipRefs.model} style={{ position: "relative" }}>
          <button
            className="seed-func-chip" disabled={compressing}
            data-tooltip={activeModel || "选择模型"}
            onClick={handleModelChip}
          >
            <span>{activeModel || "选择模型"}</span>
            <ChevronDown size={12} style={{ flexShrink: 0 }} />
          </button>
        </div>

        {/* 文风切换：空白会话保持纯对话，不显示/注入文风预设 */}
        {!isChat && (
          <div ref={chipRefs.style} style={{ position: "relative" }}>
            <button
              className={"seed-func-chip" + (activePreset ? "" : " seed-func-chip--muted")}
              disabled={compressing}
              data-tooltip="输出文风预设"
              onClick={() => setOpenMenu((m) => (m === "style" ? null : "style"))}
            >
              <Feather size={13} style={{ flexShrink: 0 }} />
              <span>{activePreset ? activePreset.name : "文风"}</span>
              <ChevronDown size={12} style={{ flexShrink: 0 }} />
            </button>
          </div>
        )}

        {/* 思考档位：点按开关，右侧小箭头打开七档弹层 */}
        {thinkingSupported && (
          <div ref={brainWrapRef} style={{ position: "relative", display: "flex", alignItems: "center" }}>
            <button
              className={"seed-func-btn" + (thinkingLevel !== "off" ? " seed-func-btn--active" : "")}
              disabled={compressing}
              data-tooltip={`思考：${THINKING_LEVEL_LABEL[thinkingLevel]}`}
              onClick={() => { if (activeId) toggleThinking(activeId); }}
            >
              <Brain size={16} />
            </button>
            <button
              className="seed-func-btn seed-func-btn--caret"
              disabled={compressing}
              data-tooltip="选择思考档位"
              style={{ padding: 0, width: 14, minWidth: 14 }}
              onClick={() => {
                if (!activeId) return;
                const rect = brainWrapRef.current?.getBoundingClientRect() ?? null;
                setLevelRect(rect);
                setShowLevels((v) => !v);
              }}
            >
              <ChevronDown size={11} />
            </button>
          </div>
        )}

        {/* Web search toggle */}
        <button className={"seed-func-btn" + (webSearchOn ? " seed-func-btn--active" : "")} disabled={compressing} data-tooltip={webSearchOn ? "联网搜索已开启" : "联网搜索已关闭"} onClick={toggleWebSearch}>
          <Wifi size={16} />
        </button>

        <div style={{ width: 1, height: 20, background: "var(--seed-border)", margin: "0 6px" }} />

        {/* Settings */}
        <button className={"seed-func-btn" + (settingsOpen ? " seed-func-btn--active" : "")} disabled={compressing} data-tooltip="设置" onClick={() => { const s = useUIStore.getState(); s.setSettingsOpen(!s.settingsOpen); }}>
          <Settings size={16} />
        </button>

        {/* Session management */}
        <button className="seed-func-btn" disabled={compressing} data-tooltip="会话管理" onClick={() => setShowSessionPopup(true)}>
          <NarraSession size={16} />
        </button>

        {/* 章节排版开关：仅空白会话显示（开启后仅启用章节分隔线）；冒险会话固定格式排版，不显示 */}
        {isChat && (
          <button
            className={"seed-func-btn" + (hasFormat ? " seed-func-btn--active" : "")}
            disabled={compressing}
            data-tooltip={hasFormat
              ? "文字排版已开启（重新输入后生效），点击关闭"
              : "文字排版，打开重新输入有效"}
            onClick={toggleTextFormat}
          >
            <Sparkles size={16} />
          </button>
        )}

        {/* World info：空白会话不显示世界规则入口 */}
        {!isChat && (
          <button ref={worldBtnRef} className={"seed-func-btn" + (showWorldInfo ? " seed-func-btn--active" : "")} disabled={compressing} data-tooltip="世界信息" onClick={() => { setOpenMenu(null); setShowWorldInfo((v) => !v); }}>
            <NarraWorldInfo size={16} />
          </button>
        )}
      </div>

      {/* 模型/服务/文风 下拉菜单：贴住对应 chip 向上弹 */}
      {renderMenuType && (
        <Popover
          open={openMenu !== null}
          onClose={() => setOpenMenu(null)}
          anchor={chipRectRef.current}
          prefer="up"
          maxWidth={renderMenuType === "style" ? 260 : 240}
          contentStyle={{
            ...menuStyle,
            ...(renderMenuType === "style" ? { minWidth: 220, maxWidth: 260 } : {}),
          }}
        >
          {renderMenuType === "provider" && (
              <>
                {availableProviders.length === 0 && (
                  <div style={{ padding: "8px 10px", fontSize: 12, color: "var(--seed-muted)" }}>
                    暂无 Provider，请在设置中添加
                  </div>
                )}
                {availableProviders.map((p) => (
                  <div
                    key={p.id}
                    style={itemStyle(p.id === activeProviderId)}
                    onClick={() => switchProvider(p.id)}
                    onMouseEnter={(e) => { e.currentTarget.style.background = "var(--seed-hover-bg)"; }}
                    onMouseLeave={(e) => { e.currentTarget.style.background = p.id === activeProviderId ? "var(--seed-accent-bg)" : "transparent"; }}
                  >
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1 }}>{p.name}</span>
                    {p.id === activeProviderId && <Check size={12} style={{ flexShrink: 0 }} />}
                  </div>
                ))}
              </>
            )}
            {renderMenuType === "model" && activeProvider && (
              <>
                {models.length === 0 && (
                  <div style={{ padding: "8px 10px", fontSize: 12, color: "var(--seed-muted)" }}>
                    该服务暂无模型，请在设置中添加
                  </div>
                )}
                {models.map((m) => (
                  <div
                    key={m}
                    style={itemStyle(m === activeModel)}
                    onClick={() => applyModel(activeProvider.id, m)}
                    onMouseEnter={(e) => { e.currentTarget.style.background = "var(--seed-hover-bg)"; }}
                    onMouseLeave={(e) => { e.currentTarget.style.background = m === activeModel ? "var(--seed-accent-bg)" : "transparent"; }}
                  >
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1 }}>{m}</span>
                    {m === activeModel && <Check size={12} style={{ flexShrink: 0 }} />}
                  </div>
                ))}
              </>
            )}
            {renderMenuType === "style" && !isChat && (
              <>
                {presets.map((p) => {
                  const act = p.id === activePresetId;
                  return (
                    <div
                      key={p.id}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 8,
                        padding: "7px 10px",
                        borderRadius: 8,
                        fontSize: 12,
                        cursor: "pointer",
                        background: act ? "var(--seed-accent-bg)" : "transparent",
                        color: act ? "var(--seed-accent)" : "var(--seed-muted)",
                      }}
                      onClick={() => handleStyleSelect(p.id)}
                      onMouseEnter={(e) => { e.currentTarget.style.background = "var(--seed-hover-bg)"; }}
                      onMouseLeave={(e) => { e.currentTarget.style.background = act ? "var(--seed-accent-bg)" : "transparent"; }}
                    >
                      <span style={{ flexShrink: 0, fontWeight: 600, whiteSpace: "nowrap" }}>{p.name}</span>
                      <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", opacity: 0.7 }}>{p.description}</span>
                      {act && <Check size={12} style={{ flexShrink: 0 }} />}
                    </div>
                  );
                })}
                {activePresetId !== "none" && (
                  <div
                    style={{ ...itemStyle(false), borderTop: "1px solid var(--seed-border)", marginTop: 4, borderRadius: 0 }}
                    onClick={() => handleStyleSelect(activePresetId)}
                  >
                    <span>关闭文风预设</span>
                  </div>
                )}
              </>
            )}
        </Popover>
      )}

      {/* 思考档位弹层：七档从上到下，当前档高亮 */}
      <Popover
        open={showLevels}
        onClose={() => setShowLevels(false)}
        anchor={levelRect}
        prefer="up"
        maxWidth={200}
        contentStyle={{ ...menuStyle, minWidth: 168 }}
      >
       {THINKING_LEVELS.map((lv) => (
        <div
          key={lv}
          style={itemStyle(lv === thinkingLevel)}
          onClick={() => {
            if (activeId) setThinkingLevel(activeId, lv);
            setShowLevels(false);
          }}
          onMouseEnter={(e) => { e.currentTarget.style.background = "var(--seed-hover-bg)"; }}
          onMouseLeave={(e) => { e.currentTarget.style.background = lv === thinkingLevel ? "var(--seed-accent-bg)" : "transparent"; }}
        >
          <span style={{ flex: 1 }}>{THINKING_LEVEL_LABEL[lv]}</span>
          {lv === thinkingLevel && <Check size={12} style={{ flexShrink: 0 }} />}
        </div>
      ))}
      </Popover>

      {/* Toast */}
      {toast && createPortal(
        <div className={`theme-${eff}`}>
          <div
            className={`seed-toast ${toast ? "seed-toast--visible" : ""}${toastAction === "settings" ? " seed-toast--clickable" : ""}`}
            onClick={toastAction === "settings" ? () => setSettingsOpen(true) : undefined}
          >
            {toast}
            {toastAction === "settings" && (
              <span style={{ marginLeft: 8, color: "var(--seed-accent)", fontWeight: 600 }}>前往配置 ›</span>
            )}
          </div>
        </div>,
        document.body
      )}

      {/* Session popup */}
      <SessionPopup open={showSessionPopup} onClose={() => setShowSessionPopup(false)} />

      {/* Search panel */}
      <SearchPanel open={showSearch} onClose={() => setShowSearch(false)} />

      {/* World info panel (read-only) */}
      {!isChat && (
        <WorldInfoPanel open={showWorldInfo} anchorRef={worldBtnRef} onClose={() => setShowWorldInfo(false)} />
      )}
    </>
  );
}
