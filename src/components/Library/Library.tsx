import { useEffect, useRef, useState } from "react";
import { ChevronRight, Edit3, MessageSquare, Sparkles, Trash2, Wand2, X } from "lucide-react";
import { useUIStore } from "@/stores/uiStore";
import { useCharacterStore } from "@/stores/characterStore";
import { useWorldStore } from "@/stores/worldStore";
import { useCreateStore } from "@/stores/createStore";
import { useSessionStore } from "@/stores/sessionStore";
import { registerBackHandler } from "@/lib/androidBack";
import { Sheet, TabIndicator } from "@/components/motion";
import { EditDialog } from "@/components/Layout/EditDialog";
import {
  applyCorrectionsToPrompt,
  extractCorrectionsFromPrompt,
  formatMesExampleForInjection,
  isCustomUserCard,
  isExtractedStoryCard,
  stripCorrectionsFromPrompt,
} from "@/lib/characterExtract";
import type { Character, CharacterCard, WorldBook } from "@/types";

/**
 * 素材库（“素材”页）：统一展示我的角色、AI 创建/移入的自定义角色卡、故事自动提取角色与世界书。
 * 支持查看详情、AI 创建角色、以及给提取卡/自定义角色卡添加纠偏规则与原话示范。
 */
export function Library() {
  const tab = useUIStore((s) => s.libraryTab);
  const setTab = useUIStore((s) => s.setLibraryTab);
  const setCreateMode = useUIStore((s) => s.setCreateMode);
  const setSimpleRoute = useUIStore((s) => s.setSimpleRoute);
  const notify = useUIStore((s) => s.notify);

  const characters = useCharacterStore((s) => s.characters);
  const cards = useCharacterStore((s) => s.cards);
  const loadFromDb = useCharacterStore((s) => s.loadFromDb);
  const loadCharactersFromDb = useCharacterStore((s) => s.loadCharactersFromDb);
  const updateCard = useCharacterStore((s) => s.updateCard);
  const removeCard = useCharacterStore((s) => s.removeCard);
  const books = useWorldStore((s) => s.books);

  const [detailChar, setDetailChar] = useState<Character | null>(null);
  const [detailCardId, setDetailCardId] = useState<string | null>(null);
  const [detailBook, setDetailBook] = useState<WorldBook | null>(null);
  const [editCard, setEditCard] = useState<CharacterCard | null>(null);
  const [editCorrections, setEditCorrections] = useState("");
  const [editQuotes, setEditQuotes] = useState("");
  const [editBody, setEditBody] = useState("");
  const [editTriggers, setEditTriggers] = useState("");
  const tabsRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    void loadFromDb();
    void loadCharactersFromDb();
  }, [loadFromDb, loadCharactersFromDb]);

  const customCards = cards.filter((c) => isCustomUserCard(c));
  const extractedCards = cards.filter((c) => isExtractedStoryCard(c));
  const detailCard = detailCardId ? cards.find((c) => c.id === detailCardId) ?? null : null;
  const totalCharacters = characters.length + customCards.length + extractedCards.length;

  // Android 返回手势：先关编辑/详情，再交给外壳回书架
  useEffect(() => registerBackHandler(() => {
    if (editCard) {
      setEditCard(null);
      return true;
    }
    if (detailChar || detailCardId || detailBook) {
      setDetailChar(null);
      setDetailCardId(null);
      setDetailBook(null);
      return true;
    }
    return false;
  }), [editCard, detailChar, detailCardId, detailBook]);

  const closeDetail = () => {
    setDetailChar(null);
    setDetailCardId(null);
    setDetailBook(null);
  };

  const openCreateCharacter = () => {
    useCreateStore.getState().open("character");
    setCreateMode("character");
  };

  const startEditCard = (card: CharacterCard) => {
    setEditBody(stripCorrectionsFromPrompt(card.systemPrompt));
    setEditCorrections(extractCorrectionsFromPrompt(card.systemPrompt).join("\n"));
    setEditQuotes(card.mesExample || "");
    setEditTriggers((card.triggerWords ?? []).join(", "));
    setEditCard(card);
  };

  const saveEditCard = async () => {
    if (!editCard) return;
    const nextPrompt = applyCorrectionsToPrompt(editBody.trim(), editCorrections);
    const triggers = editTriggers.split(/[,，]/).map((t) => t.trim()).filter(Boolean);
    await updateCard(editCard.id, {
      systemPrompt: nextPrompt,
      mesExample: editQuotes.trim(),
      triggerWords: triggers.length > 0 ? triggers : [editCard.name],
    });
    setEditCard(null);
    notify("已保存角色设定与纠偏规则");
  };

  const startRoleplayFromCard = (card: CharacterCard) => {
    const quoteHint = formatMesExampleForInjection(card.mesExample, 240);
    const body = quoteHint
      ? `${card.systemPrompt}\n${quoteHint}（原话仅作语气与分寸参考，切勿照抄复读）`
      : card.systemPrompt;
    void useSessionStore.getState().createRoleplaySession({
      name: card.name,
      systemPrompt: `你现在扮演「${card.name}」。\n${body}\n请完全以该角色身份与用户对话，保持角色一致，不要跳出角色。`,
      intro: card.description,
    });
    closeDetail();
    setSimpleRoute("chat");
  };

  const promoteCard = async (card: CharacterCard) => {
    await updateCard(card.id, { isExtracted: false });
    notify(`已将「${card.name}」移入我的角色，开局时可直接选用`);
  };

  const deleteCardItem = async (card: CharacterCard) => {
    await removeCard(card.id);
    closeDetail();
    notify(`已删除「${card.name}」（保留在回收站 30 天）`);
  };

  const cardCorrections = detailCard ? extractCorrectionsFromPrompt(detailCard.systemPrompt) : [];
  const cardBody = detailCard ? stripCorrectionsFromPrompt(detailCard.systemPrompt) : "";

  return (
    <div className="nx-page nx-lib">
      <header className="nr-phead">
        <div className="nr-phead-inner" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
          <h1>素材</h1>
          {tab === "character" && (
            <button
              type="button"
              className="nx-btn nx-btn--primary"
              onClick={openCreateCharacter}
              style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "7px 14px", fontSize: 12.5 }}
            >
              <Wand2 size={14} /> AI 创建角色
            </button>
          )}
        </div>
      </header>
      <div className="nx-page-scroll">
        <div className="nx-tabs" ref={tabsRef} data-tabind>
          <TabIndicator listRef={tabsRef} activeKey={tab} variant="underline" />
          <button className={`nx-tab ${tab === "character" ? "on" : ""}`} data-tab-key="character" onClick={() => setTab("character")}>
            角色 · {totalCharacters}
          </button>
          <button className={`nx-tab ${tab === "world" ? "on" : ""}`} data-tab-key="world" onClick={() => setTab("world")}>
            世界 · {books.length}
          </button>
        </div>

        {tab === "character" ? (
          totalCharacters === 0 ? (
            <p className="nr-lib-empty">还没有角色。点右上角「AI 创建角色」，或长故事整理后自动提取的角色会出现在这里。</p>
          ) : (
            <>
              {extractedCards.length > 0 && (
                <>
                  <div style={{ fontSize: 11.5, fontWeight: 600, color: "var(--seed-muted)", padding: "8px 4px 4px", display: "flex", alignItems: "center", gap: 6 }}>
                    <Sparkles size={12} /> 故事提取角色 · {extractedCards.length}
                  </div>
                  {extractedCards.map((c) => {
                    const hasCorr = extractCorrectionsFromPrompt(c.systemPrompt).length > 0;
                    const preview = (c.description || stripCorrectionsFromPrompt(c.systemPrompt)).replace(/\n+/g, " ").slice(0, 42);
                    return (
                      <button key={c.id} className="nr-asset" onClick={() => setDetailCardId(c.id)}>
                        <span className="nr-asset-mark c-serif">{c.name.slice(0, 1)}</span>
                        <span className="nr-asset-main">
                          <b style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                            {c.name}
                            {hasCorr && (
                              <span style={{ fontSize: 10, fontWeight: 500, padding: "1px 6px", borderRadius: 999, background: "var(--seed-accent-bg)", color: "var(--seed-accent)" }}>
                                已纠偏
                              </span>
                            )}
                          </b>
                          <span>{preview || "故事自动提取角色"}</span>
                        </span>
                        <ChevronRight size={16} className="nr-asset-chev" />
                      </button>
                    );
                  })}
                </>
              )}

              {customCards.length > 0 && (
                <>
                  <div style={{ fontSize: 11.5, fontWeight: 600, color: "var(--seed-muted)", padding: "12px 4px 4px" }}>
                    自定义角色卡 · {customCards.length}
                  </div>
                  {customCards.map((c) => {
                    const preview = (c.description || c.personality || stripCorrectionsFromPrompt(c.systemPrompt)).replace(/\n+/g, " ").slice(0, 42);
                    return (
                      <button key={c.id} className="nr-asset" onClick={() => setDetailCardId(c.id)}>
                        <span className="nr-asset-mark c-serif">{c.name.slice(0, 1)}</span>
                        <span className="nr-asset-main">
                          <b>{c.name}</b>
                          <span>{preview || "自定义角色卡"}</span>
                        </span>
                        <ChevronRight size={16} className="nr-asset-chev" />
                      </button>
                    );
                  })}
                </>
              )}

              {characters.length > 0 && (
                <>
                  <div style={{ fontSize: 11.5, fontWeight: 600, color: "var(--seed-muted)", padding: "12px 4px 4px" }}>
                    角色设定 · {characters.length}
                  </div>
                  {characters.map((c) => (
                    <button key={c.id} className="nr-asset" onClick={() => setDetailChar(c)}>
                      <span className="nr-asset-mark c-serif">{c.name.slice(0, 1)}</span>
                      <span className="nr-asset-main">
                        <b>{c.name}</b>
                        <span>{[c.personality, c.appearance, c.background].filter(Boolean).join(" · ").replace(/\n+/g, " ").slice(0, 42) || "还没有设定"}</span>
                      </span>
                      <ChevronRight size={16} className="nr-asset-chev" />
                    </button>
                  ))}
                </>
              )}
            </>
          )
        ) : books.length === 0 ? (
          <p className="nr-lib-empty">还没有世界书。故事的世界设定会自动整理在这里。</p>
        ) : (
          books.map((b) => (
            <button key={b.id} className="nr-asset" onClick={() => setDetailBook(b)}>
              <span className="nr-asset-mark c-serif">{b.name.slice(0, 1)}</span>
              <span className="nr-asset-main">
                <b>{b.name}</b>
                <span>
                  {b.theme ? `${b.theme} · ` : ""}
                  {b.entries.filter((e) => !e.disable).length} 条世界设定
                  {b.isActive ? " · 使用中" : ""}
                </span>
              </span>
              <ChevronRight size={16} className="nr-asset-chev" />
            </button>
          ))
        )}
      </div>

      <Sheet
        open={!!(detailChar || detailCard || detailBook)}
        onClose={closeDetail}
        className="nx-sheet"
        labelledBy="nr-lib-detail-title"
      >
        <div className="nx-sheet-head">
          <h3 id="nr-lib-detail-title">{detailChar?.name || detailCard?.name || detailBook?.name}</h3>
          <button className="nx-iconbtn" onClick={closeDetail} aria-label="关闭"><X size={18} /></button>
        </div>
        <p>
          {detailBook
            ? `${detailBook.theme || "世界书"} · ${detailBook.entries.filter((e) => !e.disable).length} 条设定`
            : detailCard
              ? detailCard.isExtracted
                ? "故事自动提取角色（出场时自动注入，纠偏规则跨卷保留）"
                : "自定义角色卡（开局选主角或单独扮演可用）"
              : "角色设定"}
        </p>
        <div className="nr-detail-body" style={{ whiteSpace: "pre-line" }}>
          {detailChar
            ? [detailChar.personality, detailChar.appearance, detailChar.background].filter(Boolean).join("\n\n") || "还没有更详细的设定。"
            : detailCard
              ? cardBody || detailCard.description || "还没有更详细的设定。"
              : detailBook?.description || "这本世界书还没有简介。"}
        </div>

        {detailCard && cardCorrections.length > 0 && (
          <div style={{ marginTop: 12, padding: "10px 12px", borderRadius: 10, background: "var(--seed-accent-bg)", border: "1px solid color-mix(in srgb, var(--seed-accent) 28%, transparent)" }}>
            <div style={{ fontSize: 11, fontWeight: 600, color: "var(--seed-accent)", marginBottom: 4 }}>纠偏规则（最高优先 · 自动整理不覆盖）</div>
            <div style={{ fontSize: 12.5, color: "var(--seed-fg)", lineHeight: 1.6, whiteSpace: "pre-line" }}>
              {cardCorrections.join("\n")}
            </div>
          </div>
        )}

        {detailCard && detailCard.mesExample && detailCard.mesExample.trim() && (
          <div style={{ marginTop: 12, padding: "10px 12px", borderRadius: 10, background: "var(--seed-surface)", border: "1px solid var(--seed-border)" }}>
            <div style={{ fontSize: 11, fontWeight: 600, color: "var(--seed-muted)", marginBottom: 4 }}>代表原话 / 说话参考</div>
            <div style={{ fontSize: 12, color: "var(--seed-fg)", lineHeight: 1.6, whiteSpace: "pre-line" }}>
              {detailCard.mesExample}
            </div>
          </div>
        )}

        {detailCard && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 16 }}>
            <button type="button" className="nx-btn nx-btn--primary" onClick={() => startEditCard(detailCard)} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              <Edit3 size={14} /> 编辑 / 纠偏
            </button>
            <button type="button" className="nx-btn nx-btn--ghost" onClick={() => startRoleplayFromCard(detailCard)} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              <MessageSquare size={14} /> 用这个角色聊
            </button>
            {detailCard.isExtracted && (
              <button type="button" className="nx-btn nx-btn--ghost" onClick={() => void promoteCard(detailCard)}>
                移入角色库
              </button>
            )}
            <button type="button" className="nx-btn nx-btn--ghost" onClick={() => void deleteCardItem(detailCard)} style={{ color: "var(--danger)", display: "inline-flex", alignItems: "center", gap: 6 }}>
              <Trash2 size={14} /> 删除
            </button>
          </div>
        )}

        {detailBook && detailBook.entries.length > 0 && (
          <ul className="nr-detail-list">
            {detailBook.entries.filter((e) => !e.disable).slice(0, 12).map((e) => (
              <li key={e.id}>
                <b>{e.title || e.key?.[0] || "设定"}</b>
                <span>{(e.content || "").replace(/\n+/g, " ").slice(0, 80)}</span>
              </li>
            ))}
          </ul>
        )}
      </Sheet>

      <EditDialog
        open={!!editCard}
        title={"编辑 / 纠偏 - " + (editCard?.name ?? "")}
        fields={[
          { key: "corrections", label: "纠偏规则（最高优先，后续自动整理不会覆盖；每行或分号一条）", type: "textarea", value: editCorrections, onChange: setEditCorrections, placeholder: "例：不要写得油腻；对主角嘴硬但会暗中留退路", rows: 3 },
          { key: "quotes", label: "代表原话 / 说话示范（每行一条，用于锚定语气）", type: "textarea", value: editQuotes, onChange: setEditQuotes, placeholder: "[拒绝时]「这事免谈，你自己看着办。」", rows: 3 },
          { key: "body", label: "角色设定正文", type: "textarea", value: editBody, onChange: setEditBody, placeholder: "角色外貌、性格、行为开关、底线等", rows: 5 },
          { key: "triggers", label: "出场触发词（逗号分隔）", type: "text", value: editTriggers, onChange: setEditTriggers, placeholder: "角色名, 别名" },
        ]}
        onSave={() => void saveEditCard()}
        onCancel={() => setEditCard(null)}
      />
    </div>
  );
}
