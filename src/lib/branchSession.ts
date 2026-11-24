import type { Session } from "@/types";

/**
 * 分支会话的字段规则（规范 UR1）。
 *
 * 从某一卷分支出来的故事线是"另一本书"，不是原书的下一卷：
 * - chainId 用自己的 id 自成一本书，否则书架按 chainId 分组会把分支并进原书，
 *   同卷号里 updatedAt 更新的分支还会变成 latest，顶替原故事；
 * - chainIndex 保留原卷号，顶栏仍然显示"第 N 卷"；
 * - parentId 继承原卷的上一卷（不是原卷自己），【上卷档案】才不会重复注入本卷档案。
 */
export function branchSessionFields(source: Session, newId: string, now: number): Session {
  return {
    id: newId,
    title: `${source.title} · 另一条故事线`,
    systemPrompt: source.systemPrompt,
    providerId: source.providerId,
    model: source.model,
    thinkingEnabled: source.thinkingEnabled,
    kind: source.kind,
    // 规范 UR5：分支继承原故事的题材名，书架仍能显示
    genre: source.genre ?? null,
    contextSummary: source.contextSummary,
    summaryUpdatedAt: source.summaryUpdatedAt,
    summaryCount: source.summaryCount,
    lastSummarizedMessageId: source.lastSummarizedMessageId,
    sessionEntries: source.sessionEntries,
    // 分支继承剧情档案、关键词索引与上卷关联（从续集会话分支时不再丢失上下文）
    archive: source.archive,
    contextIndex: source.contextIndex,
    parentId: source.parentId ?? null,
    chainId: newId,
    chainIndex: source.chainIndex,
    formatEnabled: source.formatEnabled,
    createdAt: now,
    updatedAt: now,
  };
}

export interface DuplicateVolumeFix {
  id: string;
  chainId: string;
  title: string;
}

/**
 * 修复 UR1 之前留下的脏数据：同一 chainId 下 chainIndex 重复的会话。
 * 保留最早创建的一条，其余改成各自一本书，并给标题加后缀。
 */
export function findDuplicateVolumeFixes(sessions: Session[]): DuplicateVolumeFix[] {
  const seen = new Map<string, Set<number>>();
  const ordered = [...sessions].sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0));
  const fixes: DuplicateVolumeFix[] = [];
  for (const s of ordered) {
    const key = s.chainId ?? s.id;
    const idx = s.chainIndex ?? 1;
    const set = seen.get(key) ?? new Set<number>();
    if (set.has(idx)) {
      fixes.push({
        id: s.id,
        chainId: s.id,
        title: s.title.includes("另一条故事线") ? s.title : `${s.title} · 另一条故事线`,
      });
    } else {
      set.add(idx);
      seen.set(key, set);
    }
  }
  return fixes;
}
