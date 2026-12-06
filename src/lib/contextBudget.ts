// 上下文预算：窗口上限、压缩阈值、保留窗口（纯函数，不依赖 DB/store，便于单测）

export interface BudgetMessage {
  id: string;
  role: string;
}

/** 压缩时保留的最近轮数（一轮 = 玩家一条 + AI 一条） */
export const KEEP_RECENT_TURNS = 10;
/** 保留消息条数的等价估算（10 轮 ≈ 20 条），用于"能否手动整理"这类只需要量级的门槛 */
export const KEEP_RECENT = KEEP_RECENT_TURNS * 2;

/**
 * 应用层窗口上限：即使模型标称 1M，压缩判定也按 300K 算。
 * 超长上下文会明显拖慢生成、稀释注意力；300K 之后继续写反而质量下降。
 */
export const MAX_CONTEXT_WINDOW = 300_000;

/** 提示条阈值（%） */
export const COMPRESS_HINT_PCT = 85;
/** 设计上的自动整理阈值（%） */
export const COMPRESS_AUTO_PCT = 95;
/**
 * 给输出与摘要请求预留的窗口比例。
 * 贴到 95% 再压，下一轮正文 + 摘要请求会直接超窗。
 */
export const COMPRESS_RESERVE_RATIO = 0.2;

/** 实际生效阈值：auto 取 min(95, 100-预留)=80，提示比 auto 早 15 个点 */
export function getCompressThresholds(): { hint: number; auto: number } {
  const auto = Math.min(COMPRESS_AUTO_PCT, Math.round((1 - COMPRESS_RESERVE_RATIO) * 100));
  return { hint: Math.min(COMPRESS_HINT_PCT, auto - 15), auto };
}

/** 窗口封顶：存储值可大于上限，参与判定时一律收敛 */
export function capContextWindow(raw: number): number {
  return Math.min(raw, MAX_CONTEXT_WINDOW);
}

/**
 * 取最近 N 轮（一轮 = 玩家一条 + AI 一条）。
 * 不足时按 2 条/轮兜底；消息里没有玩家角色时也同样兜底，绝不返回超大切片。
 */
export function sliceRecentTurns<T extends BudgetMessage>(
  messages: T[],
  turns: number = KEEP_RECENT_TURNS,
): T[] {
  if (turns <= 0) return [];
  let seenUsers = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === "user") {
      seenUsers++;
      // 从倒数第 N 个玩家消息处切分，保证保留的是完整的 N 轮（含该轮的 AI 回复）
      if (seenUsers === turns) return messages.slice(i);
    }
  }
  return messages.slice(-Math.min(messages.length, turns * 2));
}

/**
 * 增量压缩窗口：上次摘要点之后 → 最近 N 轮之前；其余为保留原文。
 * 已整理过的部分（lastSummarizedMessageId 之前）不会重复进入摘要。
 */
export function computeCompressWindow<T extends BudgetMessage>(
  session: { lastSummarizedMessageId?: string | null },
  messages: T[],
  turns: number = KEEP_RECENT_TURNS,
): { window: T[]; kept: T[] } {
  const kept = sliceRecentTurns(messages, turns);
  const cutIdx = session.lastSummarizedMessageId
    ? messages.findIndex((m) => m.id === session.lastSummarizedMessageId)
    : -1;
  const start = cutIdx >= 0 ? cutIdx + 1 : 0;
  // 保留窗口优先：start 超过 end 时不产生负长度切片
  const end = Math.max(start, messages.length - kept.length);
  return { window: messages.slice(start, end), kept };
}
