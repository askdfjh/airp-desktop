/** Rust 命令错误的结构化形态（P3-7）：{ code, status?, message } */
export interface CommandErrorInfo {
  code: string;
  status?: number;
  message: string;
}

/**
 * 把 Tauri invoke 的 rejection 统一解析成结构化错误。
 * - 新后端返回 { code, status, message }
 * - 老后端/其他来源只返回字符串，退化为 { code: "unknown", message }
 */
export function parseCommandError(err: unknown): CommandErrorInfo {
  let raw: unknown = err;
  if (typeof raw === "string") {
    const text = raw.trim();
    if (text.startsWith("{")) {
      try {
        raw = JSON.parse(text);
      } catch {
        return { code: "unknown", message: text };
      }
    } else {
      return { code: "unknown", message: text };
    }
  }
  if (raw && typeof raw === "object") {
    const o = raw as Record<string, unknown>;
    if (typeof o.message === "string") {
      return {
        code: typeof o.code === "string" ? o.code : "unknown",
        status: typeof o.status === "number" ? o.status : undefined,
        message: o.message,
      };
    }
  }
  return { code: "unknown", message: String(err) };
}
