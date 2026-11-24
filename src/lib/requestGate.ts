/**
 * 请求节流：同一服务商（按协议 + 域名）两次请求的启动时间至少间隔一段时间。
 *
 * 中转站常按 RPM 限流；连接流程里的「拉模型列表 → 试写」如果背靠背发出，
 * 第二发就会直接 429，导致密钥明明有效却“进不去”。这里把同域请求串行排队，
 * 只保证启动间隔，不影响流式响应本身。
 */
export const DEFAULT_REQUEST_GAP_MS = 2000;

const lastStartByHost = new Map<string, number>();
const chains = new Map<string, Promise<void>>();

function hostOf(url: string): string {
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.host}`;
  } catch {
    return url;
  }
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      reject(new DOMException("Aborted", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/** 等到该域名允许发起下一次请求；中止时会抛 AbortError */
export async function acquireRequestSlot(
  url: string,
  options: { signal?: AbortSignal; minGapMs?: number } = {},
): Promise<void> {
  const key = hostOf(url);
  const gap = options.minGapMs ?? DEFAULT_REQUEST_GAP_MS;
  const previous = chains.get(key) ?? Promise.resolve();

  const task = previous.catch(() => {}).then(async () => {
    const earliest = (lastStartByHost.get(key) ?? 0) + gap;
    const wait = earliest - Date.now();
    if (wait > 0) await sleep(wait, options.signal);
    if (options.signal?.aborted) throw new DOMException("Aborted", "AbortError");
    lastStartByHost.set(key, Date.now());
  });

  chains.set(key, task);
  try {
    await task;
  } finally {
    if (chains.get(key) === task) chains.delete(key);
  }
}

/** 仅供测试：清空节流状态，避免用例互相影响 */
export function resetRequestGateForTests(): void {
  lastStartByHost.clear();
  chains.clear();
}
