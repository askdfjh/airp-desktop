// 开局真随机冷却与落地避重的本地存储（localStorage）：
// 与 drawHistoryStore / infiniteWorldStore 同构，不参与 DB 迁移，丢失只从头开始冷却。

import {
  appendLandedOpening,
  appendOpeningPicks,
  emptyOpeningCooldown,
  parseOpeningCooldown,
  type OpeningPickKind,
  type StoredOpeningCooldown,
} from "./openingCooldown.ts";

const STORAGE_KEY = "narra-opening-cooldown";

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function loadOpeningCooldown(): StoredOpeningCooldown {
  const s = storage();
  if (!s) return emptyOpeningCooldown();
  try {
    return parseOpeningCooldown(s.getItem(STORAGE_KEY));
  } catch {
    return emptyOpeningCooldown();
  }
}

function saveOpeningCooldown(next: StoredOpeningCooldown): StoredOpeningCooldown {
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

export function recordOpeningPicks(
  entries: ReadonlyArray<{ kind: OpeningPickKind; value: string }>,
  at = Date.now(),
): StoredOpeningCooldown {
  return saveOpeningCooldown(appendOpeningPicks(loadOpeningCooldown(), entries, at));
}

export function recordLandedOpening(
  entry: { scope: string; location?: string; title?: string },
  at = Date.now(),
): StoredOpeningCooldown {
  return saveOpeningCooldown(appendLandedOpening(loadOpeningCooldown(), entry, at));
}

export function clearOpeningCooldownForTests(): void {
  const s = storage();
  if (!s) return;
  try {
    s.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
}
