// 角色状态：只存"会变的东西"（称呼、态度、已知、未决），不存口癖。
// 每轮注入一段覆盖式锚点，长对话里角色才不会越聊越不像。

import { pickKey } from "../jsonPick.ts";

export interface CharacterState {
  cardId: string;
  name: string;
  /** 对 {{user}} 的称呼 */
  address: string;
  /** 当前态度，如"戒备 / 试探 / 松动" */
  stance: string;
  /** 已知事实：最多保留 3 条 */
  known: string[];
  /** 未决之事：最多保留 2 条 */
  pending: string[];
  updatedAt: number;
}

export const MAX_KNOWN = 3;
export const MAX_PENDING = 2;
const MAX_FIELD = 40;

export function emptyState(cardId: string, name: string, now = Date.now()): CharacterState {
  return { cardId, name, address: "你", stance: "初次见面", known: [], pending: [], updatedAt: now };
}

function cleanList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim().slice(0, MAX_FIELD))
    .filter(Boolean);
}

function mergeList(base: string[], incoming: string[], max: number): string[] {
  const merged = [...incoming, ...base].map((item) => item.trim().slice(0, MAX_FIELD)).filter(Boolean);
  return [...new Set(merged)].slice(0, max);
}

export interface StateDiff {
  address?: string;
  known?: string[];
  pending?: string[];
}

/** stance 不再由模型写（N2 第 1 节）：自由文字的「态度」被人物档位取代 */
export function applyStateDiff(state: CharacterState, diff: StateDiff, now = Date.now()): CharacterState {
  return {
    ...state,
    address: diff.address?.trim() ? diff.address.trim().slice(0, MAX_FIELD) : state.address,
    known: diff.known ? mergeList(state.known, diff.known, MAX_KNOWN) : state.known,
    pending: diff.pending ? mergeList(state.pending, diff.pending, MAX_PENDING) : state.pending,
    updatedAt: now,
  };
}

export interface ParseStateResult {
  diffs: Record<string, StateDiff>;
  errors: string[];
}

/** 模型只输出 JSON diff，代码负责合并，避免它自由续写记忆 */
export function parseStateDiff(raw: string, knownCardIds: readonly string[]): ParseStateResult {
  const diffs: Record<string, StateDiff> = {};
  const errors: string[] = [];
  const cleaned = raw.replace(/```(?:json)?/gi, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end <= start) return { diffs, errors: ["没有找到 JSON 对象"] };

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned.slice(start, end + 1));
  } catch (error) {
    return { diffs, errors: [`JSON 解析失败：${(error as Error).message}`] };
  }
  if (typeof parsed !== "object" || parsed === null) return { diffs, errors: ["结果不是对象"] };

  // R17：模型可能把 states 写成「角色状态」；没有容器时按旧格式（顶层就是 id → 字段）解析
  const container = pickKey(parsed, ["states", "角色状态", "状态"]);
  const entries: Array<[string, unknown]> =
    container && typeof container === "object" && !Array.isArray(container)
      ? Object.entries(container as Record<string, unknown>)
      : Object.entries(parsed as Record<string, unknown>);
  const skip = new Set([
    "people", "人物补全", "人物", "补全",
    "bonds", "关系变化", "关系", "好感变化", "bond",
    "agenda", "议程", "幕后动向", "动向",
    "states", "角色状态", "状态",
  ]);

  for (const [cardId, value] of entries) {
    // 同一份 JSON 里还带着 people / bonds / agenda，不是角色状态，跳过
    if (skip.has(cardId)) continue;
    if (!knownCardIds.includes(cardId)) {
      errors.push(`未知角色：${cardId}`);
      continue;
    }
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      errors.push(`${cardId} 的状态不是对象`);
      continue;
    }
    const record = value as Record<string, unknown>;
    const address = pickKey(record, ["address", "称呼"]);
    diffs[cardId] = {
      address: typeof address === "string" ? address : undefined,
      known: cleanList(pickKey(record, ["known", "已知"])),
      pending: cleanList(pickKey(record, ["pending", "未决"])),
    };
  }
  return { diffs, errors };
}

/** 覆盖式锚点块：每个角色一段，总长受字数预算约束 */
export function buildAnchorBlock(states: readonly CharacterState[], maxCharsPerCharacter = 120): string {
  if (states.length === 0) return "";
  const lines = states.map((state) => {
    const render = (s: CharacterState, withStance: boolean) => {
      const parts = [`${s.name}：称 {{user}} 为「${s.address}」`];
      // stance 不再由模型写（N2 第 1 节），旧数据里还有就照旧带上
      if (withStance && s.stance) parts.push(`态度：${s.stance}`);
      if (s.known.length > 0) parts.push(`已知：${s.known.join("；")}`);
      if (s.pending.length > 0) parts.push(`未决：${s.pending.join("；")}`);
      return parts.join("；");
    };
    let text = render(state, true);
    // 超预算：先丢「态度」，再逐条丢「已知」
    if (text.length > maxCharsPerCharacter) text = render(state, false);
    let known = state.known;
    while (text.length > maxCharsPerCharacter && known.length > 1) {
      known = known.slice(0, -1);
      text = render({ ...state, known }, false);
    }
    if (text.length > maxCharsPerCharacter) text = `${text.slice(0, maxCharsPerCharacter - 1)}…`;
    return `- ${text}`;
  });
  return `【在场角色】\n${lines.join("\n")}`;
}
