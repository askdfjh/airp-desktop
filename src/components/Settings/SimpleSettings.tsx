import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Check, ChevronRight, Cloud, Download, FileText, Loader2, Plus, RefreshCw, Settings2, Upload, Wrench,
} from "lucide-react";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { open, readTextFile } from "@tauri-apps/plugin-fs";
import { getVersion } from "@tauri-apps/api/app";
import { useUIStore } from "@/stores/uiStore";
import { useProviderStore } from "@/stores/providerStore";
import { useGenerationStore, BUILTIN_PRESETS } from "@/stores/generationStore";
import {
  exportAllData, importAllData, encryptBackup, decryptBackup, isEncryptedBackup, validateSettingsBackup,
  getBackupGroups, ALL_BACKUP_GROUPS, BACKUP_GROUP_LABELS, type SettingsBackup, type EncryptedBackupEnvelope,
} from "@/services/settingsBackup";
import { loadSyncConfig, loadSyncState, type SyncConfig } from "@/lib/webdavSync";
import { runSync } from "@/services/webdavClient";
import { applyProviderSmartDefaults } from "@/lib/smartDefaults";
import { isNonChatModel } from "@/lib/smartDefaults";
import { registerBackHandler } from "@/lib/androidBack";
import { effectiveReduced, isSystemReduced, subscribeSystemMotion, type MotionPref } from "@/lib/motion/motionPref";
import {
  STYLE_OPTIONS, FONT_OPTIONS, REPLY_OPTIONS, STORY_ASSIST_HINT,
  READER_FONT_OPTIONS, THEME_OPTIONS,
  SIMPLE_THINKING_OPTIONS, thinkingLevelHint, thinkingLevelLabel, isSimpleThinkingLevel,
  styleHintOf, styleStateOf, fontStateOf, fontSizeOf, storyAssistStateOf, creativityCustomized,
  type StyleChoice,
} from "@/lib/simpleSettingsMap";
import { loadAskBackupPassword, saveAskBackupPassword } from "@/lib/simpleBackupPref";
import { exportDiagnosticFile } from "@/services/diagnosticExport";

import { AdvancedSettings } from "./AdvancedSettings";
import { HelpPage } from "./HelpPage";
import { SyncWizard } from "./SyncWizard";
import { RouteTransition } from "@/components/motion";

function humanError(e: unknown, fallback: string): string {
  const raw = e instanceof Error ? e.message : String(e);
  if (!raw) return fallback;
  const lower = raw.toLowerCase();
  if (lower.includes("password") || lower.includes("解密")) return "密码不对，或者这个文件不是用这个密码加密的";
  if (lower.includes("json")) return "这不是灵叙的备份文件";
  if (lower.includes("认证") || lower.includes("401") || lower.includes("403")) return "账号或应用密码不对";
  if (lower.includes("网络") || lower.includes("fetch")) return "连不上云端，检查一下网络";
  if (lower.includes("write_timeout")) return "这台手机的保存位置不支持写入，请换一个位置，或改用电脑导出";
  return raw;
}

function agoText(ts: number): string {
  if (!ts) return "";
  const mins = Math.max(0, Math.round((Date.now() - ts) / 60000));
  if (mins < 1) return "刚刚";
  if (mins < 60) return `${mins} 分钟前`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} 小时前`;
  return `${Math.round(hours / 24)} 天前`;
}

export function SimpleSettings() {
  const reducedNow = useReducedNow();
  const motionPref = useUIStore((s) => s.motionPref);
  const setMotionPref = useUIStore((s) => s.setMotionPref);
  const settingsView = useUIStore((s) => s.settingsView);
  const setSettingsView = useUIStore((s) => s.setSettingsView);
  const theme = useUIStore((s) => s.theme);
  const setTheme = useUIStore((s) => s.setTheme);
  const messageFontSize = useUIStore((s) => s.messageFontSize);
  const setMessageFontSize = useUIStore((s) => s.setMessageFontSize);
  const readerFont = useUIStore((s) => s.readerFont);
  const setReaderFont = useUIStore((s) => s.setReaderFont);
  const replyLength = useUIStore((s) => s.replyLength);
  const setReplyLength = useUIStore((s) => s.setReplyLength);
  const creativity = useUIStore((s) => s.creativity);
  const setCreativity = useUIStore((s) => s.setCreativity);
  const defaultThinkingLevel = useUIStore((s) => s.defaultThinkingLevel);
  const setDefaultThinkingLevel = useUIStore((s) => s.setDefaultThinkingLevel);
  const storyAssistOn = useUIStore((s) => s.storyAssistOn);
  const pacingOn = useUIStore((s) => s.pacingOn);
  const peopleOn = useUIStore((s) => s.peopleOn);
  const hiddenProgressOn = useUIStore((s) => s.hiddenProgressOn);
  const formatModel = useUIStore((s) => s.formatModel);
  const notify = useUIStore((s) => s.notify);
  const openConnect = useUIStore((s) => s.openConnect);

  const providers = useProviderStore((s) => s.providers);
  const activeProviderId = useProviderStore((s) => s.activeProviderId);
  const activeModel = useProviderStore((s) => s.activeModel);
  const enabledProviders = useProviderStore((s) => s.enabledProviders);
  const setActiveProvider = useProviderStore((s) => s.setActiveProvider);
  const setActiveModel = useProviderStore((s) => s.setActiveModel);
  const setEnabledProvider = useProviderStore((s) => s.setEnabledProvider);

  const presets = useGenerationStore((s) => s.presets);
  const upsertPreset = useGenerationStore((s) => s.upsertPreset);

  const isAndroid = typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent);
  const [appVersion, setAppVersion] = useState("");
  useEffect(() => {
    getVersion().then(setAppVersion).catch(() => setAppVersion(""));
  }, []);

  const styleState = styleStateOf(creativity, presets, BUILTIN_PRESETS);
  const styleCustomized = creativityCustomized(creativity, presets, BUILTIN_PRESETS);
  const fontState = fontStateOf(messageFontSize);
  const assistState = storyAssistStateOf({ storyAssistOn, pacingOn, peopleOn, hiddenProgressOn });
  const formatOff = formatModel.mode === "off";

  // 自定义状态点选固定三档前先确认（会覆盖高级设置里调过的参数）
  const [styleConfirm, setStyleConfirm] = useState<null | StyleChoice>(null);

  const applyStyle = (id: StyleChoice) => {
    // 只把这一档被改过的温度 / Top P 恢复为初始值；auto 直接跟随故事预设
    if (id !== "auto") {
      const builtin = BUILTIN_PRESETS.find((p) => p.id === id);
      const current = presets.find((p) => p.id === id);
      if (builtin && current && (current.temperature !== builtin.temperature || current.topP !== builtin.topP)) {
        upsertPreset({ ...current, temperature: builtin.temperature, topP: builtin.topP });
      }
    }
    setCreativity(id);
  };

  const pickStyle = (id: StyleChoice) => {
    if (styleCustomized && id !== "auto") {
      setStyleConfirm(id);
      return;
    }
    applyStyle(id);
  };

  /* ---------- 备份 / 恢复 ---------- */
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupSheetOpen, setBackupSheetOpen] = useState(false);
  const [backupAskOpen, setBackupAskOpen] = useState(false);
  const [backupPwdStep, setBackupPwdStep] = useState(false);
  const [backupPassword, setBackupPassword] = useState("");
  const [restoreData, setRestoreData] = useState<SettingsBackup | null>(null);
  const [decryptFile, setDecryptFile] = useState<EncryptedBackupEnvelope | null>(null);
  const [decryptPassword, setDecryptPassword] = useState("");
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [restorePicking, setRestorePicking] = useState(false);
  /** “更换”打开当前服务的模型列表，不再走重新填密钥 */
  const [modelProviderId, setModelProviderId] = useState<string | null>(null);
  /** 已废弃的 worldRules 不再写入新备份，避免恢复后重复规则 */
  const backupItems = ALL_BACKUP_GROUPS.filter((k) => k !== "worldRules");

  // Android 返回手势：弹层逐层关闭，不把整个设置页一起带走
  useEffect(() => {
    if (!modelProviderId && !backupSheetOpen && !backupAskOpen && !decryptFile && !restoreData && !styleConfirm) return;
    return registerBackHandler(() => {
      if (modelProviderId) {
        setModelProviderId(null);
        return true;
      }
      if (backupAskOpen) {
        if (backupPwdStep) {
          setBackupPwdStep(false);
          setBackupPassword("");
        } else if (!backupBusy) {
          setBackupAskOpen(false);
        }
        return true;
      }
      if (backupSheetOpen) {
        if (!backupBusy) setBackupSheetOpen(false);
        return true;
      }
      if (decryptFile) {
        setDecryptFile(null);
        setDecryptPassword("");
        return true;
      }
      if (restoreData && !restoreBusy) {
        setRestoreData(null);
        return true;
      }
      if (styleConfirm) {
        setStyleConfirm(null);
        return true;
      }
      return false;
    });
  }, [modelProviderId, backupSheetOpen, backupAskOpen, backupPwdStep, backupBusy, decryptFile, restoreData, restoreBusy, styleConfirm]);

  const doExport = async (password: string) => {
    if (backupBusy) return;
    if (password && password.length < 6) {
      notify("密码至少 6 位");
      return;
    }
    setBackupBusy(true);
    try {
      const today = new Date().toISOString().slice(0, 10);
      const path = await saveDialog({
        title: "备份到文件",
        defaultPath: `灵叙备份-${today}.json`,
        filters: [{ name: "JSON", extensions: ["json"] }],
      });
      if (!path) return;
      const data = await exportAllData(backupItems);
      const payload = password ? await encryptBackup(data, password) : data;
      // 安卓文档 URI 不接受截断模式（wt），改用普通写模式打开系统刚创建的空文件
      const text = JSON.stringify(payload, null, 2);
      const handle = await open(
        path,
        isAndroid ? { write: true, create: true, truncate: false } : { write: true, create: true, truncate: true },
      );
      try {
        await handle.write(new TextEncoder().encode(text));
      } finally {
        await handle.close();
      }
      notify(password ? "已备份并加密（请牢记密码）" : "已备份到文件");
    } catch (e) {
      console.error("[simple-settings] backup failed:", e);
      notify("备份失败：" + humanError(e, "请重试"));
    } finally {
      setBackupBusy(false);
      setBackupAskOpen(false);
      setBackupPwdStep(false);
      setBackupPassword("");
      setBackupSheetOpen(false);
    }
  };

  const handleBackup = () => {
    if (backupBusy) return;
    setBackupPwdStep(false);
    setBackupPassword("");
    setBackupSheetOpen(true);
  };

  const startBackup = () => {
    if (backupBusy) return;
    if (loadAskBackupPassword()) {
      setBackupSheetOpen(false);
      setBackupPwdStep(false);
      setBackupPassword("");
      setBackupAskOpen(true);
      return;
    }
    void doExport("");
  };

  const handlePickRestore = async () => {
    if (restoreBusy || restorePicking) return;
    setRestorePicking(true);
    try {
      const picked = await openDialog({ title: "从文件恢复", multiple: false, filters: [{ name: "JSON", extensions: ["json"] }] });
      if (!picked || Array.isArray(picked)) return;
      const raw = await readTextFile(picked);
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        notify("这不是灵叙的备份文件");
        return;
      }
      if (isEncryptedBackup(parsed)) {
        setDecryptFile(parsed);
        setDecryptPassword("");
        return;
      }
      if (!validateSettingsBackup(parsed)) {
        notify("这不是灵叙的备份文件");
        return;
      }
      setRestoreData(parsed);
    } catch (e) {
      console.error("[simple-settings] restore pick failed:", e);
      notify("读取文件失败，请确认文件格式正确");
    } finally {
      setRestorePicking(false);
    }
  };

  const handleDecrypt = async () => {
    if (!decryptFile || !decryptPassword) return;
    try {
      const data = await decryptBackup(decryptFile, decryptPassword);
      setDecryptFile(null);
      setDecryptPassword("");
      setRestoreData(data);
    } catch {
      notify("密码不对，或者这个文件不是用这个密码加密的");
    }
  };

  const restoreCounts = (() => {
    if (!restoreData) return null;
    const sessions = (restoreData.conversations?.sessions ?? []).filter((s) => Number(s.deleted) !== 1);
    const cards = restoreData.database.characterCards?.length ?? 0;
    const characters = restoreData.database.characters?.length ?? 0;
    const worlds = restoreData.database.worldBooks?.length ?? 0;
    return { stories: sessions.length, characters: cards + characters, worlds };
  })();

  const handleConfirmRestore = async () => {
    if (!restoreData || restoreBusy) return;
    setRestoreBusy(true);
    try {
      await importAllData(restoreData, getBackupGroups(restoreData));
      notify("已恢复，故事和设置都回来了");
      setRestoreData(null);
    } catch (e) {
      console.error("[simple-settings] restore failed:", e);
      notify("恢复失败：" + humanError(e, "已保留原来的数据"));
    } finally {
      setRestoreBusy(false);
    }
  };

  /* ---------- 云同步状态 ---------- */
  const [syncCfg, setSyncCfg] = useState<SyncConfig>({ url: "", username: "", password: "" });
  const [syncLastAt, setSyncLastAt] = useState(0);
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncConflict, setSyncConflict] = useState(false);
  const syncConflictResolve = useRef<((c: "upload" | "overwrite") => void) | null>(null);
  const [feedbackBusy, setFeedbackBusy] = useState(false);

  const handleFeedback = async () => {
    if (feedbackBusy) return;
    setFeedbackBusy(true);
    try {
      const wrote = await exportDiagnosticFile();
      if (wrote) notify("已导出诊断信息（不包含密钥），可以发给开发者");
    } catch (e) {
      console.error("[simple-settings] debug export failed:", e);
      notify("导出失败，请重试");
    } finally {
      setFeedbackBusy(false);
    }
  };
  const refreshSync = async () => {
    try {
      const [cfg, state] = await Promise.all([loadSyncConfig(), loadSyncState()]);
      setSyncCfg(cfg);
      setSyncLastAt(Math.max(0, ...Object.values(state.lastSyncedAt).map((n) => Number(n) || 0)));
    } catch (e) {
      console.warn("[simple-settings] load sync config failed:", e);
    }
  };
  useEffect(() => {
    if (settingsView === "main") void refreshSync();
  }, [settingsView]);

  const syncConnected = !!syncCfg.url && !!syncCfg.username && !!syncCfg.password;
  const syncProviderName = /jianguoyun/i.test(syncCfg.url) ? "坚果云" : "云同步";

  const handleSyncNow = async () => {
    if (!syncConnected || syncBusy) return;
    setSyncBusy(true);
    try {
      const outcomes = await runSync(syncCfg, "upload", async () => {
        setSyncConflict(true);
        return await new Promise<"upload" | "overwrite">((resolve) => {
          syncConflictResolve.current = resolve;
        });
      });
      const errors = outcomes.filter((o) => o.status === "error");
      if (errors.length > 0) notify("同步有部分失败：" + errors[0].detail);
      else notify("已同步");
      await refreshSync();
    } catch (e) {
      notify("同步失败：" + humanError(e, "请检查网络和应用密码"));
    } finally {
      setSyncBusy(false);
    }
  };

  const resolveSyncConflict = (choice: "upload" | "overwrite") => {
    setSyncConflict(false);
    const r = syncConflictResolve.current;
    syncConflictResolve.current = null;
    r?.(choice);
  };

  /* ---------- 子页面 ---------- */
  // 设置内的整页替换也交给 RouteTransition：主页 keepMounted，返回时滚动位置还在
  const renderSettings = (v: string) => {
    if (v === "advanced") {
      return <AdvancedSettings onBack={() => setSettingsView("main")} />;
    }
    if (v === "help") {
      return <HelpPage onBack={() => setSettingsView("main")} />;
    }
    if (v === "sync") {
      return (
        <SyncWizard
          onBack={() => setSettingsView("main")}
          onDone={() => {
            void refreshSync();
            setSettingsView("main");
          }}
        />
      );
    }
    return mainPage;
  };

  const switchProvider = (id: string) => {
    setEnabledProvider(id, true);
    setActiveProvider(id);
    const p = providers.find((x) => x.id === id);
    if (!p) return;
    const smart = applyProviderSmartDefaults(p);
    const model = (smart.activeModel as string | undefined) || p.models[0] || "";
    if (model) setActiveModel(model);
    notify("已切换，下一句就用 " + (p.name || "这个服务"));
  };

  const orderedProviders = [...providers].sort((a, b) => {
    if (a.id === activeProviderId) return -1;
    if (b.id === activeProviderId) return 1;
    return 0;
  });
  const modelProvider = providers.find((p) => p.id === modelProviderId) ?? null;
  const modelList = (modelProvider?.models ?? []).filter((m) => !isNonChatModel(m));

  const modalLayer = (children: React.ReactNode) =>
    createPortal(
      <div className="nx-setmodal-mask" onClick={() => { if (!restoreBusy && !backupBusy) { setBackupSheetOpen(false); setBackupAskOpen(false); setRestoreData(null); setDecryptFile(null); setModelProviderId(null); setStyleConfirm(null); } }}>
        <div className="nx-setmodal" onClick={(e) => e.stopPropagation()}>{children}</div>
      </div>,
      document.body,
    );

  const mainPage = (
    <div className="nx-settings" data-platform-view={isAndroid ? "android" : "desktop"}>
      <header className="nr-phead">
        <div className="nr-phead-inner">
          <h1>我的</h1>
          <span className="nr-phead-aside">灵叙 {appVersion || "1.0.0"}</span>
        </div>
      </header>
      <div className="nx-set-scroll">
        <div className="nx-set-wrap">
          {/* 阅读与外观 */}
          <div className="nr-group">
            <h4>阅读与外观</h4>
            <div className="nx-set-card">
              <div className="nx-set-row nx-set-row--wrap">
                <span className="nx-set-label">主题</span>
                <div className="nx-set-seg">
                  {THEME_OPTIONS.map((o) => (
                    <button key={o.id} className={theme === o.id ? "on" : ""} onClick={() => setTheme(o.id)}>{o.label}</button>
                  ))}
                </div>
              </div>
              <div className="nx-set-row nx-set-row--wrap">
                <span className="nx-set-label">正文字号</span>
                <div className="nx-set-seg">
                  {FONT_OPTIONS.map((o) => (
                    <button key={o.id} className={fontState === o.id ? "on" : ""} onClick={() => setMessageFontSize(fontSizeOf(o.id))}>{o.label}</button>
                  ))}
                </div>
              </div>
              <div className="nx-set-row nx-set-row--wrap">
                <span className="nx-set-label">阅读字体</span>
                <div className="nx-set-seg">
                  {READER_FONT_OPTIONS.map((o) => (
                    <button key={o.id} className={readerFont === o.id ? "on" : ""} onClick={() => setReaderFont(o.id)} title={o.hint}>
                      {o.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* 故事体验 */}
          <div className="nr-group">
            <h4>故事体验</h4>
            <div className="nx-set-card">
              <div className="nx-set-row nx-set-row--wrap">
                <span className="nx-set-row-b">
                  <span className="nx-set-t">回复长度</span>
                  <span className="nx-set-d">
                    {(REPLY_OPTIONS.find((o) => o.id === replyLength)?.hint ?? "沿用所选文风") + "（仅对故事生效）"}
                  </span>
                </span>
                <div className="nx-set-seg">
                  {REPLY_OPTIONS.map((o) => (
                    <button
                      key={o.id}
                      className={replyLength === o.id ? "on" : ""}
                      onClick={() => setReplyLength(o.id)}
                    >
                      {o.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="nx-set-row nx-set-row--wrap">
                <span className="nx-set-row-b">
                  <span className="nx-set-t">
                    创作风格
                    {styleState === "custom" && <span className="nx-set-custom">已自定义</span>}
                  </span>
                  <span className="nx-set-d">
                    {styleHintOf(creativity)}
                  </span>
                </span>
                <div className="nx-set-seg">
                  {STYLE_OPTIONS.map((o) => (
                    <button
                      key={o.id}
                      className={styleState === o.id ? "on" : ""}
                      title={o.hint}
                      onClick={() => pickStyle(o.id)}
                    >
                      {o.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="nx-set-row nx-set-row--wrap">
                <span className="nx-set-row-b">
                  <span className="nx-set-t">
                    默认思考档位
                    {!isSimpleThinkingLevel(defaultThinkingLevel) && (
                      <span className="nx-set-custom">{thinkingLevelLabel(defaultThinkingLevel)}</span>
                    )}
                  </span>
                  <span className="nx-set-d">
                    {thinkingLevelHint(defaultThinkingLevel)}（对新建故事与对话生效）
                  </span>
                </span>
                <div className="nx-set-seg">
                  {SIMPLE_THINKING_OPTIONS.map((o) => (
                    <button
                      key={o.id}
                      className={defaultThinkingLevel === o.id ? "on" : ""}
                      title={o.hint}
                      onClick={() => setDefaultThinkingLevel(o.id)}
                    >
                      {o.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className={"nx-set-row" + (formatOff ? " is-off" : "")}>
                <span className="nx-set-row-b">
                  <span className="nx-set-t">剧情助手</span>
                  <span className="nx-set-d">
                    {formatOff
                      ? "场景分析已在高级设置中关闭，剧情助手暂不生效。"
                      : (assistState === "partial" ? "部分开启（高级设置里单独调过）。" : "") + STORY_ASSIST_HINT}
                  </span>
                </span>
                <PushAssistToggle disabled={formatOff} />
              </div>
            </div>
          </div>

          {/* AI 服务 */}
          <div className="nr-group">
            <h4>AI 服务</h4>
            <div className="nx-set-card">
              {orderedProviders.map((p) => {
                const active = p.id === activeProviderId;
                const disabledProvider = enabledProviders[p.id] === false;
                return (
                  <div
                    key={p.id}
                    className={"nx-set-row" + (active ? " nx-set-row--active" : "")}
                    role={active ? undefined : "button"}
                    tabIndex={active ? undefined : 0}
                    onClick={() => { if (!active) switchProvider(p.id); }}
                    onKeyDown={(e) => { if (!active && (e.key === "Enter" || e.key === " ")) switchProvider(p.id); }}
                  >
                    <span className={"nx-set-dot" + (active ? " on" : "")} />
                    <span className="nx-set-row-b">
                      <span className="nx-set-t">
                        {p.name || "AI 服务"}
                        {disabledProvider && <span className="nx-set-custom">已停用</span>}
                      </span>
                      <span className="nx-set-d">{active ? `正在使用 ${activeModel || "默认模型"}` : "点这一行切换到这个服务"}</span>
                    </span>
                    {active ? (
                      <button
                        className="nx-btn nx-btn--ghost nx-set-ope"
                        onClick={(e) => { e.stopPropagation(); setModelProviderId(p.id); }}
                      >
                        更换
                      </button>
                    ) : (
                      <ChevronRight size={16} className="nx-set-chev" />
                    )}
                  </div>
                );
              })}
              <button className="nx-set-row nx-set-row--btn" onClick={() => openConnect({ from: "settings" })}>
                <span className="nx-set-plus"><Plus size={16} /></span>
                <span className="nx-set-row-b">
                  <span className="nx-set-t">再连接一个服务</span>
                  <span className="nx-set-d">比如另一个有额度的服务，随时可以切换</span>
                </span>
                <ChevronRight size={16} className="nx-set-chev" />
              </button>
            </div>
          </div>

          {/* 数据与同步 */}
          <div className="nr-group">
            <h4>数据与同步</h4>
            <div className="nx-set-card">
              <div className="nx-set-row nx-set-row--wrap">
                <span className="nx-set-row-b">
                  <span className="nx-set-t">备份与恢复</span>
                  <span className="nx-set-d">换电脑、重装前先备份一份，故事和设置都能带过去</span>
                </span>
                <div className="nx-set-btns">
                  <button className="nx-btn nx-btn--ghost" disabled={backupBusy} onClick={handleBackup}>
                    {backupBusy ? <Loader2 size={15} className="seed-spin" /> : <Download size={15} />} {backupBusy ? "正在打包…" : "备份到文件"}
                  </button>
                  <button className="nx-btn nx-btn--ghost" disabled={restoreBusy || restorePicking} onClick={() => void handlePickRestore()}>
                    {restorePicking ? <Loader2 size={15} className="seed-spin" /> : <Upload size={15} />} {restorePicking ? "正在打开…" : "从文件恢复"}
                  </button>
                </div>
              </div>

              <div className="nx-set-row nx-set-row--wrap">
                <span className="nx-set-row-b">
                  <span className="nx-set-t">云同步</span>
                  <span className="nx-set-d">
                    {syncConnected
                      ? `已连接${syncProviderName}${syncLastAt ? ` · 上次同步 ${agoText(syncLastAt)}` : " · 还没同步过"}`
                      : "在电脑和手机之间同步故事（坚果云等 WebDAV）"}
                  </span>
                </span>
                <div className="nx-set-btns">
                  {syncConnected && (
                    <button className="nx-btn nx-btn--ghost" disabled={syncBusy} onClick={() => void handleSyncNow()}>
                      {syncBusy ? <Loader2 size={15} className="seed-spin" /> : <RefreshCw size={15} />} 立即同步
                    </button>
                  )}
                  <button className="nx-btn nx-btn--ghost" onClick={() => setSettingsView("sync")}>
                    <Cloud size={15} /> {syncConnected ? "重新设置" : "设置"} <ChevronRight size={15} />
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* 动效与更多 */}
          <div className="nr-group">
            <h4>动效与更多</h4>
            <div className="nx-set-card">
              <div className="nx-set-row nx-set-row--wrap">
                <span className="nx-set-row-b">
                  <span className="nx-set-t">动画</span>
                  <span className="nx-set-d">减少：页面和弹窗只做淡入淡出，不做位移和缩放。</span>
                </span>
                <div className="nx-set-seg">
                  {MOTION_OPTIONS.map((o) => (
                    <button key={o.v} className={motionPref === o.v ? "on" : ""} onClick={() => setMotionPref(o.v)}>{o.t}</button>
                  ))}
                </div>
              </div>
              <div className="nx-set-row">
                <span className="nx-set-row-b">
                  <span className="nx-set-t">打开故事时的展开动画</span>
                  <span className="nx-set-d">
                    {reducedNow
                      ? "已开启减少动态，不会使用展开动画"
                      : "从书架上点开的书，会从卡片展开成对话页；关闭后改用普通的页面切换"}
                  </span>
                </span>
                <HeroMotionToggle disabled={reducedNow} />
              </div>
              <button className="nx-set-row nx-set-row--btn" onClick={() => setSettingsView("help")}>
                <span className="nx-set-plus"><FileText size={16} /></span>
                <span className="nx-set-row-b">
                  <span className="nx-set-t">使用指南 · 常见问题</span>
                  <span className="nx-set-d">怎么开始、写歪了怎么办、数据存在哪里</span>
                </span>
                <ChevronRight size={16} className="nx-set-chev" />
              </button>
              <button className="nx-set-row nx-set-row--btn" disabled={feedbackBusy} onClick={() => void handleFeedback()}>
                <span className="nx-set-plus"><Wrench size={16} /></span>
                <span className="nx-set-row-b">
                  <span className="nx-set-t">反馈问题</span>
                  <span className="nx-set-d">导出一份诊断信息（不含密钥）发给开发者</span>
                </span>
                {feedbackBusy ? <Loader2 size={16} className="seed-spin" /> : <ChevronRight size={16} className="nx-set-chev" />}
              </button>
              <div className="nx-set-row nx-set-row--static">
                <span className="nx-set-row-b">
                  <span className="nx-set-t">版本</span>
                </span>
                <span className="nx-set-d">{appVersion || "—"}</span>
              </div>
            </div>
          </div>

          {/* 高级设置 */}
          <div className="nx-set-card nx-set-advcard">
            <button className="nx-set-row nx-set-row--btn" onClick={() => setSettingsView("advanced")}>
              <span className="nx-set-plus"><Settings2 size={16} /></span>
              <span className="nx-set-row-b">
                <span className="nx-set-t">高级设置</span>
                <span className="nx-set-d">模型服务、采样参数、提示词注入、增强功能、工具与日志</span>
              </span>
              <ChevronRight size={16} className="nx-set-chev" />
            </button>
          </div>
        </div>
      </div>

      {syncConflict && modalLayer(
        <>
          <div className="nx-setmodal-h">电脑和云端都有新的修改</div>
          <p className="nx-setmodal-p">要保留哪边？合并两边最稳妥，不会丢内容。</p>
          <div className="nx-setmodal-ops">
            <button className="nx-btn nx-btn--ghost" onClick={() => resolveSyncConflict("overwrite")}>以这台电脑为准</button>
            <button className="nx-btn nx-btn--primary" onClick={() => resolveSyncConflict("upload")}>合并两边（推荐）</button>
          </div>
        </>,
      )}

      {/* 更换模型：只换当前服务的模型，不重新填密钥 */}
      {modelProvider && modalLayer(
        <>
          <div className="nx-setmodal-h">更换模型</div>
          <p className="nx-setmodal-p">
            当前服务：{modelProvider.name || "AI 服务"}。这里只换正在用的模型，密钥不用再填。
          </p>
          {modelList.length === 0 ? (
            <p className="nx-setmodal-p nx-setmodal-note">这个服务还没有模型列表，可以重新填写密钥后让灵叙自动获取。</p>
          ) : (
            <div className="nx-setmodel-list">
              {modelList.map((m) => (
                <button
                  key={m}
                  className={"nx-setmodel-item" + (m === activeModel ? " on" : "")}
                  onClick={() => {
                    setActiveModel(m);
                    setModelProviderId(null);
                    notify(`已切换到 ${m}`);
                  }}
                >
                  <span className="nx-setmodel-name">{m}</span>
                  {m === activeModel && <Check size={15} />}
                </button>
              ))}
            </div>
          )}
          <div className="nx-setmodal-ops">
            <button className="nx-btn nx-btn--ghost" onClick={() => setModelProviderId(null)}>取消</button>
            <button
              className="nx-btn nx-btn--ghost"
              onClick={() => {
                setModelProviderId(null);
                openConnect({ from: "settings", presetType: modelProvider.type, rekey: true });
              }}
            >
              重新填写密钥
            </button>
          </div>
        </>,
      )}

      {/* 备份：先展示会打包哪些项目，再选保存位置 */}
      {backupSheetOpen && modalLayer(
        <>
          <div className="nx-setmodal-h">备份到文件</div>
          <p className="nx-setmodal-p">会把下面这些一起打包成一个 JSON 文件，换电脑或重装后可以完整恢复。</p>
          <div className="nx-setbackup-list">
            {backupItems.map((k) => (
              <div key={k} className="nx-setbackup-item">
                <Check size={14} />
                <span>{BACKUP_GROUP_LABELS[k]}</span>
              </div>
            ))}
          </div>
          <p className="nx-setmodal-p nx-setmodal-note">包含 API 密钥等敏感信息，请妥善保存；下一步可以给文件设置密码。</p>
          <div className="nx-setmodal-ops">
            <button className="nx-btn nx-btn--ghost" onClick={() => setBackupSheetOpen(false)}>取消</button>
            <button className="nx-btn nx-btn--primary" disabled={backupBusy} onClick={startBackup}>
              {backupBusy ? <Loader2 size={15} className="seed-spin" /> : <Download size={15} />} 开始备份
            </button>
          </div>
        </>,
      )}

      {/* 创作风格覆盖确认 */}
      {styleConfirm && modalLayer(
        <>
          <div className="nx-setmodal-h">换成「{STYLE_OPTIONS.find((o) => o.id === styleConfirm)?.label}」？</div>
          <p className="nx-setmodal-p">这会恢复这一档的温度与 Top P 初始值，并应用到你之后写的所有故事。确定吗？</p>
          <div className="nx-setmodal-ops">
            <button className="nx-btn nx-btn--ghost" onClick={() => setStyleConfirm(null)}>取消</button>
            <button
              className="nx-btn nx-btn--primary"
              onClick={() => { applyStyle(styleConfirm); setStyleConfirm(null); }}
            >
              确定替换
            </button>
          </div>
        </>,
      )}

      {/* 第一次备份：是否设密码 */}
      {backupAskOpen && modalLayer(
        <>
          <div className="nx-setmodal-h">要给备份设置密码吗？</div>
          <p className="nx-setmodal-p">密钥等信息会一起备份。设了密码，以后恢复时要输入同一个密码。</p>
          {backupPwdStep && (
            <input
              className="nx-input"
              type="password"
              placeholder="输入至少 6 位密码"
              value={backupPassword}
              onChange={(e) => setBackupPassword(e.target.value)}
              autoFocus
            />
          )}
          <div className="nx-setmodal-ops">
            <button
              className="nx-btn nx-btn--ghost"
              onClick={() => { saveAskBackupPassword(false); void doExport(""); }}
            >
              不用了
            </button>
            {backupPwdStep ? (
              <button className="nx-btn nx-btn--primary" onClick={() => void doExport(backupPassword)}>开始备份</button>
            ) : (
              <button className="nx-btn nx-btn--primary" onClick={() => setBackupPwdStep(true)}>设置密码</button>
            )}
          </div>
        </>,
      )}

      {/* 加密备份：输入密码 */}
      {decryptFile && modalLayer(
        <>
          <div className="nx-setmodal-h">这个备份加了密码</div>
          <p className="nx-setmodal-p">输入当初设置的那个密码。</p>
          <input
            className="nx-input"
            type="password"
            placeholder="密码"
            value={decryptPassword}
            onChange={(e) => setDecryptPassword(e.target.value)}
            autoFocus
          />
          <div className="nx-setmodal-ops">
            <button className="nx-btn nx-btn--ghost" onClick={() => setDecryptFile(null)}>取消</button>
            <button className="nx-btn nx-btn--primary" onClick={() => void handleDecrypt()}>打开备份</button>
          </div>
        </>,
      )}

      {/* 恢复确认 */}
      {restoreData && restoreCounts && modalLayer(
        <>
          <div className="nx-setmodal-h">确认恢复</div>
          <p className="nx-setmodal-p">
            将恢复：{restoreCounts.stories} 个故事、{restoreCounts.characters} 个角色、{restoreCounts.worlds} 个世界、设置。
          </p>
          <div className="nx-setbackup-list">
            {getBackupGroups(restoreData).filter((k) => k !== "worldRules").map((k) => (
              <div key={k} className="nx-setbackup-item">
                <Check size={14} />
                <span>{BACKUP_GROUP_LABELS[k]}</span>
              </div>
            ))}
          </div>
          <p className="nx-setmodal-p nx-setmodal-note">恢复前会自动保留一份当前数据。</p>
          <div className="nx-setmodal-ops">
            <button className="nx-btn nx-btn--ghost" disabled={restoreBusy} onClick={() => setRestoreData(null)}>取消</button>
            <button className="nx-btn nx-btn--primary" disabled={restoreBusy} onClick={() => void handleConfirmRestore()}>
              {restoreBusy ? <Loader2 size={15} className="seed-spin" /> : <Check size={15} />} 恢复
            </button>
          </div>
        </>,
      )}
    </div>
  );

  return (
    <RouteTransition
      screenKey={settingsView}
      direction={settingsView === "main" ? "back" : "forward"}
      keepMounted={["main"]}
      introOnMount={false}
      render={renderSettings}
    />
  );
}

/** 剧情助手开关（独立子组件，避免主组件再拆一个 store 选择器） */
function PushAssistToggle({ disabled }: { disabled?: boolean }) {
  const state = useUIStore((s) =>
    storyAssistStateOf({
      storyAssistOn: s.storyAssistOn,
      pacingOn: s.pacingOn,
      peopleOn: s.peopleOn,
      hiddenProgressOn: s.hiddenProgressOn,
    }),
  );
  const setStoryAssistOn = useUIStore((s) => s.setStoryAssistOn);
  const on = state === "on";
  return (
    <button
      className={"nx-switch" + (on ? " on" : "")}
      aria-pressed={on}
      aria-disabled={disabled || undefined}
      aria-label="剧情助手"
      disabled={disabled}
      style={disabled ? { opacity: 0.45, cursor: "not-allowed" } : undefined}
      onClick={() => {
        if (disabled) return;
        setStoryAssistOn(!on);
      }}
    >
      <span className="nx-switch-dot" />
    </button>
  );
}

/** M5-3：当前实际是否减少动态（偏好 + 系统设置，两边变化都要跟上） */
function useReducedNow(): boolean {
  const pref = useUIStore((s) => s.motionPref);
  const [sys, setSys] = useState(isSystemReduced);
  useEffect(() => subscribeSystemMotion(() => setSys(isSystemReduced())), []);
  return effectiveReduced(pref, sys);
}

const MOTION_OPTIONS: { v: MotionPref; t: string }[] = [
  { v: "system", t: "跟随系统" },
  { v: "reduced", t: "减少" },
  { v: "full", t: "完整" },
];

/** M2b：打开故事时的卡片展开动画 */
function HeroMotionToggle({ disabled }: { disabled?: boolean }) {
  const on = useUIStore((s) => s.motionHero);
  const setMotionHero = useUIStore((s) => s.setMotionHero);
  return (
    <button
      className={"nx-switch" + (on ? " on" : "")}
      aria-pressed={on}
      aria-disabled={disabled || undefined}
      aria-label="打开故事时的展开动画"
      disabled={disabled}
      style={disabled ? { opacity: 0.45, cursor: "not-allowed" } : undefined}
      onClick={() => {
        if (disabled) return;
        setMotionHero(!on);
      }}
    >
      <span className="nx-switch-dot" />
    </button>
  );
}
