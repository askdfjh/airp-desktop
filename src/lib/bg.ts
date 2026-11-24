import { logError } from "./appLog";

/**
 * 后台 Promise 兜底：吞掉错误但写入运行日志，避免 `.catch(() => {})` 静默失败。
 * @param p 要执行的 Promise
 * @param tag 日志标签（建议带模块与操作名，如 "db:updateSession"）
 */
export function bg<T>(p: Promise<T>, tag: string): Promise<T | undefined> {
  return p.catch((e) => {
    logError(tag, e instanceof Error ? e.message : String(e), e);
    return undefined;
  });
}
