import { useEffect, useState } from "react";
import { X, Check, ShieldAlert } from "lucide-react";
import { useProviderStore } from "@/stores/providerStore";
import { useSessionStore } from "@/stores/sessionStore";
import { useUIStore } from "@/stores/uiStore";
import { isNonChatModel } from "@/lib/smartDefaults";
import { registerBackHandler } from "@/lib/androidBack";
import type { Session } from "@/types";

/**
 * 换个 AI 模型（规范 UI4-9）：列出当前服务商里能聊天的模型，推荐模型排前面，
 * 选择后同时更新全局 activeModel 和当前会话的 model。
 */
export function ModelSheet({
  session,
  onClose,
}: {
  session: Session;
  onClose: () => void;
}) {
  const providers = useProviderStore((s) => s.providers);
  const activeProviderId = useProviderStore((s) => s.activeProviderId);
  const setActiveProvider = useProviderStore((s) => s.setActiveProvider);
  const activeModel = useProviderStore((s) => s.activeModel);
  const setActiveModel = useProviderStore((s) => s.setActiveModel);
  const updateSessionModel = useSessionStore((s) => s.updateSessionModel);
  const [selected, setSelected] = useState(session.model || activeModel);
  // 面板内切换服务商必须走本地状态：会话自身的 providerId 优先级高于全局，
  // 只用 setActiveProvider 会被 session.providerId 解析盖住，表现为"点了没反应"
  const [pid, setPid] = useState(
    () => session.providerId || activeProviderId || providers[0]?.id || "",
  );

  const provider =
    providers.find((p) => p.id === pid) ??
    providers.find((p) => p.id === activeProviderId) ??
    providers[0];
  const models = (provider?.models ?? []).filter((m) => !isNonChatModel(m));
  const recommended = models.slice(0, 2);

  useEffect(() =>
    registerBackHandler(() => {
      onClose();
      return true;
    }),
  [onClose]);

  // UI6-7：Esc 关闭换模型弹层
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const choose = (m: string) => {
    if (!provider) return;
    if (provider.id !== activeProviderId) setActiveProvider(provider.id);
    setActiveModel(m);
    updateSessionModel(session.id, provider.id, m);
    onClose();
  };

  return (
    <div className="nx-panel-mask" onClick={onClose}>
      <div className="nx-sheet nx-model-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="nx-panel-head">
          <span className="nx-panel-title">换个 AI 模型</span>
          <button type="button" className="nx-iconbtn" aria-label="关闭" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        {providers.length > 1 && (
          <div className="nx-model-providers">
            {providers.map((p) => (
              <button
                key={p.id}
                type="button"
                className={"nx-chip" + (p.id === provider?.id ? " on" : "")}
                onClick={() => setPid(p.id)}
              >
                {p.name}
              </button>
            ))}
          </div>
        )}

        <div className="nx-model-list">
          {models.length === 0 && (
            <div className="nx-list-empty">
              <p className="nx-muted">这个 AI 服务还没有可用的模型。</p>
              <button
                type="button"
                className="nx-btn nx-btn--ghost"
                onClick={() => {
                  onClose();
                  useUIStore.getState().openSettings("chat");
                  useUIStore.getState().setSettingsView("advanced");
                }}
              >
                去高级设置添加模型
              </button>
            </div>
          )}
          {models.map((m) => (
            <button
              key={m}
              type="button"
              className={"nx-model" + (m === (session.model || selected) ? " on" : "")}
              onClick={() => {
                setSelected(m);
                choose(m);
              }}
            >
              <span className="nx-model-n">{m}</span>
              {recommended.includes(m) && <span className="nx-model-tag">推荐</span>}
              {m === (session.model || selected) && <Check size={14} />}
            </button>
          ))}
        </div>

        <p className="nx-panel-hint nx-model-hint">
          <ShieldAlert size={13} /> 需要更多模型？在 设置 → 高级设置 → AI 服务 里管理
        </p>
      </div>
    </div>
  );
}
