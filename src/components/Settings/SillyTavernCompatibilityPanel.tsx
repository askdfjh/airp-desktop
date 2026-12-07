import { useState } from "react";
import { ArrowLeft, BookOpen, Check, Download, FileJson, Loader2, SlidersHorizontal, Upload } from "lucide-react";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { open as openFile, readTextFile } from "@tauri-apps/plugin-fs";
import type { GenerationPreset, WorldBook } from "@/types";
import { useGenerationStore } from "@/stores/generationStore";
import { useWorldStore } from "@/stores/worldStore";
import { useUIStore } from "@/stores/uiStore";
import {
  convertSillyTavernPreset,
  exportSillyTavernPreset,
  type PresetImportReport,
} from "@/lib/sillyTavernPresetAdapter";
import {
  convertSillyTavernWorldInfo,
  exportSillyTavernWorldInfo,
  type WorldInfoImportReport,
} from "@/lib/sillyTavernWorldInfoAdapter";

type Preview =
  | { kind: "preset"; name: string; preset: GenerationPreset; report: PresetImportReport }
  | { kind: "world"; name: string; book: WorldBook; report: WorldInfoImportReport; activate: boolean };

const isAndroid = typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent);

function fileName(name: string): string {
  return (name.replace(/[\\/:*?"<>|]/g, "_").trim() || "narra").slice(0, 80);
}

async function readJson(path: string): Promise<unknown> {
  const raw = await readTextFile(path);
  if (new TextEncoder().encode(raw).byteLength > 5_000_000) throw new Error("文件超过 5 MB，请选择精简后的 JSON");
  return JSON.parse(raw);
}

async function writeJson(path: string, data: unknown): Promise<void> {
  const text = JSON.stringify(data, null, 2);
  const handle = await openFile(
    path,
    isAndroid ? { write: true, create: true, truncate: false } : { write: true, create: true, truncate: true },
  );
  try {
    await handle.write(new TextEncoder().encode(text));
  } finally {
    await handle.close();
  }
}

export function SillyTavernCompatibilityPanel({ onBack }: { onBack: () => void }) {
  const notify = useUIStore((state) => state.notify);
  const presets = useGenerationStore((state) => state.presets);
  const upsertPreset = useGenerationStore((state) => state.upsertPreset);
  const books = useWorldStore((state) => state.books);
  const importBook = useWorldStore((state) => state.importBook);
  const setActiveBook = useWorldStore((state) => state.setActiveBook);
  const [busy, setBusy] = useState<"preset-import" | "preset-export" | "world-import" | "world-export" | "save" | null>(null);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [presetId, setPresetId] = useState(presets[0]?.id ?? "");
  const [bookId, setBookId] = useState(books[0]?.id ?? "");
  const selectedPreset = presets.find((preset) => preset.id === presetId) ?? presets[0];
  const selectedBook = books.find((book) => book.id === bookId) ?? books[0];

  const pickPreset = async () => {
    setBusy("preset-import");
    setError("");
    try {
      const path = await openDialog({ title: "导入 SillyTavern 预设", multiple: false, filters: [{ name: "JSON", extensions: ["json"] }] });
      if (!path || Array.isArray(path)) return;
      const result = await convertSillyTavernPreset(await readJson(path));
      if (!result.ok) throw new Error(result.errors.join("；"));
      setPreview({ kind: "preset", name: result.preset.name, preset: result.preset, report: result.report });
    } catch (e) {
      setError(e instanceof Error ? e.message : "预设读取或转换失败");
    } finally {
      setBusy(null);
    }
  };

  const exportPreset = async () => {
    if (!selectedPreset) return;
    setBusy("preset-export");
    setError("");
    try {
      const path = await saveDialog({
        title: "导出精简 SillyTavern 预设",
        defaultPath: `${fileName(selectedPreset.name)}.json`,
        filters: [{ name: "JSON", extensions: ["json"] }],
      });
      if (!path) return;
      await writeJson(path, exportSillyTavernPreset(selectedPreset));
      notify("已导出精简预设，不含扩展与远程脚本");
    } catch (e) {
      setError(e instanceof Error ? e.message : "预设导出失败");
    } finally {
      setBusy(null);
    }
  };

  const pickWorld = async () => {
    setBusy("world-import");
    setError("");
    try {
      const path = await openDialog({ title: "导入 SillyTavern World Info", multiple: false, filters: [{ name: "JSON", extensions: ["json"] }] });
      if (!path || Array.isArray(path)) return;
      const result = await convertSillyTavernWorldInfo(await readJson(path));
      if (!result.ok) throw new Error(result.errors.join("；"));
      setPreview({ kind: "world", name: result.book.name, book: result.book, report: result.report, activate: false });
    } catch (e) {
      setError(e instanceof Error ? e.message : "世界书读取或转换失败");
    } finally {
      setBusy(null);
    }
  };

  const exportWorld = async () => {
    if (!selectedBook) return;
    setBusy("world-export");
    setError("");
    try {
      const path = await saveDialog({
        title: "导出 SillyTavern World Info",
        defaultPath: `${fileName(selectedBook.name)}.json`,
        filters: [{ name: "JSON", extensions: ["json"] }],
      });
      if (!path) return;
      await writeJson(path, exportSillyTavernWorldInfo(selectedBook));
      notify("已导出规则书，可导入 SillyTavern 世界书");
    } catch (e) {
      setError(e instanceof Error ? e.message : "规则书导出失败");
    } finally {
      setBusy(null);
    }
  };

  const savePreview = async () => {
    if (!preview || !preview.name.trim()) return;
    setBusy("save");
    setError("");
    try {
      if (preview.kind === "preset") {
        const preset = { ...preview.preset, name: preview.name.trim() };
        upsertPreset(preset);
        setPresetId(preset.id);
        notify("预设已导入，可手动绑定故事");
      } else {
        const book = { ...preview.book, name: preview.name.trim() };
        await importBook(book);
        if (preview.activate) await setActiveBook(book.id);
        setBookId(book.id);
        notify(preview.activate ? "规则书已导入并启用" : "规则书已导入，可手动启用");
      }
      setPreview(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "保存失败");
    } finally {
      setBusy(null);
    }
  };

  const card: React.CSSProperties = { padding: 14, borderRadius: 14, background: "var(--nr-surface, var(--seed-surface))", border: "1px solid var(--nr-line-soft, var(--seed-border))" };
  const button: React.CSSProperties = { minHeight: 40, padding: "8px 14px", borderRadius: 10, border: "1px solid var(--seed-border)", background: "var(--seed-input-bg)", color: "var(--seed-fg)", cursor: "pointer", fontFamily: "inherit", fontSize: 12 };
  const select: React.CSSProperties = { ...button, flex: 1, minWidth: 180 };

  return (
    <div className="nx-settings">
      <div className="nx-topbar">
        <button className="nx-iconbtn" onClick={onBack} aria-label="返回"><ArrowLeft size={20} /></button>
        <div className="nx-topbar-title">酒馆兼容</div>
      </div>
      <div className="nx-set-scroll">
        <div className="nx-set-wrap" style={{ maxWidth: 760, display: "flex", flexDirection: "column", gap: 16 }}>
          <div style={{ ...card, background: "var(--seed-accent-bg)", borderColor: "var(--seed-accent-border)", fontSize: 12, lineHeight: 1.7, color: "var(--seed-fg)" }}>
            这里只迁移提示词、采样参数、世界书条目和注入位置。SPreset、Tavern-Helper、MVU、远程脚本、日志上传、工具绑定和正则插件不会导入，也不会执行。
          </div>

          <section style={card}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 8 }}>
              <SlidersHorizontal size={18} style={{ color: "var(--seed-accent)" }} />
              <div><div style={{ fontSize: 15, fontWeight: 600 }}>提示词预设</div><div style={{ fontSize: 11, color: "var(--seed-muted)" }}>SillyTavern OpenAI 预设 ↔ 灵叙文风预设</div></div>
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "12px 0" }}>
              <select value={selectedPreset?.id ?? ""} onChange={(event) => setPresetId(event.target.value)} style={select} aria-label="选择要导出的预设">
                {presets.map((preset) => <option key={preset.id} value={preset.id}>{preset.name}</option>)}
              </select>
              <button style={button} onClick={() => void pickPreset()} disabled={busy !== null}><Upload size={14} /> 导入 JSON</button>
              <button style={button} onClick={() => void exportPreset()} disabled={!selectedPreset || busy !== null}><Download size={14} /> 导出精简 JSON</button>
            </div>
            <div style={{ fontSize: 11, color: "var(--seed-muted)", lineHeight: 1.7 }}>
              导入保留提示词顺序、角色、相对/深度注入、深度和顺序；导出会补齐必要的世界书与聊天历史 marker，不写 extensions。
            </div>
          </section>

          <section style={card}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 8 }}>
              <BookOpen size={18} style={{ color: "var(--seed-accent)" }} />
              <div><div style={{ fontSize: 15, fontWeight: 600 }}>世界书 → 规则书</div><div style={{ fontSize: 11, color: "var(--seed-muted)" }}>World Info 条目、关键词、常驻、禁用与注入配置双向迁移</div></div>
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "12px 0" }}>
              <select value={selectedBook?.id ?? ""} onChange={(event) => setBookId(event.target.value)} style={select} aria-label="选择要导出的规则书">
                {books.map((book) => <option key={book.id} value={book.id}>{book.name}</option>)}
              </select>
              <button style={button} onClick={() => void pickWorld()} disabled={busy !== null}><Upload size={14} /> 导入 JSON</button>
              <button style={button} onClick={() => void exportWorld()} disabled={!selectedBook || busy !== null}><Download size={14} /> 导出 World Info</button>
            </div>
            <div style={{ fontSize: 11, color: "var(--seed-muted)", lineHeight: 1.7 }}>
              支持 before/after、作者注、示例对话和深度注入。outlet 会降级为普通系统设定；向量化、概率、递归等扩展行为仅提示、不执行。
            </div>
          </section>

          {error && <div style={{ ...card, color: "var(--danger, #ef4444)", fontSize: 12 }}>{error}</div>}

          {preview && (
            <section style={card}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12 }}>
                <FileJson size={18} /><strong>{preview.kind === "preset" ? "预设转换预览" : "规则书转换预览"}</strong>
                {busy === "save" && <Loader2 size={16} className="seed-spin" />}
              </div>
              <label style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 12 }}>
                名称
                <input value={preview.name} onChange={(event) => setPreview({ ...preview, name: event.target.value })} style={{ ...button, cursor: "text" }} />
              </label>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "12px 0", fontSize: 11 }}>
                <span className="seed-tag-pill"><Check size={12} /> {preview.kind === "preset" ? `${preview.report.kept + preview.report.transformed} 条提示词` : `${preview.report.imported} 条条目`}</span>
                <span className="seed-tag-pill">丢弃 {preview.kind === "preset" ? preview.report.dropped : preview.report.dropped}</span>
                {preview.kind === "world" && <span className="seed-tag-pill">禁用 {preview.report.disabled}</span>}
              </div>
              {preview.kind === "world" && (
                <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, marginBottom: 12 }}>
                  <input type="checkbox" checked={preview.activate} onChange={(event) => setPreview({ ...preview, activate: event.target.checked })} />
                  导入后立即启用此规则书
                </label>
              )}
              {(preview.report.warnings.length > 0 || preview.report.ignored.length > 0) && (
                <details style={{ fontSize: 11, color: "var(--seed-muted)", lineHeight: 1.7, marginBottom: 12 }}>
                  <summary style={{ cursor: "pointer" }}>转换提示与忽略项</summary>
                  {preview.report.warnings.map((warning) => <div key={warning}>· {warning}</div>)}
                  {preview.report.ignored.length > 0 && <div>忽略：{preview.report.ignored.join("、")}</div>}
                </details>
              )}
              <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
                <button style={button} onClick={() => setPreview(null)} disabled={busy === "save"}>取消</button>
                <button style={{ ...button, background: "var(--seed-accent)", color: "#fff", borderColor: "var(--seed-accent)" }} onClick={() => void savePreview()} disabled={!preview.name.trim() || busy !== null}>
                  {busy === "save" ? <Loader2 size={14} className="seed-spin" /> : <Check size={14} />} 保存导入
                </button>
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
