// 世界底座 → 可用舞台。只列该底座下语义成立的舞台，避免"修仙选到电竞"。

export const BASE_STAGES: Readonly<Record<string, readonly string[]>> = {
  modern: ["modern", "workplace", "mystery", "romance", "rural", "silver", "school", "esports", "entertainment"],
  era: ["retro"],
  ancient: ["palace", "zhaidou", "history", "wuxia"],
  cultivation: ["cultivation"],
  fantasy: ["fantasy", "western"],
  otherworld: ["fantasy", "western", "steampunk"],
  future: ["scifi", "cyber", "steampunk"],
  infinite: [
    "infinite",
    "rulehorror",
    "mythos",
    "folklore",
    "wuxia",
    "cultivation",
    "fantasy",
    "western",
    "scifi",
    "cyber",
    "steampunk",
    "apocalypse",
    "history",
    "mystery",
    "modern",
  ],
  apocalypse: ["apocalypse"],
  mythos: ["mythos", "rulehorror", "folklore"],
  custom: ["modern"],
};

export function stagesForBase(worldBaseId: string): readonly string[] {
  return BASE_STAGES[worldBaseId] ?? BASE_STAGES.modern;
}

/** 通用舞台：不跟具体题材强绑定。完全自建（没有 worldBaseId）的书退回题材底座时只从这里抽。 */
export const GENERIC_STAGES: readonly string[] = ["modern", "workplace", "mystery", "school"];

export function genericStagesForBase(worldBaseId: string): readonly string[] {
  const base = stagesForBase(worldBaseId);
  const generic = base.filter((id) => GENERIC_STAGES.includes(id));
  return generic.length > 0 ? generic : base;
}
