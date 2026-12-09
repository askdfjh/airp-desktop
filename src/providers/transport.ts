import { logError } from "@/lib/appLog";
import { parseCommandError } from "@/lib/commandError";
import { acquireRequestSlot } from "@/lib/requestGate";

export interface RustSseStreamArgs {
  url: string;
  apiKey: string;
  body: string;
  /** "bearer"（默认）用 Authorization；"none" 表示鉴权放在 headers 里（x-api-key / x-goog-api-key） */
  auth?: "bearer" | "none";
  headers?: Record<string, string>;
  signal?: AbortSignal;
  /**
   * 协议层自己声明「本轮数据已收齐」（例如收到 [DONE] / finish_reason）：
   * 此时消费方 break 属正常收尾，不必再发 chat_stream_abort（R3）。
   */
  doneFlag?: { done: boolean };
}

/**
 * 通用 SSE 传输层：invoke Rust 流命令 + Channel 收流 + 队列 + 中止。
 * 逐条产出 data 负载字符串（含 [DONE]），由各协议自己解析。
 * 规划：PU-A1
 */
export async function* rustSseStream(args: RustSseStreamArgs): AsyncGenerator<string> {
  const { url, apiKey, body, auth, headers, signal, doneFlag } = args;
  // 已中止：直接抛出统一的中止错误，不要当成正常空流返回
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
  // 同一中转站按 RPM 限流时，给上一次请求（通常是拉模型列表）留出间隔
  await acquireRequestSlot(url, { signal });
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
  const requestId = crypto.randomUUID();

  // 统一走 Rust 后端流式转发（chat_completions_stream）：绕过 WebView2 CORS，
  // 所有 Provider 行为一致，错误信息明确（不再出现模糊的 Failed to fetch）
  const { invoke, Channel } = await import("@tauri-apps/api/core");
  // Rust 端已按 SSE 行解析并做增量 UTF-8 解码，这里收到的是 data 负载字符串（含 [DONE]）
  const channel = new Channel<string>();
  const queue: string[] = [];
  let waiter: (() => void) | null = null;
  let streamDone = false;
  let streamError: Error | null = null;

  const wake = () => {
    if (waiter) {
      const w = waiter;
      waiter = null;
      w();
    }
  };

  channel.onmessage = (payload: string) => {
    queue.push(payload);
    wake();
  };

  // 同一次请求只发一次 abort：signal 的 abort 事件与 finally 兜底会走到同一处，
  // 重复 invoke 只会让 Rust 端对同一令牌取消两次（R3b 实测发现）
  let abortSent = false;
  const requestAbort = () => {
    if (abortSent) return;
    abortSent = true;
    void invoke("chat_stream_abort", { requestId });
  };

  const onAbort = () => {
    requestAbort();
    wake();
  };
  signal?.addEventListener("abort", onAbort);

  void invoke("chat_completions_stream", {
    requestId,
    url,
    apiKey,
    body,
    onChunk: channel,
    headers: headers ?? null,
    auth: auth ?? null,
  })
    .then(() => {
      streamDone = true;
      wake();
    })
    .catch((err: unknown) => {
      // 新后端返回结构化 { code, status, message }；统一转成可读 Error 供上层展示
      const info = parseCommandError(err);
      if (info.code !== "unknown") {
        logError(
          "chatStream",
          `Rust 流式失败 (${info.code}${info.status ? ` ${info.status}` : ""})`,
          info.message.slice(0, 300),
        );
      }
      streamError = new Error(info.message);
      streamDone = true;
      wake();
    });

  // 事件驱动读取：无数据时挂起等待 Channel 唤醒，不做轮询
  const next = async (): Promise<string | null> => {
    for (;;) {
      if (signal?.aborted) return null;
      if (queue.length > 0) return queue.shift()!;
      if (streamError) throw streamError;
      if (streamDone) return null;
      await new Promise<void>((resolve) => {
        waiter = resolve;
      });
    }
  };

  // 消费方提前 break（切会话/组件卸载）时流仍在上游，主动中止，避免连接与内存泄漏
  let completed = false;
  try {
    for (;;) {
      const payload = await next();
      if (payload === null) break;
      yield payload;
    }
    // 中止：next() 因 abort 返回 null 时不能当正常结束，必须抛出统一中止错误
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    completed = true;
  } finally {
    signal?.removeEventListener("abort", onAbort);
    // 消费方提前 break 且请求仍在上游时才中止；命令已正常返回（streamDone）或协议层已声明收尾就不用再发 abort
    if (!completed && !streamDone && !doneFlag?.done) requestAbort();
  }
}
