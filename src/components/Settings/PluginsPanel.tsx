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
  const hiddenProgressOn = useUIStore((s) => s.hiddenProgressOn);
  const setHiddenProgressOn = useUIStore((s) => s.setHiddenProgressOn);
  const randomWorldEventOn = useUIStore((s) => s.randomWorldEventOn);
  const setRandomWorldEventOn = useUIStore((s) => s.setRandomWorldEventOn);
  const autoCompress = useUIStore((s) => s.autoCompress);
  const setAutoCompress = useUIStore((s) => s.setAutoCompress);
  const providers = useProviderStore((s) => s.providers);
  const enabledProviders = useProviderStore((s) => s.enabledProviders);
  // 这四个都靠场景分析的报告，格式化关掉时一起置灰
  const formatOff = formatModel.mode === "off";

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div className={`nx-set-card${formatOff ? " nx-set-card--off" : ""}`}>
        <div className="nx-set-row">
          <span className="nx-set-row-b">
            <span className="nx-set-t">叙事节奏</span>
            <span className="nx-set-d">按剧情阶段推进节拍，减少原地打转</span>
          </span>
          <Toggle on={pacingOn} onChange={setPacingOn} label="叙事节奏" disabled={formatOff} />
        </div>

        <div className="nx-set-row">
          <span className="nx-set-row-b">
            <span className="nx-set-t">人物与关系</span>
            <span className="nx-set-d">记录在场人物、关系变化与角色幕后议程</span>
          </span>
          <Toggle on={peopleOn} onChange={setPeopleOn} label="人物与关系" disabled={formatOff} />
        </div>

        <div className="nx-set-row">
          <span className="nx-set-row-b">
            <span className="nx-set-t">场景暗线</span>
            <span className="nx-set-d">每轮提炼配角暗中动向，作为下轮隐性参考</span>
          </span>
          <Toggle on={hiddenProgressOn} onChange={setHiddenProgressOn} label="场景暗线" disabled={formatOff} />
        </div>

        <div className="nx-set-row">
          <span className="nx-set-row-b">
            <span className="nx-set-t">随机世界事件</span>
            <span className="nx-set-d">按节奏随机引入世界书或局势事件，增加变数</span>
          </span>
          <Toggle on={randomWorldEventOn} onChange={setRandomWorldEventOn} label="随机世界事件" disabled={formatOff} />
        </div>

        {formatOff && (
          <p className="nx-set-note">「场景与推荐执行模型」已关闭，以上功能暂不生效。</p>
        )}
      </div>

      <div className="nx-set-card">
        <div className="nx-set-row">
          <span className="nx-set-row-b">
            <span className="nx-set-t">整理提示</span>
            <span className="nx-set-d">长故事接近上下文上限或卷尾时提示整理成新卷</span>
          </span>
          <Toggle
            on={autoCompress === "hint"}
            onChange={(v) => setAutoCompress(v ? "hint" : "off")}
            label="整理提示"
          />
        </div>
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
