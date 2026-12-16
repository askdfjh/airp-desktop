import { useState, useEffect } from "react";
import { ExternalLink } from "lucide-react";
import { getAppSetting, setAppSetting } from "@/lib/db";
import { useUIStore } from "@/stores/uiStore";
import { SEARCH_PROVIDERS, type SearchProvider } from "@/tools/search";
import { openExternalUrl } from "@/lib/friendlyError";
import { McpPanel } from "./McpPanel";

const PROVIDER_KEYS: SearchProvider[] = ["duckduckgo", "serper", "bing", "brave", "tavily"];

/**
 * 联网与工具：一张卡、一组行。开关在右上，服务选择是一行选项，
 * 密钥是「名称 + 控件」一行、说明跟在下面，不再嵌套灰卡片。
 */
export function ToolsPanel() {
  const [provider, setProvider] = useState<SearchProvider>("duckduckgo");
  const [apiKey, setApiKey] = useState("");
  const { webSearchOn: enabled, setWebSearchOn: setEnabled, notify } = useUIStore();

  useEffect(() => {
    (async () => {
      const e = await getAppSetting("web_search_enabled");
      const p = await getAppSetting("search_provider");
      const k = await getAppSetting("search_api_key");
      const isOn = e === "1";
      setEnabled(isOn);
      useUIStore.getState().setWebSearchOn(isOn);
      if (p && PROVIDER_KEYS.includes(p as SearchProvider)) setProvider(p as SearchProvider);
      setApiKey(k || "");
    })();
  }, [setEnabled]);

  const toggleEnabled = async () => {
    const next = !enabled;
    setEnabled(next);
    useUIStore.getState().setWebSearchOn(next);
    await setAppSetting("web_search_enabled", next ? "1" : "0");
  };

  const changeProvider = async (p: SearchProvider) => {
    setProvider(p);
    await setAppSetting("search_provider", p);
  };

  const changeApiKey = async (v: string) => {
    setApiKey(v);
    await setAppSetting("search_api_key", v);
  };

  const cfg = SEARCH_PROVIDERS[provider];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div className="nx-set-card">
        <div className="nx-set-row">
          <span className="nx-set-row-b">
            <span className="nx-set-t">联网搜索</span>
            <span className="nx-set-d">默认关闭；开启后未单独设置的对话将默认启用联网，也可在单个对话的「+」菜单随时开关</span>
          </span>
          <button
            className={"nx-switch" + (enabled ? " on" : "")}
            onClick={() => void toggleEnabled()}
            aria-pressed={enabled}
            aria-label="联网搜索"
          >
            <span className="nx-switch-dot" />
          </button>
        </div>

        {enabled && (
          <div className="nx-set-row nx-set-row--wrap">
            <span className="nx-set-label">搜索服务</span>
            <div className="nx-set-seg">
              {PROVIDER_KEYS.map((k) => (
                <button key={k} className={provider === k ? "on" : ""} onClick={() => void changeProvider(k)}>
                  {SEARCH_PROVIDERS[k].name}
                </button>
              ))}
            </div>
          </div>
        )}

        {enabled && provider !== "duckduckgo" && (
          <div className="nx-set-row nx-set-row--wrap">
            <span className="nx-set-row-b">
              <span className="nx-set-t">{cfg.keyLabel}</span>
            </span>
            <div className="nx-set-field">
              <input
                className="nx-input"
                value={apiKey}
                onChange={(e) => void changeApiKey(e.target.value)}
                placeholder={cfg.keyPlaceholder}
                aria-label={cfg.keyLabel}
              />
              <button
                type="button"
                className="nx-btn nx-btn--ghost"
                onClick={() => {
                  void openExternalUrl(cfg.signupUrl).then((ok) => {
                    if (!ok) notify(`打不开浏览器，请手动访问 ${cfg.signupUrl}`);
                  });
                }}
              >
                <ExternalLink size={14} /> 注册
              </button>
            </div>
          </div>
        )}

        {enabled && provider === "duckduckgo" && (
          <p className="nx-set-note">DuckDuckGo 无需 API Key，直接可用。结果质量和数量有限，建议换用专用搜索 API。</p>
        )}
        {enabled && provider !== "duckduckgo" && <p className="nx-set-note">{cfg.docs}</p>}

        <p className="nx-set-note">
          AI 判断需要搜索时自动调用 web_search 工具，把结果整合进回复。搜索问题会发送给所选服务，避免提交他人隐私或未公开内容。
        </p>
      </div>

      {/* MCP 服务（外部工具） */}
      <McpPanel />
    </div>
  );
}
