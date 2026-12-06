import type { Rng } from "./rng.ts";

/** 近 N 次被抽中越多，权重越低 */
export function decayWeight(base: number, recentCount: number): number {
  return base * Math.pow(0.55, Math.max(0, recentCount));
}

/**
 * 加权无放回抽样（Efraimidis–Spirakis：key = u^(1/w)，取 top-k）。
 * 一次抽出多个且不重复，避免"抽一个放回去再抽"造成同项叠加。
 */
export function weightedSampleWithoutReplacement<T>(
  rng: Rng,
  items: readonly T[],
  k: number,
  weightOf: (item: T) => number,
): T[] {
  if (k <= 0 || items.length === 0) return [];
  const scored = items.map((item) => {
    const w = Math.max(1e-6, weightOf(item));
    const u = Math.max(1e-12, rng.next());
    return { item, key: Math.pow(u, 1 / w) };
  });
  scored.sort((x, y) => y.key - x.key);
  return scored.slice(0, Math.min(k, scored.length)).map((s) => s.item);
}

/**
 * 发牌式抽取：先洗成一副牌，发完才重洗。
 * 小池子用它，天然保证"每个选项出现过才会重复"。
 */
export function createBag<T>(rng: Rng, items: readonly T[], avoidFirst?: T): () => T {
  let deck: T[] = [];
  return () => {
    if (deck.length === 0) {
      deck = rng.shuffle(items);
      if (avoidFirst !== undefined && deck.length > 1 && deck[0] === avoidFirst) {
        [deck[0], deck[1]] = [deck[1], deck[0]];
      }
    }
    return deck.shift() as T;
  };
}

/** Jaccard 相似度：用于"组合级去重"，两层以上重合即视为相似 */
export function jaccard(a: readonly string[], b: readonly string[]): number {
  if (a.length === 0 && b.length === 0) return 0;
  const setA = new Set(a);
  const setB = new Set(b);
  let inter = 0;
  for (const item of setA) if (setB.has(item)) inter++;
  const union = setA.size + setB.size - inter;
  return union === 0 ? 0 : inter / union;
}

/**
 * 重叠系数：交集 / 较小集合。
 * 抽取结果的层数天然不等（机制 0~2 个、角色 4~6 人），Jaccard 会被层数稀释到几乎不可能达标；
 * 用较小集合做分母才能真实反映"这套东西有多少是重复的"。
 */
export function overlapRatio(a: readonly string[], b: readonly string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  const setA = new Set(a);
  const setB = new Set(b);
  let inter = 0;
  for (const item of setA) if (setB.has(item)) inter++;
  return inter / Math.min(setA.size, setB.size);
}

/** 多候选里挑与近期最不相似的那一组 */
export function pickMostNovel<T>(
  candidates: readonly T[],
  layersOf: (item: T) => string[],
  recentLayers: readonly (readonly string[])[],
): T {
  let best = candidates[0];
  let bestScore = Number.POSITIVE_INFINITY;
  for (const candidate of candidates) {
    const layers = layersOf(candidate);
    let worst = 0;
    for (const recent of recentLayers) worst = Math.max(worst, jaccard(layers, recent));
    if (worst < bestScore) {
      bestScore = worst;
      best = candidate;
    }
  }
  return best;
}
