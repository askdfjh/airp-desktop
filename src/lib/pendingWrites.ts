/**
 * V3：退出 / 停靠前的“待落盘”写入。
 *
 * 消息删除和角色删除都会先给 5 秒撤销期。如果用户在 5 秒内退出应用，
 * 组件卸载不保证来得及把写入提交到 SQLite；这里把待执行写入登记到模块级，
 * 退出确认时统一等待，最多阻塞 2 秒，超时也必须让应用退出。
 */
type PendingEntry = {
  key: string;
  run: () => Promise<unknown>;
};

const pending = new Map<string, PendingEntry>();

/** 登记一个待执行写入；返回注销函数。同一个 key 以最后一次为准。 */
export function registerPendingWrite(key: string, run: () => Promise<unknown>): () => void {
  pending.set(key, { key, run });
  return () => {
    if (pending.get(key)?.run === run) pending.delete(key);
  };
}

/** 执行所有待落盘写入，整体最多等 maxMs 毫秒（默认 2 秒）。 */
export async function flushPendingWrites(maxMs = 2000): Promise<void> {
  if (pending.size === 0) return;
  const entries = [...pending.values()];
  pending.clear();
  await Promise.race([
    Promise.allSettled(
      entries.map(async (e) => {
        try {
          await e.run();
        } catch (err) {
          console.error(`[pending-write] ${e.key} failed:`, err);
        }
      }),
    ),
    new Promise<void>((resolve) => setTimeout(resolve, maxMs)),
  ]);
}

/** 测试/调试用：当前待执行数量 */
export function pendingWriteCount(): number {
  return pending.size;
}
