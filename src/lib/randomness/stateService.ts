// 角色状态刷新：每若干轮让模型输出 JSON diff，代码合并后交给调用方落库。
// 只记录"变的东西"，不写口癖、外貌、说话方式。

import { applyStateDiff, parseStateDiff, type CharacterState } from "./characterState.ts";

export interface StatePrompt {
  system: string;
  user: string;
}

export function buildStatePrompt(states: readonly CharacterState[], recentText: string): StatePrompt {
  const system = `你是角色状态记录器。只输出一个 JSON 对象，不要任何解释。
规则：
1. key 必须是给定的角色 id，不得新增角色。
2. 只记录本轮之后发生变化的字段，没变化就不要写。
3. 字段只能是：address（对 {{user}} 的称呼）、stance（当前态度）、known（已知事实数组）、pending（未决之事数组）。
4. known 最多 3 条、pending 最多 2 条，每条不超过 40 字。
5. 禁止记录口癖、外貌、说话风格、比喻。`;

  const roster = states
    .map((state) => {
      const bits = [`id=${state.cardId}`, `名字=${state.name}`, `称呼=${state.address}`, `态度=${state.stance}`];
      if (state.known.length > 0) bits.push(`已知=${state.known.join("、")}`);
      if (state.pending.length > 0) bits.push(`未决=${state.pending.join("、")}`);
      return `- ${bits.join("；")}`;
    })
    .join("\n");

  const user = `【角色现状】\n${roster}\n\n【最近对话】\n${recentText}\n\n只输出形如 {"角色id":{"stance":"…","known":["…"]}} 的 JSON。`;
  return { system, user };
}

export interface RefreshResult {
  states: CharacterState[];
  changed: CharacterState[];
  errors: string[];
}

export async function refreshCharacterStates(params: {
  states: readonly CharacterState[];
  recentText: string;
  complete: (system: string, user: string) => Promise<string>;
  save: (changed: CharacterState[]) => Promise<void>;
}): Promise<RefreshResult> {
  if (params.states.length === 0) return { states: [], changed: [], errors: [] };

  const prompt = buildStatePrompt(params.states, params.recentText);
  let raw = "";
  try {
    raw = await params.complete(prompt.system, prompt.user);
  } catch (error) {
    return { states: [...params.states], changed: [], errors: [`状态刷新失败：${(error as Error).message}`] };
  }

  const ids = params.states.map((state) => state.cardId);
  const parsed = parseStateDiff(raw, ids);
  if (Object.keys(parsed.diffs).length === 0) {
    return { states: [...params.states], changed: [], errors: parsed.errors };
  }

  const changed: CharacterState[] = [];
  const next = params.states.map((state) => {
    const diff = parsed.diffs[state.cardId];
    if (!diff) return state;
    const updated = applyStateDiff(state, diff);
    changed.push(updated);
    return updated;
  });

  if (changed.length > 0) await params.save(changed);
  return { states: next, changed, errors: parsed.errors };
}
