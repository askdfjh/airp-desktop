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
function cryptoFloat(): number {
  const c = globalThis.crypto;
  if (c && typeof c.getRandomValues === "function") {
    const arr = new Uint32Array(1);
    c.getRandomValues(arr);
    return arr[0] / 4294967296;
  }
  return Math.random();
}

export function pickTopicBase(
  topic: TopicScheme,
  audience?: TopicAudience,
  rng: () => number = cryptoFloat,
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

// ============ 细分标签（内部逻辑，界面上不出现） ============

export interface SubOption {
  id: string;
  label: string;
  hint: string;
  stages?: readonly string[];
}

/** 只给三个大背景定义细分，名称取自平台二级分类原名，并绑定语义匹配的舞台池 */
export const BASE_SUBS: Partial<Record<string, readonly SubOption[]>> = {
  cultivation: [
    { id: "sect", label: "宗门", hint: "主角身在宗门体系里，师门、同门与宗规是主要压力。", stages: ["cultivation"] },
    { id: "rogue", label: "散修", hint: "主角无门无派，靠坊市、秘境与交易谋生。", stages: ["cultivation"] },
    { id: "clan", label: "家族", hint: "主角背后是修仙家族，资源、嫡庶与家族兴衰是主要压力。", stages: ["cultivation"] },
    { id: "primal", label: "洪荒", hint: "上古洪荒、神魔并立，天地初开的大背景。", stages: ["cultivation"] },
  ],
  modern: [
    { id: "city", label: "都市生活", hint: "城市里的日常与工作，租房、通勤、人情往来是主要压力。", stages: ["modern"] },
    { id: "work", label: "职场商战", hint: "公司、项目与商业竞争为主线，汇报、站队、业绩构成压力。", stages: ["workplace"] },
    { id: "campus", label: "青春校园", hint: "校园与同学关系为主，考试、社团、家里期待是主要压力。", stages: ["school"] },
    { id: "rich", label: "豪门世家", hint: "主角出身豪门或走进豪门，继承、联姻与家族内斗是主要压力。", stages: ["romance", "modern"] },
    { id: "village", label: "乡村生活", hint: "乡村与小城生活为主，土地、乡亲与宗族人情构成压力。", stages: ["rural"] },
    { id: "awaken", label: "灵气复苏", hint: "现代社会出现超凡力量，官方、民间与各门派都在抢解释权。", stages: ["modern", "mystery"] },
  ],
  ancient: [
    { id: "court", label: "宫闱宅斗", hint: "后宅与宫廷为主，位分、礼制、争宠与算计是主要压力。", stages: ["palace", "zhaidou"] },
    { id: "farm", label: "种田经商", hint: "以田庄、铺面与手艺经营为主，本钱和收成决定地位。", stages: ["zhaidou", "history"] },
    { id: "power", label: "权谋天下", hint: "朝堂与军政博弈为主，站队、兵权与情报构成压力。", stages: ["palace", "history"] },
    { id: "jianghu", label: "武侠江湖", hint: "江湖门派与恩怨为主，规矩、名号与仇怨决定行动。", stages: ["wuxia"] },
    { id: "mystery", label: "古代悬疑", hint: "古代背景下的案件与谜团，验尸、口供与官场阻力为主线。", stages: ["mystery", "history"] },
  ],
};

/** 某背景可用的细分；没有定义就返回空数组 */
export function subsForBase(base: string): readonly SubOption[] {
  return BASE_SUBS[base] ?? [];
}

const TOPIC_SUB_WHITELIST: Partial<Record<string, Partial<Record<string, readonly string[]>>>> = {
  "all-rebirth": { modern: ["city", "work", "campus", "rich"] },
  "all-transmigration": { modern: ["city", "work", "campus", "rich"] },
  "all-system": { modern: ["city", "work", "campus", "rich"] },
  "all-apocalypse": {
    modern: ["city", "work", "campus", "village"],
    cultivation: ["sect", "rogue", "clan"],
  },
  "all-rules": { modern: ["city", "work", "campus"] },
  "all-business": {
    modern: ["city", "work", "village"],
    ancient: ["farm", "court"],
    cultivation: ["sect", "rogue", "clan"],
  },
  "male-upgrade": {
    modern: ["awaken", "city", "campus"],
    ancient: ["jianghu", "power"],
  },
  "male-power": {
    ancient: ["power", "court"],
    cultivation: ["sect", "clan", "rogue"],
  },
  "male-career": { modern: ["work", "city"] },
  "female-palace": { ancient: ["court"] },
  "female-entertainment": { modern: [] },
  "female-romance": {
    modern: ["city", "work", "campus", "rich"],
    ancient: ["court", "farm", "jianghu"],
    cultivation: ["sect", "clan", "rogue"],
  },
  "female-career": {
    modern: ["work", "city", "rich"],
    ancient: ["farm", "court", "power"],
  },
  "female-daily": { modern: ["city", "work", "campus", "rich", "village"] },
  "female-change": { modern: ["city", "work", "campus", "rich"] },
  "male-behind": { modern: ["city", "work", "campus", "rich"] },
};

/** 题材与细分冲突时收窄，避免无超凡现实现代题材抽到「灵气复苏」、宅斗抽到「江湖」等 */
export function subsForTopic(topicId: string, base: string): readonly SubOption[] {
  const subs = subsForBase(base);
  const allowed = TOPIC_SUB_WHITELIST[topicId]?.[base];
  if (!allowed) return subs;
  if (allowed.length === 0) return [];
  return subs.filter((sub) => allowed.includes(sub.id));
}

/**
 * 按细分均衡抽：先均匀抽一个出现过的细分（没打标的归 `_` 组），再在该组里均匀抽一个。
 * 这样「随机一个」不会因为某个细分条目多就总是抽到它。
 */
export function pickBalancedBySub<T extends { sub?: string }>(items: T[], rng: () => number = cryptoFloat): T | undefined {
  if (items.length === 0) return undefined;
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = item.sub ?? "_";
    const list = groups.get(key);
    if (list) list.push(item);
    else groups.set(key, [item]);
  }
  const buckets = [...groups.values()];
  const bucket = buckets[Math.min(buckets.length - 1, Math.max(0, Math.floor(rng() * buckets.length)))];
  return bucket[Math.min(bucket.length - 1, Math.max(0, Math.floor(rng() * bucket.length)))];
}
