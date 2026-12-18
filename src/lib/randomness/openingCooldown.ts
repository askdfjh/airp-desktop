// 全题材开局真随机冷却与落地内容避重（14 天窗口）：
// 维度/细分/题材/场景由软件真随机种子 + 衰减权重控制，绝不让模型自己随机；
// 首幕实际落地的地点与书名按题材持久化冷却，下次新开同题材时做纯负向排除（不给推荐例子）。

import { createRng } from "./rng.ts";
import { decayWeight, weightedSampleWithoutReplacement } from "./sampler.ts";

export type OpeningPickKind =
  | "topic"
  | "sub"
  | "trope"
  | "scenario"
  | "scene"
  | "situation"
  | "incident"
  | "relation"
  | "plotGene";

/** 同类抽选近期多少条参与权重衰减 */
export const PICK_COOLDOWN_WINDOW = 16;
/** 抽选历史总上限（9 类维度 × 16 窗口 = 144，留余量至 180 防止跨维度挤出冷却记录） */
export const PICK_HISTORY_LIMIT = 180;
/** 落地地点与书名冷却时长：14 天 */
export const LANDED_COOLDOWN_MS = 14 * 24 * 60 * 60 * 1000;
/** 落地记录总上限 */
export const LANDED_HISTORY_LIMIT = 40;
/** 单题材最多排除的近期地点 / 书名数 */
export const MAX_EXCLUDED_LOCATIONS = 6;
export const MAX_EXCLUDED_TITLES = 6;

export interface OpeningPickRecord {
  kind: OpeningPickKind;
  value: string;
  at: number;
}

export interface LandedOpeningRecord {
  scope: string;
  location?: string;
  title?: string;
  at: number;
}

export interface StoredOpeningCooldown {
  version: 1;
  picks: OpeningPickRecord[];
  landed: LandedOpeningRecord[];
}

const VALID_KINDS = new Set<OpeningPickKind>([
  "topic",
  "sub",
  "trope",
  "scenario",
  "scene",
  "situation",
  "incident",
  "relation",
  "plotGene",
]);
const GENERIC_LANDED_RE = /^(?:未知|暂无|无|新冒险|默认|.+的冒险)$/;

/** 真随机浮点 [0, 1)，优先使用 Web Crypto */
export function secureFloat(): number {
  const c = globalThis.crypto;
  if (c && typeof c.getRandomValues === "function") {
    const arr = new Uint32Array(1);
    c.getRandomValues(arr);
    return arr[0] / 4294967296;
  }
  return Math.random();
}

function randomSeed(): string {
  const c = globalThis.crypto;
  if (c && typeof c.getRandomValues === "function") {
    const arr = new Uint32Array(2);
    c.getRandomValues(arr);
    return `${arr[0].toString(36)}${arr[1].toString(36)}`;
  }
  return `${Date.now().toString(36)}${Math.floor(Math.random() * 1e9).toString(36)}`;
}

function cleanText(raw: string | undefined, maxLen = 28): string {
  return (raw ?? "")
    .replace(/[《》「」『』【】]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

function cleanLanded(raw: string | undefined, maxLen = 28): string | undefined {
  const s = cleanText(raw, maxLen);
  if (s.length < 2 || GENERIC_LANDED_RE.test(s)) return undefined;
  return s;
}

export function emptyOpeningCooldown(): StoredOpeningCooldown {
  return { version: 1, picks: [], landed: [] };
}

export function parseOpeningCooldown(raw: string | null | undefined): StoredOpeningCooldown {
  if (!raw) return emptyOpeningCooldown();
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return emptyOpeningCooldown();
  }
  const obj = data as Partial<StoredOpeningCooldown> | null;
  if (!obj || obj.version !== 1) return emptyOpeningCooldown();

  const picks: OpeningPickRecord[] = [];
  if (Array.isArray(obj.picks)) {
    for (const item of obj.picks) {
      const rec = item as Partial<OpeningPickRecord> | null;
      if (!rec || !VALID_KINDS.has(rec.kind as OpeningPickKind) || typeof rec.value !== "string") continue;
      const value = rec.value.trim();
      if (!value) continue;
      picks.push({
        kind: rec.kind as OpeningPickKind,
        value,
        at: typeof rec.at === "number" && Number.isFinite(rec.at) ? rec.at : 0,
      });
    }
  }

  const landed: LandedOpeningRecord[] = [];
  if (Array.isArray(obj.landed)) {
    for (const item of obj.landed) {
      const rec = item as Partial<LandedOpeningRecord> | null;
      if (!rec || typeof rec.scope !== "string" || !rec.scope.trim()) continue;
      const location = cleanLanded(rec.location);
      const title = cleanLanded(rec.title);
      if (!location && !title) continue;
      landed.push({
        scope: rec.scope.trim().slice(0, 40),
        location,
        title,
        at: typeof rec.at === "number" && Number.isFinite(rec.at) ? rec.at : 0,
      });
    }
  }

  return {
    version: 1,
    picks: picks.slice(Math.max(0, picks.length - PICK_HISTORY_LIMIT)),
    landed: landed.slice(Math.max(0, landed.length - LANDED_HISTORY_LIMIT)),
  };
}

/**
 * 真随机 + 历史衰减抽样：
 * 统计同类最近 PICK_COOLDOWN_WINDOW 条里的出现次数，最近一次刚抽中的额外加罚 +2。
 */
export function pickWeightedWithCooldown<T>(
  items: readonly T[],
  idOf: (item: T) => string,
  kind: OpeningPickKind,
  history: StoredOpeningCooldown,
  options: { seed?: string } = {},
): T | undefined {
  if (items.length === 0) return undefined;
  if (items.length === 1) return items[0];
  const recent = history.picks.filter((p) => p.kind === kind).slice(-PICK_COOLDOWN_WINDOW);
  const counts: Record<string, number> = {};
  for (const r of recent) counts[r.value] = (counts[r.value] ?? 0) + 1;
  const lastVal = recent[recent.length - 1]?.value;

  const rng = createRng(options.seed ?? randomSeed());
  const [picked] = weightedSampleWithoutReplacement(rng, items, 1, (item) => {
    const id = idOf(item);
    const n = (counts[id] ?? 0) + (id === lastVal ? 2 : 0);
    return decayWeight(1, n);
  });
  return picked ?? items[0];
}

export function appendOpeningPicks(
  history: StoredOpeningCooldown,
  entries: ReadonlyArray<{ kind: OpeningPickKind; value: string }>,
  at = Date.now(),
): StoredOpeningCooldown {
  const valid = entries
    .map((e) => ({ kind: e.kind, value: (e.value ?? "").trim(), at }))
    .filter((e) => VALID_KINDS.has(e.kind) && e.value.length > 0);
  if (valid.length === 0) return history;
  const picks = [...history.picks, ...valid].slice(-PICK_HISTORY_LIMIT);
  return { ...history, picks };
}

export function appendLandedOpening(
  history: StoredOpeningCooldown,
  entry: { scope: string; location?: string; title?: string },
  at = Date.now(),
): StoredOpeningCooldown {
  const scope = (entry.scope ?? "").trim().slice(0, 40);
  const location = cleanLanded(entry.location);
  const title = cleanLanded(entry.title);
  if (!scope || (!location && !title)) return history;
  const landed = [...history.landed, { scope, location, title, at }].slice(-LANDED_HISTORY_LIMIT);
  return { ...history, landed };
}

export function getExcludedLandedOpenings(
  history: StoredOpeningCooldown,
  scope: string,
  now = Date.now(),
): { locations: string[]; titles: string[] } {
  const target = (scope ?? "").trim();
  if (!target) return { locations: [], titles: [] };
  const locSeen = new Set<string>();
  const titleSeen = new Set<string>();
  const locations: string[] = [];
  const titles: string[] = [];

  for (let i = history.landed.length - 1; i >= 0; i--) {
    const rec = history.landed[i];
    if (rec.scope !== target) continue;
    if (rec.at > 0 && now - rec.at > LANDED_COOLDOWN_MS) continue;
    if (rec.location && !locSeen.has(rec.location) && locations.length < MAX_EXCLUDED_LOCATIONS) {
      locSeen.add(rec.location);
      locations.push(rec.location);
    }
    if (rec.title && !titleSeen.has(rec.title) && titles.length < MAX_EXCLUDED_TITLES) {
      titleSeen.add(rec.title);
      titles.push(rec.title);
    }
    if (locations.length >= MAX_EXCLUDED_LOCATIONS && titles.length >= MAX_EXCLUDED_TITLES) break;
  }
  return { locations, titles };
}

export function formatOpeningExclusionDirective(excluded: {
  locations: readonly string[];
  titles: readonly string[];
}): string {
  const parts: string[] = [];
  if (excluded.locations.length > 0) parts.push(`开局地点：${excluded.locations.join("、")}`);
  if (excluded.titles.length > 0) parts.push(`相近篇名/主题：${excluded.titles.map((t) => `《${t}》`).join("、")}`);
  if (parts.length === 0) return "";
  return (
    `【近期开局避重·本局勿复用】同题材近期已写过（${parts.join("；")}）。` +
    "本局请换全新的地名、势力名与开局切入点，不要复用上述地点或相似开局。"
  );
}
