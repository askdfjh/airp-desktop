import type { TopicScheme, TopicOpeningSeed, TopicAudience } from "./topicSchemes";

export type TopicBase = TopicScheme["worldBaseId"];

/** 题材可用的全部背景：默认背景在前，去重，保持定义顺序 */
export function topicBaseOptions(topic: TopicScheme): TopicBase[] {
  const out: TopicBase[] = [];
  for (const base of [topic.worldBaseId, ...(topic.expandableWorldBaseIds ?? [])]) {
    if (base && !out.includes(base)) out.push(base);
  }
  return out;
}

/**
 * 题材 × 背景 × 频道 下可用的开局种子。
 * 规则与 `getTopicOpeningScenarios` 原先内联的那份完全一致：
 * - 底座匹配：种子的 `bases` 含当前背景；
 * - 频道匹配：题材级频道（男频/女频专属）直接归属该频道；通用题材看种子 `audiences`；
 * - 带频道时先放「本背景专属」，再补「不限背景的通用种子」；不带频道时两者都收。
 */
export function topicSeedsFor(
  topic: TopicScheme,
  base: string,
  audience?: TopicAudience,
): TopicOpeningSeed[] {
  const matchBase = (seed: TopicOpeningSeed) => (seed.bases as string[] | undefined)?.includes(base) ?? false;
  const matchAud = (seed: TopicOpeningSeed) => {
    if (topic.audience !== "all") return topic.audience === audience;
    return (seed.audiences as string[] | undefined)?.includes(audience ?? "") ?? false;
  };
  if (audience && audience !== "all") {
    return [
      ...topic.openingSeeds.filter((s) => matchBase(s) && matchAud(s)),
      ...topic.openingSeeds.filter((s) => !s.bases?.length && matchAud(s)),
    ];
  }
  return topic.openingSeeds.filter((s) => matchBase(s) || !s.bases?.length);
}

/**
 * 「背景：随机」时抽一个背景。
 * - 只在「当前频道下开局池非空」的背景里均匀抽；
 * - 都为空时返回默认背景；
 * - `avoid`（上一次抽到的背景）在候选 ≥ 2 个时排除，保证「换一个」不会原地不动。
 */
export function pickTopicBase(
  topic: TopicScheme,
  audience?: TopicAudience,
  rng: () => number = Math.random,
  avoid?: string,
): TopicBase {
  const all = topicBaseOptions(topic);
  const usable = all.filter((base) => topicSeedsFor(topic, base, audience).length > 0);
  if (usable.length === 0) return topic.worldBaseId;
  const pool = usable.length >= 2 && avoid && usable.includes(avoid as TopicBase)
    ? usable.filter((base) => base !== avoid)
    : usable;
  const idx = Math.min(pool.length - 1, Math.max(0, Math.floor(rng() * pool.length)));
  return pool[idx];
}
