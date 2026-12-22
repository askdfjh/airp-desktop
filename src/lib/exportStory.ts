import { loadMessages } from "@/lib/db";
import { parseSceneAnalysis } from "@/lib/sceneAnalyzer";
import type { Session } from "@/types";

/**
 * 导出故事（规范 UI4-9）：把同一组的所有卷按顺序拼成一个 TXT。
 * 只导出正文与用户行动，不含思考过程、工具结果与场景分析。
 */

export interface ExportVolume {
  session: Session;
  volumeNo: number;
}

/** 逐卷拼文本：卷标题 → 章节标题 → 正文 / 【你】…… */
async function volumeText(v: ExportVolume): Promise<string> {
  const msgs = await loadMessages(v.session.id);
  const lines: string[] = [];
  lines.push(`第 ${v.volumeNo} 卷 · ${v.session.title}`);
  lines.push("");

  let chapterName: string | null = null;
  let chapterNo = 0;

  for (const m of msgs) {
    if (m.opening) continue;
    if (m.role === "assistant" && m.sceneAnalysis) {
      const title = parseSceneAnalysis(m.sceneAnalysis)?.chapterTitle?.trim();
      if (title && title !== chapterName) {
        chapterName = title;
        chapterNo += 1;
        lines.push("", `第 ${chapterNo} 章 · ${chapterName}`, "");
      }
    }
    if (m.role === "user") {
      if (!m.content.trim()) continue;
      lines.push(`【你】${m.content.trim()}`, "");
    } else if (m.role === "assistant") {
      if (!m.content.trim()) continue;
      lines.push(m.content.trim(), "");
    }
  }
  while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return lines.join("\n");
}

/** 生成整本书的文本（按卷号升序） */
export async function buildStoryText(bookTitle: string, volumes: ExportVolume[]): Promise<string> {
  const sorted = [...volumes].sort((a, b) => a.volumeNo - b.volumeNo);
  const parts: string[] = [bookTitle, ""];
  for (const v of sorted) {
    parts.push(await volumeText(v), "");
  }
  return parts.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd() + "\n";
}

/** 弹出保存对话框并写出文件；返回保存路径，用户取消返回 null */
export async function exportStoryToFile(bookTitle: string, volumes: ExportVolume[]): Promise<string | null> {
  const text = await buildStoryText(bookTitle, volumes);
  const { save } = await import("@tauri-apps/plugin-dialog");
  const safeName = (bookTitle || "故事").replace(/[\\/:*?"<>|]/g, "_");
  const path = await save({
    defaultPath: `${safeName}.txt`,
    filters: [{ name: "文本文件", extensions: ["txt"] }],
  });
  if (!path) return null;
  const { writeExportTextFile } = await import("@/lib/saveTextFile");
  await writeExportTextFile(path, text);
  return path;
}
