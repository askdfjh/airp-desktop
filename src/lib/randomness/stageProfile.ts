// 舞台档位：把 25 个舞台翻译成"时代语感 + 题材烈度"，供基因过滤使用。
// 判据：出现死亡 / 暴力 / 犯罪 / 超自然威胁 → high_stakes；否则 slice_of_life。

export type Era = "universal" | "ancient" | "modern" | "scifi" | "fantasy";
export type Tone = "all" | "slice_of_life" | "high_stakes";

export interface StageProfile {
  era: Era[];
  tone: Tone;
}

export const STAGE_PROFILE: Readonly<Record<string, StageProfile>> = {
  modern: { era: ["modern"], tone: "slice_of_life" },
  workplace: { era: ["modern"], tone: "slice_of_life" },
  rural: { era: ["modern"], tone: "slice_of_life" },
  silver: { era: ["modern"], tone: "slice_of_life" },
  school: { era: ["modern"], tone: "slice_of_life" },
  esports: { era: ["modern"], tone: "slice_of_life" },
  entertainment: { era: ["modern"], tone: "slice_of_life" },
  romance: { era: ["modern"], tone: "slice_of_life" },
  retro: { era: ["modern"], tone: "slice_of_life" },
  mystery: { era: ["modern"], tone: "high_stakes" },
  rulehorror: { era: ["modern", "fantasy"], tone: "high_stakes" },
  mythos: { era: ["modern", "fantasy"], tone: "high_stakes" },
  folklore: { era: ["modern", "ancient"], tone: "high_stakes" },
  cultivation: { era: ["ancient", "fantasy"], tone: "high_stakes" },
  fantasy: { era: ["ancient", "fantasy"], tone: "high_stakes" },
  western: { era: ["ancient", "fantasy"], tone: "high_stakes" },
  steampunk: { era: ["modern", "fantasy"], tone: "high_stakes" },
  scifi: { era: ["scifi"], tone: "high_stakes" },
  cyber: { era: ["scifi"], tone: "high_stakes" },
  apocalypse: { era: ["scifi"], tone: "high_stakes" },
  infinite: { era: ["fantasy", "scifi"], tone: "high_stakes" },
  palace: { era: ["ancient"], tone: "high_stakes" },
  zhaidou: { era: ["ancient"], tone: "high_stakes" },
  history: { era: ["ancient"], tone: "high_stakes" },
  wuxia: { era: ["ancient"], tone: "high_stakes" },
};

export function getStageProfile(stageId: string): StageProfile {
  return STAGE_PROFILE[stageId] ?? { era: ["universal"], tone: "all" };
}
