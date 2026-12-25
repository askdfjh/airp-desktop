// 角色卡合成：模型只负责"把抽到的硬参数写成自洽的人"，不负责想设定。
// 设定来自代码抽取，模型越界即视为失败，避免随机性又交回给训练语料。

import { formatDrawBrief, type CastPackId, type SessionDraw } from "./draw.ts";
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
  /** 首幕已落地正文：若首幕已出现具名人物，合成时优先直接收编其姓名与身份到核心槽位，避免与首幕割裂 */
  firstTurnBody?: string;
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
  "空气凝固",
  "心跳漏了一拍",
  "眸色一暗",
  "勾起一抹玩味的笑",
];

function buildSystemPrompt(pack: CastPackId): string {
  const head = "你是角色卡合成器。只能把用户给出的硬参数写成角色，不得新增身份、技能、背景或关系。\n硬性要求：\n";
  const tail =
    `5. 开场白 60~160 字，只写当下这一瞬间，不回顾前情、不总结、不替 {{user}} 行动。\n` +
    `6. 禁止使用：${BANNED_PHRASES.join("、")}。\n` +
    `7. 只输出 JSON 数组，不要解释、不要 Markdown 代码块。`;

  if (pack === "romance") {
    return (
      head +
      "1. 每个角色都要有独立于 {{user}} 的生活重心与诉求，写清他/她眼下最在意什么，不要写成围着主角转的工具人。\n" +
      "2. 给出这个人在相处与感情里的分寸底线，以及意见不合时的自然反应（岔开话题、淡淡顶回、先冷一会、说明条件等）；既有自己的脾气，也留出随具体相处慢慢松动的余地。\n" +
      "3. 每个角色写两组自然对话示范：一组展现日常相处或试探时的说话气质，另一组展现 {{user}} 提出不合心意的请求或越界话题时的体面回应（不盲目附和，也不无故敌对）。\n" +
      "4. 尊重角色各自的性格逻辑，保持自然真实的相处感与人情温度，也不要跳过铺垫直接无条件偏爱。\n" +
      tail
    );
  }

  if (pack === "life") {
    return (
      head +
      "1. 每个角色都要有独立于 {{user}} 的现实诉求，贴合当前世界观写清他/她眼下要办什么。\n" +
      "2. 给出这个人的做事原则与底线，以及意见不合时的具体处理方式（摆事实、提条件、婉拒、冷处理或岔开话题），保留现实人情分寸，不要写成极端对抗。\n" +
      "3. 每个角色写两组对话示范：一组是日常交涉或寒暄，另一组是 {{user}} 试图通融、说服或探口风时，角色按自己的立场自然回应（不盲目附和，也不强行摆敌意）。\n" +
      "4. 角色个人逻辑优先于套路风气；不同人有不同处事方式，不要千篇一律。\n" +
      tail
    );
  }

  return (
    head +
    "1. 每个角色必须有一个与 {{user}} 无关的独立目标，写清他/她要什么、为此愿意付出什么。\n" +
    "2. 必须给出不轻易退让的底线，以及遇到分歧时的具体应对方式（拒答、反问、冷处理、提条件、转开话题等），除非对方给出足够筹码否则不松口。\n" +
    "3. 每个角色写两组示范：{{user}} 试图说服、套话或拉拢，角色按自己的立场与底线回应（拒绝 / 反问 / 提条件 / 冷处理），不要写成附和的应声虫。\n" +
    "4. 角色个人逻辑优先于世界观常规风气；不许所有人都变成同一种\"慕强\"腔调。\n" +
    tail
  );
}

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
    "要求：角色身份、职业、动机与触发词必须严格贴合上述世界观时代与开局场景，由你按当前世界观自行拟定具体身份，严禁混入跨时代或不相干的职业与建筑名词，不可与主角同名，避免与规则书大框架冲突。"
  );
}

function buildUserPrompt(draw: SessionDraw, sketch: Sketch, context?: StoryCardContext): string {
  const voiceMode = context?.voiceMode ?? null;
  const originLines = draw.cast
    .map((_, index) => {
      const origin = context?.castOrigins?.[index];
      if (!origin) return "";
      const badge = originBadgeLabel(origin, voiceMode);
      const rule = originVoiceRule(origin, voiceMode);
      return `${index + 1}号角色口吻边界：${badge}——${rule}（仅用于控制语气与认知，严禁把括号里的标签词写进 identity）`;
    })
    .filter(Boolean);
  const originBlock = originLines.length > 0 ? `\n${originLines.join("\n")}` : "";
  const contextBlock = formatStoryContextBlock(context);
  const isRomance = draw.castPack === "romance";
  const isLife = draw.castPack === "life";
  const situationHeader = isRomance || isLife ? "【当前背景】" : "【当前局势】";
  const secretPrefix = isRomance ? "关系前情" : isLife ? "人物隐线" : "暗线";
  const goalDesc = isRomance
    ? "眼下的生活重心与独立诉求，不围着 {{user}} 转"
    : isLife
      ? "眼下的现实诉求，与 {{user}} 无关"
      : "独立目标，与 {{user}} 无关";
  const redLineDesc = isRomance ? "相处与感情里的分寸底线" : isLife ? "做事原则与底线" : "不轻易退让的底线";
  const refusalDesc = isRomance
    ? "意见不合或被越界试探时的自然反应"
    : isLife
      ? "意见不同或被请托通融时的处理方式"
      : "遇到分歧或试探时的具体做法";

  const firstTurnText = context?.firstTurnBody?.trim();
  const firstTurnBlock = firstTurnText
    ? `\n\n【首幕已出场正文（必须对齐）】\n${firstTurnText.slice(0, 1800)}\n` +
      "对齐要求：\n" +
      "- 如果上述首幕正文里已经出现了有名字的登场人物（不含主角），请优先把他们直接收编进上方最匹配的 1～2 个角色槽位（特别是 1 号核心槽位），原样保留他们在首幕中已经出现的姓名与基础身份，同时把对应槽位抽到的性格基因、独立诉求、底线与拒绝方式自然融到他们身上，绝不要另起一套与首幕无关的同名或同职角色；\n" +
      "- 其余首幕尚未登场的角色槽位，照常拟定贴合世界观的全新姓名与具体身份（不要与首幕已有角色或主角重名）。"
    : "";

  const secretLine = sketch.secret
    ? `${secretPrefix}（参考方向，贴合世界观自由化用，不必照字面写死）：${sketch.secret}`
    : `${secretPrefix}（本局留白）：人物间的关系与隐情按当前世界观与开局自然生长，不必硬凑阴谋或旧账。`;

  return `【硬参数】
${formatDrawBrief(draw)}

${situationHeader}
${sketch.worldState}
${secretLine}${contextBlock}${firstTurnBlock}

【要写的角色】共 ${draw.cast.length} 个，顺序与上方【角色】1~${draw.cast.length} 号严格一致，按各自职责落成具体职业或社会身份：${originBlock}

【输出格式】严格按此结构输出数组，字段一个都不能少：
[
  {
    "name": "角色名（不要用网文高频名，不要与其它角色同姓）",
    "identity": "贴合当前世界观的具体职业或社会身份（严禁使用功能位、槽位或抽象标签词）",
    "goal": "${goalDesc}",
    "redLine": "${redLineDesc}",
    "refusalStyle": "${refusalDesc}",
    "examples": ["{{user}}：……\\n角色：……", "{{user}}：……\\n角色：……"],
    "opening": "60~160 字的当下瞬间",
    "triggers": ["触发这个词或地点时该角色才登场"]
  }
]`;
}

export function buildCardPrompt(
  draw: SessionDraw,
  sketch: Sketch = renderSketch(draw),
  context?: StoryCardContext,
): SynthesisPrompt {
  return { system: buildSystemPrompt(draw.castPack), user: buildUserPrompt(draw, sketch, context) };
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
    const examplesRaw = Array.isArray(record.examples) ? record.examples.map(textOf) : [];
    const triggers = Array.isArray(record.triggers) ? record.triggers.map(textOf).filter(Boolean) : [];

    if (!name) errors.push(`${label} 缺名字`);
    if (!identity) errors.push(`${label} 缺具体身份`);
    if (!goal) errors.push(`${label} 缺独立目标`);
    if (!redLine) errors.push(`${label} 缺底线`);
    if (!refusalStyle) errors.push(`${label} 缺拒绝方式`);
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

function formatCardSystemPrompt(draft: CardDraft, pack: CastPackId): string {
  if (pack === "romance") {
    return (
      `【角色卡·${draft.name}】身份：${draft.identity}；生活重心：${draft.goal}\n` +
      `相处底线：${draft.redLine}\n意见不同时：${draft.refusalStyle}\n` +
      `保持独立性格与相处节奏，感情变化由具体事件推动，既不盲目附和也不无故敌对。`
    );
  }
  if (pack === "life") {
    return (
      `【角色卡·${draft.name}】身份：${draft.identity}；现实诉求：${draft.goal}\n` +
      `做事底线：${draft.redLine}\n面对分歧：${draft.refusalStyle}\n` +
      `保持各自立场与现实分寸，遇分歧按自身原则回应，不盲目附和。`
    );
  }
  return (
    `【角色卡·${draft.name}】身份：${draft.identity}；独立目标：${draft.goal}\n` +
    `底线：${draft.redLine}\n面对分歧：${draft.refusalStyle}\n` +
    `角色个人逻辑优先于世界观常规风气；分歧时按自己的底线回应。`
  );
}

/** 把合成结果映射成应用现有的 CharacterCard，字段一一对应 */
export function toCharacterCard(draft: CardDraft, draw: SessionDraw, worldBookId?: string | null): CharacterCard {
  const now = Date.now();
  return {
    id: newId(),
    name: draft.name,
    description: `${draft.identity}。目标：${draft.goal}`,
    systemPrompt: formatCardSystemPrompt(draft, draw.castPack),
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
