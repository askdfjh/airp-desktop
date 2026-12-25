import { useState } from "react";
import { ArrowLeft, Check, Plus, Trash2, Save, User, Globe } from "lucide-react";
import { useUIStore } from "@/stores/uiStore";
import { useCreateStore, type CharacterDraft, type WorldDraft, type WorldEntryDraft, type EntryPosition } from "@/stores/createStore";
import { useCharacterStore } from "@/stores/characterStore";
import { useWorldStore } from "@/stores/worldStore";
import { GUIDE_LABEL } from "@/lib/createGuide";
import { WORLD_FOUNDATIONS } from "@/lib/worldFoundations";
import { CORRECTION_HEADER } from "@/lib/characterExtract";
import type { CustomOpeningSeed } from "@/types";
import { AutoTextarea, AutoInput } from "@/lib/autoGrow";

function buildCardPrompt(d: CharacterDraft): string {
  const lines: string[] = [];
  const push = (label: string, v?: string) => {
    if (v && v.trim()) lines.push(`${label}：${v.trim()}`);
  };
  push("外貌", d.appearance);
  push("性格", d.personality);
  push("行为开关", d.triggers);
  push("说话方式", d.speechStyle);
  push("背景", d.background);
  push("缺点弱点", d.flaws);
  push("能力习惯", d.abilities);
  push("过往关系", d.relationships);
  push("想要的", d.goals);
  push("底线", d.redLine);
  push("分歧时会", d.refusal);
  const corr = (d.corrections || "").trim();
  if (lines.length === 0 && !corr) return `【角色卡·${d.name}】暂无详细信息。`;
  const out = [`【角色卡·${d.name}】`, ...lines];
  if (corr) out.push(`${CORRECTION_HEADER}${corr}`);
  return out.join("\n");
}

const inputStyle: React.CSSProperties = {
  padding: "7px 10px", borderRadius: 8, background: "var(--seed-input-bg)",
  border: "1px solid var(--seed-border)", color: "var(--seed-fg)",
  fontSize: "var(--fs-12)", fontFamily: "inherit", outline: "none", boxSizing: "border-box", width: "100%",
};

const fieldStyle = (extra?: React.CSSProperties): React.CSSProperties => ({ ...inputStyle, ...extra });

export function DraftPreview() {
  const ui = useUIStore();
  // 桌面端避开 40px 自绘标题栏（TitleBar z-index 5000 恒在最上层）
  const isAndroid = typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent);
  const { type, preview, setPreview, setSavedDraft, commitHistory } = useCreateStore();
  const addCard = useCharacterStore((s) => s.addCard);
  const addBook = useWorldStore((s) => s.addBook);
  const addEntry = useWorldStore((s) => s.addEntry);
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState<CharacterDraft | WorldDraft>(() => {
    if (!preview) {
      return type === "character"
        ? { name: "", emoji: "🎭", tags: [], description: "", appearance: "", personality: "", speechStyle: "", background: "", relationships: "", goals: "", triggerWords: [] }
        : { name: "", theme: "", description: "", tags: [], worldBaseId: "modern", openings: [], entries: [] };
    }
    return { ...preview, entries: "entries" in preview ? [...preview.entries] : undefined } as CharacterDraft | WorldDraft;
  });

  const label = GUIDE_LABEL[type];
  const isChar = type === "character";
  const cd = draft as CharacterDraft;
  const wd = draft as WorldDraft;

  const setCD = (patch: Partial<CharacterDraft>) => setDraft({ ...draft, ...patch });
  const setWD = (patch: Partial<WorldDraft>) => setDraft({ ...draft, ...patch });
  const setEntry = (i: number, patch: Partial<WorldEntryDraft>) => {
    const entries = [...wd.entries];
    entries[i] = { ...entries[i], ...patch };
    setWD({ entries });
  };

  const handleSave = async () => {
    if (saving) return;
    if (isChar && !cd.name.trim()) {
      ui.notify("角色名不能为空");
      return;
    }
    if (!isChar && !wd.name.trim()) {
      ui.notify("规则书名不能为空");
      return;
    }
    setSaving(true);
    try {
      if (isChar) {
        const name = cd.name.trim();
        const triggerWords = cd.triggerWords.length > 0 ? cd.triggerWords : [name];
        await addCard({
          id: "cc_" + Date.now() + "_" + Math.random().toString(36).slice(2, 8),
          name,
          description: cd.description.trim(),
          systemPrompt: buildCardPrompt(cd),
          mesExample: (cd.quotes || "").trim(),
          emoji: cd.emoji || "🎭",
          tags: cd.tags,
          isBuiltin: false,
          personality: cd.personality,
          scenario: cd.goals,
          worldBookId: null,
          isExtracted: false,
          triggerWords,
        });
        setSavedDraft({ ...cd, name, triggerWords });
        commitHistory("角色：" + name);
        ui.notify(`角色「${name}」已保存到角色卡`);
      } else {
        const name = wd.name.trim();
        const bookId = await addBook({
          name,
          theme: wd.theme.trim(),
          description: wd.description.trim(),
          tags: wd.tags,
          isActive: false,
          isBuiltin: false,
          violationWords: [],
          worldBaseId: wd.worldBaseId || "custom",
          customOpenings: (wd.openings || []).filter((o) => o.name.trim() && o.focus.trim()),
        });
        const entries = wd.entries.filter((e) => e.title.trim() && e.content.trim());
        for (const e of entries) {
          await addEntry(bookId, {
            id: crypto.randomUUID(),
            category: e.category.trim() || "其他",
            title: e.title.trim(),
            key: e.key.length > 0 ? e.key.map((k) => k.trim()).filter(Boolean) : [e.title.trim()],
            content: e.content.trim(),
            constant: false,
            selective: false,
            order: 100,
            position: e.position,
            insertionDepth: 50,
            disable: false,
          });
        }
        setSavedDraft({ ...wd, name, entries });
        commitHistory("规则书：" + name);
        ui.notify(`规则书「${name}」已保存（${entries.length} 条条目）`);
        // 保存成功 → 自动进入开局流程：选中新规则书，跳到视角选择（世界已定），
        // 随后选角色 + 开局场景（自定义世界无预设场景时可选 AI 随机开局）即可开始冒险
        const uiStore = useUIStore.getState();
        uiStore.setCreateMode(null);
        uiStore.setSelectedTopicScheme(null, null);
        uiStore.setSelectedTrope(null, null);
        uiStore.setSelectedWorld(bookId, name);
        uiStore.setSelectedMode(null);
        uiStore.setSelectedCharacter(null, null);
        uiStore.setSelectedScenario(null, null);
        uiStore.setPlayerName("");
        uiStore.setAppPhase("onboarding");
        uiStore.setOnboardingStep(2);
        await useWorldStore.getState().setActiveBook(bookId);
      }
      setPreview(null);
    } catch (e) {
      console.error("[create] save failed:", e);
      ui.notify("保存失败，请重试");
    } finally {
      setSaving(false);
    }
  };

  const tagText = (tags: string[]) => tags.join(", ");
  const parseTags = (s: string) => s.split(",").map((t) => t.trim()).filter(Boolean);
  const keysText = (keys: string[]) => keys.join(", ");
  const parseKeys = (s: string) => s.split(",").map((t) => t.trim()).filter(Boolean);
  const setOpening = (i: number, patch: Partial<CustomOpeningSeed>) => {
    const openings = [...(wd.openings || [])];
    openings[i] = { ...openings[i], ...patch };
    setWD({ openings });
  };
  const addOpening = () => {
    setWD({ openings: [...(wd.openings || []), { name: "", focus: "", tags: [] }] });
  };
  const removeOpening = (i: number) => {
    setWD({ openings: (wd.openings || []).filter((_, j) => j !== i) });
  };

  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 210, display: "flex", background: "color-mix(in srgb, var(--seed-bg) 55%, transparent)", backdropFilter: "blur(6px)" }}>
      <div style={{ flex: 1, display: "flex", flexDirection: "column", maxWidth: 760, margin: "0 auto", height: isAndroid ? "100%" : "calc(100% - 40px)", marginTop: isAndroid ? 0 : 40, background: "var(--seed-bg)" }}>
        {/* 预览头部 */}
        <div style={{ padding: "14px 18px", paddingTop: isAndroid ? "calc(var(--android-safe-top) + 10px)" : 14, borderBottom: "1px solid var(--seed-border)", display: "flex", alignItems: "center", gap: 10 }}>
          <button
            onClick={() => setPreview(null)}
            title="返回继续对话"
            style={{ width: 32, height: 32, borderRadius: 9, border: "none", background: "transparent", color: "var(--seed-muted)", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", flexShrink: 0 }}
          >
            <ArrowLeft size={17} />
          </button>
          <div style={{ width: 30, height: 30, borderRadius: 9, background: "var(--seed-accent)", display: "flex", alignItems: "center", justifyContent: "center" }}>
            {isChar ? <User size={15} style={{ color: "#fff" }} /> : <Globe size={15} style={{ color: "#fff" }} />}
          </div>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: "var(--fs-13)", fontWeight: 600, color: "var(--seed-fg)" }}>{label}设定预览</div>
            <div style={{ fontSize: "var(--fs-10)", color: "var(--seed-muted)" }}>AI 提炼结果，可编辑后保存</div>
          </div>
          <button
            onClick={() => void handleSave()}
            disabled={saving}
            style={{
              display: "flex", alignItems: "center", gap: 6, padding: "8px 18px", borderRadius: 999,
              border: "none", cursor: saving ? "not-allowed" : "pointer",
              background: "var(--seed-accent)", color: "#fff", fontSize: "var(--fs-12)", fontWeight: 600, fontFamily: "inherit",
              opacity: saving ? 0.6 : 1,
            }}
          >
            <Save size={14} /> {saving ? "保存中..." : "保存"}
          </button>
        </div>

        {/* 预览内容 */}
        <div style={{ flex: 1, overflowY: "auto", padding: "16px 18px 24px", display: "flex", flexDirection: "column", gap: 14 }}>
          {isChar ? (
            <>
              <div style={{ display: "flex", gap: 8 }}>
                <input value={cd.name} onChange={(e) => setCD({ name: e.target.value })} placeholder="角色名称 *" style={fieldStyle({ flex: 1, fontWeight: 600 })} />
                <AutoInput value={cd.emoji} onChange={(e) => setCD({ emoji: e.target.value })} placeholder="emoji" min={70} max={140} style={fieldStyle({ textAlign: "center" })} />
              </div>
              <AutoInput value={tagText(cd.tags)} onChange={(e) => setCD({ tags: parseTags(e.target.value) })} placeholder="标签（逗号分隔）" min={200} max={520} style={fieldStyle()} />
              <AutoInput value={cd.triggerWords.join(", ")} onChange={(e) => setCD({ triggerWords: parseKeys(e.target.value) })} placeholder="出场触发词（逗号分隔，默认=角色名）" min={200} max={520} style={fieldStyle()} />
              <AutoTextarea value={cd.appearance} onChange={(e) => setCD({ appearance: e.target.value })} placeholder="外貌特征" style={fieldStyle({ minHeight: 44 })} maxHeight={200} />
              <AutoTextarea value={cd.personality} onChange={(e) => setCD({ personality: e.target.value })} placeholder="性格特点与反差" style={fieldStyle({ minHeight: 44 })} maxHeight={200} />
              <AutoTextarea value={cd.triggers || ""} onChange={(e) => setCD({ triggers: e.target.value })} placeholder="行为开关 / 情绪触发与微动作（如：生气前兆、口是心非表现）" style={fieldStyle({ minHeight: 44 })} maxHeight={200} />
              <AutoTextarea value={cd.speechStyle} onChange={(e) => setCD({ speechStyle: e.target.value })} placeholder="说话方式（句式节奏与表达倾向）" style={fieldStyle({ minHeight: 44 })} maxHeight={200} />
              <AutoTextarea value={cd.background} onChange={(e) => setCD({ background: e.target.value })} placeholder="背景来历" style={fieldStyle({ minHeight: 44 })} maxHeight={200} />
              <AutoTextarea value={cd.flaws || ""} onChange={(e) => setCD({ flaws: e.target.value })} placeholder="缺点与弱点" style={fieldStyle({ minHeight: 44 })} maxHeight={180} />
              <AutoTextarea value={cd.abilities || ""} onChange={(e) => setCD({ abilities: e.target.value })} placeholder="特殊能力、专长或标志习惯" style={fieldStyle({ minHeight: 44 })} maxHeight={180} />
              <AutoTextarea value={cd.relationships} onChange={(e) => setCD({ relationships: e.target.value })} placeholder="与主角/其他人的关系" style={fieldStyle({ minHeight: 44 })} maxHeight={200} />
              <AutoTextarea value={cd.goals} onChange={(e) => setCD({ goals: e.target.value })} placeholder="独立目标与执念" style={fieldStyle({ minHeight: 44 })} maxHeight={200} />
              <AutoTextarea value={cd.redLine || ""} onChange={(e) => setCD({ redLine: e.target.value })} placeholder="绝不退让的底线" style={fieldStyle({ minHeight: 44 })} maxHeight={160} />
              <AutoTextarea value={cd.refusal || ""} onChange={(e) => setCD({ refusal: e.target.value })} placeholder="意见不同时的拒绝/周旋方式" style={fieldStyle({ minHeight: 44 })} maxHeight={160} />
              <AutoTextarea value={cd.quotes || ""} onChange={(e) => setCD({ quotes: e.target.value })} placeholder="代表性台词 / 原话示范（每行一句，如：[被试探时]「你确定现在问这个？」）" style={fieldStyle({ minHeight: 54 })} maxHeight={200} />
              <AutoTextarea value={cd.corrections || ""} onChange={(e) => setCD({ corrections: e.target.value })} placeholder="纠偏规则 / 禁演红线（最高优先，自动整理不会被覆盖）" style={fieldStyle({ minHeight: 44 })} maxHeight={160} />
            </>
          ) : (
            <>
              <div style={{ display: "flex", gap: 8 }}>
                <input value={wd.name} onChange={(e) => setWD({ name: e.target.value })} placeholder="规则书名称 *" style={fieldStyle({ flex: 1, fontWeight: 600 })} />
                <AutoInput value={wd.theme} onChange={(e) => setWD({ theme: e.target.value })} placeholder="题材基调" min={90} max={200} style={fieldStyle()} />
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <span style={{ fontSize: "var(--fs-11)", fontWeight: 600, color: "var(--seed-fg)", flexShrink: 0 }}>世界底座</span>
                <select
                  value={wd.worldBaseId || "custom"}
                  onChange={(e) => setWD({ worldBaseId: e.target.value })}
                  style={{ ...fieldStyle({ width: 180 }), cursor: "pointer" }}
                >
                  {WORLD_FOUNDATIONS.filter((f) => f.id !== "custom").map((f) => (
                    <option key={f.id} value={f.id}>{f.label}</option>
                  ))}
                  <option value="custom">自定义</option>
                </select>
                <span style={{ fontSize: "var(--fs-10)", color: "var(--seed-muted)" }}>AI 已按题材匹配，可手动调整</span>
              </div>
              <AutoInput value={tagText(wd.tags)} onChange={(e) => setWD({ tags: parseTags(e.target.value) })} placeholder="标签（逗号分隔）" min={200} max={520} style={fieldStyle()} />
              <AutoTextarea value={wd.description} onChange={(e) => setWD({ description: e.target.value })} placeholder="一句话简介" style={fieldStyle({ minHeight: 44 })} maxHeight={200} />

              <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 6 }}>
                <span style={{ fontSize: "var(--fs-12)", fontWeight: 600, color: "var(--seed-fg)" }}>开局场景（{(wd.openings || []).length}）</span>
                <span style={{ fontSize: "var(--fs-10)", color: "var(--seed-muted)" }}>AI 生成，保存后开局流程可直接选用</span>
                <div style={{ flex: 1 }} />
                <button
                  onClick={addOpening}
                  style={{ display: "flex", alignItems: "center", gap: 5, padding: "6px 12px", borderRadius: 999, border: "1px solid color-mix(in srgb, var(--seed-accent) 40%, transparent)", background: "var(--seed-accent-bg)", color: "var(--seed-accent)", fontSize: "var(--fs-10)", fontFamily: "inherit", cursor: "pointer" }}
                >
                  <Plus size={11} /> 添加开局
                </button>
              </div>

              {(wd.openings || []).map((o, i) => (
                <div key={i} style={{ padding: 12, borderRadius: 12, display: "flex", flexDirection: "column", gap: 8, background: "var(--seed-surface)", border: "1px solid var(--seed-border)" }}>
                  <div style={{ display: "flex", gap: 8 }}>
                    <input value={o.name} onChange={(ev) => setOpening(i, { name: ev.target.value })} placeholder="开局名称 *" style={fieldStyle({ flex: 1, minWidth: 140, fontWeight: 600 })} />
                    <button onClick={() => removeOpening(i)} title="删除开局"
                      style={{ width: 30, height: 30, borderRadius: 8, border: "none", background: "transparent", color: "var(--danger)", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", flexShrink: 0 }}>
                      <Trash2 size={13} />
                    </button>
                  </div>
                  <AutoInput value={(o.tags || []).join(", ")} onChange={(ev) => setOpening(i, { tags: parseTags(ev.target.value) })} placeholder="开局标签（逗号分隔）" min={200} max={520} style={fieldStyle({ fontSize: "var(--fs-11)" })} />
                  <AutoTextarea value={o.focus} onChange={(ev) => setOpening(i, { focus: ev.target.value })} placeholder="开局核心事件（一句话，30-60 字）" style={fieldStyle({ minHeight: 48, fontSize: "var(--fs-11)" })} maxHeight={140} />
                </div>
              ))}
              {(wd.openings || []).length === 0 && (
                <div style={{ padding: "16px 12px", textAlign: "center", color: "var(--seed-muted)", fontSize: "var(--fs-11)", background: "var(--seed-surface)", borderRadius: 12, border: "1px dashed var(--seed-border)" }}>
                  没有开局场景。可返回对话补充开局想法后重新生成，或手动添加。
                </div>
              )}

              <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 6 }}>
                <span style={{ fontSize: "var(--fs-12)", fontWeight: 600, color: "var(--seed-fg)" }}>规则书条目（{wd.entries.length}）</span>
                <div style={{ flex: 1 }} />
                <button
                  onClick={() => setWD({ entries: [...wd.entries, { category: "其他", title: "", key: [], content: "", position: "system", status: "new" }] })}
                  style={{ display: "flex", alignItems: "center", gap: 5, padding: "6px 12px", borderRadius: 999, border: "1px solid color-mix(in srgb, var(--seed-accent) 40%, transparent)", background: "var(--seed-accent-bg)", color: "var(--seed-accent)", fontSize: "var(--fs-10)", fontFamily: "inherit", cursor: "pointer" }}
                >
                  <Plus size={11} /> 添加条目
                </button>
              </div>

              {wd.entries.map((e, i) => (
                <div key={i} style={{
                  padding: 12, borderRadius: 12, display: "flex", flexDirection: "column", gap: 8,
                  background: "var(--seed-surface)",
                  border: "1px solid " + (e.status === "new" ? "var(--success)" : e.status === "changed" ? "var(--warning)" : "var(--seed-border)"),
                }}>
                  {(e.status === "new" || e.status === "changed") && (
                    <div style={{ display: "flex", gap: 6 }}>
                      <span style={{ fontSize: "var(--fs-9)", padding: "1px 7px", borderRadius: 999, background: e.status === "new" ? "var(--success-bg)" : "var(--warning-bg)", color: e.status === "new" ? "var(--success)" : "var(--warning)" }}>
                        {e.status === "new" ? "新增" : "修改"}
                      </span>
                    </div>
                  )}
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    <input value={e.title} onChange={(ev) => setEntry(i, { title: ev.target.value })} placeholder="条目标题 *" style={fieldStyle({ flex: 1, minWidth: 140 })} />
                    <AutoInput value={e.category} onChange={(ev) => setEntry(i, { category: ev.target.value })} placeholder="分类" min={70} max={150} style={fieldStyle()} />
                    <select value={e.position} onChange={(ev) => setEntry(i, { position: ev.target.value as EntryPosition })}
                      style={{ ...fieldStyle({ width: 110 }), cursor: "pointer" }}>
                      <option value="system">System</option>
                      <option value="situation">Situation</option>
                      <option value="last">Last</option>
                    </select>
                    <button onClick={() => setWD({ entries: wd.entries.filter((_, j) => j !== i) })} title="删除条目"
                      style={{ width: 30, height: 30, borderRadius: 8, border: "none", background: "transparent", color: "var(--danger)", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", flexShrink: 0 }}>
                      <Trash2 size={13} />
                    </button>
                  </div>
                  <AutoInput value={keysText(e.key)} onChange={(ev) => setEntry(i, { key: parseKeys(ev.target.value) })} placeholder="触发关键词（逗号分隔，默认=标题）" min={200} max={520} style={fieldStyle({ fontSize: "var(--fs-11)" })} />
                  <AutoTextarea value={e.content} onChange={(ev) => setEntry(i, { content: ev.target.value })} placeholder="条目内容（对话中出现关键词时注入）" style={fieldStyle({ minHeight: 60, fontSize: "var(--fs-11)" })} maxHeight={240} />
                </div>
              ))}
              {wd.entries.length === 0 && (
                <div style={{ padding: "20px 12px", textAlign: "center", color: "var(--seed-muted)", fontSize: "var(--fs-11)", background: "var(--seed-surface)", borderRadius: 12, border: "1px dashed var(--seed-border)" }}>
                  没有提取到条目。可以返回对话补充规则描述后重新生成，或手动添加条目。
                </div>
              )}
            </>
          )}

          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 4 }}>
            <button onClick={() => setPreview(null)} style={{ padding: "8px 16px", borderRadius: 999, border: "1px solid var(--seed-border)", background: "transparent", color: "var(--seed-muted)", fontSize: "var(--fs-11)", fontFamily: "inherit", cursor: "pointer" }}>
              返回继续对话
            </button>
            <button onClick={() => void handleSave()} disabled={saving}
              style={{ display: "flex", alignItems: "center", gap: 5, padding: "8px 20px", borderRadius: 999, border: "none", cursor: saving ? "not-allowed" : "pointer", background: "var(--seed-accent)", color: "#fff", fontSize: "var(--fs-11)", fontWeight: 600, fontFamily: "inherit", opacity: saving ? 0.6 : 1 }}>
              <Check size={13} /> {saving ? "保存中..." : `保存${label}`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
