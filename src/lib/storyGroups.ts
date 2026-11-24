import type { Session } from "@/types";

/** 收藏记录（与 db.ts 的 Favorite 结构一致；只依赖 sessionId，避免 lib 层反向依赖数据库实现） */
export interface StoryFavoriteLike {
  sessionId: string;
}

/** 一本“书”：续集链（chainId 相同）折叠成一个分组；独立会话自成一组 */
export interface StoryGroup {
  /** 分组键：chainId ?? id */
  key: string;
  /** story = 冒险会话（kind=adventure/缺省）；chat = 空白会话 */
  kind: "story" | "chat";
  /** 该组中 chainIndex 最大的会话（点进去默认打开这一卷） */
  latest: Session;
  /** 按 chainIndex 升序 */
  volumes: Session[];
  /** 第一卷的标题（用户重命名过就用重命名后的） */
  title: string;
  /** 组内最大的 updatedAt */
  updatedAt: number;
  /** 组内任意一卷被收藏 */
  favorite: boolean;
}

/** 会话所属分组的键（规范 UI3-3） */
export function storyGroupKey(s: Session): string {
  return s.chainId ?? s.id;
}

/** 卷号（缺省视为第 1 卷） */
export function storyVolumeNo(s: Session): number {
  return Math.max(1, s.chainIndex ?? 1);
}

/**
 * 把会话列表折叠成“书”的列表（规范 UI3-3）。
 * - 同一 chainId 的多卷合并为一组，按 chainIndex 升序；
 * - 从续集分出的分支（parentId 存在但 chainId 不同）自成一组；
 * - 排序：收藏在前，然后按 updatedAt 倒序。
 */
export function groupSessions(sessions: Session[], favorites: StoryFavoriteLike[]): StoryGroup[] {
  const favIds = new Set(favorites.map((f) => f.sessionId));
  const map = new Map<string, Session[]>();
  for (const s of sessions) {
    const key = storyGroupKey(s);
    const list = map.get(key);
    if (list) list.push(s);
    else map.set(key, [s]);
  }

  const groups: StoryGroup[] = [];
  for (const [key, list] of map) {
    // 卷号升序；同卷号（分支/异常数据）按最近更新在前
    const volumes = [...list].sort(
      (a, b) => storyVolumeNo(a) - storyVolumeNo(b) || b.updatedAt - a.updatedAt,
    );
    // latest = 卷号最大的会话；同卷号取最近更新的那条（分支复制 chainId 时会出现同卷号）
    const latest = volumes.reduce((best, v) => {
      const cmp = storyVolumeNo(v) - storyVolumeNo(best);
      if (cmp > 0) return v;
      if (cmp < 0) return best;
      return v.updatedAt >= best.updatedAt ? v : best;
    }, volumes[0]);
    const first = volumes[0];
    groups.push({
      key,
      kind: (latest.kind ?? "adventure") === "blank" ? "chat" : "story",
      latest,
      volumes,
      title: first.title,
      updatedAt: Math.max(...volumes.map((v) => v.updatedAt)),
      favorite: volumes.some((v) => favIds.has(v.id)),
    });
  }

  return groups.sort((a, b) => Number(b.favorite) - Number(a.favorite) || b.updatedAt - a.updatedAt);
}
