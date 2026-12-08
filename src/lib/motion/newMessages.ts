/**
 * M3-6 新消息进场：只让「刚到的最后几条」播 4px 上浮 + 淡入。
 * 一次性载入历史、切换会话、往回翻都不播。
 */

/** 一次最多播几条（其余直接出现，避免整屏都在动） */
export const NEW_MSG_LIMIT = 3;

/**
 * 和上一轮见过的 id 列表比对，返回需要播动画的 id（最后 limit 条）。
 * `firstLoadDone`：该会话第一次加载是否已经结束（R5）。
 * - 没结束（刚切进来、还在载入历史）→ 一律不播；
 * - 已经结束、只是恰好一条消息都没有（新建的空会话）→ 之后来的都算新的。
 */
export function diffNewIds(
  seen: ReadonlySet<string>,
  ids: readonly string[],
  limit: number = NEW_MSG_LIMIT,
  firstLoadDone = false,
): string[] {
  if (!firstLoadDone && seen.size === 0) return [];
  if (limit <= 0) return [];
  const fresh = ids.filter((id) => !seen.has(id));
  return fresh.slice(-limit);
}

/** 消息列表里"最靠下"的那条的 id（流式时占位消息也在里面） */
export function lastIdOf(ids: readonly string[]): string | null {
  return ids.length > 0 ? ids[ids.length - 1] : null;
}
