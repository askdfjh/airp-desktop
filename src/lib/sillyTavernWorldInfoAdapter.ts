import type { WorldBook, WorldBookEntry, PromptInjectionConfig, PromptRole, WorldInjectionAnchor } from "@/types";
import { normalizePromptInjection, normalizePromptRole } from "./promptInjectionConfig.ts";
import { sha256Text } from "./sillyTavernPresetAdapter.ts";

export interface WorldInfoImportOptions {
  name?: string;
  includeDisabled?: boolean;
  now?: number;
}

export interface WorldInfoImportReport {
  total: number;
  imported: number;
  disabled: number;
  dropped: number;
  warnings: string[];
  ignored: string[];
}

export type WorldInfoConvertResult =
  | { ok: true; book: WorldBook; report: WorldInfoImportReport }
  | { ok: false; errors: string[]; warnings: string[] };

const POSITION_MAP: Record<string, { anchor: WorldInjectionAnchor; position: "relative" | "absolute" }> = {
  "0": { anchor: "before", position: "relative" },
  before: { anchor: "before", position: "relative" },
  before_char: { anchor: "before", position: "relative" },
  "1": { anchor: "after", position: "relative" },
  after: { anchor: "after", position: "relative" },
  after_char: { anchor: "after", position: "relative" },
  "2": { anchor: "author_top", position: "relative" },
  antop: { anchor: "author_top", position: "relative" },
  author_top: { anchor: "author_top", position: "relative" },
  "3": { anchor: "author_bottom", position: "relative" },
  anbottom: { anchor: "author_bottom", position: "relative" },
  author_bottom: { anchor: "author_bottom", position: "relative" },
  "4": { anchor: "depth", position: "absolute" },
  atdepth: { anchor: "depth", position: "absolute" },
  at_depth: { anchor: "depth", position: "absolute" },
  depth: { anchor: "depth", position: "absolute" },
  "5": { anchor: "examples_top", position: "relative" },
  emtop: { anchor: "examples_top", position: "relative" },
  examples_top: { anchor: "examples_top", position: "relative" },
  "6": { anchor: "examples_bottom", position: "relative" },
  embottom: { anchor: "examples_bottom", position: "relative" },
  examples_bottom: { anchor: "examples_bottom", position: "relative" },
  "7": { anchor: "outlet", position: "relative" },
  outlet: { anchor: "outlet", position: "relative" },
};

const ROLE_MAP: Record<string, PromptRole> = { "0": "system", "1": "user", "2": "assistant" };
const MAX_ENTRY_CHARS = 12_000;
const MAX_TOTAL_CHARS = 80_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function textOf(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function numberInRange(value: unknown, fallback: number, min: number, max: number, integer = true): number {
  const n = Number(value);
  return Number.isFinite(n) && n >= min && n <= max && (!integer || Number.isInteger(n)) ? n : fallback;
}

function stringList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(textOf).map((item) => item.trim()).filter(Boolean).slice(0, 50);
  if (typeof value === "string") return value.split(",").map((item) => item.trim()).filter(Boolean).slice(0, 50);
  return [];
}

function roleOf(value: unknown): PromptRole {
  if (typeof value === "number" || typeof value === "string") {
    const mapped = ROLE_MAP[String(value).toLowerCase()];
    if (mapped) return mapped;
  }
  return normalizePromptRole(value) ?? "system";
}

function positionOf(entry: Record<string, unknown>): { anchor: WorldInjectionAnchor; position: "relative" | "absolute" } {
  const extensions = isRecord(entry.extensions) ? entry.extensions : {};
  const raw = extensions.position ?? entry.position ?? 0;
  const key = String(raw).toLowerCase();
  return POSITION_MAP[key] ?? { anchor: "before", position: "relative" };
}

function sourceEntries(input: Record<string, unknown>): Array<{ uid: number; entry: Record<string, unknown> }> {
  const raw = input.entries;
  if (Array.isArray(raw)) {
    return raw.map((value, index) => ({
      uid: numberInRange(isRecord(value) ? value.uid : undefined, index + 1, 1, Number.MAX_SAFE_INTEGER),
      entry: isRecord(value) ? value : {},
    }));
  }
  if (isRecord(raw)) {
    return Object.entries(raw).map(([key, value], index) => ({
      uid: numberInRange(key, index + 1, 1, Number.MAX_SAFE_INTEGER),
      entry: isRecord(value) ? value : {},
    }));
  }
  return [];
}

export async function convertSillyTavernWorldInfo(
  input: unknown,
  options: WorldInfoImportOptions = {},
): Promise<WorldInfoConvertResult> {
  const warnings: string[] = [];
  const errors: string[] = [];
  if (!isRecord(input)) return { ok: false, errors: ["文件不是有效的 JSON 对象"], warnings };
  const source = sourceEntries(input);
  if (source.length === 0) return { ok: false, errors: ["文件缺少 entries 世界书条目"], warnings };

  const now = options.now ?? Date.now();
  const hash = await sha256Text(JSON.stringify(input));
  const name = options.name?.trim() || textOf(input.name).trim() || "SillyTavern 世界书 · 灵叙规则书";
  const bookId = `st-world-${now.toString(36)}-${hash.slice(0, 8)}`;
  const ignored = new Set<string>();
  const entries: WorldBookEntry[] = [];
  let totalChars = 0;
  let disabled = 0;
  let dropped = 0;

  for (const { uid, entry } of source) {
    const extensions = isRecord(entry.extensions) ? entry.extensions : {};
    for (const key of Object.keys(extensions)) {
      if (!["position", "depth", "role", "display_index"].includes(key)) ignored.add(`extensions.${key}`);
    }
    const content = textOf(entry.content).trim();
    const isDisabled = entry.enabled === false || entry.disable === true;
    if (!content) {
      dropped++;
      continue;
    }
    if (isDisabled && options.includeDisabled === false) {
      dropped++;
      continue;
    }
    if (content.length > MAX_ENTRY_CHARS || totalChars + content.length > MAX_TOTAL_CHARS) {
      dropped++;
      warnings.push(`条目 ${uid} 超过字数上限，已跳过`);
      continue;
    }
    const mappedPosition = positionOf(entry);
    if (mappedPosition.anchor === "outlet") {
      warnings.push(`条目 ${uid} 使用 outlet，灵叙暂不支持，已降级为普通系统设定`);
    }
    const depth = numberInRange(extensions.depth ?? entry.depth ?? entry.injection_depth, 4, 0, 1000);
    const order = numberInRange(entry.insertion_order ?? entry.order, 100, -10000, 10000, false);
    const injection: PromptInjectionConfig = normalizePromptInjection({
      position: mappedPosition.position,
      depth,
      order,
      role: roleOf(extensions.role ?? entry.role),
      anchor: mappedPosition.anchor,
    }) ?? { position: mappedPosition.position, depth, order, role: "system", anchor: mappedPosition.anchor };
    const keys = stringList(entry.keys ?? entry.key);
    const secondary = stringList(entry.secondary_keys ?? entry.keysecondary);
    const title = textOf(entry.comment).trim() || textOf(entry.name).trim() || `条目 ${uid}`;
    entries.push({
      id: `${bookId}-${uid}`,
      uid,
      category: textOf(entry.category).trim() || "其他",
      title,
      key: keys.length > 0 ? keys : [title],
      keysecondary: secondary,
      content,
      constant: entry.constant === true,
      selective: entry.selective === true,
      order,
      position: injection.position === "absolute" ? "last" : "system",
      insertionDepth: depth,
      disable: isDisabled,
      injection,
      createdAt: now,
      updatedAt: now,
    });
    totalChars += content.length;
    if (isDisabled) disabled++;
  }

  if (entries.length === 0) errors.push("没有可导入的世界书条目");
  const book: WorldBook = {
    id: bookId,
    name,
    theme: textOf(input.theme).trim(),
    description: textOf(input.description).trim() || "由 SillyTavern World Info 转换",
    tags: stringList(input.tags),
    isActive: false,
    isBuiltin: false,
    violationWords: [],
    worldBaseId: "custom",
    entries,
    createdAt: now,
    updatedAt: now,
  };
  const report: WorldInfoImportReport = {
    total: source.length,
    imported: entries.length,
    disabled,
    dropped,
    warnings,
    ignored: [...ignored],
  };
  if (errors.length > 0) return { ok: false, errors, warnings };
  return { ok: true, book, report };
}

export function exportSillyTavernWorldInfo(book: WorldBook): Record<string, unknown> {
  const entries: Record<string, Record<string, unknown>> = {};
  for (const entry of book.entries) {
    const injection = normalizePromptInjection(entry.injection)
      ?? {
        position: entry.position === "last" ? "absolute" as const : "relative" as const,
        depth: entry.position === "last" ? entry.insertionDepth : 4,
        order: entry.order,
        role: "system" as const,
        anchor: entry.position === "last" ? "depth" as const : "before" as const,
      };
    const anchor = injection.anchor ?? (injection.position === "absolute" ? "depth" : "before");
    const positionNumber = anchor === "after" ? 1
      : anchor === "author_top" ? 2
        : anchor === "author_bottom" ? 3
          : anchor === "depth" ? 4
            : anchor === "examples_top" ? 5
              : anchor === "examples_bottom" ? 6
                : anchor === "outlet" ? 7
                  : 0;
    const roleNumber = injection.role === "user" ? 1 : injection.role === "assistant" ? 2 : 0;
    entries[String(entry.uid)] = {
      uid: entry.uid,
      key: entry.key,
      keysecondary: entry.keysecondary ?? [],
      content: entry.content,
      constant: entry.constant,
      selective: entry.selective,
      insertion_order: injection.order,
      position: positionNumber === 0 ? "before_char" : "after_char",
      extensions: {
        position: positionNumber,
        depth: injection.depth,
        role: roleNumber,
        display_index: entry.uid,
      },
      enabled: !entry.disable,
      comment: entry.title,
      category: entry.category,
    };
  }
  return { name: book.name, entries };
}
