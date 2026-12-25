import { useState } from "react";
import { useGenerationStore, BUILTIN_PRESETS } from "@/stores/generationStore";
import { useUIStore } from "@/stores/uiStore";
import {
  REPLY_OPTIONS, STYLE_OPTIONS, THINKING_LEVEL_OPTIONS, thinkingLevelHint, styleHintOf, styleStateOf,
} from "@/lib/simpleSettingsMap";
import { RotateCcw } from "lucide-react";
import type { GenerationPreset, PresetPromptBlock, PromptRole } from "@/types";
import { defaultPromptInjection } from "@/lib/promptInjectionConfig";

const SLIDER_STYLE: React.CSSProperties = {
  width: "100%",
  height: 28,
  cursor: "pointer",
};

function ParamSlider({
  label, value, min, max, step, onChange, format,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
  format?: (v: number) => string;
}) {
  const fillPct = max > min ? ((value - min) / (max - min)) * 100 : 0;
  return (
    <div className="seed-param-row" style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <span style={{ fontSize: 13, color: "var(--seed-muted)" }}>{label}</span>
        <span style={{ fontSize: 13, fontWeight: 600, color: "var(--seed-fg)", fontVariantNumeric: "tabular-nums" }}>
          {format ? format(value) : value}
        </span>
      </div>
      <input
        type="range"
        className="seed-slider"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        style={{ ...SLIDER_STYLE, ["--fill" as string]: `${fillPct}%` } as React.CSSProperties}
      />
    </div>
  );
}

export function GenerationPanel() {
  const { presets, activePresetId, setActivePreset, upsertPreset, removePreset } = useGenerationStore();
  const uiMode = useUIStore((s) => s.uiMode);
  const replyLength = useUIStore((s) => s.replyLength);
  const setReplyLength = useUIStore((s) => s.setReplyLength);
  const creativity = useUIStore((s) => s.creativity);
  const setCreativity = useUIStore((s) => s.setCreativity);
  const defaultThinkingLevel = useUIStore((s) => s.defaultThinkingLevel);
  const setDefaultThinkingLevel = useUIStore((s) => s.setDefaultThinkingLevel);
  const notify = useUIStore((s) => s.notify);

  const [editingId, setEditingId] = useState<string>(() =>
    uiMode === "simple" ? (creativity === "auto" ? "balanced" : creativity) : activePresetId,
  );
  const selectedId = uiMode === "simple" ? editingId : activePresetId;
  const active = presets.find((p) => p.id === selectedId) || presets[0];
  const [draft, setDraft] = useState<GenerationPreset | null>(null);
  const styleState = styleStateOf(creativity, presets, BUILTIN_PRESETS);

  const [showNew, setShowNew] = useState(false);
  const [newName, setNewName] = useState("");
  const editing = draft ?? active;

  const patch = (fields: Partial<GenerationPreset>) => {
    const next = { ...editing, ...fields };
    setDraft(next);
    upsertPreset(next);
  };

  const handleSelect = (id: string) => {
    setDraft(null);
    if (uiMode === "simple") {
      // 简洁模式下点文风预设卡片只切换下方查看/编辑对象，不静默覆盖顶部的「创作自由度：自动」
      setEditingId(id);
      return;
    }
    if (activePresetId === id) {
      setActivePreset("none");
    } else {
      setActivePreset(id);
    }
  };

  const handleResetBuiltin = (p: GenerationPreset) => {
    const def = BUILTIN_PRESETS.find((d) => d.id === p.id);
    if (!def) return;
    upsertPreset(def);
    setDraft(null);
    notify("已恢复默认参数");
  };

  const handleCreate = () => {
    const name = newName.trim();
    if (!name) return;
    const preset: GenerationPreset = {
      ...editing,
      id: "custom-" + Date.now(),
      name,
      isBuiltin: false,
    };
    upsertPreset(preset);
    if (uiMode === "simple") {
      setEditingId(preset.id);
    } else {
      setActivePreset(preset.id);
    }
    setDraft(null);
    setShowNew(false);
    setNewName("");
    notify("自定义预设已创建");
  };

  const patchBlock = (id: string, fields: Partial<PresetPromptBlock>) => {
    if (!editing.promptBlocks) return;
    patch({ promptBlocks: editing.promptBlocks.map((block) => block.id === id ? { ...block, ...fields } : block) });
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16, paddingBottom: 32 }}>
      <div className="nx-set-card">
        {uiMode === "simple" && (
          <>
            <div className="nx-set-row nx-set-row--wrap">
              <span className="nx-set-row-b">
                <span className="nx-set-t">回复长度</span>
                <span className="nx-set-d">
                  {(REPLY_OPTIONS.find((o) => o.id === replyLength)?.hint ?? "沿用所选文风") + "（仅对故事生效）"}
                </span>
              </span>
              <div className="nx-set-seg">
                {REPLY_OPTIONS.map((o) => (
                  <button key={o.id} className={replyLength === o.id ? "on" : ""} onClick={() => setReplyLength(o.id)}>
                    {o.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="nx-set-row nx-set-row--wrap">
              <span className="nx-set-row-b">
                <span className="nx-set-t">
                  创作自由度
                  {styleState === "custom" && <span className="nx-set-custom">已自定义</span>}
                </span>
                <span className="nx-set-d">{styleHintOf(creativity)}</span>
              </span>
              <div className="nx-set-seg">
                {STYLE_OPTIONS.map((o) => (
                  <button
                    key={o.id}
                    className={styleState === o.id ? "on" : ""}
                    title={o.hint}
                    onClick={() => {
                      setCreativity(o.id);
                      if (o.id !== "auto") {
                        setEditingId(o.id);
                        setDraft(null);
                      }
                    }}
                  >
                    {o.label}
                  </button>
                ))}
              </div>
            </div>
          </>
        )}

        <div className="nx-set-row nx-set-row--wrap">
          <span className="nx-set-row-b">
            <span className="nx-set-t">默认思考档位</span>
            <span className="nx-set-d">
              {thinkingLevelHint(defaultThinkingLevel)}（新建故事与对话的初始档位，对话内可随时单独切换）
            </span>
          </span>
          <div className="nx-set-seg">
            {THINKING_LEVEL_OPTIONS.map((o) => (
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

        {uiMode === "simple" && (
          <p className="nx-set-note">
            {creativity === "auto"
              ? "当前为「自动」：每个故事沿用所选文风预设自带的温度与 Top P；切到稳定/平衡/天马行空则会全局覆盖这两项参数，不改变文风指令。"
              : "温度与 Top P 以当前创作自由度档位为准；下方各文风预设的其余参数与文风指令按故事绑定的文风生效。"}
          </p>
        )}
      </div>

      {/* 文风预设卡片列表 */}
      <div style={{ fontSize: 12, fontWeight: 600, color: "var(--seed-muted)", paddingLeft: 4 }}>
        文风预设（开局选定或自由聊天内切换）
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(210px, 1fr))", gap: 12 }}>
        {presets.map((p) => {
          const cardOn = uiMode === "simple" ? p.id === editing.id : p.id === activePresetId;
          const isCreativityCurrent = uiMode === "simple" && p.id === creativity;
          return (
            <div
              key={p.id}
              onClick={() => handleSelect(p.id)}
              style={{
                position: "relative",
                padding: "14px 16px",
                borderRadius: 16,
                cursor: "pointer",
                background: cardOn ? "var(--seed-accent-bg)" : "var(--seed-surface)",
                border: "1px solid " + (cardOn ? "var(--seed-accent-border)" : "var(--seed-border)"),
                boxShadow: cardOn ? "inset 3px 0 0 0 var(--seed-accent)" : "none",
                transition: "var(--tr-colors), transform var(--dur-fast) var(--ease-standard)",
                display: "flex",
                flexDirection: "column",
                gap: 4,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                <span style={{ fontSize: 14, fontWeight: 600, color: "var(--seed-fg)" }}>{p.name}</span>
                {p.isBuiltin && (
                  <span className="seed-tag-pill" style={{ fontSize: 10, padding: "1px 7px", background: "var(--seed-accent-bg)", color: "var(--seed-accent)" }}>内置</span>
                )}
                {isCreativityCurrent && (
                  <span className="seed-tag-pill" style={{ fontSize: 10, padding: "1px 7px", background: "var(--seed-hover-bg)", color: "var(--seed-fg)" }}>当前自由度档位</span>
                )}
                {cardOn && (
                  <svg style={{ marginLeft: "auto" }} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--seed-accent)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="20 6 9 17 4 12" />
                  </svg>
                )}
              </div>
              <div style={{ fontSize: 12, lineHeight: 1.5, color: "var(--seed-muted)" }}>{p.description}</div>
              <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 4 }}>
                <span className="seed-tag-pill">温度 {p.temperature}</span>
                <span className="seed-tag-pill">Top P {p.topP}</span>
                <span className="seed-tag-pill">重复惩罚 {p.frequencyPenalty}</span>
              </div>
            </div>
          );
        })}

        {/* 新建自定义预设 */}
        <div
          onClick={() => { setShowNew(!showNew); }}
          style={{
            padding: "14px 16px",
            borderRadius: 16,
            cursor: "pointer",
            border: "1px dashed color-mix(in srgb, var(--seed-fg) 15%, transparent)",
            background: "transparent",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 8,
            color: "var(--seed-muted)",
            fontSize: 13,
          }}
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
            <line x1="12" y1="5" x2="12" y2="19" />
            <line x1="5" y1="12" x2="19" y2="12" />
          </svg>
          从当前参数创建预设
        </div>
      </div>

      {showNew && (
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="预设名称，如：我的小说流"
            autoFocus
            style={{
              flex: 1,
              padding: "8px 14px",
              borderRadius: 12,
              fontSize: 13,
              color: "var(--seed-fg)",
              background: "var(--seed-input-bg)",
              border: "1px solid var(--seed-border)",
              outline: "none",
            }}
            onKeyDown={(e) => { if (e.key === "Enter") handleCreate(); }}
          />
          <button className="seed-btn-primary" onClick={handleCreate} disabled={!newName.trim()} style={{ padding: "8px 18px", fontSize: 13 }}>
            创建
          </button>
        </div>
      )}

      {/* 参数编辑区 */}
      {editing && (
        <div className="nx-set-card" style={{ padding: "6px 18px 14px", display: "flex", flexDirection: "column", gap: 12 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span style={{ fontSize: 15, fontWeight: 600, color: "var(--seed-fg)" }}>{editing.name}</span>
            {editing.isBuiltin && (
              <span className="seed-tag-pill" style={{ fontSize: 10, padding: "1px 7px", background: "var(--seed-accent-bg)", color: "var(--seed-accent)" }}>内置</span>
            )}
            {!editing.isBuiltin && (
              <button
                className="seed-btn-secondary"
                onClick={() => {
                  const idToRemove = editing.id;
                  removePreset(idToRemove);
                  setDraft(null);
                  if (uiMode === "simple") setEditingId(creativity === "auto" ? "balanced" : creativity);
                }}
                style={{ marginLeft: "auto", padding: "4px 10px", fontSize: 11, color: "var(--danger, #ef4444)" }}
              >
                删除
              </button>
            )}
            {editing.isBuiltin && (
              <button
                className="seed-btn-secondary"
                onClick={() => handleResetBuiltin(editing)}
                style={{ marginLeft: "auto", padding: "4px 10px", fontSize: 11, display: "inline-flex", alignItems: "center", gap: 4 }}
              >
                <RotateCcw size={11} /> 恢复默认
              </button>
            )}
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <ParamSlider label="温度 Temperature" value={editing.temperature} min={0} max={2} step={0.05} onChange={(v) => patch({ temperature: v })} format={(v) => v.toFixed(2)} />
            <ParamSlider label="核采样 Top P" value={editing.topP} min={0} max={1} step={0.01} onChange={(v) => patch({ topP: v })} format={(v) => v.toFixed(2)} />
            <ParamSlider label="Top K" value={editing.topK} min={0} max={200} step={1} onChange={(v) => patch({ topK: v })} format={(v) => (v === 0 ? "关" : String(v))} />
            <ParamSlider label="最小概率 Min P" value={editing.minP} min={0} max={1} step={0.01} onChange={(v) => patch({ minP: v })} format={(v) => v.toFixed(2)} />
            <ParamSlider label="存在惩罚" value={editing.presencePenalty} min={-2} max={2} step={0.1} onChange={(v) => patch({ presencePenalty: v })} format={(v) => (v === 0 ? "0" : v.toFixed(1))} />
            <ParamSlider label="频率惩罚" value={editing.frequencyPenalty} min={-2} max={2} step={0.1} onChange={(v) => patch({ frequencyPenalty: v })} format={(v) => (v === 0 ? "0" : v.toFixed(1))} />
            <ParamSlider label="最大输出" value={editing.maxTokens} min={0} max={65535} step={1} onChange={(v) => patch({ maxTokens: v })} format={(v) => (v === 0 ? "自动" : String(v))} />
          </div>

          {editing.promptBlocks?.length ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <div style={{ fontSize: 12, color: "var(--seed-muted)" }}>
                提示词块（{editing.promptBlocks.filter((block) => block.enabled).length}/{editing.promptBlocks.length} 启用）。有提示词块时不再注入“文风指令”。
              </div>
              {editing.promptBlocks.map((block) => {
                const injection = block.injection ?? defaultPromptInjection(block.role ?? "system");
                return (
                <details key={block.id} style={{ border: "1px solid var(--seed-border)", borderRadius: 10, padding: "8px 10px" }}>
                  <summary style={{ cursor: "pointer", display: "flex", alignItems: "center", gap: 8 }}>
                    <input
                      type="checkbox"
                      checked={block.enabled}
                      onChange={(event) => patchBlock(block.id, { enabled: event.target.checked })}
                      onClick={(event) => event.stopPropagation()}
                      aria-label={`启用 ${block.name}`}
                    />
                    <span style={{ fontSize: 13 }}>{block.name}</span>
                    <span style={{ marginLeft: "auto", fontSize: 11, color: "var(--seed-muted)" }}>{block.content.length} 字</span>
                  </summary>
                  <textarea
                    value={block.content}
                    onChange={(event) => patchBlock(block.id, { content: event.target.value })}
                    rows={5}
                    style={{ width: "100%", marginTop: 8, padding: "9px 11px", borderRadius: 8, fontSize: 12, lineHeight: 1.6, background: "var(--seed-input-bg)", color: "var(--seed-fg)", border: "1px solid var(--seed-border)", resize: "vertical" }}
                  />
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8, fontSize: 11 }}>
                    <label>角色
                      <select value={injection.role} onChange={(event) => patchBlock(block.id, { role: event.target.value as PromptRole, injection: { ...injection, role: event.target.value as PromptRole } })} style={{ marginLeft: 4, padding: "4px 6px", background: "var(--seed-input-bg)", color: "var(--seed-fg)", border: "1px solid var(--seed-border)", borderRadius: 6 }}>
                        <option value="system">System</option><option value="user">User</option><option value="assistant">Assistant</option>
                      </select>
                    </label>
                    <label>注入
                      <select value={injection.position} onChange={(event) => patchBlock(block.id, { injection: { ...injection, position: event.target.value as "relative" | "absolute" } })} style={{ marginLeft: 4, padding: "4px 6px", background: "var(--seed-input-bg)", color: "var(--seed-fg)", border: "1px solid var(--seed-border)", borderRadius: 6 }}>
                        <option value="relative">提示词顺序</option><option value="absolute">对话深度</option>
                      </select>
                    </label>
                    {injection.position === "absolute" && (
                      <>
                        <label>深度
                          <input type="number" min={0} max={1000} value={injection.depth} onChange={(event) => patchBlock(block.id, { injection: { ...injection, depth: Math.max(0, Math.min(1000, Number(event.target.value) || 0)) } })} style={{ width: 64, marginLeft: 4, padding: "4px 6px", background: "var(--seed-input-bg)", color: "var(--seed-fg)", border: "1px solid var(--seed-border)", borderRadius: 6 }} />
                        </label>
                        <label>顺序
                          <input type="number" value={injection.order} onChange={(event) => patchBlock(block.id, { injection: { ...injection, order: Number(event.target.value) || 0 } })} style={{ width: 72, marginLeft: 4, padding: "4px 6px", background: "var(--seed-input-bg)", color: "var(--seed-fg)", border: "1px solid var(--seed-border)", borderRadius: 6 }} />
                        </label>
                      </>
                    )}
                  </div>
                </details>
                );
              })}
            </div>
          ) : (
            <div>
              <div style={{ fontSize: 12, color: "var(--seed-muted)", marginBottom: 6 }}>文风指令（注入 system prompt，指导 AI 的行文气质与输出格式）</div>
              <textarea
                value={editing.outputStyle}
                onChange={(e) => patch({ outputStyle: e.target.value })}
                rows={3}
                placeholder="如：每次回复约 100-200 字，以小说笔法分段续写..."
                style={{
                  width: "100%",
                  padding: "10px 14px",
                  borderRadius: 12,
                  fontSize: 13,
                  lineHeight: 1.6,
                  color: "var(--seed-fg)",
                  background: "var(--seed-input-bg)",
                  border: "1px solid var(--seed-border)",
                  outline: "none",
                  resize: "vertical",
                }}
              />
            </div>
          )}

          <div style={{ fontSize: 12, color: "var(--seed-muted)" }}>
            {uiMode === "simple"
              ? "修改即时保存；其中温度与 Top P 仅在当前创作自由度与本预设一致时生效，其余参数与文风指令应用于绑定本预设的故事。"
              : "修改即时保存并应用于当前对话，无需额外确认。"}
          </div>
        </div>
      )}

      {/* 说明 */}
      <div style={{ fontSize: 12, color: "var(--seed-muted)", lineHeight: 1.7, textAlign: "center" }}>
        采样参数仅对支持的模型生效；文风指令对所有模型生效。部分服务商（如 DeepSeek Reasoner）会忽略部分采样参数。
      </div>
    </div>
  );
}
