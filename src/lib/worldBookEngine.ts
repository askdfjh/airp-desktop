import type { WorldBook, WorldBookEntry, PromptRole, WorldInjectionAnchor } from "@/types";
import type { InjectionBlock } from "./promptInjectionEngine";

export type ActiveWorldScopes = Record<string, string>;

export interface WorldContextOptions {
  maxChars?: number;
  maxMatchedEntries?: number;
  maxConstantEntries?: number;
  /** 会话级互斥分支锁（如 { disaster: "zombie" }）：激活对应分支，彻底屏蔽同组其他分支 */
  activeScopes?: ActiveWorldScopes;
}

export interface WorldScopeSources {
  systemPrompt?: string | null;
  archive?: string | null;
  contextSummary?: string | null;
  historyTexts?: readonly string[];
  recentText?: string | null;
}

interface ExclusiveScopeDef {
  group: string;
  tag: string;
}

/**
 * 内置规则书互斥条目元数据兜底表：
 * SQLite world_book_entries 表无需加列，读取内置规则书或其副本时也能自动识别互斥组。
 */
const BUILTIN_EXCLUSIVE_SCOPES: ReadonlyArray<{
  title: string;
  category?: string;
  group: string;
  tag: string;
  aliases: readonly string[];
}> = [
  {
    title: "丧尸异变",
    category: "核心灾变",
    group: "disaster",
    tag: "zombie",
    aliases: ["丧尸危机", "丧尸异变", "丧尸爆发", "丧尸", "行尸", "尸潮"],
  },
  {
    title: "极端天灾",
    category: "核心灾变",
    group: "disaster",
    tag: "weather",
    aliases: ["极端天灾", "极端气候", "气候天灾", "天灾", "极寒", "极热", "酸雨", "冰封", "永夜"],
  },
  {
    title: "致命瘟疫",
    category: "核心灾变",
    group: "disaster",
    tag: "virus",
    aliases: ["致命瘟疫", "致命病毒", "致死病毒", "高致死瘟疫", "瘟疫", "疫情", "传染病"],
  },
  {
    title: "能源停摆",
    category: "核心灾变",
    group: "disaster",
    tag: "blackout",
    aliases: ["能源停摆", "能源崩溃", "大停电", "全面停电", "电网瘫痪", "电磁脉冲", "太阳风暴", "秩序停摆"],
  },
];

const NEGATIVE_SCOPE_CLAUSE =
  /(?:(?:其余|其他)[^。\n；;，,!?！？]*(?:不叠加|不再叠加|不引入|不出现|不混入|排除|屏蔽)[^。\n；;，,!?！？]*|(?:不再叠加|不叠加|不引入|不出现|不混入|不含|排除|屏蔽|避开|切勿引入|不要出现|不要叠加|不要)[^。\n；;，,!?！？]*)/g;
const EXPLICIT_DISASTER_DECL = /(?:唯一灾变|核心灾变|灾变方向|本局灾变)[：:]\s*([^\n（(。；;]+)/;

export function getEntryExclusiveScope(
  entry: Pick<WorldBookEntry, "title" | "category" | "exclusiveGroup" | "exclusiveTag">,
): ExclusiveScopeDef | null {
  if (entry.exclusiveGroup && entry.exclusiveTag) {
    return { group: entry.exclusiveGroup, tag: entry.exclusiveTag };
  }
  const byExact = BUILTIN_EXCLUSIVE_SCOPES.find(
    (item) => item.title === entry.title && (!item.category || !entry.category || item.category === entry.category),
  );
  if (byExact) return { group: byExact.group, tag: byExact.tag };
  const byTitle = BUILTIN_EXCLUSIVE_SCOPES.find((item) => item.title === entry.title);
  return byTitle ? { group: byTitle.group, tag: byTitle.tag } : null;
}

function stripNegativeClauses(text: string): string {
  return text.replace(NEGATIVE_SCOPE_CLAUSE, " ");
}

function keywordsForScopeEntry(entry: WorldBookEntry, scope: ExclusiveScopeDef): string[] {
  const builtin = BUILTIN_EXCLUSIVE_SCOPES.find(
    (item) => item.group === scope.group && item.tag === scope.tag,
  );
  const raw = [entry.title, ...(entry.key || []), ...(builtin?.aliases ?? [])];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const kw = normalize(item || "");
    if (kw.length >= 2 && !seen.has(kw)) {
      seen.add(kw);
      out.push(kw);
    }
  }
  return out;
}

function pickEarliestTagInText(
  text: string,
  tagEntries: ReadonlyMap<string, WorldBookEntry[]>,
  group: string,
): string | null {
  const haystack = normalize(stripNegativeClauses(text));
  if (!haystack) return null;
  let bestTag: string | null = null;
  let bestPos = Number.POSITIVE_INFINITY;
  let bestHits = -1;
  let bestOrder = Number.POSITIVE_INFINITY;

  for (const [tag, entries] of tagEntries.entries()) {
    let firstPos = Number.POSITIVE_INFINITY;
    let hits = 0;
    let minOrder = Number.POSITIVE_INFINITY;
    for (const entry of entries) {
      minOrder = Math.min(minOrder, entry.order ?? 100);
      for (const kw of keywordsForScopeEntry(entry, { group, tag })) {
        const idx = haystack.indexOf(kw);
        if (idx >= 0) {
          hits += 1;
          if (idx < firstPos) firstPos = idx;
        }
      }
    }
    if (hits === 0) continue;
    if (
      firstPos < bestPos ||
      (firstPos === bestPos && hits > bestHits) ||
      (firstPos === bestPos && hits === bestHits && minOrder < bestOrder)
    ) {
      bestTag = tag;
      bestPos = firstPos;
      bestHits = hits;
      bestOrder = minOrder;
    }
  }
  return bestTag;
}

/**
 * 从会话的 systemPrompt / 档案 / 摘要 / 历史正文中解析每个互斥组锁定的唯一分支。
 * 优先级：显式声明（如「唯一灾变：丧尸危机」） > systemPrompt 首次提及 > 档案/摘要 > 最早历史消息 > 当前输入。
 * 一旦故事确立某一分支，后续文本顺口提到其他分支的日常词不会覆盖或叠加第二分支。
 */
export function resolveActiveWorldScopes(
  book: Pick<WorldBook, "entries"> | null | undefined,
  sources: WorldScopeSources,
): ActiveWorldScopes {
  if (!book?.entries?.length) return {};
  const groups = new Map<string, Map<string, WorldBookEntry[]>>();
  for (const entry of book.entries) {
    if (entry.disable) continue;
    const scope = getEntryExclusiveScope(entry);
    if (!scope) continue;
    let byTag = groups.get(scope.group);
    if (!byTag) {
      byTag = new Map();
      groups.set(scope.group, byTag);
    }
    const list = byTag.get(scope.tag) ?? [];
    list.push(entry);
    byTag.set(scope.tag, list);
  }
  if (groups.size === 0) return {};

  const resolved: ActiveWorldScopes = {};
  const orderedTexts: string[] = [];
  if (sources.systemPrompt) orderedTexts.push(sources.systemPrompt);
  if (sources.archive) orderedTexts.push(sources.archive);
  if (sources.contextSummary) orderedTexts.push(sources.contextSummary);
  if (sources.historyTexts?.length) {
    for (const t of sources.historyTexts) {
      if (t) orderedTexts.push(t);
    }
  }
  if (sources.recentText) orderedTexts.push(sources.recentText);

  for (const [group, tagEntries] of groups.entries()) {
    // 1. 优先读 systemPrompt 中的显式灾变声明
    if (group === "disaster" && sources.systemPrompt) {
      const m = EXPLICIT_DISASTER_DECL.exec(sources.systemPrompt);
      if (m?.[1]) {
        const declared = pickEarliestTagInText(m[1], tagEntries, group);
        if (declared) {
          resolved[group] = declared;
          continue;
        }
      }
    }
    // 2. 按时间顺序锁定最早确立的唯一分支
    for (const text of orderedTexts) {
      const winner = pickEarliestTagInText(text, tagEntries, group);
      if (winner) {
        resolved[group] = winner;
        break;
      }
    }
  }
  return resolved;
}

/**
 * 按会话互斥锁过滤规则书条目（供世界书引擎、导演节拍、世界脉冲与背景角色生成共用）。
 * - 组已锁定：仅放行命中分支，彻底屏蔽同组其余分支；
 * - 组未锁定且 excludeUnresolvedExclusive=true：屏蔽整个互斥组，避免导演/世界脉冲在未定灾种前乱抽灾变。
 */
export function filterEntriesByWorldScopes<
  T extends Pick<WorldBookEntry, "title" | "category" | "exclusiveGroup" | "exclusiveTag" | "disable">,
>(
  entries: readonly T[],
  activeScopes?: ActiveWorldScopes,
  opts?: { excludeUnresolvedExclusive?: boolean },
): T[] {
  return entries.filter((entry) => {
    if (entry.disable) return false;
    const scope = getEntryExclusiveScope(entry);
    if (!scope) return true;
    const locked = activeScopes?.[scope.group];
    if (locked) return locked === scope.tag;
    return !opts?.excludeUnresolvedExclusive;
  });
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
  const activeScopes = opts.activeScopes;
  const enabled = filterEntriesByWorldScopes(book.entries, activeScopes);
  const isLockedScopeEntry = (entry: WorldBookEntry) => {
    const scope = getEntryExclusiveScope(entry);
    return Boolean(scope && activeScopes?.[scope.group] === scope.tag);
  };
  const constants = enabled
    .filter((e) => e.constant || isLockedScopeEntry(e))
    .sort((a, b) => b.insertionDepth - a.insertionDepth || a.order - b.order);
  const constantIdSet = new Set(constants.map((e) => e.id));
  const rawMatched = findMatchingEntries(
    enabled.filter((e) => !constantIdSet.has(e.id)),
    recentText,
  ).sort((a, b) => b.insertionDepth - a.insertionDepth || a.order - b.order);
  // 即使调用方未显式传 activeScopes，同一互斥组每轮也只允许激活一个分支
  const groupWinners = new Map<string, string>();
  const matched: WorldBookEntry[] = [];
  for (const entry of rawMatched) {
    const scope = getEntryExclusiveScope(entry);
    if (!scope) {
      matched.push(entry);
      continue;
    }
    let winner = groupWinners.get(scope.group);
    if (!winner) {
      const sameGroup = rawMatched.filter((e) => getEntryExclusiveScope(e)?.group === scope.group);
      const tagMap = new Map<string, WorldBookEntry[]>();
      for (const item of sameGroup) {
        const s = getEntryExclusiveScope(item)!;
        const arr = tagMap.get(s.tag) ?? [];
        arr.push(item);
        tagMap.set(s.tag, arr);
      }
      winner = pickEarliestTagInText(recentText, tagMap, scope.group) ?? scope.tag;
      groupWinners.set(scope.group, winner);
    }
    if (scope.tag === winner) matched.push(entry);
  }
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
