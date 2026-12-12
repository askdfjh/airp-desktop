import type { ProviderType } from "@/types";
import { isAndroid } from "./androidBack";
import { parseCommandError } from "./commandError";
import { PRESETS } from "./providerPresets";

/**
 * 人话错误：把底层请求错误分类 + 给出可点击的下一步操作。
 *
 * 分类顺序：先用 parseCommandError 拿到的 status，其次才用关键词匹配（规范 UI1-3）。
 * 类型只有 8 种（key / balance / rate / model / network / vision / context / unknown），
 * 文案与按钮照原型 `docs/prototype/narra_ui_prototype.html` 的 ERRORS 表，
 * 原型没覆盖的 vision / context 用规划第 6.6 节的说法。
 */
export type ChatErrorKind =
  | "key"
  | "balance"
  | "rate"
  | "model"
  | "network"
  | "vision"
  | "context"
  | "unknown";

export type ChatErrorAction =
  | "reenterKey"
  | "topup"
  | "retry"
  | "switchModel"
  | "switchVisionModel";

export interface ChatErrorInfo {
  kind: ChatErrorKind;
  title: string;
  detail: string;
  actions: ChatErrorAction[];
  /** 原始错误文本（只在"查看详情"弹窗里显示） */
  raw: string;
}

/** 结构化解析拿不到 status 时的兜底：从文本里找 4xx/5xx */
function guessStatus(text: string): number | undefined {
  const m = text.match(/\b(400|401|402|403|404|408|413|415|429|500|502|503|504|529)\b/);
  return m ? Number(m[1]) : undefined;
}

function resolveStatus(raw: string): number | undefined {
  try {
    const parsed = parseCommandError(raw);
    if (typeof parsed.status === "number") return parsed.status;
  } catch {
    /* 走文本兜底 */
  }
  return guessStatus(raw);
}

const RE_KEY = /invalid api key|invalid_api_key|incorrect api key|unauthorized|api key.*(invalid|expired)|permission denied|apikey|authentication_error|authentication failed|x-api-key|invalid bearer token|invalid token/i;
const RE_BALANCE = /insufficient (balance|quota|funds)|balance|余额|quota.*(exceed|exceeded)|credit|欠费|额度不足/i;
const RE_RATE = /rate limit|too many requests|请求过于频繁|tpm limit|rpm limit|throttl|overloaded|overloaded_error|529/i;
const RE_MODEL = /model.*(not found|does not exist|is not available|has been deprecated)|unknown model|no such model|模型不存在|模型已下线|invalid model/i;
const RE_IMAGE_REJECT = /unsupported|not support|invalid|format|too (large|big)|exceed|413|415|400|file/i;
const RE_IMAGE = /image|vision|multimodal|base64|data:|pixel|attachment|图片/i;
const RE_CONTEXT = /context (length|window)|maximum context|too many tokens|token.*(limit|exceed)|prompt is too long|上下文|长度超出|max_tokens/i;
const RE_NETWORK =
  /error sending request|connection refused|connection reset|failed to connect|no route to host|dns error|unreachable|timeout|timed out|fetch failed|network|econn|socket|connect|连接|超时|offline/i;

const RE_GEMINI_BLOCK =
  /gemini 拦截|prohibited_content|blocklist|recitation|spii|promptfeedback.*blockreason|finishreason.*safety/i;

/**
 * 分类一次对话请求失败。
 * @param raw 原始错误文本（可能是 JSON 字符串 {code,status,message}）
 * @param ctx hasImages=本次请求是否带图；providerType=当前服务商（充值链接由卡片侧读取）
 */
export function classifyChatError(
  raw: string,
  ctx: { hasImages: boolean; providerType?: ProviderType },
): ChatErrorInfo {
  const text = (raw ?? "").trim();
  const lower = text.toLowerCase();
  const status = resolveStatus(text);
  const base = { raw: text };

  // 401/403 → key（放在最前，避免被图片关键词掩盖）
  if (status === 401 || status === 403 || RE_KEY.test(lower)) {
    return {
      ...base,
      kind: "key",
      title: "密钥不对或已失效",
      detail: "可能是复制时漏了几个字符，或者密钥在官网被删除了。改好后点“重试”再发一次。",
      actions: ["reenterKey", "retry"],
    };
  }

  // 402 / 余额 / quota → balance
  if (status === 402 || RE_BALANCE.test(lower)) {
    return {
      ...base,
      kind: "balance",
      title: "AI 服务的余额用完了",
      detail: "充值后回来点“重试”就行，故事不会丢。",
      actions: ["topup", "retry"],
    };
  }

  // 429 / 529 / 过载 / 限流 → rate
  if (status === 429 || status === 529 || RE_RATE.test(lower)) {
    return {
      ...base,
      kind: "rate",
      title: "请求太快了",
      detail: "稍等几秒会自动重试。",
      actions: ["retry"],
    };
  }

  // Gemini 安全策略拦截 → 换模型或改写内容（放在 rate 之后，避免 SAFETY 被当成限流）
  if (RE_GEMINI_BLOCK.test(lower)) {
    return {
      ...base,
      kind: "unknown",
      title: "内容被 Gemini 安全策略拦截",
      detail: "这段内容触发了 Gemini 的安全过滤。改写这一段后重试，或者换一个模型（例如改用 OpenAI 兼容协议的服务）继续写。",
      actions: ["switchModel", "retry"],
    };
  }

  // 带图并且接口明确拒绝图片 → vision
  if (ctx.hasImages && RE_IMAGE.test(lower) && RE_IMAGE_REJECT.test(lower)) {
    return {
      ...base,
      kind: "vision",
      title: "当前 AI 看不了图片",
      detail: "换一个能看图的 AI，或者把这张图片删掉再发一次。",
      actions: ["switchVisionModel", "retry"],
    };
  }

  // 404 / 模型不存在 → model
  if (status === 404 || RE_MODEL.test(lower)) {
    return {
      ...base,
      kind: "model",
      title: "这个模型已经下线了",
      detail: "可以让灵叙自动换一个同样适合写故事的模型。",
      actions: ["switchModel"],
    };
  }

  // 上下文过长 → context
  if (RE_CONTEXT.test(lower)) {
    return {
      ...base,
      kind: "context",
      title: "故事太长了，这段放不进去",
      detail: "先把故事整理成新的一卷（会记住前面的剧情），再继续写。",
      actions: ["retry"],
    };
  }

  // 网络错误 / 超时 → network
  if (status === 408 || RE_NETWORK.test(lower)) {
    return {
      ...base,
      kind: "network",
      title: "连不上 AI 服务",
      detail: "检查一下网络，或者过一会儿再试。",
      actions: ["retry"],
    };
  }

  // 其他（含 5xx 服务端错误）：只给"出了点问题"，细节放"查看详情"
  return {
    ...base,
    kind: "unknown",
    title: "出了点问题",
    detail: "可以点“重试”再试一次；如果一直失败，展开“查看详情”看看服务端返回。",
    actions: ["retry"],
  };
}

/** 兼容旧调用（保留原签名）：一行中文提示 */
export function friendlyChatError(raw: string, hasImages: boolean, providerType?: ProviderType): string {
  const info = classifyChatError(raw, { hasImages, providerType });
  return `${info.title}：${info.detail}`;
}

/** 卡片按钮文案（与原型一致；限流卡片单独用 ERROR_RATE_RETRY_LABEL） */
export const ERROR_ACTION_LABELS: Record<ChatErrorAction, string> = {
  reenterKey: "重新填写密钥",
  topup: "打开充值页",
  retry: "重试",
  switchModel: "自动换一个",
  switchVisionModel: "换一个能看图的 AI",
};

/** 限流卡片的按钮文案（原型写的是"立即重试"） */
export const ERROR_RATE_RETRY_LABEL = "立即重试";

/** 取服务商的充值页链接（没有则返回 undefined，卡片隐藏该按钮） */
export function topupUrlOf(providerType: ProviderType | undefined): string | undefined {
  if (!providerType) return undefined;
  const url = PRESETS[providerType]?.topupUrl;
  return url && url.trim() ? url.trim() : undefined;
}

/** 用系统浏览器打开外部链接（充值页 / 官网）；失败返回 false，由调用方提示 */
export async function openExternalUrl(url: string): Promise<boolean> {
  const target = url?.trim();
  if (!target) return false;

  let parsed: URL;
  try {
    parsed = new URL(target);
  } catch {
    return false;
  }
  if (!["http:", "https:", "mailto:"].includes(parsed.protocol)) return false;

  // opener 是 Tauri 官方跨平台实现：桌面交给默认浏览器，安卓用 ACTION_VIEW 唤起系统浏览器。
  try {
    const { openUrl } = await import("@tauri-apps/plugin-opener");
    await openUrl(target);
    return true;
  } catch {
    /* 落回下面的旧通道 */
  }

  // 安卓 WebView 不支持新窗口：window.open 会把进程卡死，这里必须止步，由调用方提示「复制链接」。
  if (isAndroid) return false;

  try {
    return window.open(target, "_blank", "noopener,noreferrer") !== null;
  } catch {
    return false;
  }
}
