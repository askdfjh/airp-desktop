// 抽取历史：让"冷却"与"组合去重"真正有记忆。
// 只保留最近 N 局的 layers（每局十来个短字符串），窗口滑动；
// 计数由窗口内重算，所以 0.55^n 的衰减天然等于"最近 N 局里抽中过几次"。

import type { DrawHistory, SessionDraw } from "./draw.ts";

/** 冷却窗口：最近多少局参与计数与相似度比较 */
export const HISTORY_WINDOW = 12;

export interface DrawRecord {
  /** 与 SessionDraw.layers 同构：stage:xxx / mech:xxx / slot:xxx / persona:xxx / skel:xxx */
  layers: string[];
  at: number;
}

export interface StoredHistory {
  version: 1;
  records: DrawRecord[];
}

export function emptyStoredHistory(): StoredHistory {
  return { version: 1, records: [] };
}

export function recordFromDraw(
  draw: SessionDraw,
  at = Date.now(),
  extraLayers: readonly string[] = [],
): DrawRecord {
  return { layers: [...draw.layers, ...extraLayers], at };
}

/** 追加一局并把窗口裁到最近 N 局 */
export function appendRecord(history: StoredHistory, record: DrawRecord): StoredHistory {
  const records = [...history.records, record];
  return { version: 1, records: records.slice(Math.max(0, records.length - HISTORY_WINDOW)) };
}

/** 窗口内的 layers → 抽取器需要的计数与相似度输入 */
export function toDrawHistory(history: StoredHistory): DrawHistory {
  const stageCounts: Record<string, number> = {};
  const mechanicCounts: Record<string, number> = {};
  const slotCounts: Record<string, number> = {};
  const personaCounts: Record<string, number> = {};
  const skeletonCounts: Record<string, number> = {};

  const bump = (map: Record<string, number>, id: string) => {
    map[id] = (map[id] ?? 0) + 1;
  };

  for (const record of history.records) {
    for (const layer of record.layers) {
      const sep = layer.indexOf(":");
      if (sep <= 0) continue;
      const kind = layer.slice(0, sep);
      const id = layer.slice(sep + 1);
      if (!id) continue;
      if (kind === "stage") bump(stageCounts, id);
      else if (kind === "mech") bump(mechanicCounts, id);
      else if (kind === "slot") bump(slotCounts, id);
      else if (kind === "persona") bump(personaCounts, id);
      else if (kind === "skel") bump(skeletonCounts, id);
    }
  }

  return {
    stageCounts,
    mechanicCounts,
    slotCounts,
    personaCounts,
    skeletonCounts,
    recentLayers: history.records.map((record) => record.layers),
  };
}

/** 容错解析：结构不对、版本不符、被手改坏都退回空历史，绝不抛错 */
export function parseStoredHistory(raw: string | null | undefined): StoredHistory {
  if (!raw) return emptyStoredHistory();
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return emptyStoredHistory();
  }
  const obj = data as Partial<StoredHistory> | null;
  if (!obj || obj.version !== 1 || !Array.isArray(obj.records)) return emptyStoredHistory();

  const records: DrawRecord[] = [];
  for (const item of obj.records) {
    const rec = item as Partial<DrawRecord> | null;
    if (!rec || !Array.isArray(rec.layers)) continue;
    const layers = rec.layers.filter((layer): layer is string => typeof layer === "string" && layer.length > 0);
    if (layers.length === 0) continue;
    records.push({ layers, at: typeof rec.at === "number" ? rec.at : 0 });
  }
  return { version: 1, records: records.slice(Math.max(0, records.length - HISTORY_WINDOW)) };
}
