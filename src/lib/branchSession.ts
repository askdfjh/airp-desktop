import type { Session } from "@/types";

/**
 * 复制会话时底座怎么带：
 * - 新数据有 worldBookId → 原样继承（"blank" 也继承）
 * - 旧冒险会话没存底座 → 也保持“没存”，继续跟随全局规则书（否则会被钉死在当时那本书上）
 * - 旧空白会话 → "blank"
 */
export function inheritWorldBookIdOf(source: Session): string | null | undefined {
  if (source.worldBookId !== undefined) return source.worldBookId;
  return (source.kind ?? "adventure") === "blank" ? "blank" : undefined;
}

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
    thinkingLevel: source.thinkingLevel ?? (source.thinkingEnabled ? "auto" : "off"),
    kind: source.kind,
    // 分支继承原故事的题材名，书架仍能显示
    genre: source.genre ?? null,
    // 三个设置跟着会话走（0.3.5：不再依赖全局）
    worldBookId: inheritWorldBookIdOf(source),
    stylePresetId: source.stylePresetId ?? null,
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
    // 叙事导演（0.3.6）：分支是同一卷的另一条故事线，节奏状态、卷纲、人物关系一起带走
    pacing: source.pacing,
    storyArc: source.storyArc,
    people: source.people,
    createdAt: now,
    updatedAt: now,
  };
}

export interface DuplicateVolumeFix {
  /** 分支根会话，标题加“另一条故事线” */
  id: string;
  /** 分支根的新 chainId（用自己的 id） */
  chainId: string;
  title: string;
  /** 需要一起迁移的会话：分支根 + 沿 parentId 找到的同 chain 后代续卷 */
  ids: string[];
}

/**
 * 修复 UR1 之前留下的脏数据：同一 chainId 下 chainIndex 重复的会话。
 * 保留最早创建的一条，其余改成各自一本书，并给标题加后缀。
 * 分支之后续写的卷（parentId 指向分支根）如果还挂在原 chainId 下，也一起迁移，
 * 否则会把原书的新一卷顶掉，且打开分支后续卷时仍串回原书。
 */
export function findDuplicateVolumeFixes(sessions: Session[]): DuplicateVolumeFix[] {
  const seen = new Map<string, Set<number>>();
  const ordered = [...sessions].sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0));
  const byId = new Map(ordered.map((s) => [s.id, s]));
  const claimed = new Set<string>();
  const fixes: DuplicateVolumeFix[] = [];

  const collectDescendants = (root: Session, chainId: string): Session[] => {
    const out = [root];
    for (const s of ordered) {
      if (s.id === root.id) continue;
      if ((s.chainId ?? s.id) !== chainId) continue;
      let cur: Session | undefined = s;
      let guard = 0;
      while (cur?.parentId && guard < 200) {
        if (cur.parentId === root.id) {
          out.push(s);
          break;
        }
        cur = byId.get(cur.parentId);
        guard += 1;
      }
    }
    return out;
  };

  for (const s of ordered) {
    const key = s.chainId ?? s.id;
    const idx = s.chainIndex ?? 1;
    const set = seen.get(key) ?? new Set<number>();
    if (!set.has(idx)) {
      set.add(idx);
      seen.set(key, set);
      continue;
    }
    if (claimed.has(s.id)) continue;

    const moved = collectDescendants(s, key);
    moved.forEach((x) => claimed.add(x.id));
    fixes.push({
      id: s.id,
      chainId: s.id,
      title: s.title.includes("另一条故事线") ? s.title : `${s.title} · 另一条故事线`,
      ids: moved.map((x) => x.id),
    });
  }
  return fixes;
}
