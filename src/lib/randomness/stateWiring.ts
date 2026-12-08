// 角色状态 + 舞台局势的运行时接线：从库读 → 调模型拿 diff → 合并 → 落库。

import { loadCharacterStates, loadStageState, saveCharacterStates, saveStageState } from "@/lib/db";
import { chatStream } from "@/providers/openai";
import { refreshCharacterStates, type RefreshResult } from "./stateService.ts";
import { refreshStageState, type StageState } from "./stageState.ts";

export async function refreshStatesForTurn(params: {
  sessionId: string;
  recentText: string;
  model: string;
  provider: { baseUrl: string; apiKey: string };
}): Promise<RefreshResult> {
  const states = await loadCharacterStates(params.sessionId);
  if (states.length === 0) return { states: [], changed: [], errors: [] };

  return refreshCharacterStates({
    states,
    recentText: params.recentText,
    save: (changed) => saveCharacterStates(params.sessionId, changed),
    complete: async (system, user) => {
      let raw = "";
      for await (const chunk of chatStream(
        [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
        params.model,
        params.provider.baseUrl,
        params.provider.apiKey,
        false,
        undefined,
        undefined,
        { temperature: 0.3, max_tokens: 400 },
      )) {
        raw += chunk.content;
      }
      return raw;
    },
  });
}

/**
 * 舞台局势刷新：只在有舞台状态的会话（随机开局）里跑。
 * 和角色状态同一节奏、同一手法，但输出只有资源/压力/筹码的 diff——
 * 主模型从不产出这些字段，只读写完之后的那段锚点。
 */
export async function refreshStageForTurn(params: {
  sessionId: string;
  recentText: string;
  model: string;
  provider: { baseUrl: string; apiKey: string };
}): Promise<{ state: StageState | null; changed: boolean }> {
  const state = await loadStageState(params.sessionId);
  if (!state) return { state: null, changed: false };

  const result = await refreshStageState({
    state,
    recentText: params.recentText,
    save: (next) => saveStageState(params.sessionId, next),
    complete: async (system, user) => {
      let raw = "";
      for await (const chunk of chatStream(
        [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
        params.model,
        params.provider.baseUrl,
        params.provider.apiKey,
        false,
        undefined,
        undefined,
        { temperature: 0.2, max_tokens: 160 },
      )) {
        raw += chunk.content;
      }
      return raw;
    },
  });
  if (result.error) console.warn("[stage] 局势刷新失败:", result.error);
  return { state: result.state, changed: result.changed };
}
