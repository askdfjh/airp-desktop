import type { Message } from "@/types";
import { parseSceneAnalysis } from "@/lib/sceneAnalyzer";

export interface ReplyAnchor {
  id: string;
  turnNo: number;
  chapter?: string;
  userHint: string;
  replyPreview: string;
}

const USER_HINT_MAX = 34;
const REPLY_PREVIEW_MAX = 84;
const RAW_SCAN_LIMIT = 360;

/**
 * 弱引用缓存单条消息的短预览与章节名：
 * - 流式期间历史消息对象引用不变，直接 O(1) 命中，不再对全量历史反复 JSON.parse / 正则清洗；
 * - 消息被编辑时产生新对象自动失效；切换会话后旧消息随 GC 释放，绝不造成缓存膨胀。
 */
const previewCache = new WeakMap<Message, string>();
const chapterCache = new WeakMap<Message, string | null>();

/** 从单条消息取短预览（只截取前 RAW_SCAN_LIMIT 字符再清洗，长正文也保持 O(1)） */
export function extractShortPreview(raw: string, maxLen: number): string {
  if (!raw) return "";
  let text = raw.slice(0, RAW_SCAN_LIMIT);
  // 旧格式带【正文】时，从正文开始截取
  const bodyIdx = raw.indexOf("【正文】");
  if (bodyIdx >= 0 && bodyIdx < 800) {
    text = raw.slice(bodyIdx + 4, bodyIdx + 4 + RAW_SCAN_LIMIT);
  }
  const cleaned = text
    .replace(/```[\s\S]*?(?:```|$)/g, " [代码] ")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/[*_`~>]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length <= maxLen) return cleaned;
  return cleaned.slice(0, maxLen).trimEnd() + "…";
}

/** 带 WeakMap 缓存的章节名读取（流式期间不对历史消息重复 JSON.parse） */
export function cachedChapterTitle(m: Message): string | null {
  if (!m.sceneAnalysis) return null;
  if (chapterCache.has(m)) return chapterCache.get(m) ?? null;
  const title = parseSceneAnalysis(m.sceneAnalysis)?.chapterTitle?.trim() || null;
  chapterCache.set(m, title);
  return title;
}

function cachedSnippet(m: Message, maxLen: number): string {
  const cached = previewCache.get(m);
  if (cached !== undefined) {
    return cached.length <= maxLen ? cached : cached.slice(0, maxLen).trimEnd() + "…";
  }
  const snippet = extractShortPreview(m.content || "", REPLY_PREVIEW_MAX);
  previewCache.set(m, snippet);
  return snippet.length <= maxLen ? snippet : snippet.slice(0, maxLen).trimEnd() + "…";
}

/**
 * 为边缘快滑条构建极轻量的回复索引（仅记录 id、轮次、章节名与截断后的短摘录，
 * 不持有正文原文/图片/思考过程/DOM 节点，500 轮仅占 ~70KB，绝不影响 LLM 上下文）。
 */
export function buildReplyAnchors(
  messages: readonly Message[],
  opts?: { hasFormat?: boolean },
): ReplyAnchor[] {
  const hasFormat = !!opts?.hasFormat;
  const out: ReplyAnchor[] = [];
  let lastUserHint = "";
  let currentChapter = "";
  let turnNo = 0;

  for (const m of messages) {
    if (m.opening || m.error) continue;
    if (m.role === "user") {
      lastUserHint = cachedSnippet(m, USER_HINT_MAX);
      continue;
    }
    if (m.role !== "assistant" || !m.content?.trim()) continue;
    turnNo += 1;
    if (hasFormat) {
      const ch = cachedChapterTitle(m);
      if (ch) currentChapter = ch;
    }
    out.push({
      id: m.id,
      turnNo,
      chapter: currentChapter || undefined,
      userHint: lastUserHint,
      replyPreview: cachedSnippet(m, REPLY_PREVIEW_MAX),
    });
    lastUserHint = "";
  }
  return out;
}

/** 把 0..1 的滑轨纵向比例映射为回复索引 */
export function scrubIndexForRatio(ratio: number, count: number): number {
  if (count <= 0) return -1;
  if (count === 1) return 0;
  const clamped = Math.max(0, Math.min(1, Number.isFinite(ratio) ? ratio : 0));
  return Math.min(count - 1, Math.round(clamped * (count - 1)));
}
