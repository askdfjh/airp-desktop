// 无限流副本维度与已落地作品冷却的本地存储（localStorage）：
// 与 drawHistoryStore 同构，不参与 DB 迁移，丢失只从头开始冷却，不影响已有会话。

import {
  appendArchetypeRecord,
  appendLandedWork,
  emptyInfiniteWorldHistory,
  parseInfiniteWorldHistory,
  type StoredInfiniteWorldHistory,
} from "./infiniteWorld.ts";

const STORAGE_KEY = "narra-infinite-world-history";

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function loadInfiniteWorldHistory(): StoredInfiniteWorldHistory {
  const s = storage();
  if (!s) return emptyInfiniteWorldHistory();
  try {
    return parseInfiniteWorldHistory(s.getItem(STORAGE_KEY));
  } catch {
    return emptyInfiniteWorldHistory();
  }
}

function saveInfiniteWorldHistory(next: StoredInfiniteWorldHistory): StoredInfiniteWorldHistory {
  const s = storage();
  if (s) {
    try {
      s.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // 配额满 / 隐私模式：冷却失效不影响开局
    }
  }
  return next;
}

/** 记录本局抽中的无限流副本维度 */
export function recordInfiniteArchetype(archetypeId: string, at = Date.now()): StoredInfiniteWorldHistory {
  return saveInfiniteWorldHistory(appendArchetypeRecord(loadInfiniteWorldHistory(), archetypeId, at));
}

/** 首幕生成后记录模型实际落地的作品名，同维度下次开局自动排除 */
export function recordInfiniteLandedWork(
  archetypeId: string,
  work: string,
  at = Date.now(),
): StoredInfiniteWorldHistory {
  return saveInfiniteWorldHistory(appendLandedWork(loadInfiniteWorldHistory(), archetypeId, work, at));
}

export function clearInfiniteWorldHistoryForTests(): void {
  const s = storage();
  if (!s) return;
  try {
    s.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
}
