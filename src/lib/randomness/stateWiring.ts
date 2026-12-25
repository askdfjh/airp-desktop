// 角色状态 + 人物心思的运行时接线：从库读 → 调模型拿 diff → 合并 → 落库。
// N2a：同一份请求顺带补全人物心思（缺 identity / want / refusal 的人）。

import { loadCharacterStates, loadStageState, saveCharacterStates, saveStageState } from "@/lib/db";
import { streamChat } from "@/providers";
import { refreshCharacterStates, type AgendaRequest, type BondRequest, type RefreshResult } from "./stateService.ts";
import { refreshStageState, type StageState } from "./stageState.ts";
import type { PeopleState, ProviderType } from "@/types";

export interface StateRefreshProvider {
  type?: ProviderType;
  baseUrl: string;
  apiKey: string;
  protocol?: "openai" | "anthropic" | "gemini";
  thinkingParam?: "auto" | "send" | "omit";
}

const RATE_LIMIT_RE = /429|rate.?limit|too many|quota|限流|请求过于频繁/i;

/** 单次 429 退避保护：首次命中 429 等 6 秒重试一次，再次命中则静默跳过（返回空串，绝不打断正文体验） */
async function collectWithRateBackoff(
  runOnce: () => Promise<string>,
  tag: string,
): Promise<string> {
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      return await runOnce();
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      if (RATE_LIMIT_RE.test(msg)) {
        if (attempt === 1) {
          console.warn(`[${tag}] 命中中转限流 429，退避 6s 后重试一次`);
          await new Promise((r) => setTimeout(r, 6000));
          continue;
        }
        console.warn(`[${tag}] 重试仍命中 429，本轮静默跳过`);
        return "";
      }
      throw error;
    }
  }
  return "";
}

export async function refreshStatesForTurn(params: {
  sessionId: string;
  recentText: string;
  model: string;
  provider: StateRefreshProvider;
  /** 人物表（sessions.people）：有缺心思的主要角色时顺带补全 */
  people?: PeopleState;
  /** 可升格的泛称（默认留空，保持主要角色来自角色池/卷纲） */
  promote?: readonly string[];
  /** 这一段出场的人 + 最近几轮正文（交流意愿与敌意评估及 quote 校验） */
  bond?: BondRequest;
  /** N2 第 4 节：议程推进（阶段 / 轮次 / 台前的人） */
  agenda?: AgendaRequest;
  turn?: number;
  /** 人物表落库：由调用方写 sessions.people */
  savePeople?: (people: PeopleState) => Promise<void>;
}): Promise<RefreshResult> {
  const states = await loadCharacterStates(params.sessionId);
  const pendingFill = (params.people?.people ?? []).some(
    (p) => p.role !== "minor" && (!p.identity || !p.want || !p.refusal),
  );
  if (
    states.length === 0 &&
    !pendingFill &&
    (params.promote?.length ?? 0) === 0 &&
    (params.bond?.castNames.length ?? 0) === 0 &&
    !params.agenda
  ) {
    return { states: [], changed: [], errors: [] };
  }

  return refreshCharacterStates({
    states,
    recentText: params.recentText,
    people: params.people,
    promote: params.promote,
    bond: params.bond,
    agenda: params.agenda,
    turn: params.turn,
    save: (changed) => saveCharacterStates(params.sessionId, changed),
    savePeople: params.savePeople,
    complete: (system, user) =>
      collectWithRateBackoff(async () => {
        let raw = "";
        for await (const chunk of streamChat({
          provider: params.provider,
          model: params.model,
          messages: [
            { role: "system", content: system },
            { role: "user", content: user },
          ],
          thinking: false,
          params: { temperature: 0.25, max_tokens: 2400 },
          options: { thinkingParam: params.provider.thinkingParam === "omit" ? "omit" : "send" },
        })) {
          raw += chunk.content;
        }
        return raw;
      }, "state"),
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
  provider: StateRefreshProvider;
}): Promise<{ state: StageState | null; changed: boolean }> {
  const state = await loadStageState(params.sessionId);
  if (!state) return { state: null, changed: false };

  const result = await refreshStageState({
    state,
    recentText: params.recentText,
    save: (next) => saveStageState(params.sessionId, next),
    complete: (system, user) =>
      collectWithRateBackoff(async () => {
        let raw = "";
        for await (const chunk of streamChat({
          provider: params.provider,
          model: params.model,
          messages: [
            { role: "system", content: system },
            { role: "user", content: user },
          ],
          thinking: false,
          params: { temperature: 0.2, max_tokens: 1200 },
          options: { thinkingParam: params.provider.thinkingParam === "omit" ? "omit" : "send" },
        })) {
          raw += chunk.content;
        }
        return raw;
      }, "stage"),
  });
  if (result.error) console.warn("[stage] 局势刷新失败:", result.error);
  return { state: result.state, changed: result.changed };
}
