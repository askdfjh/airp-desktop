import type { Session, WorldBook } from "@/types";

/** 底座 / 文风 的「空白」保留值：不新建记录，只作为会话字段的取值 */
export const BLANK_ID = "blank";

/**
 * 一个会话的发送 / 显示设置（U1 起所有行为判断都走这里，不再看 kind）。
 * 底座：规则书 id；null = 空白
 * 文风：预设 id；null = 自动匹配，"blank" = 空白
 * 排版：格式分析 / 推荐 / 叙事约束 / 小说字体
 */
export interface SessionProfile {
  /** 底座：规则书 id；null = 空白 */
  baseId: string | null;
  /** 底座是不是旧数据（会话没存底座，跟随全局启用的规则书） */
  baseFollowsGlobal: boolean;
  /** 文风：预设 id；"blank" = 空白；null = 自动匹配 */
  styleId: string | null;
  styleBlank: boolean;
  /** 排版（格式分析 / 推荐 / 叙事约束 / 小说字体） */
  format: boolean;
  /** 联网默认值（会话没设置时用） */
  webSearchDefault: boolean;
}

type ProfileSource = Pick<Session, "kind" | "stylePresetId" | "formatEnabled"> & { worldBookId?: string | null };

/**
 * 会话设置换算：
 * - 底座：会话存了就用自己的（"blank" = 空白）；没存的旧数据，冒险跟随全局启用的规则书、空白按空白
 * - 文风：kind=blank 或 stylePresetId="blank" 都算空白；没绑定时自动匹配
 * - 排版：看 formatEnabled（0.3.5 起对故事也是真开关；迁移 v11 把旧故事写成开）。
 *   只有字段缺失（测试里的手写会话）才按老规矩：冒险默认开、聊天默认关。
 * 会话为空（找不到）按冒险处理，和以前 `kind ?? "adventure"` 等价。
 */
export function sessionProfile(s: ProfileSource | null | undefined, globalActiveBookId: string | null): SessionProfile {
  const kind = s?.kind ?? "adventure";
  const styleId = s?.stylePresetId ?? null;
  // 文风空白只由文风字段决定（聊天也能挂文风）；字段缺失的旧聊天（没跑 v12 迁移的数据）仍按空白兜底
  const styleBlank = styleId === BLANK_ID || (kind === "blank" && styleId === null);
  const ownBase = s?.worldBookId ?? null;
  const legacyNoBase = ownBase === null;
  const formatFlag = s?.formatEnabled;
  // 底座：旧数据（没存）里冒险跟随全局、空白按空白；存了就用自己的值（"blank" = 空白）
  const baseId = legacyNoBase
    ? (kind === "adventure" ? globalActiveBookId : null)
    : ownBase === BLANK_ID ? null : ownBase;
  return {
    baseId,
    baseFollowsGlobal: legacyNoBase && kind === "adventure",
    styleId,
    styleBlank,
    format: formatFlag === undefined || formatFlag === null ? kind === "adventure" : !!formatFlag,
    // 联网与工具统一默认关闭，仅在用户手动开启时启用
    webSearchDefault: false,
  };
}

/**
 * 会话实际使用的规则书：底座空白返回 null；旧数据（跟随全局）用当前全局规则书；
 * 自己绑定的在 books 里按 id 找。找不到当空白处理（被打过补丁的规则书被删了）。
 */
export function bookForSession(
  profile: SessionProfile,
  books: readonly WorldBook[],
  activeBook: WorldBook | null | undefined,
): WorldBook | null {
  if (profile.baseId === null) return null;
  if (profile.baseFollowsGlobal) return activeBook ?? null;
  return books.find((b) => b.id === profile.baseId) ?? null;
}
