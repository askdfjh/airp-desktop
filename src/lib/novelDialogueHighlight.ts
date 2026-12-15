export interface DialogueSegment {
  text: string;
  isDialogue: boolean;
}

const DIALOGUE_RE = /「[^「」\n]+」|『[^『』\n]+』|“[^“”\n]+”/g;

/**
 * 将单段正文文本拆分为旁白与人物对话片段（匹配同一行内完整成对的「...」/『...』/“...”）。
 * 流式输出未闭合引号或跨行内容保持为普通正文，避免半句变色闪烁或吞掉整段。
 */
export function splitNovelDialogue(text: string): DialogueSegment[] {
  if (!text) return [];
  DIALOGUE_RE.lastIndex = 0;
  const out: DialogueSegment[] = [];
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  while ((match = DIALOGUE_RE.exec(text)) !== null) {
    if (match.index > lastIdx) {
      out.push({ text: text.slice(lastIdx, match.index), isDialogue: false });
    }
    out.push({ text: match[0], isDialogue: true });
    lastIdx = match.index + match[0].length;
  }
  if (lastIdx < text.length) {
    out.push({ text: text.slice(lastIdx), isDialogue: false });
  }
  return out;
}
