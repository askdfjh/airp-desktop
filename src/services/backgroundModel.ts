// 后台任务多模型分流与中转限流保护：
// - 不同任务尽量分流到不同模型/服务商（优先「自定义格式/辅助模型」→ 当前服务商快速模型 → 兜底主模型）；
// - 若多个后台任务命中同一个中转（baseUrl 相同），自动串行并拉开间隔，避免并发触发中转 429 限流。

import type { ProviderConfig } from "@/types";
import { useProviderStore } from "@/stores/providerStore";
import { useUIStore } from "@/stores/uiStore";

export interface BackgroundModelTarget {
  provider: ProviderConfig;
  model: string;
  /** 是否与正文主模型错开（不同服务商或不同模型） */
  dedicated: boolean;
}

export function normalizeRelayKey(baseUrl?: string): string {
  return (baseUrl ?? "").trim().replace(/\/+$/, "").toLowerCase();
}

export function sameRelay(a?: string, b?: string): boolean {
  const ka = normalizeRelayKey(a);
  const kb = normalizeRelayKey(b);
  return !!ka && ka === kb;
}

export function isRateLimitError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? "");
  return /429|rate.?limit|too many|quota|限流|请求过于频繁/i.test(msg);
}

/**
 * 为后台任务（角色合成 / 意愿与状态刷新 / 局势刷新）解析最优模型：
 * 1. 设置里配置了自定义格式/辅助模型（formatModel.mode === "custom"）时优先分流给它；
 * 2. 否则使用当前服务商的 fastModel（若与主模型不同且在可用列表内）；
 * 3. 兜底使用当前正文服务商与模型。
 */
export function resolveBackgroundTarget(purpose: "cast" | "state"): BackgroundModelTarget | null {
  const ps = useProviderStore.getState();
  const ui = useUIStore.getState();
  const fm = ui.formatModel;
  const activeProvider = ps.providers.find((p) => p.id === ps.activeProviderId);
  const activeModel = ps.activeModel || activeProvider?.models?.[0] || "";

  if (fm?.mode === "custom" && fm.providerId && fm.model) {
    const customProvider = ps.providers.find((p) => p.id === fm.providerId);
    if (customProvider?.baseUrl && customProvider.apiKey) {
      const dedicated =
        !sameRelay(customProvider.baseUrl, activeProvider?.baseUrl) || fm.model !== activeModel;
      return { provider: customProvider, model: fm.model, dedicated };
    }
  }

  if (activeProvider?.baseUrl && activeProvider.apiKey) {
    const fast = activeProvider.fastModel?.trim();
    const fastUsable =
      !!fast &&
      (activeProvider.models.length === 0 || activeProvider.models.includes(fast) || fast === activeModel);
    if (fastUsable && fast) {
      // 角色合成需要稳定输出较长 JSON，fastModel 可用时直接分流；状态刷新同理
      return {
        provider: activeProvider,
        model: fast,
        dedicated: fast !== activeModel || purpose === "state",
      };
    }
    if (activeModel) {
      return { provider: activeProvider, model: activeModel, dedicated: false };
    }
  }

  return null;
}

/** 按中转 baseUrl 维护串行队尾与上次完成时间，同中转自动错峰，不同中转并行不阻塞 */
const relayTail = new Map<string, Promise<unknown>>();
const relayLastDone = new Map<string, number>();

export async function scheduleOnRelay<T>(
  baseUrl: string,
  task: () => Promise<T>,
  minGapMs = 1200,
): Promise<T> {
  const key = normalizeRelayKey(baseUrl) || "__default__";
  const prev = relayTail.get(key) ?? Promise.resolve();
  let releaseNext!: () => void;
  const current = new Promise<void>((resolve) => {
    releaseNext = resolve;
  });
  const chained = prev.then(() => current);
  relayTail.set(key, chained);

  await prev.catch(() => {});
  try {
    const last = relayLastDone.get(key) ?? 0;
    const wait = minGapMs - (Date.now() - last);
    if (wait > 0) {
      await new Promise((r) => setTimeout(r, wait));
    }
    return await task();
  } finally {
    relayLastDone.set(key, Date.now());
    releaseNext();
    if (relayTail.get(key) === chained) {
      relayTail.delete(key);
    }
  }
}
