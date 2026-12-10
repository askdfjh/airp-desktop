import { useUIStore } from "@/stores/uiStore";
import { useProviderStore } from "@/stores/providerStore";

/**
 * 增强功能：所有开关排在同一张卡里，一项一行；
 * 开启后注入的约束作为行下的说明文字，不再套一层灰底卡片。
 */
function Toggle({ on, onChange, label, disabled }: { on: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button
      className={"nx-switch" + (on ? " on" : "")}
      onClick={() => onChange(!on)}
      aria-pressed={on}
      aria-label={label}
      disabled={disabled}
    >
      <span className="nx-switch-dot" />
    </button>
  );
}

export function PluginsPanel() {
  const formatModel = useUIStore((s) => s.formatModel);
  const setFormatModel = useUIStore((s) => s.setFormatModel);
  const pacingOn = useUIStore((s) => s.pacingOn);
  const setPacingOn = useUIStore((s) => s.setPacingOn);
  const peopleOn = useUIStore((s) => s.peopleOn);
  const setPeopleOn = useUIStore((s) => s.setPeopleOn);
  const randomWorldEventOn = useUIStore((s) => s.randomWorldEventOn);
  const setRandomWorldEventOn = useUIStore((s) => s.setRandomWorldEventOn);
  const autoCompress = useUIStore((s) => s.autoCompress);
  const setAutoCompress = useUIStore((s) => s.setAutoCompress);
  const providers = useProviderStore((s) => s.providers);
  const enabledProviders = useProviderStore((s) => s.enabledProviders);
  // 这三个都靠场景分析的报告，格式化关掉时一起置灰
  const formatOff = formatModel.mode === "off";

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div className={`nx-set-card${formatOff ? " nx-set-card--off" : ""}`}>
        <div className="nx-set-row">
          <span className="nx-set-row-b">
            <span className="nx-set-t">叙事节奏</span>
          </span>
          <Toggle on={pacingOn} onChange={setPacingOn} label="叙事节奏" disabled={formatOff} />
        </div>

        <div className="nx-set-row">
          <span className="nx-set-row-b">
            <span className="nx-set-t">人物</span>
          </span>
          <Toggle on={peopleOn} onChange={setPeopleOn} label="人物" disabled={formatOff} />
        </div>

        <div className="nx-set-row">
          <span className="nx-set-row-b">
            <span className="nx-set-t">世界事件</span>
          </span>
          <Toggle on={randomWorldEventOn} onChange={setRandomWorldEventOn} label="世界事件" disabled={formatOff} />
        </div>
      </div>

      <div className="nx-set-card">
        <div className="nx-set-row nx-set-row--wrap">
          <span className="nx-set-row-b">
            <span className="nx-set-t">长故事自动整理</span>
            <span className="nx-set-d">上下文快满时，把前面的剧情整理成新的一卷</span>
          </span>
          <div className="nx-set-seg">
            {(
              [
                { key: "auto" as const, label: "自动" },
                { key: "ask" as const, label: "每次询问" },
                { key: "off" as const, label: "关闭" },
              ]
            ).map((opt) => (
              <button key={opt.key} className={autoCompress === opt.key ? "on" : ""} onClick={() => setAutoCompress(opt.key)}>
                {opt.label}
              </button>
            ))}
          </div>
        </div>
        <p className="nx-set-note">
          {autoCompress === "auto"
            ? "占用到约 80% 时，本轮回复结束后自动整理，不打断你正在看的内容。"
            : autoCompress === "ask"
              ? "占用到约 80% 时先问你一次；经典界面弹确认框并暂停发送。"
              : "从不自动整理；故事很长时 AI 可能开始忘记前面的细节，可在对话页手动整理。"}
        </p>
      </div>

      <div className="nx-set-card">
        <div className="nx-set-row nx-set-row--wrap">
          <span className="nx-set-row-b">
            <span className="nx-set-t">场景与推荐执行模型</span>
            <span className="nx-set-d">章节名、场景信息与对话推荐由这个独立请求生成，建议用快速模型</span>
          </span>
          <div className="nx-set-seg">
            {(
              [
                { key: "auto" as const, label: "自动" },
                { key: "follow" as const, label: "跟随当前" },
                { key: "custom" as const, label: "指定" },
                { key: "off" as const, label: "关闭" },
              ]
            ).map((opt) => (
              <button
                key={opt.key}
                className={formatModel.mode === opt.key ? "on" : ""}
                onClick={() => {
                  if (opt.key === "custom" && !formatModel.providerId) {
                    const first = providers.find((p) => enabledProviders[p.id] !== false);
                    setFormatModel({ mode: "custom", providerId: first?.id ?? providers[0]?.id, model: first?.models?.[0] ?? "" });
                  } else {
                    setFormatModel({ ...formatModel, mode: opt.key });
                  }
                }}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {formatModel.mode === "custom" && (
          <div className="nx-set-row">
            <span className="nx-set-row-b">
              <span className="nx-set-t">用哪个模型</span>
            </span>
            <div className="nx-set-field">
              <select
                className="nx-input"
                value={formatModel.providerId ?? ""}
                onChange={(e) => {
                  const p = providers.find((pp) => pp.id === e.target.value);
                  setFormatModel({ mode: "custom", providerId: p?.id, model: p?.models?.[0] ?? "" });
                }}
                aria-label="模型服务"
              >
                <option value="" disabled>选择模型服务</option>
                {providers
                  .filter((p) => enabledProviders[p.id] !== false || p.id === formatModel.providerId)
                  .map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
              </select>
              <select
                className="nx-input"
                value={formatModel.model ?? ""}
                onChange={(e) => setFormatModel({ mode: "custom", providerId: formatModel.providerId, model: e.target.value })}
                aria-label="模型"
              >
                <option value="" disabled>选择模型</option>
                {providers.find((p) => p.id === formatModel.providerId)?.models.map((m) => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </select>
            </div>
          </div>
        )}

        <p className="nx-set-note">
          正文仍由对话所用模型输出；此处只负责章节名、场景信息与对话推荐，关闭后场景条与推荐条隐藏。每轮额外消耗约 1,500–3,000 token。
        </p>
      </div>
    </div>
  );
}
