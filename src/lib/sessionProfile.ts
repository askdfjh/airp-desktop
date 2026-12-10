import type { Session } from "@/types";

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

// U1 阶段 Session 上还没有 worldBookId（U2 加字段），先按可选读，避免提前改类型
type ProfileSource = Pick<Session, "kind" | "stylePresetId" | "formatEnabled"> & { worldBookId?: string | null };

/**
 * 会话设置换算。U1 阶段还没有 worldBookId，按旧数据换算：
 * - 冒险：底座跟随全局启用的规则书，文风可自动匹配，排版开
 * - 空白：底座空白、文风空白；排版看 formatEnabled
 * 会话为空（找不到）按冒险处理，和以前 `kind ?? "adventure"` 等价。
 */
export function sessionProfile(s: ProfileSource | null | undefined, globalActiveBookId: string | null): SessionProfile {
  const kind = s?.kind ?? "adventure";
  if (kind === "adventure") {
    return {
      baseId: s?.worldBookId ?? globalActiveBookId,
      baseFollowsGlobal: !s?.worldBookId,
      styleId: s?.stylePresetId ?? null,
      styleBlank: false,
      format: true,
      webSearchDefault: false,
    };
  }
  return {
    baseId: null,
    baseFollowsGlobal: false,
    styleId: s?.stylePresetId ?? null,
    styleBlank: true,
    format: !!s?.formatEnabled,
    webSearchDefault: true,
  };
}
