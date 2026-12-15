import type { Session } from "@/types";

export interface HeroIntroInfo {
  sessionId: string;
  name: string;
  genderLabel: string;
  worldLabel: string;
  genreLabel: string;
  perspectiveLabel: string;
  premise: string;
}

function cleanSnippet(raw: string, maxLen = 88): string {
  const s = raw
    .replace(/\s+/g, " ")
    .replace(/^[-·•]\s*/, "")
    .trim();
  if (!s) return "";
  return s.length > maxLen ? `${s.slice(0, maxLen).trimEnd()}…` : s;
}

/**
 * 从会话的 systemPrompt 中提取当前主角的基础概念，供故事档案「人物」页长期只读展示。
 * 不改动数据库结构，兼容历史已创建故事。
 */
export function extractProtagonistFromSession(
  session: Pick<Session, "id" | "systemPrompt" | "genre" | "title"> | null | undefined,
  fallbackName?: string,
): Omit<HeroIntroInfo, "sessionId"> | null {
  if (!session) return null;
  const sp = session.systemPrompt || "";
  if (!sp && !fallbackName?.trim()) return null;

  const nameMatch =
    /主角(?:名字叫|名为|名)「([^」]{1,24})」/.exec(sp) ||
    /玩家当前扮演的主角(?:名字叫|名为|名)「([^」]{1,24})」/.exec(sp);
  const name = (nameMatch?.[1] || fallbackName || "").trim();
  if (!name) return null;

  const genderLabel = /主角性别固定为女性/.test(sp)
    ? "女主"
    : /主角性别固定为男性/.test(sp)
      ? "男主"
      : "主角";

  const perspectiveLabel = /第二人称「你」/.test(sp) ? "亲历视角" : "小说视角";

  const worldMatch =
    /发生在「([^」]{1,20})」中/.exec(sp) ||
    /进入「([^」]{1,20})」世界/.exec(sp);
  const worldLabel = worldMatch?.[1] ?? "";

  const bgMatch = /背景：([^\n]+)/.exec(sp);
  const personalityMatch = /性格：([^\n]+)/.exec(sp);
  const focusMatch = /本次开局：([^\n]+)/.exec(sp);
  const sceneMatch = /^- 主角此刻：([^\n]+)/m.exec(sp);

  const rawPremise =
    bgMatch?.[1] ||
    personalityMatch?.[1] ||
    focusMatch?.[1] ||
    sceneMatch?.[1] ||
    "";

  const premise =
    cleanSnippet(rawPremise) ||
    `你将以「${name}」的身份在${session.genre || "这个故事"}中亲历每一幕选择与变局。`;

  return {
    name,
    genderLabel,
    worldLabel,
    genreLabel: session.genre || "故事",
    perspectiveLabel,
    premise,
  };
}
