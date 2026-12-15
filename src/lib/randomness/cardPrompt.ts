// 角色卡合成：模型只负责"把抽到的硬参数写成自洽的人"，不负责想设定。
// 设定来自代码抽取，模型越界即视为失败，避免随机性又交回给训练语料。

import { formatDrawBrief, SLOT_PROMPT_HINTS, type SessionDraw } from "./draw.ts";
import { renderSketch, type Sketch } from "./skeleton.ts";
import type { CharacterCard } from "@/types";
import { originBadgeLabel, originVoiceRule, type NpcOriginLayer, type StoryVoiceMode } from "./npcVoiceLayer.ts";
import { sanitizeNpcIdentity } from "../identitySanitizer.ts";

export interface CardDraft {
  name: string;
  identity: string;
  /** 独立于 {{user}} 的目标 */
  goal: string;
  /** 防附和铁律：不可退让的底线 */
  redLine: string;
  /** 遇到分歧时的具体做法（拒绝 / 冷处理） */
  refusalStyle: string;
  /** 两组"用户试图说服 → 角色拒绝"的示范 */
  examples: [string, string];
  /** 100~200 字的微观瞬间开场 */
  opening: string;
  quirk: string;
  triggers: string[];
}

export interface SynthesisPrompt {
  system: string;
  user: string;
}

export interface StoryCardContext {
  worldName?: string;
  worldSummary?: string;
  genre?: string;
  hooks?: string[];
  openingSummary?: string;
  protagonist?: string;
  /** 跨认知层级题材（无限流/穿越/规则怪谈） */
  voiceMode?: StoryVoiceMode | null;
  /** 软件分配的每个槽位出身层（索引对应 draw.cast） */
  castOrigins?: ReadonlyArray<NpcOriginLayer | undefined>;
}

/** 套路词与顺从句：命中即重写 */
export const BANNED_PHRASES: readonly string[] = [
  "蝼蚁",
  "强者为尊",
  "弱肉强食",
  "眼中闪过一丝",
  "你说得对",
  "我完全理解你的感受",
  "三年之期",
  "系统提示音",
];

const SYSTEM = `你是角色卡合成器。只能把用户给出的硬参数写成角色，不得新增身份、技能、背景或关系。
硬性要求：
1. 每个角色必须有一个与 {{user}} 无关的独立目标，写清他/她要什么、为此愿意付出什么。
2. 必须给出不可退让的底线，以及遇到分歧时的具体拒绝方式（拒答、反问、冷处理、转开话题都行，但不能妥协）。
3. 每个角色写两组示范：{{user}} 试图说服或套近乎，角色按自己的底线回应（拒绝 / 反问 / 提条件 / 冷处理）。分歧时按自己的底线回应，不要写成附和的应声虫。
4. 角色个人逻辑优先于世界观常规风气；不许所有人都变成同一种"慕强"腔调。
5. 开场白 60~160 字，只写当下这一瞬间，不回顾前情、不总结、不替 {{user}} 行动。
6. 禁止使用：${BANNED_PHRASES.join("、")}。
7. 只输出 JSON 数组，不要解释、不要 Markdown 代码块。`;

function formatStoryContextBlock(context?: StoryCardContext): string {
  if (!context) return "";
  const lines: string[] = [];
  if (context.worldName || context.worldSummary) {
    const head = context.worldName ? `世界观「${context.worldName}」` : "世界观";
    lines.push(`- ${head}：${context.worldSummary?.trim() || "以当前规则书大框架为准"}`);
  }
  if (context.genre || (context.hooks && context.hooks.length > 0)) {
    const hookText = context.hooks && context.hooks.length > 0 ? `；叠加设定：${context.hooks.join("、")}` : "";
    lines.push(`- 题材方向：${context.genre || "自由"}${hookText}`);
  }
  if (context.openingSummary) {
    lines.push(`- 开局情境：${context.openingSummary.trim()}`);
  }
  if (context.protagonist) {
    lines.push(`- 主角信息：${context.protagonist.trim()}`);
  }
  if (lines.length === 0) return "";
  return (
    `\n\n【故事框架（世界观 / 题材 / 开局 / 主角）】\n${lines.join("\n")}\n` +
    "要求：角色身份、动机与触发词必须贴合上述世界观与开局场景，不可与主角同名，避免与规则书大框架冲突。"
  );
}

function buildUserPrompt(draw: SessionDraw, sketch: Sketch, context?: StoryCardContext): string {
  const voiceMode = context?.voiceMode ?? null;
  const castList = draw.cast
    .map((member, index) => {
      const hint = SLOT_PROMPT_HINTS[member.slot];
      const origin = context?.castOrigins?.[index];
      if (!origin) return `${index + 1}号角色：${hint}`;
      const badge = originBadgeLabel(origin, voiceMode);
      const rule = originVoiceRule(origin, voiceMode);
      return `${index + 1}号角色：${hint}（口吻边界：${badge}——${rule}；仅用于控制语气与认知，严禁把括号里的标签词写进 identity）`;
    })
    .join("\n");
  const contextBlock = formatStoryContextBlock(context);

  return `【硬参数】
${formatDrawBrief(draw)}

【当前局势】
${sketch.worldState}
暗线：${sketch.secret}${contextBlock}

【要写的角色】共 ${draw.cast.length} 个，顺序与下列岗位说明一致：
${castList}

【输出格式】严格按此结构输出数组，字段一个都不能少：
[
  {
    "name": "角色名（不要用网文高频名，不要与其它角色同姓）",
    "identity": "贴合当前世界观的具体职业或社会身份（严禁使用功能位、槽位或抽象标签词）",
    "goal": "独立目标，与 {{user}} 无关",
    "redLine": "不可退让的底线",
    "refusalStyle": "遇到分歧时的具体做法",
    "examples": ["{{user}}：……\\n角色：……", "{{user}}：……\\n角色：……"],
    "opening": "60~160 字的当下瞬间",
    "quirk": "随身物与相关动作",
    "triggers": ["触发这个词或地点时该角色才登场"]
  }
]`;
}

export function buildCardPrompt(
  draw: SessionDraw,
  sketch: Sketch = renderSketch(draw),
  context?: StoryCardContext,
): SynthesisPrompt {
  return { system: SYSTEM, user: buildUserPrompt(draw, sketch, context) };
}

function extractJsonArray(raw: string): unknown {
  const cleaned = raw.replace(/```(?:json)?/gi, "").trim();
  const start = cleaned.indexOf("[");
  const end = cleaned.lastIndexOf("]");
  if (start === -1 || end === -1 || end <= start) throw new Error("响应里没有 JSON 数组");
  return JSON.parse(cleaned.slice(start, end + 1));
}

function textOf(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export interface ParseResult {
  cards: CardDraft[];
  errors: string[];
}

export function parseCardResponse(raw: string, expected: number): ParseResult {
  const errors: string[] = [];
  let parsed: unknown;
  try {
    parsed = extractJsonArray(raw);
  } catch (error) {
    return { cards: [], errors: [`JSON 解析失败：${(error as Error).message}`] };
  }
  if (!Array.isArray(parsed)) return { cards: [], errors: ["响应不是数组"] };
  if (parsed.length !== expected) errors.push(`应有 ${expected} 个角色，实际 ${parsed.length} 个`);

  const cards: CardDraft[] = [];
  parsed.forEach((item, index) => {
    const record = (item ?? {}) as Record<string, unknown>;
    const label = `第 ${index + 1} 个角色`;
    const before = errors.length;
    const name = textOf(record.name);
    const identity = sanitizeNpcIdentity(textOf(record.identity));
    const goal = textOf(record.goal);
    const redLine = textOf(record.redLine);
    const refusalStyle = textOf(record.refusalStyle);
    const opening = textOf(record.opening);
    const quirk = textOf(record.quirk);
    const examplesRaw = Array.isArray(record.examples) ? record.examples.map(textOf) : [];
    const triggers = Array.isArray(record.triggers) ? record.triggers.map(textOf).filter(Boolean) : [];

    if (!name) errors.push(`${label} 缺名字`);
    if (!identity) errors.push(`${label} 缺具体身份`);
    if (!goal) errors.push(`${label} 缺独立目标`);
    if (!redLine) errors.push(`${label} 缺底线`);
    if (!refusalStyle) errors.push(`${label} 缺拒绝方式`);
    if (!quirk) errors.push(`${label} 缺怪癖`);
    if (triggers.length === 0) errors.push(`${label} 缺触发词`);
    if (examplesRaw.length < 2) errors.push(`${label} 示范不足两组`);
    // 开场白只做"太短不可用"的下限判断；超长截断而不是弃卡。
    // 早先要求 100~200 字，实测大多数模型稳定给 60~90 字，会把整批卡判成废卡。
    const openingText = opening.length > 320 ? `${opening.slice(0, 320)}…` : opening;
    if (opening.length < 40) errors.push(`${label} 开场白 ${opening.length} 字，过短`);

    const blob = [name, identity, goal, redLine, refusalStyle, opening, ...examplesRaw].join("");
    for (const phrase of BANNED_PHRASES) {
      if (blob.includes(phrase)) errors.push(`${label} 命中禁用词「${phrase}」`);
    }

    if (errors.length === before) {
      cards.push({
        name,
        identity,
        goal,
        redLine,
        refusalStyle,
        examples: [examplesRaw[0] ?? "", examplesRaw[1] ?? ""],
        opening: openingText,
        quirk,
        triggers,
      });
    }
  });

  return { cards, errors };
}

function newId(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  return `card-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;
}

/** 把合成结果映射成应用现有的 CharacterCard，字段一一对应 */
export function toCharacterCard(draft: CardDraft, draw: SessionDraw, worldBookId?: string | null): CharacterCard {
  const now = Date.now();
  return {
    id: newId(),
    name: draft.name,
    description: `${draft.identity}。目标：${draft.goal}`,
    systemPrompt:
      `【角色卡·${draft.name}】身份：${draft.identity}；独立目标：${draft.goal}；随身特征：${draft.quirk}\n` +
      `底线：${draft.redLine}\n面对分歧：${draft.refusalStyle}\n角色个人逻辑优先于世界观常规风气；分歧时按自己的底线回应。`,
    emoji: "📖",
    tags: [draw.stage.label],
    isBuiltin: false,
    origin: "synthesized",
    personality: draft.identity,
    scenario: `${draw.stage.label}（${draw.stage.currency}）`,
    firstMes: draft.opening,
    mesExample: draft.examples.join("\n\n"),
    worldBookId: worldBookId ?? null,
    triggerWords: draft.triggers,
    createdAt: now,
    updatedAt: now,
  };
}
