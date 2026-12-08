import type { ThinkingLevel } from "@/types";

/** 布尔旧值 → 档位：true 视为 auto，false 视为 off */
export function normalizeThinkingLevel(value: ThinkingLevel | boolean | undefined): ThinkingLevel {
  if (typeof value === "boolean") return value ? "auto" : "off";
  return value ?? "off";
}

/** 档位 → 强度字符串；off 用 "none"，auto 不发（undefined） */
export function thinkingEffort(level: ThinkingLevel): string | undefined {
  if (level === "off") return "none";
  if (level === "auto") return undefined;
  return level;
}

/** 档位 → token 预算；auto 由各协议决定（Claude budget 模式取 4096） */
export function thinkingBudget(level: ThinkingLevel): number | undefined {
  switch (level) {
    case "low":
      return 1024;
    case "medium":
      return 2048;
    case "high":
      return 8192;
    case "xhigh":
      return 16384;
    case "max":
      return 32768;
    default:
      return undefined;
  }
}
