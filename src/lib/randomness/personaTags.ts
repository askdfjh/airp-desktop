// 基因标签覆盖层：不改 100 条正文，只在这里打 era / tone / genderHint。
// 默认 universal + all（无时代专属词的条目），有争议的集中列在下面，便于单独抽查。

import { PERSONA_POOL } from "./personaPool.ts";
import type { Era, Tone } from "./stageProfile.ts";

export interface PersonaTag {
  era: Era[];
  tone: Tone;
  genderHint?: "female" | "male";
}

const DEFAULT_TAG: PersonaTag = { era: ["universal"], tone: "all" };

/** 仅古代 / 幻想语感：直接写出"官印、科举、江湖"这类词的条目 */
const ANCIENT_ONLY = [
  "p01-01", // 病弱谋士
  "p01-03", // 端方雅正
  "p02-03", // 看透因果
  "p02-07", // 古朴学者、言必契约
  "p03-07", // 傲慢王者、万物归己
  "p04-12", // 鲜衣怒马
  "p04-14", // 闯荡江湖的侠客
  "p06-11", // 退隐高手
  "p06-12", // 酸腐书生
  "p06-13", // 行侠仗义大小姐
  "p07-05", // 扛起一族重担的女王
];

/** 古代 + 现代都成立（官/商两界通用） */
const ANCIENT_OR_MODERN = ["p02-10", "p03-03", "p03-16"];

/** 只在现代 / 科幻语感成立（含"现代思维""学霸""垃圾话"这类现代词） */
const MODERN_OR_SCIFI = ["p06-01", "p06-09", "p05-02"];
const MODERN_ONLY = ["p06-15", "p05-08", "p08-02"];
const SCIFI_ONLY: string[] = [];

/** 高危：只允许 high_stakes 舞台 */
const HIGH_STAKES_ONLY = [
  "p02-09", // 呆滞打手、直接物理解决
  "p03-01", // 狠辣枭雄、最冷血的决定
  "p03-04", // 职业杀手
  "p03-05", // 温和疯子、对特定群体极度厌恶
  "p03-06", // 逆心则杀
  "p03-08", // 制造恐慌的狂徒
  "p03-09", // 神经质破坏狂
  "p03-13", // 地下霸主
  "p03-14", // 毁灭一切的偏执狂
  "p03-15", // 复仇天才
  "p04-02", // 混世魔王
  "p04-05", // 极致武痴
  "p07-04", // 暗黑势力绅士
  "p07-06", // 致命杀意
];

const FEMALE_HINT = ["p05-04", "p06-03", "p06-05", "p06-13", "p06-15", "p07-05", "p08-04", "p08-05"];
const MALE_HINT = ["p04-11", "p04-14", "p06-14"];

function buildTags(): Record<string, PersonaTag> {
  const tags: Record<string, PersonaTag> = {};
  const set = (ids: string[], tag: Partial<PersonaTag>) => {
    for (const id of ids) tags[id] = { ...(tags[id] ?? DEFAULT_TAG), ...tag };
  };
  for (const gene of PERSONA_POOL) tags[gene.id] = { ...DEFAULT_TAG };

  set(ANCIENT_ONLY, { era: ["ancient", "fantasy"] });
  set(ANCIENT_OR_MODERN, { era: ["ancient", "modern"] });
  set(MODERN_OR_SCIFI, { era: ["modern", "scifi"] });
  set(MODERN_ONLY, { era: ["modern"] });
  set(SCIFI_ONLY, { era: ["scifi"] });
  set(HIGH_STAKES_ONLY, { tone: "high_stakes" });
  set(FEMALE_HINT, { genderHint: "female" });
  set(MALE_HINT, { genderHint: "male" });

  // 双通用兜底：既无时代词又无烈度差异的条目会被判定为"万能基因"，
  // 这里显式把它们降到"仅日常基调"，逼着高危舞台用更具体的条目。
  const vague = ["p08-02", "p08-06"];
  set(vague, { tone: "slice_of_life" });

  return tags;
}

export const PERSONA_TAGS: Readonly<Record<string, PersonaTag>> = buildTags();

export function getPersonaTag(id: string): PersonaTag {
  return PERSONA_TAGS[id] ?? DEFAULT_TAG;
}
