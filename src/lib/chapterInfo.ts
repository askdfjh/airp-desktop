import type { Message } from "@/types";
import { parseSceneAnalysis } from "@/lib/sceneAnalyzer";

/** 章节信息：章节名 + 章节号（由消息历史推导，规范 UI3-4 供书架与对话页共用） */
export interface ChapterInfo {
  chapterName: string | null;
  chapterNo: number;
}

/**
 * 章节名/章节号由历史推导：按时间遍历 assistant 消息，章节标题变化即推进一章。
 * 重新生成时只是替换该位置的消息，章节号会随历史自动修正，无需额外锁定。
 */
export function deriveChapterInfo(messages: Message[], hasFormat: boolean): ChapterInfo {
  if (!hasFormat) return { chapterName: null, chapterNo: 1 };
  let name: string | null = null;
  let no = 0;
  for (const m of messages) {
    if (m.role !== "assistant" || !m.sceneAnalysis) continue;
    const title = parseSceneAnalysis(m.sceneAnalysis)?.chapterTitle?.trim();
    if (!title) continue;
    if (title !== name) {
      name = title;
      no += 1;
    }
  }
  return { chapterName: name, chapterNo: Math.max(1, no) };
}
