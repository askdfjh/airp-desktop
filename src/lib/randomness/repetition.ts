// 反重复：不靠提示词说"不要重复"，靠 4-gram 重合度做机械判定。
// 治的是"同一个比喻连用三章""每轮都用同一句式开场"。

function normalize(text: string): string {
  return text.replace(/[\s\p{P}\p{S}]/gu, "");
}

export function ngramSet(text: string, n = 4): Set<string> {
  const clean = normalize(text);
  const grams = new Set<string>();
  for (let i = 0; i + n <= clean.length; i++) grams.add(clean.slice(i, i + n));
  return grams;
}

/** 当前文本与最近若干条回复的最大重合比例（0~1） */
export function maxOverlapRatio(text: string, previous: readonly string[], n = 4): number {
  const own = ngramSet(text, n);
  if (own.size === 0) return 0;
  let max = 0;
  for (const prev of previous) {
    const other = ngramSet(prev, n);
    if (other.size === 0) continue;
    let shared = 0;
    for (const gram of own) if (other.has(gram)) shared++;
    max = Math.max(max, shared / own.size);
  }
  return max;
}

export function shouldRewrite(text: string, previous: readonly string[], threshold = 0.35): boolean {
  return maxOverlapRatio(text, previous) >= threshold;
}
