// 基因标签覆盖层：为 112 条纯性格基因打 era / tone / genderHint。
// 默认 universal + all（跨时代、跨烈度均成立），有时代气质或高危烈度边界的集中列在下面。

import { PERSONA_POOL } from "./personaPool.ts";
import type { Era, Tone } from "./stageProfile.ts";

export interface PersonaTag {
  era: Era[];
  tone: Tone;
  genderHint?: "female" | "male";
}

const DEFAULT_TAG: PersonaTag = { era: ["universal"], tone: "all" };

/** 仅古代 / 幻想语感：直接写出"官印、科举、江湖、女王"这类词的条目 */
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

/** 古代 / 幻想 / 科幻（跨时空、神明感、漫长见证者）：不进写实现代日常 */
const NON_MODERN_SPECULATIVE = [
  "p01-15", // 漫长见证者、宏大谜语与长远棋局
  "p02-12", // 追求绝对秩序与永恒、对凡人毫无共情
  "p07-02", // 跨越时空的孤独与绝对战力
];

/** 古代 + 现代都成立（官/商两界通用） */
const ANCIENT_OR_MODERN = ["p02-10", "p03-03", "p03-16"];

/** 只在现代 / 科幻语感成立（含"现代思维""学霸""垃圾话"这类现代词） */
const MODERN_OR_SCIFI = ["p06-01", "p06-09", "p05-02"];
const MODERN_ONLY = ["p06-15", "p05-08", "p08-02"];
const SCIFI_ONLY: string[] = [];

/**
 * 高危 / 权谋 / 生死博弈 / 超凡战力：只允许 high_stakes 舞台（power / thriller），
 * 明确挡在恋爱模拟、校园、日常、职场等 slice_of_life 之外，防止恋爱配角抽成权谋特务或职业杀手。
 */
const HIGH_STAKES_ONLY = [
  // 生死战斗 / 孤勇任务 / 残酷博弈
  "p01-02", // 独自断后与失忆式疏离
  "p01-05", // 背负骂名、最残酷的理性抉择
  "p01-10", // 面对生死绝境极其决绝
  "p01-15", // 漫长见证者、长远棋局
  "p02-02", // 绝对力量、踩碎世俗规则
  "p02-09", // 呆滞打手、直接物理解决
  "p02-11", // 绝境冷静机械、扛下脏活
  "p02-12", // 绝对秩序与永恒、绝对实力压制
  "p04-02", // 混世魔王
  "p04-05", // 极致武痴
  "p04-06", // 斩断罪恶绝不手软
  "p04-09", // 绝境乐观战士、劝降
  "p04-13", // 背负使命硬闯到底的孤勇行者
  "p06-02", // 欢脱谈论生死等严肃话题
  "p06-05", // 宿命感、为大义牺牲自己
  "p06-07", // 关键时刻战力爆表
  "p06-08", // 闯入残酷世界、经历背叛不配合做恶
  "p07-01", // 对全世界冷酷无情的强者
  "p07-02", // 跨越时空的孤独与绝对战力
  "p07-04", // 暗黑势力绅士
  "p07-06", // 致命杀意
  "p07-07", // 沉默寡言、直接动手
  // 权谋算计 / 操控设局 / 偏执多疑（恋爱变卧底的主要来源）
  "p03-01", // 狠辣枭雄、最冷血的决定
  "p03-02", // 顶级权谋家、把所有人当棋子
  "p03-04", // 职业杀手
  "p03-05", // 温和疯子、对特定群体极度厌恶
  "p03-06", // 逆心则杀
  "p03-08", // 制造恐慌的狂徒
  "p03-09", // 神经质破坏狂
  "p03-10", // 危险操控者、语气温柔却步步设局
  "p03-11", // 豪赌致命风险的微笑赌徒
  "p03-13", // 地下霸主
  "p03-14", // 毁灭一切的偏执狂
  "p03-15", // 复仇天才
  "p05-01", // 步步惊心、滴水不漏的算计布局者
  "p05-03", // 生死存亡的威慑博弈、孤胆执剑人
  "p05-04", // 对人性彻底失望、冷血终极决定
  "p05-05", // 战术大脑、把退路算死
  "p05-09", // 偏执多疑、十套备用方案、对盟友留反制
];

/** 仅日常 / 情感基调：补齐恋爱与写实生活里的人味与情感浓度，不稀释高危舞台 */
const SLICE_OF_LIFE_ONLY = [
  "p01-17",
  "p01-18",
  "p02-14",
  "p02-15",
  "p06-17",
  "p06-18",
  "p07-08",
  "p07-09",
  "p07-10",
  "p07-11",
  "p08-02",
  "p08-06",
  "p08-08",
  "p08-09",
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
  set(NON_MODERN_SPECULATIVE, { era: ["ancient", "fantasy", "scifi"] });
  set(ANCIENT_OR_MODERN, { era: ["ancient", "modern"] });
  set(MODERN_OR_SCIFI, { era: ["modern", "scifi"] });
  set(MODERN_ONLY, { era: ["modern"] });
  set(SCIFI_ONLY, { era: ["scifi"] });
  set(HIGH_STAKES_ONLY, { tone: "high_stakes" });
  set(SLICE_OF_LIFE_ONLY, { tone: "slice_of_life" });
  set(FEMALE_HINT, { genderHint: "female" });
  set(MALE_HINT, { genderHint: "male" });

  return tags;
}

export const PERSONA_TAGS: Readonly<Record<string, PersonaTag>> = buildTags();

export function getPersonaTag(id: string): PersonaTag {
  return PERSONA_TAGS[id] ?? DEFAULT_TAG;
}
