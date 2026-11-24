import type { WorldBook, WorldBookEntry } from "@/types";

export interface WorldContextOptions {
  maxChars?: number;
  maxMatchedEntries?: number;
  maxConstantEntries?: number;
}

export interface WorldContextResult {
  text: string;
  matchedEntryIds: string[];
  constantCount: number;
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
  const empty: WorldContextResult = { text: "", matchedEntryIds: [], constantCount: 0 };
  if (!book || !book.entries || book.entries.length === 0) return empty;

  const opts = { ...DEFAULT_OPTIONS, ...options };
  const enabled = book.entries.filter((e) => !e.disable);
  const constants = enabled
    .filter((e) => e.constant)
    .sort((a, b) => b.insertionDepth - a.insertionDepth || a.order - b.order);
  const matched = findMatchingEntries(enabled, recentText).sort(
    (a, b) => b.insertionDepth - a.insertionDepth || a.order - b.order,
  );

  const header = `【世界规则·${book.name}】（世界基础规则：仅定义舞台与底层设定；若与题材规则冲突，以题材规则为准）`;
  const sections: { line: string; matchedId?: string }[] = [];
  let consumed = header.length;
  const matchedEntryIds: string[] = [];

  for (const e of constants.slice(0, opts.maxConstantEntries)) {
    sections.push({ line: `【${e.category}·${e.title}】${e.content}` });
  }

  for (const e of matched.slice(0, opts.maxMatchedEntries)) {
    sections.push({ line: `【${e.category}·${e.title}】${e.content}`, matchedId: e.id });
  }

  let text = header;
  const included: string[] = [];
  for (const s of sections) {
    if (consumed + s.line.length + 1 > opts.maxChars) break;
    included.push(s.line);
    // 只记录真正注入的条目，保证界面显示与实际上下文一致
    if (s.matchedId) matchedEntryIds.push(s.matchedId);
    consumed += s.line.length + 1;
  }
  if (included.length === 0) return empty;
  text = header + "\n" + included.join("\n");

  return {
    text,
    matchedEntryIds,
    constantCount: constants.length,
  };
}
