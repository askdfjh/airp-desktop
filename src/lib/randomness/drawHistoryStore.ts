// 抽取历史的本地存储（localStorage）：不参与 DB 迁移，也不进备份。
// 丢了只会让冷却从头开始，不影响任何已有故事。

import type { DrawHistory, SessionDraw } from "./draw.ts";
import {
  appendRecord,
  emptyStoredHistory,
  parseStoredHistory,
  recordFromDraw,
  toDrawHistory,
  type StoredHistory,
} from "./drawHistory.ts";

const STORAGE_KEY = "narra-draw-history";

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function loadStoredHistory(): StoredHistory {
  const s = storage();
  if (!s) return emptyStoredHistory();
  try {
    return parseStoredHistory(s.getItem(STORAGE_KEY));
  } catch {
    return emptyStoredHistory();
  }
}

/** 给 drawSession 用的冷却计数与相似度输入 */
export function loadDrawHistory(): DrawHistory {
  return toDrawHistory(loadStoredHistory());
}

/** 记录一次真正生效的抽取（预览本身不记，点开始复用时才记；可附带本局命中的骨架冷却标签） */
export function recordDraw(draw: SessionDraw, extraLayers?: readonly string[]): StoredHistory {
  const next = appendRecord(loadStoredHistory(), recordFromDraw(draw, Date.now(), extraLayers));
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
