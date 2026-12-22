import type { ProviderConfig, ProviderType } from "@/types";
import { getPreset } from "@/lib/providerPresets";
import { applyProviderSmartDefaults, pickProbeModel, reconcileFetchedModels } from "@/lib/smartDefaults";
import { classifyChatError, type ChatErrorInfo } from "@/lib/friendlyError";
import { fetchModelsFor, streamChat } from "@/providers";
import { useProviderStore } from "@/stores/providerStore";
import { useSessionStore } from "@/stores/sessionStore";
import { useUIStore } from "@/stores/uiStore";

/** 清理已失效模型在自定义场景分析模型和会话绑定模型里的残留引用 */
export function syncRemovedModelReferences(params: {
  providerId: string;
  activeProviderId: string | null;
  removedModels: string[];
  validModels: string[];
  fallbackModel: string;
}): void {
  const { providerId, activeProviderId, removedModels, validModels, fallbackModel } = params;
  if (removedModels.length === 0 || validModels.length === 0) return;

  const removedSet = new Set(removedModels);
  const validSet = new Set(validModels);
  const ui = useUIStore.getState();
  const fm = ui.formatModel;
  if (fm.mode === "custom" && fm.providerId === providerId && fm.model && !validSet.has(fm.model)) {
    ui.setFormatModel({ ...fm, model: fallbackModel });
  }

  const ss = useSessionStore.getState();
  for (const s of ss.sessions) {
    const belongsToProvider = s.providerId === providerId || (!s.providerId && activeProviderId === providerId);
    if (belongsToProvider && s.model && removedSet.has(s.model) && fallbackModel) {
      ss.updateSessionModel(s.id, providerId, fallbackModel);
    }
  }
}

/**
 * 首次连接流程（规范 UI2-2）：把“验证密钥 → 挑模型 → 试写 → 保存”串成一个原子操作。
 * 只有全部成功才写入 providerStore，不留半成品。
 *
 * 连接页（ConnectAI）是唯一调用方，onStep 驱动三项进度打勾。
 */
export type ConnectStep = "key" | "model" | "test";
export type ConnectStepStatus = "running" | "done";

export interface ConnectSuccess {
  ok: true;
  providerId: string;
  /** 选定的正文模型 */
  model: string;
  /** 后台场景分析用的快速模型（可能为空 = 跟随正文模型） */
  fastModel?: string;
}
export interface ConnectFailure {
  ok: false;
  error: ChatErrorInfo;
}
export type ConnectResult = ConnectSuccess | ConnectFailure;

export interface ConnectProviderInput {
  type: ProviderType;
  apiKey: string;
  /** 自定义地址必填；预设服务不传（用预设 baseUrl） */
  baseUrl?: string;
  /** 拉不到模型列表时用户手填的模型名（UR4）：跳过自动挑选，直接试写 */
  manualModel?: string;
}

/** 规范 UI2-2：密钥去掉首尾空白、换行和误粘贴的 “Bearer ” 前缀 */
function normalizeApiKey(raw: string): string {
  let k = (raw ?? "").replace(/[\r\n]+/g, " ").trim();
  k = k.replace(/^Bearer\s+/i, "").trim();
  return k;
}

/** baseUrl 去首尾空白与末尾斜杠 */
function normalizeBaseUrl(raw: string): string {
  return (raw ?? "").trim().replace(/\/+$/, "");
}

/** 已带 OpenAI 兼容后缀的地址不再自动补 /v1 */
const API_SUFFIX_RE = /\/(v1|v1beta\/openai|api\/v1|v4)$/i;
function candidateUrls(rawUrl: string): string[] {
  const url = normalizeBaseUrl(rawUrl);
  if (!url) return [];
  // 规范 UI2-2：自定义地址先按原样试，失败后再自动补 /v1 重试一次
  return API_SUFFIX_RE.test(url) ? [url] : [url, `${url}/v1`];
}

/** 从错误文本里取 HTTP 状态码（http_fetch: “HTTP 401: ...”；浏览器 fetch: “获取模型列表失败 401: ...”） */
function statusFromError(text: string): number | undefined {
  const m = text.match(/(?:HTTP|API error|获取模型列表失败)\s+(\d{3})/i);
  return m ? Number(m[1]) : undefined;
}

function cancelled(): ChatErrorInfo {
  return { kind: "unknown", title: "已取消连接", detail: "", actions: [], raw: "aborted" };
}

/**
 * 第 1 步：检查密钥（拉模型列表）。
 * - 401/403 = 密钥不对或已失效，立即结束；
 * - 404 / 空列表 = 服务不支持 /models，不算失败，改用预设模型列表继续；
 * - 自定义地址失败时自动补 /v1 重试一次。
 */
async function checkKeyAndFetchModels(
  baseUrl: string,
  apiKey: string,
  protocol: ProviderConfig["protocol"],
  signal?: AbortSignal,
): Promise<{ ok: true; models: string[]; baseUrl: string } | { ok: false; error: ChatErrorInfo }> {
  const urls = candidateUrls(baseUrl);
  if (urls.length === 0) {
    return {
      ok: false,
      error: {
        kind: "unknown",
        title: "还差一个接口地址",
        detail: "自定义服务需要填写接口地址（通常以 /v1 结尾）。",
        actions: ["reenterKey"],
        raw: "empty base url",
      },
    };
  }

  let lastError: unknown = null;
  for (let i = 0; i < urls.length; i++) {
    const url = urls[i];
    let models: string[];
    try {
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      models = await fetchModelsFor({ baseUrl: url, apiKey, protocol }, signal);
      // 拉到了：空列表 = 不支持 /models，用预设模型继续
      return { ok: true, models, baseUrl: url };
    } catch (e) {
      if (signal?.aborted) return { ok: false, error: cancelled() };
      const msg = e instanceof Error ? e.message : String(e);
      const status = statusFromError(msg);
      // 密钥错误立即结束（补 /v1 也不会变好）
      if (status === 401 || status === 403) {
        return { ok: false, error: classifyChatError(msg, { hasImages: false }) };
      }
      if (i < urls.length - 1) {
        lastError = e;
        continue; // 还有兜底地址（补 /v1）可试
      }
      // 最后一次尝试：404 = 服务不支持 /models，不算失败，用预设模型继续
      if (status === 404) return { ok: true, models: [], baseUrl: url };
      const text = lastError instanceof Error ? lastError.message : String(lastError ?? msg);
      return { ok: false, error: classifyChatError(text, { hasImages: false }) };
    }
  }
  return { ok: false, error: classifyChatError(String(lastError ?? ""), { hasImages: false }) };
}

/**
 * 第 3 步：试写一句（规范 UI2-2）。
 * messages 只有“请只回复：好”，max_tokens 8，20 秒超时；收到任何内容即成功。
 */
async function testWrite(
  baseUrl: string,
  apiKey: string,
  model: string,
  providerType: ProviderType,
  protocol: ProviderConfig["protocol"],
  signal?: AbortSignal,
): Promise<{ ok: true } | { ok: false; error: ChatErrorInfo }> {
  const run = async (url: string): Promise<void> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20_000);
    const onOuterAbort = () => controller.abort();
    signal?.addEventListener("abort", onOuterAbort);
    try {
      let got = false;
      for await (const chunk of streamChat({
        provider: { type: providerType, baseUrl: url, apiKey, protocol },
        model,
        messages: [{ role: "user", content: "请只回复：好" }],
        thinking: false, // 最小请求：不开思考
        signal: controller.signal,
        params: { max_tokens: 64 },
        options: { thinkingParam: "send" },
      })) {
        if (chunk.content || chunk.thinking) {
          got = true;
          break;
        }
      }
      if (!got) throw new Error("服务没有返回任何内容");
    } catch (e) {
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      // 20 秒超时（内部 abort）转成人话，交给网络类错误
      if (e instanceof DOMException || (e instanceof Error && e.name === "AbortError")) {
        throw new Error("请求超时（20 秒没有响应）");
      }
      throw e;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onOuterAbort);
    }
  };

  const urls = candidateUrls(baseUrl);
  let lastError: unknown = null;
  for (let i = 0; i < urls.length; i++) {
    try {
      await run(urls[i]);
      return { ok: true };
    } catch (e) {
      if (signal?.aborted) return { ok: false, error: cancelled() };
      if (i < urls.length - 1) {
        lastError = e;
        continue;
      }
      const msg = e instanceof Error ? e.message : String(e);
      return { ok: false, error: classifyChatError(msg, { hasImages: false, providerType }) };
    }
  }
  const msg = lastError instanceof Error ? lastError.message : String(lastError ?? "");
  return { ok: false, error: classifyChatError(msg, { hasImages: false, providerType }) };
}

/** 连接一个服务商：验证 → 挑模型 → 试写 → 保存（原子，规范 UI2-2） */
export async function connectProvider(
  input: ConnectProviderInput,
  onStep: (step: ConnectStep, status: ConnectStepStatus) => void,
  signal?: AbortSignal,
): Promise<ConnectResult> {
  const type = input.type;
  const apiKey = normalizeApiKey(input.apiKey);
  const preset = getPreset(type);
  const isCustom = type === "custom" || !preset;
  const protocol = preset?.protocol;
  const rawBaseUrl = normalizeBaseUrl(input.baseUrl ?? preset?.baseUrl ?? "");

  if (!apiKey) {
    return {
      ok: false,
      error: {
        kind: "key",
        title: "还没有粘贴密钥",
        detail: "先把官网创建的密钥粘贴到输入框里再试。",
        actions: ["reenterKey"],
        raw: "empty api key",
      },
    };
  }
  if (!rawBaseUrl) {
    return {
      ok: false,
      error: {
        kind: "unknown",
        title: "还差一个接口地址",
        detail: "自定义服务需要填写接口地址（通常以 /v1 结尾）。",
        actions: ["reenterKey"],
        raw: "empty base url",
      },
    };
  }

  // —— 第 1 步：检查密钥 ——
  onStep("key", "running");
  const keyCheck = await checkKeyAndFetchModels(rawBaseUrl, apiKey, protocol, signal);
  if (!keyCheck.ok) return { ok: false, error: keyCheck.error };
  onStep("key", "done");

  // —— 第 2 步：挑选模型（拉到的列表为空时用预设模型继续；仍为空则等用户手填，UR4） ——
  onStep("model", "running");
  const manual = input.manualModel?.trim();
  const modelList = manual
    ? [manual]
    : keyCheck.models.length > 0
      ? keyCheck.models
      : [...(preset?.models ?? [])];
  const draft: ProviderConfig = {
    id: "",
    name: preset?.name ?? "自定义服务",
    type,
    apiKey,
    baseUrl: keyCheck.baseUrl,
    models: modelList,
    visionModels: [],
    thinkingModels: preset ? [...preset.thinkingModels] : [],
    protocol,
  };
  const defaults = manual ? null : applyProviderSmartDefaults(draft);
  const model = manual ?? defaults?.activeModel ?? "";
  if (!model) {
    return {
      ok: false,
      error: {
        kind: "model",
        title: "没有挑到能写故事的模型",
        detail: "这个服务没有返回可用模型。可以换一个服务，或者在下面直接填模型名称。",
        actions: ["reenterKey"],
        raw: "no model available",
      },
    };
  }
  onStep("model", "done");

  // —— 第 3 步：确认可用 ——
  // 拉到了模型列表就说明密钥与地址都已通过校验，不再自动跑一次「试写」（用户要求：配完别自动测试，
  // 也别白花一次生成额度）。只有 /models 不可用、只能靠预设或手填模型时，才用一次最小试写兜底。
  onStep("test", "running");
  const skipProbe = !manual && keyCheck.models.length > 0;
  if (!skipProbe) {
    // 优先用 flash / mini 这类快速模型探测：中转站有 RPM 限制且正文模型更贵时，
    // 直接拿 deepseek-chat / gemini-pro 试写容易被限流或拒绝，导致密钥有效也进不去。
    const probeModel = manual ? manual : (defaults?.fastModel ?? pickProbeModel(modelList, model));
    let test = await testWrite(keyCheck.baseUrl, apiKey, probeModel, type, protocol, signal);
    // 快速模型不存在/不可用时，再退回正文模型试一次；限流与密钥错误不再补发，避免雪上加霜
    if (
      !test.ok &&
      !manual &&
      probeModel !== model &&
      (test.error.kind === "model" || test.error.kind === "unknown")
    ) {
      test = await testWrite(keyCheck.baseUrl, apiKey, model, type, protocol, signal);
    }
    if (!test.ok) return { ok: false, error: test.error };
  }
  onStep("test", "done");

  // —— 第 4 步：保存（只有到这里才写 store，规范 UI2-2） ——
  const store = useProviderStore.getState();
  const existing = store.providers.find((p) => p.type === type && p.baseUrl === keyCheck.baseUrl);
  let providerId: string;
  let finalModel = model;
  if (existing) {
    if (!manual && keyCheck.models.length > 0) {
      const reconciled = reconcileFetchedModels(existing, keyCheck.models, store.activeModel);
      finalModel = reconciled.nextActiveModel || store.activeModel || reconciled.nextModels[0] || model;
      store.updateProvider(existing.id, { apiKey, ...reconciled.patch });
      syncRemovedModelReferences({
        providerId: existing.id,
        activeProviderId: store.activeProviderId,
        removedModels: reconciled.removedModels,
        validModels: keyCheck.models,
        fallbackModel: finalModel,
      });
    } else {
      // 拉不到模型列表或手填模型时：仅更新密钥，手填模型补进列表（UR4）
      store.updateProvider(existing.id, manual && !existing.models.includes(manual)
        ? { apiKey, models: [...existing.models, manual] }
        : { apiKey });
    }
    providerId = existing.id;
  } else {
    providerId = crypto.randomUUID();
    const name = isCustom ? "自定义服务" : (preset?.name ?? "自定义服务");
    const newProvider: ProviderConfig = {
      id: providerId,
      name,
      type,
      apiKey,
      baseUrl: keyCheck.baseUrl,
      models: modelList,
      visionModels: [],
      thinkingModels: preset ? [...preset.thinkingModels] : [],
      protocol,
      fastModel: defaults?.fastModel,
    };
    store.addProvider(newProvider);
  }
  store.setActiveProvider(providerId);
  store.setActiveModel(finalModel);

  return { ok: true, providerId, model: finalModel, fastModel: defaults?.fastModel };
}
