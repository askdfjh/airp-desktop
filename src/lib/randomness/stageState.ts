// 舞台状态：把一次抽取的舞台落成会话级「局势/氛围」，由代码注入、由辅助模型刷新。
// 按配角套系（romance / life / power / thriller）区分措辞，避免情感与日常每轮被灌「生存压力 / 场上筹码」。
// 与 characterState 同一套手法：只存"会变的东西"，只输出 diff，代码负责合并与夹取。

import { defaultCastPackForStage, type CastPackId } from "./castPacks.ts";
import { selectStageFocus, type SessionDraw } from "./draw.ts";

export interface StageState {
  stageId: string;
  stageLabel: string;
  /** 本局实际生效的配角与措辞套系（兼容旧存档：省略时按 stageId 推默认套系） */
  castPack?: CastPackId;
  /** 本局主角频道（用于自动笔触与女频专属氛围层解析，兼容旧存档可缺省） */
  audience?: "male" | "female";
  /** 核心维度名，如「默契与分寸」「退休金与体检名额」 */
  currency: string;
  /** 核心余地/融洽度 0-100：越高越充裕/融洽 */
  resource: number;
  /** 现实压力/顾虑 0-100：越高越紧 */
  pressure: number;
  /** 该舞台的压力/顾虑条目（按本局 seed 洗牌排序，锚点取首位） */
  pressureNotes: string[];
  /** 场上关注点 / 牵动物件 / 筹码（≤3） */
  chips: string[];
  updatedAt: number;
}

export const CHIP_LIMIT = 3;
export const FIELD_LIMIT = 40;
/** 单次刷新允许的资源/压力变动幅度：防止辅助模型一轮把局势推到底 */
export const DELTA_LIMIT = 15;

export function resolveStatePack(state: Pick<StageState, "stageId" | "castPack">): CastPackId {
  return state.castPack ?? defaultCastPackForStage(state.stageId);
}

/** 按本局 seed 洗牌压力与抓手，避免同一舞台连开多局永远只取 pressures[0] 和 chips[0..1] */
export function seedStageState(draw: SessionDraw, now = Date.now()): StageState {
  const focus = selectStageFocus(draw);
  const audience = draw.protagonistGender === "female" ? "female" : draw.protagonistGender === "male" ? "male" : undefined;
  return {
    stageId: draw.stage.id,
    stageLabel: draw.stage.label,
    castPack: draw.castPack,
    ...(audience ? { audience } : {}),
    currency: draw.stage.currency,
    resource: 50,
    pressure: 50,
    pressureNotes: focus.pressures,
    chips: focus.chips.map((chip) => chip.slice(0, FIELD_LIMIT)),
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

function romanceResourceWords(value: number): string {
  if (value >= 75) return "自然融洽";
  if (value >= 45) return "正在磨合";
  if (value >= 20) return "略有隔阂";
  return "紧绷疏离";
}

function romancePressureWords(value: number): string {
  if (value >= 75) return "已摆在眼前";
  if (value >= 45) return "隐约浮现";
  if (value >= 20) return "暂时平缓";
  return "眼下轻松";
}

/** 给卷纲等后台提示词用的单行舞台摘要：按套系措辞，不再对情感/日常硬写「资源/压力/筹码」 */
export function formatStageSummary(state: Pick<StageState, "stageId" | "stageLabel" | "castPack" | "currency" | "resource" | "pressure" | "pressureNotes" | "chips">): string {
  if (!state.stageLabel) return "";
  const pack = resolveStatePack(state);
  if (pack === "romance") {
    return `${state.stageLabel}（核心牵绊「${state.currency}」${romanceResourceWords(state.resource)}；现实顾虑「${
      state.pressureNotes[0] ?? "相处变化"
    }」${romancePressureWords(state.pressure)}${state.chips.length > 0 ? `；近期牵动：${state.chips.join("、")}` : ""}）`;
  }
  if (pack === "life") {
    return `${state.stageLabel}（核心关注「${state.currency}」${resourceWords(state.resource)}；现实压力「${
      state.pressureNotes[0] ?? "日常变化"
    }」${pressureWords(state.pressure)}${state.chips.length > 0 ? `；手头抓手：${state.chips.join("、")}` : ""}）`;
  }
  return `${state.stageLabel}（资源「${state.currency}」${resourceWords(state.resource)}；压力「${
    state.pressureNotes[0] ?? "局势变动"
  }」${pressureWords(state.pressure)}${state.chips.length > 0 ? `；筹码：${state.chips.join("、")}` : ""}）`;
}

/** 覆盖式锚点：一段话，预算约 160 字，超出先丢末行、再截断 */
export function buildStageAnchor(state: StageState, maxChars = 160): string {
  if (!state.stageLabel) return "";
  const pack = resolveStatePack(state);
  const tightest = state.pressureNotes[0] ?? "";
  const r = Math.round(state.resource);
  const p = Math.round(state.pressure);

  let lines: string[];
  let footer: string;

  if (pack === "romance") {
    const head = `【氛围】${state.stageLabel}｜「${state.currency}」${romanceResourceWords(state.resource)}（${r}/100）`;
    const pressureLine = tightest
      ? `现实顾虑：${tightest}（${p}/100，${romancePressureWords(state.pressure)}）`
      : `现实顾虑：${p}/100，${romancePressureWords(state.pressure)}`;
    const chipsLine =
      state.chips.length > 0 ? `近期牵动：${state.chips.join("、")}` : "近期牵动：眼下暂无特别牵绊的物件或约定";
    lines = [head, pressureLine, chipsLine];
    footer = "要求：正文里的人物情绪温度、相处顾虑与牵动细节要与上述氛围保持连贯。（以上氛围提示仅作设定参考，正文禁止直接复述内部术语）";
  } else if (pack === "life") {
    const head = `【处境】${state.stageLabel}｜「${state.currency}」${resourceWords(state.resource)}（${r}/100）`;
    const pressureLine = tightest
      ? `现实压力：${tightest}（${p}/100，${pressureWords(state.pressure)}）`
      : `现实压力：${p}/100，${pressureWords(state.pressure)}`;
    const chipsLine =
      state.chips.length > 0 ? `手头抓手：${state.chips.join("、")}` : "手头抓手：眼下暂时没有现成的抓手";
    lines = [head, pressureLine, chipsLine];
    footer = "要求：正文里的现实压力、资源松紧与手头抓手要与上述处境一致，自然融入日常。（以上处境提示仅作设定参考，正文禁止直接复述内部术语）";
  } else {
    const head = `【局势】${state.stageLabel}｜核心资源「${state.currency}」${resourceWords(state.resource)}（${r}/100）`;
    const pressureLine = tightest
      ? `生存压力：${tightest}（${p}/100，${pressureWords(state.pressure)}）`
      : `生存压力：${p}/100，${pressureWords(state.pressure)}`;
    const chipsLine =
      state.chips.length > 0 ? `场上筹码：${state.chips.join("、")}` : "场上筹码：手里暂时没有可动的东西";
    lines = [head, pressureLine, chipsLine];
    footer = "要求：正文里的资源流向、压力和筹码归属要与这条局势一致，不要凭空另起一套经济或权力设定。（以上局势/资源/筹码词仅作设定参考，正文禁止直接复述这些内部术语）";
  }

  let text = lines.join("\n");
  if (text.length > maxChars && state.chips.length > 0) text = lines.slice(0, 2).join("\n");
  if (text.length > maxChars) text = text.slice(0, maxChars - 1) + "…";
  return `${text}\n${footer}`;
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
  const pack = resolveStatePack(state);
  const tightest = state.pressureNotes[0];

  if (pack === "romance") {
    const system = `你是故事关系氛围记录器。只输出一个 JSON 对象，不要任何解释。
规则：
1. 字段只能是：resourceDelta（关系默契/融洽度变化，整数，-15 到 15）、pressureDelta（现实顾虑/情绪紧绷变化，整数，-15 到 15）、chipsAdd（新出现的重要约定、共同经历或情感物件数组，最多 2 条）、chipsLose（已化解或翻篇的旧条目数组，必须与现有条目逐字相同）。
2. 没变化的字段不要写；什么都没变化就输出 {}。
3. 默契度与顾虑度是 0-100 的指数，不要输出绝对值，只输出变化量。
4. 变化必须有正文里的具体相处事件支撑（交心、误会解开、尴尬冷场、旁人介入），不许无凭据调数字。
5. chipsAdd 只写正文里确实出现的重要约定或牵动细节，每条不超过 20 字。`;
    const user = `【当前氛围】
舞台：${state.stageLabel}（核心牵绊：${state.currency}）
关系融洽度：${Math.round(state.resource)}/100
现实顾虑：${Math.round(state.pressure)}/100${tightest ? `（当前焦点：${tightest}）` : ""}
近期牵动：${state.chips.length > 0 ? state.chips.join("、") : "（无）"}

【最近对话】
${recentText}

只输出形如 {"resourceDelta":5,"pressureDelta":-3,"chipsAdd":["…"],"chipsLose":["…"]} 的 JSON。`;
    return { system, user };
  }

  if (pack === "life") {
    const system = `你是故事处境记录器。只输出一个 JSON 对象，不要任何解释。
规则：
1. 字段只能是：resourceDelta（核心余地/条件变化，整数，-15 到 15）、pressureDelta（现实压力变化，整数，-15 到 15）、chipsAdd（新出现的关键机会、凭证或现实抓手数组，最多 2 条）、chipsLose（已失效或办结的旧抓手数组，必须与现有条目逐字相同）。
2. 没变化的字段不要写；什么都没变化就输出 {}。
3. 余地与压力是 0-100 的指数，不要输出绝对值，只输出变化量。
4. 变化必须有正文里的具体事件支撑（拿到机会、开销增加、考核临近、麻烦解决），不许无凭据调数字。
5. chipsAdd 只写正文里确实出现的关键机会或现实抓手，每条不超过 20 字。`;
    const user = `【当前处境】
舞台：${state.stageLabel}（核心关注：${state.currency}）
现实余地：${Math.round(state.resource)}/100
现实压力：${Math.round(state.pressure)}/100${tightest ? `（当前焦点：${tightest}）` : ""}
手头抓手：${state.chips.length > 0 ? state.chips.join("、") : "（无）"}

【最近对话】
${recentText}

只输出形如 {"resourceDelta":-5,"pressureDelta":3,"chipsAdd":["…"],"chipsLose":["…"]} 的 JSON。`;
    return { system, user };
  }

  const system = `你是故事世界局势记录器。只输出一个 JSON 对象，不要任何解释。
规则：
1. 字段只能是：resourceDelta（核心资源存量变化，整数，-15 到 15）、pressureDelta（生存压力变化，整数，-15 到 15）、chipsAdd（新增筹码字符串数组，最多 2 条）、chipsLose（失效筹码字符串数组，必须与现有筹码逐字相同）。
2. 没变化的字段不要写；什么都没变化就输出 {}。
3. 资源与压力是 0-100 的指数，不要输出绝对值，只输出变化量。
4. 变化必须有正文里的具体事件支撑（花了钱、拿到东西、被逼到墙角、危机过去），不许无凭据地调数字。
5. chipsAdd 只写正文里确实出现的可交易东西，每条不超过 20 字。`;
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

/** 开局硬约束（随机预览开局使用）：按套系匹配自然措辞，聚焦本局抽中的压力与焦点 */
export function formatStageOpeningBrief(draw: SessionDraw): string {
  const focus = selectStageFocus(draw);
  const mechLine =
    draw.mechanics.length > 0
      ? [`- 机制：${draw.mechanics.map((m) => `${m.label}（${m.effect}）`).join("；")}`]
      : [];

  if (draw.castPack === "romance") {
    return [
      "【本次舞台·氛围设定】",
      `- 舞台：${draw.stage.label}（核心牵绊：${draw.stage.currency}）`,
      `- 现实顾虑：${focus.pressures.slice(0, 2).join("；")}`,
      `- 关系焦点：${focus.chips.join("、")}`,
      ...mechLine,
      "要求：第一幕自然落在这个舞台的具体相处情境与微妙顾虑上，人物互动有生活感与节奏感；后续变化由【氛围】锚点衔接。（以上设定词仅作参考，正文与人物身份禁止直接复述内部术语）",
    ].join("\n");
  }

  if (draw.castPack === "life") {
    return [
      "【本次舞台·处境设定】",
      `- 舞台：${draw.stage.label}（核心关注：${draw.stage.currency}）`,
      `- 现实压力：${focus.pressures.slice(0, 2).join("；")}`,
      `- 常见抓手：${focus.chips.join("、")}`,
      ...mechLine,
      "要求：第一幕落在这个舞台的具体行业/生活压力与现实机会上，写出真实的日常质感；后续变化由【处境】锚点衔接。（以上设定词仅作参考，正文与人物身份禁止直接复述内部术语）",
    ].join("\n");
  }

  return [
    "【本次舞台·硬约束】",
    `- 舞台：${draw.stage.label}（核心资源：${draw.stage.currency}）`,
    `- 生存压力：${focus.pressures.join("；")}`,
    `- 可动筹码：${focus.chips.join("、")}`,
    ...mechLine,
    "要求：第一幕必须落在这个舞台的具体资源与压力上——谁在争什么、谁被什么逼着，都要能对上；不要写成泛化的陌生城市日常。后续资源与压力的变化由【局势】锚点给出。（以上舞台/资源/压力/筹码词仅作参考，正文与人物身份禁止直接复述这些内部术语）",
  ].join("\n");
}

/** 普通开局的轻量背景块：用已洗牌的 StageState，按套系给自然背景参照，不与已选开局打架 */
export function formatStageBackgroundBrief(draw: SessionDraw, state: StageState): string {
  const focusPressure = state.pressureNotes[0] ?? draw.stage.pressures[0] ?? "处境随时生变";
  const focusChips = (state.chips.length > 0 ? state.chips : draw.stage.chips.slice(0, 2)).join("、");

  if (draw.castPack === "romance") {
    return [
      "【本卷氛围背景】",
      `- 舞台气质：${draw.stage.label}（核心牵绊：${draw.stage.currency}）`,
      `- 潜在顾虑：${focusPressure}${focusChips ? `；常见牵动：${focusChips}` : ""}`,
      "说明：仅服务于上述世界观与开局场景，作为人物相处与关系推进的参照，不覆盖已选开局场景。（以上提示词仅作背景参照，正文与人物身份严禁直接复述内部术语）",
    ].join("\n");
  }

  if (draw.castPack === "life") {
    return [
      "【本卷处境背景】",
      `- 舞台环境：${draw.stage.label}（核心关注：${draw.stage.currency}）`,
      `- 现实压力：${focusPressure}${focusChips ? `；常见抓手：${focusChips}` : ""}`,
      "说明：仅服务于上述世界观与开局场景，作为后续日常冲突与机会参照，不覆盖已选开局场景。（以上提示词仅作背景参照，正文与人物身份严禁直接复述内部术语）",
    ].join("\n");
  }

  return [
    "【本卷局势背景】",
    `- 舞台资源：${draw.stage.label}（核心资源：${draw.stage.currency}）`,
    `- 潜在压力：${focusPressure}${focusChips ? `；可动筹码：${focusChips}` : ""}`,
    "说明：仅服务于上述世界观与开局场景，作为后续资源与矛盾参照，不覆盖已选开局场景。（以上舞台资源/筹码等提示词仅作背景参照，正文与人物身份严禁直接复述这些内部术语）",
  ].join("\n");
}

/** 开局用户消息里的短指令：使用洗牌后的首条压力，不再永远固定 pressures[0] */
export function stageOpeningDirective(draw: SessionDraw, state?: StageState): string {
  const tightest = state?.pressureNotes[0] ?? seedStageState(draw).pressureNotes[0] ?? "眼下的处境";
  if (draw.castPack === "romance") {
    return `\n\n【舞台】以「${draw.stage.label}」开篇，第一处关系张力自然围绕「${draw.stage.currency}」与「${tightest}」展开。`;
  }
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
