/**
 * N3b/R38：内置规则书条目的固定 id 与同步计划。
 *
 * 原来 `initBuiltinWorldBooks` 每次启动都把内置条目全删、再用 `crypto.randomUUID()`
 * 重插，导致会话里记的条目 id 一重启就作废（N3 的 deck、N1 铺设定用的
 * usedWorldEntryIds 全部失效），并且每次启动都给全部条目写一遍墓碑。
 *
 * 这里只做纯计算：给定内置定义和库里已有的行，算出要插入 / 更新 / 删除的条目。
 * 写库交给 db.ts，方便单测直接跑本文件。
 */

export interface BuiltinEntryLike {
  category?: string;
  title: string;
  key?: string[];
  keysecondary?: string[];
  content: string;
  constant?: boolean;
  selective?: boolean;
  order: number;
  position: string;
  insertionDepth?: number;
  disable?: boolean;
  linkedCharacterIds?: string[];
  injection?: unknown;
}

/** 库里已有的一行（只取同步用到的列；兼容 sqlite 的 number / string） */
export interface ExistingBuiltinEntry {
  id: string;
  uid?: number | string | null;
  category?: string | null;
  title?: string | null;
  key?: string | null;
  keysecondary?: string | null;
  content?: string | null;
  constant?: number | boolean | null;
  selective?: number | boolean | null;
  order?: number | string | null;
  position?: string | null;
  insertionDepth?: number | string | null;
  disable?: number | boolean | null;
  linkedCharacterIds?: string | null;
  injection?: string | null;
}

export interface BuiltinEntryFields {
  category: string;
  title: string;
  key: string;
  keysecondary: string;
  content: string;
  constant: number;
  selective: number;
  order: number;
  position: string;
  insertionDepth: number;
  disable: number;
  linkedCharacterIds: string;
  injection: string;
}

export interface PlannedBuiltinEntry {
  id: string;
  uid: number;
  fields: BuiltinEntryFields;
}

export interface BuiltinBookSyncPlan {
  /** 库里没有的条目（含升级后旧随机 id 被固定 id 取代的情况） */
  inserts: PlannedBuiltinEntry[];
  /** id 已存在但内容变了的条目（只带变更的列） */
  updates: { id: string; fields: Partial<BuiltinEntryFields>; }[];
  /** 内置定义里已经删掉的条目 id */
  deletes: string[];
}

/** 32 位 FNV-1a，两路不同种子拼起来，足够避免内置条目撞 id */
function fnv1a(text: string, seed: number): string {
  let h = seed >>> 0;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36);
}

/**
 * 内置条目固定 id：`${presetId}::` + 对「分类 + 标题」的短哈希。
 * 不用序号，内置定义调整顺序时 id 不变；改标题会换 id（等于换了一条设定）。
 */
export function builtinEntryId(presetId: string, entry: { category?: string; title: string }): string {
  const material = `${entry.category ?? ""}\u0000${entry.title ?? ""}`;
  return `${presetId}::${fnv1a(material, 0x811c9dc5)}${fnv1a(material, 0x9e3779b9)}`;
}

/** 稳定序列化：对象键排序，数组保序 */
function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((v) => stableStringify(v)).join(",")}]`;
  if (value && typeof value === "object") {
    const keys = Object.keys(value as Record<string, unknown>).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify((value as Record<string, unknown>)[k])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

/** 库里存的 JSON 文本可能与新定义的键顺序不同，按解析后的结构比 */
function jsonSame(existing: string | null | undefined, desired: unknown): boolean {
  if (!existing) return false;
  try {
    return stableStringify(JSON.parse(existing)) === stableStringify(desired);
  } catch {
    return false;
  }
}

function num(value: number | string | null | undefined, fallback = 0): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export function builtinEntryFields(entry: BuiltinEntryLike): BuiltinEntryFields {
  return {
    category: entry.category ?? "",
    title: entry.title,
    key: JSON.stringify(entry.key ?? []),
    keysecondary: JSON.stringify(entry.keysecondary ?? []),
    content: entry.content ?? "",
    constant: entry.constant ? 1 : 0,
    selective: entry.selective ? 1 : 0,
    order: num(entry.order),
    position: entry.position ?? "",
    insertionDepth: num(entry.insertionDepth ?? 50, 50),
    disable: entry.disable ? 1 : 0,
    linkedCharacterIds: JSON.stringify(entry.linkedCharacterIds ?? []),
    injection: JSON.stringify(entry.injection ?? {}),
  };
}

const JSON_COLUMNS = new Set<keyof BuiltinEntryFields>(["key", "keysecondary", "linkedCharacterIds", "injection"]);
const NUMBER_COLUMNS = new Set<keyof BuiltinEntryFields>(["constant", "selective", "order", "insertionDepth", "disable"]);

/** 对比一行和期望值，返回真正变了的列 */
function changedFields(row: ExistingBuiltinEntry, fields: BuiltinEntryFields): Partial<BuiltinEntryFields> {
  const out: Partial<BuiltinEntryFields> = {};
  for (const key of Object.keys(fields) as (keyof BuiltinEntryFields)[]) {
    const desired = fields[key];
    let same: boolean;
    if (JSON_COLUMNS.has(key)) {
      same = jsonSame(row[key] as string | null | undefined, JSON.parse(String(desired)));
    } else if (NUMBER_COLUMNS.has(key)) {
      same = num(row[key] as number | string | null | undefined) === Number(desired);
    } else {
      same = String(row[key] ?? "") === String(desired);
    }
    if (!same) (out as Record<string, unknown>)[key] = desired;
  }
  return out;
}

/**
 * 算出这一次启动要做的写操作。
 * - 有固定 id：插入或更新，内容没变就不写；
 * - 只有内置定义里删掉的条目才删除（升级第一次会把旧的随机 id 整批换掉，属正常）。
 */
export function planBuiltinBookSync(
  presetId: string,
  entries: readonly BuiltinEntryLike[],
  existing: readonly ExistingBuiltinEntry[],
): BuiltinBookSyncPlan {
  const existingById = new Map(existing.map((row) => [row.id, row]));
  const desiredIds = new Set<string>();
  const plan: BuiltinBookSyncPlan = { inserts: [], updates: [], deletes: [] };
  let maxUid = 0;
  for (const row of existing) maxUid = Math.max(maxUid, num(row.uid));

  for (const entry of entries) {
    const id = builtinEntryId(presetId, entry);
    desiredIds.add(id);
    const fields = builtinEntryFields(entry);
    const row = existingById.get(id);
    if (!row) {
      maxUid += 1;
      plan.inserts.push({ id, uid: maxUid, fields });
      continue;
    }
    const changed = changedFields(row, fields);
    if (Object.keys(changed).length > 0) plan.updates.push({ id, fields: changed });
  }

  for (const row of existing) {
    if (!desiredIds.has(row.id)) plan.deletes.push(row.id);
  }
  return plan;
}
