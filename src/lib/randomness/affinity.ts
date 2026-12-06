// 亲和矩阵：功能位决定"能抽哪几类性格"，并硬排除明确冲突的条目。
// 允许类别用 1~8 表示基因池的类别序号；allowIds 用于"只放行某一类里的少数几条"。

import type { SlotId } from "./draw.ts";

export interface RoleRule {
  /** 允许的基因类别序号 */
  allowCategories: number[];
  /** 额外放行的具体条目（用于类别被限到少数几条的情况） */
  allowIds?: string[];
  /** 硬排除：与功能位直接冲突，优先生效 */
  excludeIds: string[];
  /** 同一批角色里，同一类别最多出现几次 */
  maxPerCategory: number;
}

export const ROLE_RULES: Readonly<Record<SlotId, RoleRule>> = {
  order: {
    allowCategories: [1, 2, 3, 5, 7, 8],
    excludeIds: ["p02-09", "p03-08", "p03-09", "p03-13", "p03-14"],
    maxPerCategory: 2,
  },
  resource: {
    allowCategories: [3, 5, 6, 8],
    excludeIds: ["p03-08", "p03-14"],
    maxPerCategory: 2,
  },
  intel: {
    allowCategories: [1, 2, 3, 5, 8],
    excludeIds: ["p05-11"],
    maxPerCategory: 2,
  },
  crisis: {
    allowCategories: [3, 4, 7, 8],
    excludeIds: [],
    maxPerCategory: 2,
  },
  anchor: {
    allowCategories: [1, 2, 7],
    allowIds: ["p08-01"],
    excludeIds: [],
    maxPerCategory: 2,
  },
  daily: {
    allowCategories: [6, 8],
    allowIds: ["p04-03", "p04-07", "p04-14"],
    excludeIds: [],
    maxPerCategory: 2,
  },
};

/** 类别序号从 id 前缀解析：p03-04 → 3 */
export function categoryOf(personaId: string): number {
  const match = /^p(\d{2})-/.exec(personaId);
  return match ? Number(match[1]) : 0;
}

export function affinityAllows(slot: SlotId, personaId: string): boolean {
  const rule = ROLE_RULES[slot];
  if (rule.excludeIds.includes(personaId)) return false;
  if (rule.allowIds?.includes(personaId)) return true;
  return rule.allowCategories.includes(categoryOf(personaId));
}
