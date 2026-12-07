import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Check, ChevronRight, ExternalLink } from "lucide-react";
import { MORE_PRESET_TYPES, RECOMMENDED_PRESET_TYPES, getPreset } from "@/lib/providerPresets";
import { connectProvider, type ConnectStep, type ConnectStepStatus } from "@/lib/connectProvider";
import { openExternalUrl, type ChatErrorInfo } from "@/lib/friendlyError";
import { useUIStore, type ConnectRequest } from "@/stores/uiStore";
import { useSessionStore } from "@/stores/sessionStore";
import { registerBackHandler } from "@/lib/androidBack";
import type { ProviderType } from "@/types";

/**
 * 首次连接页（规范 UI2-3，原型 vConnect/vConnectKey）：
 * 第一屏选服务 → 第二屏粘贴密钥 → 三项进度 → 成功屏。
 * 由 AppShell 以全屏弹层挂载（from=first 时替代欢迎页），connectRequest 驱动。
 */

const STEP_LABELS: Record<ConnectStep, string> = {
  key: "检查密钥",
  model: "挑选最适合写小说的模型",
  test: "试着写一句话",
};
const STEP_ORDER: ConnectStep[] = ["key", "model", "test"];

/** 推荐卡片展示名（google 预设名是 "Google"，原型叫 "Google Gemini"） */
const DISPLAY_NAMES: Partial<Record<ProviderType, string>> = { google: "Google Gemini" };
const displayName = (t: ProviderType) => DISPLAY_NAMES[t] ?? getPreset(t)?.name ?? t;

interface Props {
  request: ConnectRequest;
  /** 成功屏主按钮（连接已完成，store 已写入） */
  onFinished: () => void;
  /** 第一屏取消（from=first 时 = “先逛逛”） */
  onCancel: () => void;
}

export function ConnectAI({ request, onFinished, onCancel }: Props) {
  const ui = useUIStore;
  const [screen, setScreen] = useState<"services" | "key" | "done">(
    request.rekey || (request.from === "settings" && request.presetType) ? "key" : "services",
  );
  const [picked, setPicked] = useState<ProviderType | null>(request.presetType ?? null);
  const [showMore, setShowMore] = useState(false);
  const [apiKey, setApiKey] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [connecting, setConnecting] = useState(false);
  const [steps, setSteps] = useState<Partial<Record<ConnectStep, ConnectStepStatus>>>({});
  const [error, setError] = useState<ChatErrorInfo | null>(null);
  // UR4：服务不提供 /models 时，原地展开"模型名称"输入，跳过选模型直接试写
  const [manualOpen, setManualOpen] = useState(false);
  const [manualModel, setManualModel] = useState("");
  const [rawOpen, setRawOpen] = useState(false);
  const [success, setSuccess] = useState<{ model: string; fastModel?: string; name: string } | null>(null);
  const keyInputRef = useRef<HTMLInputElement>(null);

  const activeSession = useSessionStore((s) => s.sessions.find((x) => x.id === s.activeId) ?? null);

  const isCustom = picked === "custom";
  const preset = picked ? getPreset(picked) : undefined;

  // —— 成功按钮文案（规范 UI2-3：按入口区分） ——
  const primaryLabel = useMemo(() => {
    const pendingStart = ui.getState().connectPendingStart;
    switch (request.from) {
      case "first":
        return "开始我的第一个故事";
      case "settings":
        return "回到设置";
      case "chat":
        return pendingStart ? "继续我的故事" : "回到故事";
      case "later":
        return activeSession ? "回到故事" : "回到首页";
    }
  }, [request.from, activeSession, ui]);

  // —— 返回逻辑：第二屏 → 第一屏；第一屏 → 取消（from=first 不响应） ——
  const goBack = () => {
    if (rawOpen) {
      setRawOpen(false);
      return;
    }
    if (screen === "done") {
      onFinished();
      return;
    }
    if (screen === "key") {
      if (request.rekey) {
        onCancel();
        return;
      }
      setScreen("services");
      setError(null);
      return;
    }
    if (request.from !== "first") onCancel();
  };

  // Esc 返回上一屏；Enter 提交（规范 UI2-3）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        goBack();
      } else if (e.key === "Enter" && !e.shiftKey) {
        if (rawOpen) {
          setRawOpen(false);
        } else if (screen === "key" && !connecting) {
          e.preventDefault();
          void doConnect();
        } else if (screen === "done") {
          e.preventDefault();
          onFinished();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [screen, connecting, rawOpen, apiKey, baseUrl, picked]);

  // Android 返回手势（在设置/对话等层级之上）
  useEffect(() => {
    const unregister = registerBackHandler(() => {
      const before = screen;
      goBack();
      return !(before === "services" && request.from === "first");
    });
    return unregister;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [screen, request.from]);

  const pick = (t: ProviderType) => {
    setPicked(t);
    setApiKey("");
    setBaseUrl("");
    setError(null);
    setScreen("key");
    setTimeout(() => keyInputRef.current?.focus(), 60);
  };

  const pasteKey = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text && text.trim()) {
        setApiKey(text);
        return;
      }
    } catch {
      /* 剪贴板不可用 → 聚焦输入框让用户手动 Ctrl+V */
    }
    keyInputRef.current?.focus();
    useUIStore.getState().notify("按 Ctrl+V 粘贴");
  };

  const doConnect = async (manual?: string) => {
    if (!picked || connecting) return;
    if (!apiKey.trim()) {
      setError({
        kind: "key",
        title: "还没有粘贴密钥",
        detail: "先把官网创建的密钥粘贴到输入框里再试。",
        actions: [],
        raw: "empty api key",
      });
      return;
    }
    if (isCustom && !baseUrl.trim()) {
      setError({
        kind: "unknown",
        title: "请先填写接口地址",
        detail: "自定义服务需要填写接口地址，通常以 /v1 结尾。",
        actions: [],
        raw: "empty base url",
      });
      return;
    }
    const manualName = (manual ?? manualModel).trim();
    if (manual && !manualName) {
      setError({ kind: "model", title: "先填模型名称", detail: "中转站的说明里一般会写，比如 deepseek-chat。", actions: [], raw: "empty manual model" });
      return;
    }
    setError(null);
    setSteps({});
    setConnecting(true);
    const result = await connectProvider(
      { type: picked, apiKey, baseUrl: isCustom ? baseUrl : undefined, manualModel: manual ? manualName : undefined },
      (step, status) => setSteps((s) => ({ ...s, [step]: status })),
    );
    setConnecting(false);
    if (result.ok) {
      setSuccess({ model: result.model, fastModel: result.fastModel, name: displayName(picked) });
      setScreen("done");
      useUIStore.getState().markConnectSucceeded();
    } else {
      setError(result.error);
      // 拉不到模型：不要卡死在错误里，展开手填（UR4）
      if (result.error.kind === "model" || result.error.raw === "no model available") setManualOpen(true);
    }
  };

  const skip = () => {
    // 规范 UI2-4：只允许首次（from=first）跳过；记录后进入主界面
    useUIStore.getState().setConnectSkipped(true);
    onCancel();
  };

  // ================= 渲染 =================
  const topbar =
    request.from === "first" ? null : (
      <div className="nx-connect-topbar">
        <button className="nx-connect-back" onClick={goBack} aria-label="返回">
          <ArrowLeft size={20} />
        </button>
        <div className="nx-connect-title">
          {request.rekey ? "重新填写密钥" : screen === "services" ? "连接 AI 服务" : `连接 ${picked ? displayName(picked) : ""}`}
        </div>
      </div>
    );

  if (screen === "services") {
    return (
      <div className="nx-connect">
        {topbar}
        <div className="nx-connect-scroll">
          <div className="nx-connect-wrap">
            <div className="nx-brand">
              灵叙 <b>NARRA</b>
            </div>
            <h1 className="nx-hero">和 AI 一起，写一本只属于你的小说</h1>
            <p className="nx-lead">
              先连接一个 AI 服务。只需要做一次，大约 1 分钟。
              <br />
              不知道选哪个？选第一个就行。
            </p>

            <div className="nx-set-card" style={{ marginTop: 22 }}>
              {RECOMMENDED_PRESET_TYPES.map((t) => (
                <button key={t} className="nx-set-row nx-set-row--btn" onClick={() => pick(t)}>
                  <span className="nx-set-row-b">
                    <span className="nx-set-t">
                      {displayName(t)}
                      {(t === "deepseek" || t === "siliconflow") && <span className="nx-set-sub">推荐</span>}
                    </span>
                    <span className="nx-set-d">{getPreset(t)?.note}</span>
                  </span>
                  <ChevronRight size={16} className="nx-set-chev" />
                </button>
              ))}
            </div>

            <div className="nx-connect-links">
              {showMore && (
                <div className="nx-set-card" style={{ marginBottom: 14 }}>
                  {MORE_PRESET_TYPES.map((t) => (
                    <button key={t} className="nx-set-row nx-set-row--btn" onClick={() => pick(t)}>
                      <span className="nx-set-row-b">
                        <span className="nx-set-t">{getPreset(t)?.name ?? t}</span>
                        <span className="nx-set-d">{getPreset(t)?.note}</span>
                      </span>
                      <ChevronRight size={16} className="nx-set-chev" />
                    </button>
                  ))}
                  <button className="nx-set-row nx-set-row--btn" onClick={() => pick("custom")}>
                    <span className="nx-set-row-b">
                      <span className="nx-set-t">中转 / 其他服务</span>
                      <span className="nx-set-d">任何兼容 OpenAI 接口的地址</span>
                    </span>
                    <ChevronRight size={16} className="nx-set-chev" />
                  </button>
                </div>
              )}
              {!showMore && (
                <button className="nx-btn nx-btn--text" onClick={() => setShowMore(true)}>
                  我有中转地址或其他服务 ›
                </button>
              )}
              {request.from === "first" && (
                <button className="nx-btn nx-btn--text" onClick={skip}>
                  先逛逛，稍后再连接 ›
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (screen === "key") {
    return (
      <div className="nx-connect">
        {topbar}
        <div className="nx-connect-scroll">
          <div className="nx-connect-wrap nx-connect-wrap--form">
            <div className="nx-set-card" style={{ marginTop: 4 }}>
              {!isCustom && preset?.keyUrl && (
                <div className="nx-set-row">
                  <span className="nx-set-row-b">
                    <span className="nx-set-t">打开官网创建一个密钥</span>
                    <span className="nx-set-d">
                      {preset.keyHint ? `密钥是${preset.keyHint}。` : "复制后粘贴到下面一行。"}
                      {preset.needsGlobalNetwork ? "（需要能访问海外网络）" : ""}
                    </span>
                  </span>
                  <button className="nx-btn nx-btn--ghost" onClick={() => void openExternalUrl(preset.keyUrl!)}>
                    <ExternalLink size={15} /> 官网
                  </button>
                </div>
              )}

              {isCustom && (
                <>
                  <div className="nx-set-row">
                    <span className="nx-set-row-b">
                      <span className="nx-set-t">接口地址</span>
                    </span>
                    <div className="nx-set-field">
                      <input
                        className="nx-input"
                        value={baseUrl}
                        onChange={(e) => setBaseUrl(e.target.value)}
                        placeholder="https://api.example.com/v1"
                        autoComplete="off"
                        spellCheck={false}
                      />
                    </div>
                  </div>
                  <p className="nx-set-note">中转服务没有统一官网，填服务商给你的地址，通常以 /v1 结尾。</p>
                </>
              )}

              <div className="nx-set-row">
                <span className="nx-set-row-b">
                  <span className="nx-set-t">密钥</span>
                </span>
                <div className="nx-set-field">
                  <input
                    ref={keyInputRef}
                    className="nx-input"
                    type="password"
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    placeholder={isCustom ? "粘贴你的密钥" : (preset?.keyHint ?? "粘贴你的密钥")}
                    autoComplete="off"
                    spellCheck={false}
                  />
                  <button className="nx-btn nx-btn--ghost" onClick={() => void pasteKey()}>
                    粘贴
                  </button>
                </div>
              </div>
              <p className="nx-set-note">
                {request.rekey ? "重新粘贴一次密钥。" : ""}只保存在你自己的电脑上，连接大约 1 分钟。
              </p>

              {error && (
                <div className="nx-errline" style={{ margin: "0 16px 14px" }}>
                  <div>
                    <div>{error.title}</div>
                    {error.detail && <div className="nx-errline-detail">{error.detail}</div>}
                    {error.raw && (
                      <button className="nx-btn nx-btn--text nx-errline-more" onClick={() => setRawOpen(true)}>
                        查看详情
                      </button>
                    )}
                  </div>
                </div>
              )}

              {manualOpen && (
                <>
                  <div className="nx-set-row">
                    <span className="nx-set-row-b">
                      <span className="nx-set-t">模型名称</span>
                    </span>
                    <div className="nx-set-field">
                      <input
                        className="nx-input"
                        value={manualModel}
                        onChange={(e) => setManualModel(e.target.value)}
                        placeholder="比如 deepseek-chat"
                        autoComplete="off"
                        spellCheck={false}
                      />
                      <button className="nx-btn nx-btn--primary" disabled={connecting || !manualModel.trim()} onClick={() => void doConnect(manualModel)}>
                        连接
                      </button>
                    </div>
                  </div>
                  <p className="nx-set-note">这个服务没有返回模型列表，填一下它支持的模型名称。</p>
                </>
              )}
            </div>

            <div className="nx-cx-foot">
              <button className="nx-btn nx-btn--primary" disabled={connecting} onClick={() => void doConnect()}>
                {connecting ? "正在连接…" : "完成连接"}
              </button>
              {connecting && (
                <ul className="nx-checklist nx-cx-checklist">
                  {STEP_ORDER.map((s) => {
                    const st = steps[s];
                    return (
                      <li key={s} className={st === "done" ? "done" : undefined}>
                        {st === "done" ? (
                          <Check size={15} className="nx-checklist-ok" />
                        ) : st === "running" ? (
                          <span className="nx-spin" />
                        ) : (
                          <span className="nx-checklist-dot" />
                        )}
                        {STEP_LABELS[s]}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        </div>
        {rawOpen && error && (
          <div className="nx-rawdialog-mask" onClick={() => setRawOpen(false)}>
            <div className="nx-rawdialog" onClick={(e) => e.stopPropagation()}>
              <div className="nx-rawdialog-head">
                <span>错误详情</span>
                <button className="nx-btn nx-btn--ghost" onClick={() => setRawOpen(false)}>
                  关闭
                </button>
              </div>
              <div className="nx-rawdialog-body">{error.raw}</div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // —— 成功屏 ——
  return (
    <div className="nx-connect">
      {topbar}
      <div className="nx-connect-scroll">
        <div className="nx-connect-wrap nx-connect-wrap--form">
          <div className="nx-set-card" style={{ marginTop: 4 }}>
            <div className="nx-set-row">
              <span className="nx-set-row-b">
                <span className="nx-set-t">
                  <Check size={16} className="nx-okcard-ok" /> 已连接 {success?.name}
                </span>
                <span className="nx-set-d">
                  写故事用 {success?.model}
                  {success?.fastModel ? `，后台整理场景用更快的 ${success.fastModel}` : ""}，以后不用管。
                </span>
              </span>
            </div>
          </div>
          <div className="nx-cx-foot">
            <button className="nx-btn nx-btn--primary" onClick={onFinished}>
              {primaryLabel}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
