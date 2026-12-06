import { useEffect, useState } from "react";
import { ChevronRight, X } from "lucide-react";
import { useUIStore } from "@/stores/uiStore";
import { useCharacterStore } from "@/stores/characterStore";
import { useWorldStore } from "@/stores/worldStore";
import { registerBackHandler } from "@/lib/androidBack";
import type { Character } from "@/types";
import type { WorldBook } from "@/types";

/**
 * 素材库（照原型“素材”页）：角色 / 世界两个只读清单。
 * 创建角色与世界改由独立应用承担，这里只负责查看与挑选。
 */
export function Library() {
  const tab = useUIStore((s) => s.libraryTab);
  const setTab = useUIStore((s) => s.setLibraryTab);
  const characters = useCharacterStore((s) => s.characters);
  const books = useWorldStore((s) => s.books);
  const [detailChar, setDetailChar] = useState<Character | null>(null);
  const [detailBook, setDetailBook] = useState<WorldBook | null>(null);

  // Android 返回手势：先关详情，再交给外壳回书架
  useEffect(() => registerBackHandler(() => {
    if (detailChar || detailBook) {
      setDetailChar(null);
      setDetailBook(null);
      return true;
    }
    return false;
  }), [detailChar, detailBook]);

  const closeDetail = () => {
    setDetailChar(null);
    setDetailBook(null);
  };

  return (
    <div className="nx-page nx-lib">
      <div className="nx-page-scroll">
        <header className="nr-lib-head"><h1>素材</h1></header>
        <div className="nx-tabs">
          <button className={`nx-tab ${tab === "character" ? "on" : ""}`} onClick={() => setTab("character")}>
            角色 · {characters.length}
          </button>
          <button className={`nx-tab ${tab === "world" ? "on" : ""}`} onClick={() => setTab("world")}>
            世界 · {books.length}
          </button>
        </div>

        {tab === "character" ? (
          characters.length === 0 ? (
            <p className="nr-lib-empty">还没有角色。故事里出现的角色会自动记录在这里。</p>
          ) : (
            characters.map((c) => (
              <button key={c.id} className="nr-asset" onClick={() => setDetailChar(c)}>
                <span className="nr-asset-mark c-serif">{c.name.slice(0, 1)}</span>
                <span className="nr-asset-main">
                  <b>{c.name}</b>
                  <span>{[c.personality, c.appearance, c.background].filter(Boolean).join(" · ").replace(/\n+/g, " ").slice(0, 42) || "还没有设定"}</span>
                </span>
                <ChevronRight size={16} className="nr-asset-chev" />
              </button>
            ))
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
        <div className="nr-lib-foot">素材由故事自动积累，暂时不支持在这里新建。</div>
      </div>

      {(detailChar || detailBook) && (
        <div className="nx-sheetmask anim-overlay-in" onClick={closeDetail}>
          <div className="nx-sheet nx-sheet-in" role="dialog" aria-label="素材详情" onClick={(e) => e.stopPropagation()}>
            <div className="nx-sheet-head">
              <h3>{detailChar?.name || detailBook?.name}</h3>
              <button className="nx-iconbtn" onClick={closeDetail} aria-label="关闭"><X size={18} /></button>
            </div>
            <p>{detailBook ? `${detailBook.theme || "世界书"} · ${detailBook.entries.filter((e) => !e.disable).length} 条设定` : "角色设定"}</p>
            <div className="nr-detail-body">
              {detailChar
                ? [detailChar.personality, detailChar.appearance, detailChar.background].filter(Boolean).join("\n\n") || "还没有更详细的设定。"
                : detailBook?.description || "这本世界书还没有简介。"}
            </div>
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
          </div>
        </div>
      )}
    </div>
  );
}
