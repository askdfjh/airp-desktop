// 世界底座 → 可用舞台。只列该底座下语义成立的舞台，避免"修仙选到电竞"。

export const BASE_STAGES: Readonly<Record<string, readonly string[]>> = {
  modern: ["modern", "workplace", "mystery", "romance", "rural", "silver", "school", "esports", "entertainment"],
  era: ["retro"],
  ancient: ["palace", "zhaidou", "history", "wuxia"],
  cultivation: ["cultivation"],
  fantasy: ["fantasy", "western"],
  otherworld: ["fantasy", "western", "steampunk"],
  future: ["scifi", "cyber", "steampunk"],
  infinite: ["infinite", "rulehorror", "mythos", "folklore"],
  apocalypse: ["apocalypse"],
  mythos: ["mythos", "rulehorror", "folklore"],
  custom: ["modern"],
};

export function stagesForBase(worldBaseId: string): readonly string[] {
  return BASE_STAGES[worldBaseId] ?? BASE_STAGES.modern;
}
