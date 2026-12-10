import type { WorldBook, WorldBookEntry, PromptRole, WorldInjectionAnchor } from "@/types";
import type { InjectionBlock } from "./promptInjectionEngine";

export interface WorldContextOptions {
  maxChars?: number;
  maxMatchedEntries?: number;
  maxConstantEntries?: number;
}

export interface WorldInjectionMessage extends InjectionBlock {
  role: PromptRole;
  depth: number;
  order: number;
  injection: NonNullable<WorldBookEntry["injection"]>;
}

export interface WorldContextResult {
  text: string;
  matchedEntryIds: string[];
  constantCount: number;
  injections: WorldInjectionMessage[];
}

/** 拆开的世界设定：常驻条目（每轮不变）与关键词命中条目（每轮可能变） */
export interface SplitWorldContextResult extends WorldContextResult {
  /** 常驻条目块（含表头），没有就是空串 */
  constantText: string;
  /** 关键词命中块（含表头），没有就是空串 */
  matchedText: string;
}

const DEFAULT_OPTIONS = {
  maxChars: 8000,
  maxMatchedEntries: 20,
  maxConstantEntries: 15,
};

function normalize(s: string): string {
  return s.toLowerCase().replace(/\s+/g, "");
}

export function findMatchingEntries(entries: WorldBookEntry[], contextText: string): WorldBookEntry[] {
  const haystack = normalize(contextText);
  if (!haystack) return [];
  const matched: WorldBookEntry[] = [];
  const hit = (k: string) => {
    const kw = normalize(k);
    return !!kw && kw.length >= 2 && haystack.includes(kw);
  };
  for (const e of entries) {
    if (e.disable || e.constant) continue;
    const primary = (e.key || []).some(hit);
    if (!primary) continue;
    // SillyTavern 语义：selective 条目要求主关键词 + 次关键词都命中；无次关键词时按普通条目处理
    if (e.selective) {
      const hasSecondary = (e.keysecondary || []).some((k) => normalize(k).length >= 2);
      if (hasSecondary && !(e.keysecondary || []).some(hit)) continue;
    }
    matched.push(e);
  }
  return matched;
}

/** 随机世界事件抽卡：从非常驻、未命中、未抽过的启用条目中均匀随机抽 1 条；池空返回 null */
export function pickRandomEventEntry(
  entries: WorldBookEntry[],
  matchedIds: string[],
  excludeIds: string[] = [],
): WorldBookEntry | null {
  const pool = entries.filter(
    (e) => !e.disable && !e.constant && !matchedIds.includes(e.id) && !excludeIds.includes(e.id),
  );
  if (pool.length === 0) return null;
  return pool[Math.floor(Math.random() * pool.length)];
}

export function buildWorldContext(
  book: WorldBook | null,
  recentText: string,
  options?: WorldContextOptions,
): WorldContextResult {
  const split = buildWorldContextSplit(book, recentText, options);
  return {
    text: split.text,
    matchedEntryIds: split.matchedEntryIds,
    constantCount: split.constantCount,
    injections: split.injections,
  };
}

/**
 * 同 `buildWorldContext`，额外把「常驻条目」和「关键词命中条目」分成两段文本。
 * 正文请求把命中那段挪到历史之后，前缀才能逐字不变、吃到缓存。
 */
export function buildWorldContextSplit(
  book: WorldBook | null,
  recentText: string,
  options?: WorldContextOptions,
): SplitWorldContextResult {
  const empty: SplitWorldContextResult = {
    text: "",
    matchedEntryIds: [],
    constantCount: 0,
    injections: [],
    constantText: "",
    matchedText: "",
  };
  if (!book || !book.entries || book.entries.length === 0) return empty;

  const opts = { ...DEFAULT_OPTIONS, ...options };
  const enabled = book.entries.filter((e) => !e.disable);
  const constants = enabled
    .filter((e) => e.constant)
    .sort((a, b) => b.insertionDepth - a.insertionDepth || a.order - b.order);
  const matched = findMatchingEntries(enabled, recentText).sort(
    (a, b) => b.insertionDepth - a.insertionDepth || a.order - b.order,
  );
  const anchorRank: Record<WorldInjectionAnchor, number> = {
    before: 0,
    after: 1,
    author_top: 2,
    author_bottom: 3,
    examples_top: 4,
    examples_bottom: 5,
    depth: 6,
    outlet: 7,
  };
  const relativeOrder = (a: WorldBookEntry, b: WorldBookEntry) => {
    const ai = a.injection;
    const bi = b.injection;
    if (!ai && !bi) return b.insertionDepth - a.insertionDepth || a.order - b.order;
    if (!ai) return -1;
    if (!bi) return 1;
    return (anchorRank[ai.anchor ?? "before"] - anchorRank[bi.anchor ?? "before"])
      || (bi.order - ai.order)
      || a.uid - b.uid;
  };
  const candidates = [
    ...constants.slice(0, opts.maxConstantEntries),
    ...matched.slice(0, opts.maxMatchedEntries),
  ].sort(relativeOrder);
  const header = `【世界规则·${book.name}】（世界基础规则：仅定义舞台与底层设定；若与题材规则冲突，以题材规则为准）`;
  let consumed = header.length;
  const textLines: string[] = [];
  const constantLines: string[] = [];
  const matchedLines: string[] = [];
  const matchedEntryIds: string[] = [];
  const injections: WorldInjectionMessage[] = [];
  const matchedIds = new Set(matched.map((entry) => entry.id));
  const constantIds = new Set(constants.map((entry) => entry.id));

  for (const entry of candidates) {
    const line = `【${entry.category}·${entry.title}】${entry.content}`;
    if (consumed + line.length + 1 > opts.maxChars) continue;
    consumed += line.length + 1;
    if (matchedIds.has(entry.id)) matchedEntryIds.push(entry.id);
    if (entry.injection?.position === "absolute") {
      injections.push({
        id: entry.id,
        content: line,
        role: entry.injection.role,
        depth: entry.injection.depth,
        order: entry.injection.order,
        injection: entry.injection,
      });
    } else {
      textLines.push(line);
      if (constantIds.has(entry.id)) constantLines.push(line);
      else matchedLines.push(line);
    }
  }

  return {
    text: textLines.length > 0 ? header + "\n" + textLines.join("\n") : "",
    matchedEntryIds,
    constantCount: constants.length,
    injections,
    constantText: constantLines.length > 0 ? header + "\n" + constantLines.join("\n") : "",
    matchedText:
      matchedLines.length > 0
        ? `【世界规则·${book.name}·本轮相关】（按当前剧情命中的设定，不要整段复述）\n${matchedLines.join("\n")}`
        : "",
  };
}
