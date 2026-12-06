// 角色状态：只存"会变的东西"（称呼、态度、已知、未决），不存口癖。
// 每轮注入一段覆盖式锚点，长对话里角色才不会越聊越不像。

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
  stance?: string;
  known?: string[];
  pending?: string[];
}

export function applyStateDiff(state: CharacterState, diff: StateDiff, now = Date.now()): CharacterState {
  return {
    ...state,
    address: diff.address?.trim() ? diff.address.trim().slice(0, MAX_FIELD) : state.address,
    stance: diff.stance?.trim() ? diff.stance.trim().slice(0, MAX_FIELD) : state.stance,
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

  for (const [cardId, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (!knownCardIds.includes(cardId)) {
      errors.push(`未知角色：${cardId}`);
      continue;
    }
    if (typeof value !== "object" || value === null) {
      errors.push(`${cardId} 的状态不是对象`);
      continue;
    }
    const record = value as Record<string, unknown>;
    diffs[cardId] = {
      address: typeof record.address === "string" ? record.address : undefined,
      stance: typeof record.stance === "string" ? record.stance : undefined,
      known: cleanList(record.known),
      pending: cleanList(record.pending),
    };
  }
  return { diffs, errors };
}

/** 覆盖式锚点块：每个角色一段，总长受字数预算约束 */
export function buildAnchorBlock(states: readonly CharacterState[], maxCharsPerCharacter = 120): string {
  if (states.length === 0) return "";
  const lines = states.map((state) => {
    const parts = [
      `${state.name}：称 {{user}} 为「${state.address}」`,
      `态度：${state.stance}`,
    ];
    if (state.known.length > 0) parts.push(`已知：${state.known.join("；")}`);
    if (state.pending.length > 0) parts.push(`未决：${state.pending.join("；")}`);

    let text = parts.join("；");
    while (text.length > maxCharsPerCharacter && state.known.length > 1) {
      state = { ...state, known: state.known.slice(0, -1) };
      const kept = [`${state.name}：称 {{user}} 为「${state.address}」`, `态度：${state.stance}`, `已知：${state.known.join("；")}`];
      if (state.pending.length > 0) kept.push(`未决：${state.pending.join("；")}`);
      text = kept.join("；");
    }
    if (text.length > maxCharsPerCharacter) text = `${text.slice(0, maxCharsPerCharacter - 1)}…`;
    return `- ${text}`;
  });
  return `【在场角色】\n${lines.join("\n")}`;
}
