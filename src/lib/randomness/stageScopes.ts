// 舞台池细分：题材 × 背景 → 允许抽的舞台；规则书 → 允许抽的舞台。
// 背景（worldBase）只说明"物理法则"，同一个现代背景下恋爱、悬疑、商战的舞台语义完全不同，
// 不能只按背景抽——否则「恋爱模拟」会抽到悬疑推理/职场商战，开局写成谍战。
// 优先级：题材×背景 > 规则书 > 背景（BASE_STAGES）。细分方向（sub）只在池内再收窄。

import { STAGE_BY_ID } from "./stagePool.ts";

type StageList = readonly string[];

/**
 * 题材 × 背景 → 舞台池。键为 TOPIC_SCHEMES 的 id，内层键为该题材可用的背景 id。
 * 无限流（all-infinite）由副本方向抽签决定舞台，不在此列。
 */
export const TOPIC_STAGE_SCOPES: Readonly<Record<string, Readonly<Partial<Record<string, StageList>>>>> = {
  // ===== 通用 =====
  "all-rebirth": {
    modern: ["modern", "workplace", "school", "romance", "entertainment", "esports", "rural"],
    ancient: ["palace", "zhaidou", "history"],
    cultivation: ["cultivation"],
    era: ["retro"],
  },
  "all-transmigration": {
    ancient: ["palace", "zhaidou", "history", "wuxia"],
    cultivation: ["cultivation"],
    otherworld: ["fantasy", "western", "steampunk"],
    modern: ["modern", "workplace", "school", "romance", "entertainment"],
  },
  "all-system": {
    cultivation: ["cultivation"],
    modern: ["modern", "workplace", "school", "esports", "entertainment", "rural"],
    ancient: ["history", "zhaidou", "palace", "wuxia"],
    otherworld: ["fantasy", "western", "steampunk"],
  },
  "all-apocalypse": {
    modern: ["apocalypse"],
    future: ["apocalypse", "cyber", "scifi"],
    cultivation: ["apocalypse", "cultivation"],
    apocalypse: ["apocalypse"],
  },
  "all-rules": {
    modern: ["rulehorror"],
    infinite: ["rulehorror", "infinite"],
  },
  "all-business": {
    ancient: ["history", "zhaidou"],
    modern: ["rural", "modern", "workplace"],
    cultivation: ["cultivation"],
    otherworld: ["western", "steampunk", "fantasy"],
    era: ["retro"],
    apocalypse: ["apocalypse"],
  },
  "all-folklore": {
    modern: ["folklore"],
    ancient: ["folklore"],
  },

  // ===== 男频 =====
  "male-upgrade": {
    cultivation: ["cultivation", "fantasy"],
    modern: ["modern", "school", "esports", "mystery"],
    ancient: ["wuxia", "history"],
  },
  "male-invincible": {
    cultivation: ["cultivation", "fantasy"],
    otherworld: ["fantasy", "western"],
    modern: ["modern", "school"],
  },
  "male-cautious": {
    cultivation: ["cultivation"],
    modern: ["modern", "workplace", "school"],
    infinite: ["infinite", "rulehorror"],
  },
  // 幕后流本身就是布局/情报向，悬疑与商战舞台在这里是对的
  "male-behind": {
    modern: ["workplace", "modern", "mystery", "entertainment", "esports"],
    ancient: ["history", "palace", "wuxia"],
    cultivation: ["cultivation"],
  },
  "male-power": {
    ancient: ["history", "palace"],
    cultivation: ["cultivation", "fantasy"],
    otherworld: ["western", "fantasy", "steampunk"],
  },
  "male-career": {
    modern: ["workplace", "modern", "esports", "entertainment", "rural"],
    era: ["retro"],
  },

  // ===== 女频 =====
  "female-entertainment": {
    modern: ["entertainment"],
  },
  "female-palace": {
    ancient: ["palace", "zhaidou"],
  },
  // 情感题材只落在情感舞台：不抽悬疑推理 / 职场商战
  "female-romance": {
    modern: ["romance"],
    ancient: ["zhaidou", "palace"],
    cultivation: ["cultivation"],
  },
  "female-era": {
    era: ["retro"],
  },
  "female-career": {
    modern: ["workplace", "entertainment", "esports", "modern"],
    ancient: ["zhaidou", "history", "palace"],
  },
  "female-daily": {
    modern: ["modern", "school", "rural", "silver"],
    ancient: ["zhaidou"],
  },
  "female-change": {
    modern: ["modern", "workplace", "school", "romance"],
    ancient: ["zhaidou", "palace"],
  },
};

/**
 * 内置规则书 → 舞台池（直接选规则书、不经题材时生效）。
 * 未列出的书（现代都市 / 古代架空 / 无限流）沿用背景的完整舞台池。
 * 末日 / 规则怪谈 / 民俗 / 年代这几本书按文本反推不出正确背景，必须在这里显式指定。
 */
export const BOOK_STAGE_SCOPES: Readonly<Record<string, StageList>> = {
  "wb-builtin-xianxia": ["cultivation"],
  "wb-builtin-fantasy": ["fantasy", "cultivation"],
  "wb-builtin-urban": ["modern", "mystery", "school"],
  "wb-builtin-scifi": ["scifi", "cyber"],
  "wb-builtin-otherworld": ["western", "fantasy", "steampunk"],
  "wb-builtin-entertainment": ["entertainment"],
  "wb-builtin-palace": ["palace", "history"],
  "wb-builtin-zhaidou": ["zhaidou", "palace"],
  "wb-builtin-romance": ["romance"],
  "wb-builtin-apocalypse": ["apocalypse"],
  "wb-builtin-folklore": ["folklore"],
  "wb-builtin-rulehorror": ["rulehorror"],
  "wb-builtin-retro": ["retro"],
};

export function topicStageScope(topicId: string | null | undefined, base: string | null | undefined): StageList | undefined {
  if (!topicId || !base) return undefined;
  const list = TOPIC_STAGE_SCOPES[topicId]?.[base];
  return list && list.length > 0 ? list : undefined;
}

export function bookStageScope(bookId: string | null | undefined): StageList | undefined {
  if (!bookId) return undefined;
  const list = BOOK_STAGE_SCOPES[bookId];
  return list && list.length > 0 ? list : undefined;
}

/**
 * 解析本局舞台池：题材×背景 > 规则书；细分方向的舞台与池有交集时再收窄。
 * 返回 undefined 表示没有细分池，调用方按背景完整舞台池抽。
 */
export function resolveStageScope(params: {
  topicId?: string | null;
  base?: string | null;
  bookId?: string | null;
  subStages?: StageList;
  /** 频道过滤：男频入口玩通用题材时不抽入纯言情舞台 romance */
  audience?: "all" | "male" | "female" | null;
}): StageList | undefined {
  let scope = topicStageScope(params.topicId, params.base) ?? bookStageScope(params.bookId);
  if (scope && params.audience === "male") {
    const maleSafe = scope.filter((id) => id !== "romance");
    if (maleSafe.length > 0) scope = maleSafe;
  }
  if (!scope) return params.subStages && params.subStages.length > 0 ? params.subStages : undefined;
  if (params.subStages && params.subStages.length > 0) {
    const narrowed = scope.filter((id) => params.subStages!.includes(id));
    if (narrowed.length > 0) return narrowed;
  }
  return scope;
}

/** 校验用：池里出现的舞台 id 是否都存在 */
export function unknownScopeStages(): string[] {
  const all = [
    ...Object.values(TOPIC_STAGE_SCOPES).flatMap((byBase) => Object.values(byBase).flatMap((list) => list ?? [])),
    ...Object.values(BOOK_STAGE_SCOPES).flat(),
  ];
  return [...new Set(all)].filter((id) => !STAGE_BY_ID.has(id));
}
