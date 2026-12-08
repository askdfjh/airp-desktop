// 舞台状态：把一次抽取的舞台落成会话级「局势」，由代码注入、由辅助模型刷新。
// 主模型不产出这些字段，只读到一段薄锚点（资源存量 / 压力档位 / 场上筹码）。
// 与 characterState 同一套手法：只存"会变的东西"，只输出 diff，代码负责合并与夹取。

import type { SessionDraw } from "./draw.ts";

export interface StageState {
  stageId: string;
  stageLabel: string;
  /** 核心资源名，如「退休金与体检名额」 */
  currency: string;
  /** 核心资源存量 0-100：越高越充裕 */
  resource: number;
  /** 生存压力 0-100：越高越紧 */
  pressure: number;
  /** 该舞台的生存压力条目（固定文案，锚点里只点出最紧的一条） */
  pressureNotes: string[];
  /** 场上还能用的交易筹码（≤3） */
  chips: string[];
  updatedAt: number;
}

export const CHIP_LIMIT = 3;
export const FIELD_LIMIT = 40;
/** 单次刷新允许的资源/压力变动幅度：防止辅助模型一轮把局势推到底 */
export const DELTA_LIMIT = 15;

export function seedStageState(draw: SessionDraw, now = Date.now()): StageState {
  return {
    stageId: draw.stage.id,
    stageLabel: draw.stage.label,
    currency: draw.stage.currency,
    resource: 50,
    pressure: 50,
    pressureNotes: draw.stage.pressures.slice(0, 3),
    chips: draw.stage.chips.slice(0, 2).map((chip) => chip.slice(0, FIELD_LIMIT)),
    updatedAt: now,
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/** 资源档位的说法（写进锚点，比裸数字好读） */
export function resourceWords(value: number): string {
  if (value >= 75) return "充裕";
  if (value >= 45) return "勉强够用";
  if (value >= 20) return "吃紧";
  return "快见底";
}

export function pressureWords(value: number): string {
  if (value >= 75) return "已经压到眼前";
  if (value >= 45) return "正在逼近";
  if (value >= 20) return "暂时缓着";
  return "眼下松了";
}

/** 覆盖式锚点：一段话，预算约 160 字，超出先丢筹码、再截断 */
export function buildStageAnchor(state: StageState, maxChars = 160): string {
  if (!state.stageLabel) return "";
  const tightest = state.pressureNotes[0] ?? "";
  const head = `【局势】${state.stageLabel}｜核心资源「${state.currency}」${resourceWords(state.resource)}（${Math.round(state.resource)}/100）`;
  const pressureLine = tightest
    ? `生存压力：${tightest}（${Math.round(state.pressure)}/100，${pressureWords(state.pressure)}）`
    : `生存压力：${Math.round(state.pressure)}/100，${pressureWords(state.pressure)}`;
  const chipsLine =
    state.chips.length > 0 ? `场上筹码：${state.chips.join("、")}` : "场上筹码：手里暂时没有可动的东西";
  const lines = [head, pressureLine, chipsLine];
  let text = lines.join("\n");
  if (text.length > maxChars && state.chips.length > 0) text = lines.slice(0, 2).join("\n");
  if (text.length > maxChars) text = text.slice(0, maxChars - 1) + "…";
  return `${text}\n要求：正文里的资源流向、压力和筹码归属要与这条局势一致，不要凭空另起一套经济或权力设定。`;
}

function pick<T>(pool: readonly T[], rng: () => number): T {
   return pool[Math.floor(rng() * pool.length)];
}

/**
 * 局势事件：代码按当前状态渲染出一条可选的"世界异动"，
 * 替代让主模型即兴编事件——异动必须从资源/压力/筹码里长出来。
 */
export function buildStageEventLine(state: StageState, rng: () => number = Math.random): string {
  const variants: string[] = [];
  const tightest = state.pressureNotes[0];
  if (state.currency) {
    variants.push(
      `【局势事件·${state.currency}】${state.currency}在这一带的价码被重新估价，手上有货的人开始改口风，原本谈妥的事被往后拖了一手。`,
    );
  }
  if (tightest) {
    variants.push(
      `【局势事件·压力】「${tightest}」这条压力又压紧了一层，最先受影响的不是主角，而是靠它吃饭的那几个人。`,
    );
  }
  if (state.chips.length > 0) {
    const chip = pick(state.chips, rng);
    variants.push(
      `【局势事件·筹码】${chip}被摆上了台面，有人在试探谁愿意接——接的人要付出代价，不接的人会被记一笔。`,
    );
  }
  if (variants.length === 0) return "";
  return `${pick(variants, rng)}（可作为本段剧情的新进展或转折自然引出，不必强行出现）`;
}

export interface StageDiff {
  resourceDelta?: number;
  pressureDelta?: number;
  chipsAdd?: string[];
  chipsLose?: string[];
}

export interface ParseStageDiffResult {
  diff?: StageDiff;
  error?: string;
}

function numberField(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function textList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim().slice(0, FIELD_LIMIT))
    .filter(Boolean);
}

/** 辅助模型只输出 diff；多余字段一律丢弃，避免它自由续写世界 */
export function parseStageDiff(raw: string): ParseStageDiffResult {
  const cleaned = raw.replace(/```(?:json)?/gi, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end <= start) return { error: "没有找到 JSON 对象" };
  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned.slice(start, end + 1));
  } catch (error) {
    return { error: `JSON 解析失败：${(error as Error).message}` };
  }
  if (typeof parsed !== "object" || parsed === null) return { error: "结果不是对象" };
  const record = parsed as Record<string, unknown>;
  const diff: StageDiff = {
    resourceDelta: numberField(record.resourceDelta),
    pressureDelta: numberField(record.pressureDelta),
    chipsAdd: textList(record.chipsAdd),
    chipsLose: textList(record.chipsLose),
  };
  if (
    diff.resourceDelta === undefined &&
    diff.pressureDelta === undefined &&
    (diff.chipsAdd?.length ?? 0) === 0 &&
    (diff.chipsLose?.length ?? 0) === 0
  ) {
    return { diff: undefined };
  }
  return { diff };
}

export function applyStageDiff(state: StageState, diff: StageDiff, now = Date.now()): StageState {
  const resource = diff.resourceDelta
    ? clamp(state.resource + clamp(diff.resourceDelta, -DELTA_LIMIT, DELTA_LIMIT), 0, 100)
    : state.resource;
  const pressure = diff.pressureDelta
    ? clamp(state.pressure + clamp(diff.pressureDelta, -DELTA_LIMIT, DELTA_LIMIT), 0, 100)
    : state.pressure;
  let chips = state.chips;
  if (diff.chipsLose?.length) {
    const lost = new Set(diff.chipsLose);
    chips = chips.filter((chip) => !lost.has(chip));
  }
  if (diff.chipsAdd?.length) {
    const merged = [...chips, ...diff.chipsAdd].filter((chip, index, all) => all.indexOf(chip) === index);
    chips = merged.slice(0, CHIP_LIMIT);
  }
  if (resource === state.resource && pressure === state.pressure && chips === state.chips) {
    return state;
  }
  return { ...state, resource, pressure, chips, updatedAt: now };
}

export interface StagePrompt {
  system: string;
  user: string;
}

export function buildStageStatePrompt(state: StageState, recentText: string): StagePrompt {
  const system = `你是故事世界局势记录器。只输出一个 JSON 对象，不要任何解释。
规则：
1. 字段只能是：resourceDelta（核心资源存量变化，整数，-15 到 15）、pressureDelta（生存压力变化，整数，-15 到 15）、chipsAdd（新增筹码字符串数组，最多 2 条）、chipsLose（失效筹码字符串数组，必须与现有筹码逐字相同）。
2. 没变化的字段不要写；什么都没变化就输出 {}。
3. 资源与压力是 0-100 的指数，不要输出绝对值，只输出变化量。
4. 变化必须有正文里的具体事件支撑（花了钱、拿到东西、被逼到墙角、危机过去），不许无凭据地调数字。
5. chipsAdd 只写正文里确实出现的可交易东西，每条不超过 20 字。`;
  const tightest = state.pressureNotes[0];
  const user = `【当前局势】
舞台：${state.stageLabel}（核心资源：${state.currency}）
核心资源存量：${Math.round(state.resource)}/100
生存压力：${Math.round(state.pressure)}/100${tightest ? `（最紧的一条：${tightest}）` : ""}
场上筹码：${state.chips.length > 0 ? state.chips.join("、") : "（无）"}

【最近对话】
${recentText}

只输出形如 {"resourceDelta":-5,"pressureDelta":3,"chipsAdd":["…"],"chipsLose":["…"]} 的 JSON。`;
  return { system, user };
}

/** 开局硬约束：稿子要落在抽到的舞台上，而不是"普通人遇上普通事" */
export function formatStageOpeningBrief(draw: SessionDraw): string {
  const lines = [
    "【本次舞台·硬约束】",
    `- 舞台：${draw.stage.label}（核心资源：${draw.stage.currency}）`,
    `- 生存压力：${draw.stage.pressures.join("；")}`,
    `- 可动筹码：${draw.stage.chips.join("、")}`,
  ];
  if (draw.mechanics.length > 0) {
    lines.push(`- 机制：${draw.mechanics.map((m) => `${m.label}（${m.effect}）`).join("；")}`);
  }
  lines.push(
    "要求：第一幕必须落在这个舞台的具体资源与压力上——谁在争什么、谁被什么逼着，都要能对上；不要写成泛化的陌生城市日常。后续资源与压力的变化由【局势】锚点给出。",
  );
  return lines.join("\n");
}

/** 开局用户消息里的短指令：只点舞台与核心矛盾，不重复整份约束 */
export function stageOpeningDirective(draw: SessionDraw): string {
  const tightest = draw.stage.pressures[0] ?? "眼下的处境";
  return `\n\n【舞台】以「${draw.stage.label}」开篇，第一处张力围绕「${draw.stage.currency}」与「${tightest}」展开。`;
}

export interface StageRefreshResult {
  state: StageState;
  changed: boolean;
  error?: string;
}

export async function refreshStageState(params: {
  state: StageState;
  recentText: string;
  complete: (system: string, user: string) => Promise<string>;
  save: (state: StageState) => Promise<void>;
}): Promise<StageRefreshResult> {
  const prompt = buildStageStatePrompt(params.state, params.recentText);
  let raw = "";
  try {
    raw = await params.complete(prompt.system, prompt.user);
  } catch (error) {
    return { state: params.state, changed: false, error: `局势刷新失败：${(error as Error).message}` };
  }
  const parsed = parseStageDiff(raw);
  if (!parsed.diff) return { state: params.state, changed: false, error: parsed.error };
  const next = applyStageDiff(params.state, parsed.diff);
  if (next === params.state) return { state: params.state, changed: false };
  await params.save(next);
  return { state: next, changed: true };
}
