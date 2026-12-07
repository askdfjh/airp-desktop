import { useUIStore } from "@/stores/uiStore";
import { useProviderStore } from "@/stores/providerStore";

/**
 * 增强功能：所有开关排在同一张卡里，一项一行；
 * 开启后注入的约束作为行下的说明文字，不再套一层灰底卡片。
 */
function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      className={"nx-switch" + (on ? " on" : "")}
      onClick={() => onChange(!on)}
      aria-pressed={on}
      aria-label={label}
    >
      <span className="nx-switch-dot" />
    </button>
  );
}

export function PluginsPanel() {
  const formatModel = useUIStore((s) => s.formatModel);
  const setFormatModel = useUIStore((s) => s.setFormatModel);
  const narrativeGuardOn = useUIStore((s) => s.narrativeGuardOn);
  const setNarrativeGuardOn = useUIStore((s) => s.setNarrativeGuardOn);
  const progressionGuardOn = useUIStore((s) => s.progressionGuardOn);
  const setProgressionGuardOn = useUIStore((s) => s.setProgressionGuardOn);
  const hiddenProgressOn = useUIStore((s) => s.hiddenProgressOn);
  const setHiddenProgressOn = useUIStore((s) => s.setHiddenProgressOn);
  const randomWorldEventOn = useUIStore((s) => s.randomWorldEventOn);
  const setRandomWorldEventOn = useUIStore((s) => s.setRandomWorldEventOn);
  const autoCompress = useUIStore((s) => s.autoCompress);
  const setAutoCompress = useUIStore((s) => s.setAutoCompress);
  const providers = useProviderStore((s) => s.providers);
  const enabledProviders = useProviderStore((s) => s.enabledProviders);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div className="nx-set-card">
        <div className="nx-set-row">
          <span className="nx-set-row-b">
            <span className="nx-set-t">叙事防护</span>
            <span className="nx-set-d">防止剧情只剩两人互动、角色接连登场让人认不过来</span>
          </span>
          <Toggle on={narrativeGuardOn} onChange={setNarrativeGuardOn} label="叙事防护" />
        </div>
        {narrativeGuardOn && (
          <p className="nx-set-quote">
            ① 剧情必须有外部世界参与（其他 NPC、势力、环境事件），严禁全篇只有男女主角两人互动；② 角色入场节制——每段最多引入 1 个新角色、同时活跃主要角色不超过 3-4 个；③ 主角（你的角色）是叙事中心与视角锚点。
          </p>
        )}

        <div className="nx-set-row">
          <span className="nx-set-row-b">
            <span className="nx-set-t">剧情推进</span>
            <span className="nx-set-d">防止剧情原地打转、两人循环拉扯、空泛收尾</span>
          </span>
          <Toggle on={progressionGuardOn} onChange={setProgressionGuardOn} label="剧情推进" />
        </div>
        {progressionGuardOn && (
          <p className="nx-set-quote">
            ① 每段回复必须推进至少一个剧情要素（新事件、新信息、冲突升级、关系变化、场景转移或情感转折）；② 严禁重复已写过的场景、对话与心理描写，不得用“接下来怎么办”式空泛收尾；③ 结尾留下具体可继续的行动、选择或悬念。
          </p>
        )}

        <div className="nx-set-row">
          <span className="nx-set-row-b">
            <span className="nx-set-t">角色后台进展</span>
            <span className="nx-set-d">其他主要角色的幕后动向，你看不到，但防止角色原地待机</span>
          </span>
          <Toggle on={hiddenProgressOn} onChange={setHiddenProgressOn} label="角色后台进展" />
        </div>
        {hiddenProgressOn && (
          <p className="nx-set-quote">
            AI 每次为其他主要角色生成一句话幕后进展（如“二皇子暗中拉拢朝臣”），正文不显示，但会注入下一轮上下文——角色下次出场带着新状态。依赖“场景与推荐执行模型”开启，关闭格式分析时本项失效。
          </p>
        )}

        <div className="nx-set-row">
          <span className="nx-set-row-b">
            <span className="nx-set-t">随机世界事件</span>
            <span className="nx-set-d">规则书中的设定按节奏随机进入剧情，制造意外（默认关闭）</span>
          </span>
          <Toggle on={randomWorldEventOn} onChange={setRandomWorldEventOn} label="随机世界事件" />
        </div>
        {randomWorldEventOn && (
          <p className="nx-set-quote">
            每经过 4 条你的消息尝试一次，从规则书随机抽一条设定自然引入剧情；抽中后冷却 4 轮，同一会话内不重复抽取。常驻与关键词命中的条目不参与。
          </p>
        )}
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
