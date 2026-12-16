// 亲和矩阵：岗位决定"能抽哪几类性格"，并硬排除明确冲突的条目。
// 允许类别用 1~8 表示基因池的类别序号；allowIds 用于"只放行某一类里的少数几条"。

import type { SlotId } from "./castPacks.ts";

export interface RoleRule {
  /** 允许的基因类别序号 */
  allowCategories: number[];
  /** 额外放行的具体条目（用于类别被限到少数几条的情况） */
  allowIds?: string[];
  /** 硬排除：与岗位直接冲突，优先生效 */
  excludeIds: string[];
  /** 同一批角色里，同一类别最多出现几次 */
  maxPerCategory: number;
}

export const ROLE_RULES: Readonly<Record<SlotId, RoleRule>> = {
  // ===== 1. 情感 / 恋爱向 =====
  love_lead: {
    allowCategories: [1, 2, 4, 6, 7, 8],
    excludeIds: ["p02-09", "p08-04", "p08-05"],
    maxPerCategory: 2,
  },
  confidant: {
    allowCategories: [4, 6, 8],
    allowIds: ["p01-04", "p01-13", "p02-05"],
    excludeIds: ["p08-05"],
    maxPerCategory: 2,
  },
  love_rival: {
    allowCategories: [1, 3, 5, 7, 8],
    excludeIds: ["p03-04", "p03-08", "p03-09", "p03-14"],
    maxPerCategory: 2,
  },
  family_bar: {
    allowCategories: [1, 2, 5, 7, 8],
    excludeIds: ["p02-09"],
    maxPerCategory: 2,
  },
  matchmaker: {
    allowCategories: [4, 6, 8],
    allowIds: ["p02-05", "p05-02"],
    excludeIds: ["p08-05"],
    maxPerCategory: 2,
  },
  elder_guide: {
    allowCategories: [1, 2, 5, 6, 8],
    excludeIds: ["p02-09", "p05-09", "p08-05"],
    maxPerCategory: 2,
  },
  old_tie: {
    allowCategories: [1, 4, 5, 6, 7, 8],
    excludeIds: ["p05-09"],
    maxPerCategory: 2,
  },

  // ===== 2. 日常 / 成长 / 职场 / 校园 / 娱乐 / 乡土 / 年代 / 经营向 =====
  overseer: {
    allowCategories: [1, 2, 5, 7, 8],
    excludeIds: ["p02-09", "p08-05"],
    maxPerCategory: 2,
  },
  companion: {
    allowCategories: [4, 6, 8],
    allowIds: ["p01-04", "p01-11", "p05-02"],
    excludeIds: ["p08-05"],
    maxPerCategory: 2,
  },
  competitor: {
    allowCategories: [1, 3, 4, 5, 7, 8],
    excludeIds: ["p03-04", "p03-08", "p03-09", "p03-14"],
    maxPerCategory: 2,
  },
  patron: {
    allowCategories: [2, 3, 5, 6, 8],
    excludeIds: ["p02-09", "p03-08", "p03-09", "p03-14"],
    maxPerCategory: 2,
  },
  connector: {
    allowCategories: [4, 5, 6, 8],
    excludeIds: ["p05-09", "p05-11"],
    maxPerCategory: 2,
  },
  mentor: {
    allowCategories: [1, 2, 5, 7],
    allowIds: ["p06-11", "p08-01", "p08-03"],
    excludeIds: ["p02-09"],
    maxPerCategory: 2,
  },
  wild_peer: {
    allowCategories: [2, 4, 6, 8],
    allowIds: ["p05-02", "p07-03"],
    excludeIds: ["p02-09"],
    maxPerCategory: 2,
  },

  // ===== 3. 权谋 / 宫宅 / 修仙 / 玄幻 / 西幻 / 蒸汽 / 科幻 / 赛博 / 历史 / 武侠向 =====
  order: {
    allowCategories: [1, 2, 3, 5, 7, 8],
    excludeIds: ["p02-09", "p03-08", "p03-09", "p03-13", "p03-14"],
    maxPerCategory: 2,
  },
  crisis: {
    allowCategories: [3, 4, 7, 8],
    excludeIds: [],
    maxPerCategory: 2,
  },
  ally_peer: {
    allowCategories: [1, 4, 6, 8],
    allowIds: ["p05-02", "p05-05", "p07-02"],
    excludeIds: [],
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
  anchor: {
    allowCategories: [1, 2, 7],
    allowIds: ["p08-01"],
    excludeIds: [],
    maxPerCategory: 2,
  },
  pawn: {
    allowCategories: [1, 4, 5, 6, 8],
    excludeIds: ["p05-11"],
    maxPerCategory: 2,
  },

  // ===== 4. 悬疑 / 末世 / 副本 / 规则怪谈 / 克苏鲁 / 民俗向 =====
  site_order: {
    allowCategories: [1, 2, 5, 7, 8],
    excludeIds: ["p02-09"],
    maxPerCategory: 2,
  },
  partner: {
    allowCategories: [1, 4, 6, 8],
    allowIds: ["p05-02", "p05-07"],
    excludeIds: [],
    maxPerCategory: 2,
  },
  threat: {
    allowCategories: [3, 5, 7, 8],
    allowIds: ["p02-09", "p04-02"],
    excludeIds: [],
    maxPerCategory: 2,
  },
  witness: {
    allowCategories: [1, 5, 6, 8],
    excludeIds: [],
    maxPerCategory: 2,
  },
  supplier: {
    allowCategories: [2, 3, 5, 6, 8],
    excludeIds: ["p03-08", "p03-14"],
    maxPerCategory: 2,
  },
  veteran: {
    allowCategories: [1, 2, 5, 7],
    allowIds: ["p08-01", "p08-03"],
    excludeIds: [],
    maxPerCategory: 2,
  },
  bystander: {
    allowCategories: [4, 6, 8],
    allowIds: ["p01-10", "p01-13"],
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
  if (!rule) return false;
  if (rule.excludeIds.includes(personaId)) return false;
  if (rule.allowIds?.includes(personaId)) return true;
  return rule.allowCategories.includes(categoryOf(personaId));
}
