import type { Message, ProviderType } from "@/types";
import { streamChat } from "@/providers";
import type { CharacterDraft } from "@/stores/createStore";
import {
  insertCharacterCard,
  updateCharacterCard,
  insertSessionCharacterCard,
  loadSessionCharacterCards,
} from "./db";
import { parseSceneReply } from "./sceneTemplate";
import { parseSceneAnalysis } from "./sceneAnalyzer";
import { isGenericName } from "./castWatch";
import { cleanQuote, quoteFound } from "./bond";

/** 单次提取的角色上限 */
export const MAX_EXTRACT_CHARACTERS = 5;
/** 提取窗口总字符上限（超出分块，控制 token 消耗） */
export const EXTRACT_WINDOW_CHARS = 15000;
/** 单条故事消息进入提取窗口的字符上限（覆盖常规 1500 字长回复，超出时保首尾不腰斩对话） */
export const EXTRACT_MSG_MAX_CHARS = 2400;
/** 创建模式单条消息上限（容忍用户一次性粘贴较长人设） */
export const CREATE_MSG_MAX_CHARS = 4000;
/** 出场频率兜底阈值：场景信息中至少出现 N 次才算主要角色 */
export const MIN_MENTIONS = 3;
/** 每个角色最多保留的代表性原话条数（Few-shot 语气锚点） */
export const MAX_QUOTES = 3;
/** 玩家纠偏区标题（跨卷自动提取时原样保留，绝不覆盖） */
export const CORRECTION_HEADER = "【纠偏规则】";

/** 粗估 token 数：CJK 约 1 token/字，其余约 4 字符/token（避免中文被明显低估）。 */
export function estimateTokens(text: string): number {
  const s = text || "";
  if (!s) return 1;
  const cjk = (s.match(/[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/g) || []).length;
  const rest = Math.max(0, s.length - cjk);
  return Math.max(1, Math.ceil(cjk + rest / 4));
}

export interface CharacterQuote {
  /** 触发语境（≤14字，如：被试探时 / 拒绝请托 / 日常接话） */
  context: string;
  /** 正文里该角色亲口说过的原话短句（经 quoteFound 校验） */
  line: string;
}

export interface ExistingCharacterBrief {
  name: string;
  aliases?: string[];
  /** 已有设定简述（来自人物表或已绑定的角色卡） */
  summary?: string;
  origin?: "synthesized" | "extracted" | null;
}

export interface ExtractedCharacterInfo {
  name: string;
  aliases: string[];
  appearance: string;
  personality: string;
  /** 行为开关与表里反差（If-Then：什么情况下会怎样反应 / 标志性微行为） */
  triggers?: string;
  speechStyle: string;
  background: string;
  relationships: string;
  currentStatus: string;
  /** N4b/B2：这个人自己想要什么（从他自己的言行提炼，不是「想和主角好」） */
  want: string;
  /** N4b/B2：他不会越过的底线 */
  redLine: string;
  /** N4b/B2：和主角意见不同时他怎么拒绝 */
  refusal: string;
  /** 经原文校验的代表原话样本（Few-shot 语气锚点） */
  quotes?: CharacterQuote[];
}

export interface ExtractParams {
  /** 摘要窗口内的消息（用于提取角色的对话文本） */
  messages: Message[];
  /** 玩家角色名（提取时排除） */
  playerCharacterName?: string;
  /** 当前规则书名称（写入 prompt 上下文） */
  worldBookName?: string;
  /** 已知人物名（人物表 / 角色卡）：路人规则的豁免名单，提取时不建卡 */
  whitelist?: readonly string[];
  /** 已知重要角色摘要（来自人物表与前卷已绑定角色卡），供增量对齐与防拆名 */
  existingProfiles?: readonly ExistingCharacterBrief[];
  /** 调用 LLM 所需的 Provider 信息 */
  provider: {
    model: string;
    baseUrl: string;
    apiKey: string;
    type?: ProviderType;
    protocol?: "openai" | "anthropic" | "gemini";
    thinkingParam?: "auto" | "send" | "omit";
  };
  /** 可选注入的模型调用器（单测与离线评估用；缺省走 streamChat） */
  complete?: (system: string, user: string) => Promise<string>;
  signal?: AbortSignal;
}

function normalizeName(s: string): string {
  return (s || "").trim().replace(/\s+/g, "");
}

/** 剥除旧版【正文】外框，并对超长单条消息采用「首段 + 尾段」保对话裁剪（避免 600 字腰斩后半段冲突）。 */
export function sliceMessageForExtract(content: string, maxChars: number): string {
  const raw = (content || "").trim();
  if (!raw) return "";
  const body = raw.includes("【正文】") ? (parseSceneReply(raw).body || raw).trim() : raw;
  if (body.length <= maxChars) return body;
  const head = Math.floor(maxChars * 0.35);
  const tail = Math.max(120, maxChars - head - 3);
  return `${body.slice(0, head)}\n…\n${body.slice(-tail)}`;
}

/** 创建模式窗口文本：单条上限 4000 字，避免一次性粘贴长人设被腰斩。 */
export function buildWindowText(messages: Message[]): string {
  const recent = messages.slice(-40);
  const out: string[] = [];
  let total = 0;
  for (const m of recent) {
    if (m.role === "system" || m.error) continue;
    const label = m.role === "user" ? "玩家" : "AI";
    const text = sliceMessageForExtract(m.content || "", CREATE_MSG_MAX_CHARS);
    if (!text) continue;
    const line = `${label}：${text}`;
    if (total + line.length > EXTRACT_WINDOW_CHARS && out.length > 0) {
      const remain = EXTRACT_WINDOW_CHARS - total;
      if (remain > 200) out.push(line.slice(0, remain));
      break;
    }
    out.push(line);
    total += line.length + 1;
  }
  return out.join("\n");
}

/** 把整个窗口按约 EXTRACT_WINDOW_CHARS 字符分块（分块提取后合并，避免只看最后一小段或 600 字腰斩）。 */
export function buildWindowTextChunks(messages: Message[]): string[] {
  const chunks: string[] = [];
  let lines: string[] = [];
  let total = 0;
  for (const m of messages) {
    if (m.role === "system" || m.error) continue;
    const label = m.role === "user" ? "玩家" : "AI";
    const text = sliceMessageForExtract(m.content || "", EXTRACT_MSG_MAX_CHARS);
    if (!text) continue;
    const line = `${label}：${text}`;
    if (total + line.length > EXTRACT_WINDOW_CHARS && lines.length > 0) {
      chunks.push(lines.join("\n"));
      lines = [];
      total = 0;
    }
    lines.push(line);
    total += line.length + 1;
  }
  if (lines.length > 0) chunks.push(lines.join("\n"));
  return chunks;
}

/* ---------- 原话样本校验与合并（ex-skill 核心：原话锚定语气） ---------- */

function cleanQuoteLine(raw: string): string {
  let s = String(raw || "").replace(/\s+/g, " ").trim();
  const pairs: Array<[string, string]> = [
    ["「", "」"],
    ["『", "』"],
    ["“", "”"],
    ['"', '"'],
    ["'", "'"],
    ["‘", "’"],
  ];
  let changed = true;
  while (changed && s.length >= 2) {
    changed = false;
    for (const [l, r] of pairs) {
      if (s.startsWith(l) && s.endsWith(r)) {
        s = s.slice(l.length, -r.length).trim();
        changed = true;
      }
    }
  }
  return s;
}

/** 校验提取出的原话必须在原文中找得到（复用 bond.ts 的 quoteFound，严防模型杜撰台词）。 */
export function verifyQuotes(
  quotes: readonly CharacterQuote[] | undefined,
  sourceText: string,
  maxQuotes = MAX_QUOTES,
): CharacterQuote[] {
  if (!quotes || quotes.length === 0 || !sourceText) return [];
  const out: CharacterQuote[] = [];
  const seen = new Set<string>();
  for (const q of quotes) {
    const line = cleanQuoteLine(q?.line || "").slice(0, 60);
    if (line.length < 6) continue;
    if (!quoteFound(line, sourceText)) continue;
    const key = cleanQuote(line);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const context = String(q?.context || "")
      .replace(/[\[\]【】\s]+/g, " ")
      .trim()
      .slice(0, 14);
    out.push({ context, line });
    if (out.length >= maxQuotes) break;
  }
  return out;
}

export function formatQuotesForStorage(quotes: readonly CharacterQuote[] | undefined): string {
  if (!quotes || quotes.length === 0) return "";
  return quotes
    .filter((q) => q && q.line && q.line.trim())
    .slice(0, MAX_QUOTES)
    .map((q) => (q.context ? `[${q.context}]「${q.line.trim()}」` : `「${q.line.trim()}」`))
    .join("\n");
}

export function parseStoredQuotes(mesExample?: string | null): CharacterQuote[] {
  if (!mesExample || !mesExample.trim()) return [];
  const out: CharacterQuote[] = [];
  for (const rawLine of mesExample.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    // 合成卡的双人示范格式（{{user}}：... / 角色：...）不按单句原话拆解
    if (line.startsWith("{{user}}") || /^角色[：:]/.test(line)) return [];
    const m = line.match(/^\[([^\]]{1,20})\]\s*[「“"]?(.+?)[」”"]?$/);
    if (m) {
      const text = cleanQuoteLine(m[2]);
      if (text.length >= 6) out.push({ context: m[1].trim().slice(0, 14), line: text.slice(0, 60) });
      continue;
    }
    const plain = line.match(/^[「“"](.+?)[」”"]$/);
    if (plain) {
      const text = cleanQuoteLine(plain[1]);
      if (text.length >= 6) out.push({ context: "", line: text.slice(0, 60) });
    }
  }
  return out.slice(0, MAX_QUOTES);
}

/** 合并前后两批原话：去重，优先保留较新且语境不重复的样本，最多保留 maxQuotes 条。 */
export function mergeQuotes(
  earlier: readonly CharacterQuote[] | undefined,
  later: readonly CharacterQuote[] | undefined,
  maxQuotes = MAX_QUOTES,
): CharacterQuote[] {
  const prev = earlier ?? [];
  const next = later ?? [];
  if (prev.length === 0) return next.slice(0, maxQuotes);
  if (next.length === 0) return prev.slice(0, maxQuotes);

  const out: CharacterQuote[] = [];
  const seenLine = new Set<string>();
  const seenCtx = new Set<string>();
  const push = (q: CharacterQuote, skipSameCtx: boolean) => {
    const line = cleanQuoteLine(q.line);
    const key = cleanQuote(line);
    if (!key || seenLine.has(key)) return;
    if (skipSameCtx && q.context && seenCtx.has(q.context)) return;
    seenLine.add(key);
    if (q.context) seenCtx.add(q.context);
    out.push({ context: q.context, line });
  };

  // 先收新一批（保持新鲜度），再补早先不同语境的代表原话
  for (const q of next) {
    if (out.length >= maxQuotes) break;
    push(q, false);
  }
  for (const q of prev) {
    if (out.length >= maxQuotes) break;
    push(q, true);
  }
  for (const q of prev) {
    if (out.length >= maxQuotes) break;
    push(q, false);
  }
  return out;
}

/** 把 mesExample 压缩成紧凑的注入行（兼容提取卡 [语境]「原话」 与合成卡 {{user}}/角色 示范）。 */
export function formatMesExampleForInjection(mesExample?: string | null, maxChars = 180): string {
  const raw = (mesExample || "").trim();
  if (!raw) return "";
  const quotes = parseStoredQuotes(raw);
  if (quotes.length > 0) {
    const items: string[] = [];
    let used = 0;
    for (const q of quotes) {
      const piece = q.context ? `${q.context}「${q.line}」` : `「${q.line}」`;
      if (items.length > 0 && used + piece.length + 1 > maxChars) break;
      items.push(piece.slice(0, maxChars));
      used += piece.length + 1;
    }
    return items.length > 0 ? `原话参考：${items.join(" / ")}` : "";
  }
  // 合成卡示范（{{user}}：…\n角色：…）：压成单行，超长截断
  const compact = raw
    .split(/\r?\n\s*\r?\n/)
    .map((block) => block.replace(/\s*\r?\n\s*/g, " → ").trim())
    .filter(Boolean);
  if (compact.length === 0) return "";
  const chosen: string[] = [];
  let used = 0;
  for (const b of compact) {
    if (chosen.length > 0 && used + b.length + 3 > maxChars) break;
    chosen.push(b.slice(0, maxChars));
    used += b.length + 3;
  }
  return chosen.length > 0 ? `对话示范：${chosen.join(" ｜ ")}` : "";
}

/* ---------- 语义无损文本合并（替代先入为主的 pick(a, b)） ---------- */

function clauseOverlap(a: string, b: string): boolean {
  const ca = cleanQuote(a);
  const cb = cleanQuote(b);
  if (!ca || !cb) return false;
  if (ca === cb || ca.includes(cb) || cb.includes(ca)) return true;
  const shorter = ca.length <= cb.length ? ca : cb;
  const longer = ca.length <= cb.length ? cb : ca;
  if (shorter.length < 4) return false;
  let hits = 0;
  for (const ch of shorter) {
    if (longer.includes(ch)) hits += 1;
  }
  return hits / shorter.length >= 0.72;
}

function splitClauses(text: string): string[] {
  return (text || "")
    .split(/[；;。\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function trimClean(text: string, maxChars: number): string {
  const s = (text || "").trim();
  if (s.length <= maxChars) return s;
  const slice = s.slice(0, maxChars);
  // 优先在分句标点处截断，避免半个词被腰斩
  const cut = Math.max(
    slice.lastIndexOf("；"),
    slice.lastIndexOf("。"),
    slice.lastIndexOf("，"),
    slice.lastIndexOf("、"),
    slice.lastIndexOf(";"),
  );
  if (cut >= Math.floor(maxChars * 0.6)) {
    return slice.slice(0, cut).trim();
  }
  return slice.trim();
}

function mergeTextField(
  earlier: string,
  later: string,
  opts: { maxChars: number; mode: "accumulate" | "preferLater" },
): string {
  const a = (earlier || "").trim();
  const b = (later || "").trim();
  if (!a) return trimClean(b, opts.maxChars);
  if (!b) return trimClean(a, opts.maxChars);
  if (cleanQuote(a) === cleanQuote(b)) return trimClean(b.length >= a.length ? b : a, opts.maxChars);
  if (cleanQuote(b).includes(cleanQuote(a))) return trimClean(b, opts.maxChars);
  if (cleanQuote(a).includes(cleanQuote(b))) return trimClean(a, opts.maxChars);

  if (opts.mode === "preferLater") {
    return trimClean(b, opts.maxChars);
  }

  const clauses = [...splitClauses(a)];
  for (const c of splitClauses(b)) {
    const dupIdx = clauses.findIndex((existing) => clauseOverlap(existing, c));
    if (dupIdx === -1) {
      clauses.push(c);
    } else if (c.length > clauses[dupIdx].length) {
      // 后块描述更具体时用更具体的版本替换旧句
      clauses[dupIdx] = c;
    }
  }
  let joined = clauses.join("；");
  if (joined.length <= opts.maxChars) return joined;

  // 超预算时保留首条锚点 + 最新补充，避免后期关键反转被早年铺垫挤掉
  if (clauses.length >= 2) {
    const first = clauses[0];
    const keptTail: string[] = [];
    let used = first.length;
    for (let i = clauses.length - 1; i >= 1; i -= 1) {
      const c = clauses[i];
      if (used + c.length + 1 > opts.maxChars) continue;
      keptTail.unshift(c);
      used += c.length + 1;
    }
    joined = [first, ...keptTail].join("；");
  }
  return trimClean(joined, opts.maxChars);
}

/** 合并同一角色在多块或跨卷中的提取结果：累计不丢后期反转，近况以更新块为准，原话去重合并。 */
export function mergeCharacterInfo(
  earlier: ExtractedCharacterInfo,
  later: ExtractedCharacterInfo,
): ExtractedCharacterInfo {
  return {
    name: earlier.name || later.name,
    aliases: [...new Set([...(earlier.aliases || []), ...(later.aliases || [])])].filter(
      (a) => a && normalizeName(a) !== normalizeName(earlier.name || later.name),
    ),
    appearance: mergeTextField(earlier.appearance, later.appearance, { maxChars: 80, mode: "accumulate" }),
    personality: mergeTextField(earlier.personality, later.personality, { maxChars: 100, mode: "accumulate" }),
    triggers: mergeTextField(earlier.triggers || "", later.triggers || "", { maxChars: 100, mode: "accumulate" }),
    speechStyle: mergeTextField(earlier.speechStyle, later.speechStyle, { maxChars: 80, mode: "accumulate" }),
    background: mergeTextField(earlier.background, later.background, { maxChars: 110, mode: "accumulate" }),
    relationships: mergeTextField(earlier.relationships, later.relationships, { maxChars: 130, mode: "accumulate" }),
    currentStatus: mergeTextField(earlier.currentStatus, later.currentStatus, { maxChars: 80, mode: "preferLater" }),
    want: mergeTextField(earlier.want, later.want, { maxChars: 75, mode: "preferLater" }),
    redLine: mergeTextField(earlier.redLine, later.redLine, { maxChars: 75, mode: "accumulate" }),
    refusal: mergeTextField(earlier.refusal, later.refusal, { maxChars: 75, mode: "accumulate" }),
    quotes: mergeQuotes(earlier.quotes, later.quotes, MAX_QUOTES),
  };
}

/* ---------- 玩家纠偏层与跨卷增量合并（ex-skill 纠偏 Overlay） ---------- */

const CORRECTION_RE = /【纠偏规则(?:（[^】]*）)?】\s*([\s\S]*)$/;

/** 从角色卡 systemPrompt 中提取玩家手写的纠偏规则（每条独立，自动整理绝不覆盖）。 */
export function extractCorrectionsFromPrompt(systemPrompt?: string | null): string[] {
  const raw = (systemPrompt || "").trim();
  if (!raw) return [];
  const m = raw.match(CORRECTION_RE);
  if (!m) return [];
  return m[1]
    .split(/[；;\r\n]+/)
    .map((s) => s.replace(/^[-•·\d.、\s]+/, "").trim())
    .filter(Boolean);
}

/** 剥离纠偏段，返回纯粹的角色设定正文（供编辑弹窗分开展示）。 */
export function stripCorrectionsFromPrompt(systemPrompt?: string | null): string {
  const raw = (systemPrompt || "").trim();
  if (!raw) return "";
  return raw.replace(/\r?\n?【纠偏规则(?:（[^】]*）)?】[\s\S]*$/, "").trim();
}

/** 将玩家编辑的纠偏文本回写到角色卡 systemPrompt 末尾。 */
export function applyCorrectionsToPrompt(systemPrompt: string, correctionsText: string): string {
  const base = stripCorrectionsFromPrompt(systemPrompt);
  const items = (correctionsText || "")
    .split(/[；;\r\n]+/)
    .map((s) => s.replace(/^[-•·\d.、\s]+/, "").trim())
    .filter(Boolean);
  if (items.length === 0) return base;
  return `${base ? `${base}\n` : ""}${CORRECTION_HEADER}${items.join("；")}`;
}

const CARD_FIELD_MAP: Record<string, keyof ExtractedCharacterInfo> = {
  外貌: "appearance",
  性格: "personality",
  行为开关: "triggers",
  说话方式: "speechStyle",
  背景: "background",
  过往关系: "relationships",
  近况: "currentStatus",
  想要的: "want",
  底线: "redLine",
  分歧时会: "refusal",
};

/** 反向解析多行结构化角色卡正文，用于跨卷增量 Merge 与主角档案提取。 */
export function parseCharacterCardContent(systemPrompt?: string | null): {
  fields: Partial<ExtractedCharacterInfo>;
  corrections: string[];
} {
  const corrections = extractCorrectionsFromPrompt(systemPrompt);
  const body = stripCorrectionsFromPrompt(systemPrompt).replace(/^【角色卡·[^】]+】\s*/, "").trim();
  const fields: Partial<ExtractedCharacterInfo> = {};
  if (!body || body === "暂无详细信息。") return { fields, corrections };

  for (const rawLine of body.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const idx = line.indexOf("：");
    if (idx <= 0) continue;
    const label = line.slice(0, idx).trim();
    const key = CARD_FIELD_MAP[label];
    if (!key) continue;
    const val = line.slice(idx + 1).trim();
    if (!val) continue;
    if (!fields[key]) (fields as Record<string, string>)[key] = val;
  }
  return { fields, corrections };
}

/** 统一角色卡分类：用户自定义普通卡（AI 创建 / 移入角色库） */
export function isCustomUserCard(c: { isBuiltin?: boolean; isExtracted?: boolean; origin?: string | null }): boolean {
  return !c.isBuiltin && !c.isExtracted && c.origin !== "synthesized";
}

/** 统一角色卡分类：故事自动提取卡 */
export function isExtractedStoryCard(c: { isBuiltin?: boolean; isExtracted?: boolean; origin?: string | null }): boolean {
  return !c.isBuiltin && !!c.isExtracted && c.origin !== "synthesized";
}

/** 组装角色卡注入正文（消除旧版定位/关系重复，结构化分行并保留最高优先纠偏层）。 */
export function buildCharacterCardContent(
  info: ExtractedCharacterInfo,
  corrections?: readonly string[],
): string {
  const lines: string[] = [];
  const push = (label: string, v?: string) => {
    const t = (v || "").trim();
    if (t) lines.push(`${label}：${t}`);
  };
  push("外貌", info.appearance);
  push("性格", info.personality);
  push("行为开关", info.triggers);
  push("说话方式", info.speechStyle);
  push("背景", info.background);
  push("过往关系", info.relationships);
  push("近况", info.currentStatus);
  push("想要的", info.want);
  push("底线", info.redLine);
  push("分歧时会", info.refusal);

  const cleanCorrections = (corrections ?? []).map((c) => c.trim()).filter(Boolean);
  if (lines.length === 0 && cleanCorrections.length === 0) {
    return `【角色卡·${info.name}】暂无详细信息。`;
  }
  const body = [`【角色卡·${info.name}】`, ...lines];
  if (cleanCorrections.length > 0) {
    body.push(`${CORRECTION_HEADER}${cleanCorrections.join("；")}`);
  }
  return body.join("\n");
}

/** 跨卷增量合并：保留前卷设定、累计新关系与原话、原样保护玩家纠偏规则。 */
export function mergeWithExistingCard(
  existing: { name?: string; systemPrompt?: string | null; mesExample?: string | null },
  incoming: ExtractedCharacterInfo,
): {
  merged: ExtractedCharacterInfo;
  systemPrompt: string;
  mesExample: string;
  corrections: string[];
} {
  const { fields, corrections } = parseCharacterCardContent(existing.systemPrompt);
  const earlierQuotes = parseStoredQuotes(existing.mesExample);
  const earlier: ExtractedCharacterInfo = {
    name: existing.name || incoming.name,
    aliases: [],
    appearance: fields.appearance || "",
    personality: fields.personality || "",
    triggers: fields.triggers || "",
    speechStyle: fields.speechStyle || "",
    background: fields.background || "",
    relationships: fields.relationships || "",
    currentStatus: fields.currentStatus || "",
    want: fields.want || "",
    redLine: fields.redLine || "",
    refusal: fields.refusal || "",
    quotes: earlierQuotes,
  };
  const merged = mergeCharacterInfo(earlier, incoming);
  const mergedQuotesText = formatQuotesForStorage(merged.quotes);
  // 若旧卡是非原话格式的示范（如用户手写的双人对话示范）且本次无新原话，保留旧示范
  const mesExample = mergedQuotesText || (existing.mesExample || "").trim();
  const systemPrompt = buildCharacterCardContent(merged, corrections);
  return { merged, systemPrompt, mesExample, corrections };
}

/* ---------- JSON 解析与清洗 ---------- */

function parseRawQuotes(raw: unknown): CharacterQuote[] {
  if (!Array.isArray(raw)) return [];
  const out: CharacterQuote[] = [];
  for (const item of raw) {
    if (typeof item === "string") {
      const line = cleanQuoteLine(item);
      if (line) out.push({ context: "", line });
      continue;
    }
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    const line = cleanQuoteLine(String(r.line ?? r.quote ?? r.text ?? r["原话"] ?? r["台词"] ?? ""));
    const context = String(r.context ?? r.scene ?? r["语境"] ?? r["场景"] ?? "").trim();
    if (line) out.push({ context, line });
  }
  return out;
}

/** 宽松 JSON 数组解析：容忍 markdown 代码块、前后说明文字与常见中英文别名键。 */
export function parseJsonArray(text: string): ExtractedCharacterInfo[] | null {
  const clean = (text || "").replace(/```json/gi, "").replace(/```/g, "").trim();
  const start = clean.indexOf("[");
  const end = clean.lastIndexOf("]");
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    const arr = JSON.parse(clean.slice(start, end + 1));
    if (!Array.isArray(arr)) return null;
    return arr
      .filter((x) => x && typeof x === "object" && typeof x.name === "string" && x.name.trim())
      .map((x: Record<string, unknown>) => ({
        name: String(x.name).trim(),
        aliases: Array.isArray(x.aliases)
          ? x.aliases.filter((a: unknown): a is string => typeof a === "string").map((a) => a.trim()).filter(Boolean)
          : [],
        appearance: String(x.appearance || "").trim(),
        personality: String(x.personality || "").trim(),
        triggers: String(x.triggers || x.behaviorTriggers || x.quirks || x["行为开关"] || "").trim(),
        speechStyle: String(x.speechStyle || x.speech_style || "").trim(),
        background: String(x.background || "").trim(),
        relationships: String(x.relationships || "").trim(),
        currentStatus: String(x.currentStatus || x.current_status || "").trim(),
        want: String(x.want || "").trim(),
        redLine: String(x.redLine || x.red_line || "").trim(),
        refusal: String(x.refusal || "").trim(),
        quotes: parseRawQuotes(x.quotes ?? x.sampleQuotes ?? x["原话"]),
      }));
  } catch {
    return null;
  }
}

/** 宽松 JSON 对象解析：容忍 markdown 代码块与前后说明文字 */
export function parseJsonObject<T>(text: string): T | null {
  const clean = (text || "").replace(/```json/gi, "").replace(/```/g, "").trim();
  const start = clean.indexOf("{");
  const end = clean.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(clean.slice(start, end + 1)) as T;
  } catch {
    return null;
  }
}

function cleanCharacters(
  list: ExtractedCharacterInfo[],
  playerCharacterName?: string,
  whitelist: readonly string[] = [],
): ExtractedCharacterInfo[] {
  const seen = new Set<string>();
  const out: ExtractedCharacterInfo[] = [];
  for (const c of list) {
    const key = normalizeName(c.name);
    if (!key) continue;
    if (playerCharacterName && key === normalizeName(playerCharacterName)) continue;
    // N4b/B2：提取时也过 A4 路人规则——「灰袍人」「药堂老者」这类不建卡（已知人物除外）
    if (isGenericName(c.name, whitelist)) continue;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(c);
    if (out.length >= MAX_EXTRACT_CHARACTERS) break;
  }
  return out;
}

/** 别名交叉的条目合并成一个人（同一角色的不同叫法被模型拆成两条） */
function mergeByAliases(list: ExtractedCharacterInfo[]): ExtractedCharacterInfo[] {
  const out: ExtractedCharacterInfo[] = [];
  for (const item of list) {
    const keys = new Set([normalizeName(item.name), ...(item.aliases || []).map(normalizeName)].filter(Boolean));
    const hit = out.find(
      (o) => keys.has(normalizeName(o.name)) || (o.aliases || []).some((a) => keys.has(normalizeName(a))),
    );
    if (!hit) {
      out.push(item);
      continue;
    }
    const merged = mergeCharacterInfo(hit, item);
    Object.assign(hit, merged);
  }
  return out;
}

/**
 * 兜底提取：遍历消息解析【场景信息】的「出场角色」字段做频率统计，
 * 出场 ≥ MIN_MENTIONS 次的角色按频率降序取前 MAX_EXTRACT_CHARACTERS 个。
 */
export function fallbackExtractBySceneFields(
  messages: Message[],
  playerCharacterName?: string,
  whitelist: readonly string[] = [],
): ExtractedCharacterInfo[] {
  const counts = new Map<string, number>();
  const tally = (rawName: string) => {
    const name = rawName.trim();
    if (!name || name.length > 12) return;
    if (playerCharacterName && normalizeName(name) === normalizeName(playerCharacterName)) return;
    if (isGenericName(name, whitelist)) return;
    counts.set(name, (counts.get(name) || 0) + 1);
  };
  for (const m of messages) {
    if (m.role !== "assistant") continue;
    // 现代会话走独立 sceneAnalysis JSON；旧会话走正文里的【场景信息】字段
    let handled = false;
    if (m.sceneAnalysis) {
      const parsed = parseSceneAnalysis(m.sceneAnalysis);
      if (parsed?.cast && parsed.cast.length > 0) {
        for (const c of parsed.cast) if (c?.name) tally(c.name);
        handled = true;
      } else if (parsed?.characters) {
        for (const raw of parsed.characters.split(/[、，,／/]/)) tally(raw);
        handled = true;
      }
    }
    if (!handled && m.content) {
      const scene = parseSceneReply(m.content).scene;
      if (scene?.characters) {
        for (const raw of scene.characters.split(/[、，,／/]/)) tally(raw);
      }
    }
  }
  return [...counts.entries()]
    .filter(([, c]) => c >= MIN_MENTIONS)
    .sort((a, b) => b[1] - a[1])
    .slice(0, MAX_EXTRACT_CHARACTERS)
    .map(([name]) => ({
      name,
      aliases: [],
      appearance: "",
      personality: "",
      triggers: "",
      speechStyle: "",
      background: "",
      relationships: "",
      currentStatus: "",
      want: "",
      redLine: "",
      refusal: "",
      quotes: [],
    }));
}

/* ---------- 蒸馏提示词构建（借鉴 ex-skill：原话锚定 + 条件触发器 + 增量对齐） ---------- */

function formatExistingProfilesBlock(profiles?: readonly ExistingCharacterBrief[]): string {
  if (!profiles || profiles.length === 0) return "";
  const lines = profiles
    .filter((p) => p.name && p.name.trim())
    .slice(0, 8)
    .map((p) => {
      const aliasText = p.aliases && p.aliases.length > 0 ? `（别名：${p.aliases.slice(0, 3).join("、")}）` : "";
      const sum = p.summary ? `：${p.summary.replace(/\s+/g, " ").trim().slice(0, 90)}` : "";
      return `- ${p.name.trim()}${aliasText}${sum}`;
    });
  if (lines.length === 0) return "";
  return (
    "\n【已知重要角色（本段若有实质言行必须优先沿用原名并增量补充新进展/新反差，不要拆成新角色）】\n" +
    lines.join("\n") +
    "\n"
  );
}

/** 构造角色蒸馏提示词（纯函数，便于单测与离线评估）。 */
export function buildExtractPrompt(opts: {
  windowText: string;
  playerCharacterName?: string;
  worldBookName?: string;
  existingProfiles?: readonly ExistingCharacterBrief[];
}): { system: string; user: string } {
  const system =
    "你是一位资深小说角色分析师，擅长从故事对话中「蒸馏」人物的真实行为逻辑与说话气质（而非写空泛简历），" +
    "用于长篇续卷保持角色不跑偏。只输出 JSON 数组，不要任何解释文字或 markdown 代码块。";

  const existingBlock = formatExistingProfilesBlock(opts.existingProfiles);
  const user =
    "请从下面的对话记录中蒸馏【有实质戏份的重要角色】（NPC）：\n" +
    "要求：\n" +
    "1. 只提取有真名的具体人物（含上方「已知重要角色」在本段有言行的人，以及新出场且戏份明显的具名角色）；" +
    "「灰袍人」「药堂老者」「瘦高个」这类路人称呼不要提取；" +
    (opts.playerCharacterName ? `当前玩家/主角「${opts.playerCharacterName}」不提取；` : "") +
    `\n2. 最多输出 ${MAX_EXTRACT_CHARACTERS} 个角色，按重要程度排序；\n` +
    "3. 严格输出 JSON 数组（不要 markdown 代码块、不要多余文字），每个元素格式：\n" +
    '[{"name":"角色名","aliases":["别名","昵称"],"appearance":"外貌特征","personality":"可观察的处事方式与反差","triggers":"条件→反应开关与微行为","speechStyle":"句式节奏与表达倾向","background":"背景来历","relationships":"发生过的客观关系事实","currentStatus":"当前状态与近况","want":"他自己想要什么","redLine":"他不会越过的底线","refusal":"意见不同时他怎么拒绝","quotes":[{"context":"触发场景","line":"对话记录中的原话短句"}]}]\n' +
    "4. 严禁堆砌空洞性格形容词（如「外冷内热、心思深沉、温柔体贴」），必须写成具体行为特征或反差" +
    "（例：对外客气周全但绝不松口利害；越在意的事越用玩笑带过）；严禁出现 MBTI、星座、依恋类型等现代心理学标签；\n" +
    "5. triggers 写 1-2 条「什么情况下会怎么反应」的情绪开关、口是心非表现或习惯微动作" +
    "（例：被质疑专业时立刻收起笑意改谈规矩；动怒前习惯沉默并改称全名）；没观察到留空；\n" +
    "6. speechStyle 只写句式节奏与表达习惯（例：多短句、善反问、先拆对方前提再表态），不要编造口癖词表；\n" +
    "7. quotes 摘录 1-3 句最能体现该角色脾气、分寸或语气的话（优先挑日常接话、拒绝顶回、情绪波动时的发言），" +
    "line 必须从下方对话记录中一字不差原样摘录（8-50 字），严禁改写或杜撰；context 不超过 12 字；没找到就给空数组 []；\n" +
    "8. want / redLine / refusal 必须从这个人自己的言行提炼，不要写成「想和主角好」「很信任主角」这类关系结论；\n" +
    "9. relationships 只写发生过的客观事实（例：曾一起逃出山门、替主角挡过一剑），不写好感判断；\n" +
    "10. 凝练紧凑：外貌/说话方式/近况/want/redLine/refusal 各控制在 15-45 字，性格/triggers/relationships 各 25-65 字，拒绝流水账复述剧情；\n" +
    "11. 所有信息必须来自对话记录，不得编造；没有依据的字段填空字符串；\n" +
    `12. 故事所在世界：${opts.worldBookName || "未知世界"}。` +
    existingBlock +
    "\n对话记录如下（==== 之间）：\n====\n" +
    opts.windowText +
    "\n====";

  return { system, user };
}

/** 对单块窗口文本调用 LLM 蒸馏角色；失败/解析失败返回 null。 */
async function extractFromText(
  windowText: string,
  playerCharacterName: string | undefined,
  worldBookName: string | undefined,
  existingProfiles: readonly ExistingCharacterBrief[] | undefined,
  provider: ExtractParams["provider"],
  complete?: ExtractParams["complete"],
  signal?: AbortSignal,
): Promise<ExtractedCharacterInfo[] | null> {
  const { system, user } = buildExtractPrompt({
    windowText,
    playerCharacterName,
    worldBookName,
    existingProfiles,
  });

  let raw = "";
  if (complete) {
    raw = await complete(system, user);
  } else {
    for await (const chunk of streamChat({
      provider,
      model: provider.model,
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
      thinking: false,
      options: { thinkingParam: provider.thinkingParam === "omit" ? "omit" : "send" },
      signal,
    })) {
      raw += chunk.content;
    }
  }
  const parsed = parseJsonArray(raw);
  if (!parsed) return null;
  // 每条原话必须能在当前块原文中核对到，杜绝模型脑补台词
  return parsed.map((c) => ({
    ...c,
    quotes: verifyQuotes(c.quotes, windowText, MAX_QUOTES),
  }));
}

function toBriefFromExtracted(c: ExtractedCharacterInfo): ExistingCharacterBrief {
  const bits = [c.personality, c.triggers, c.want ? `想：${c.want}` : "", c.currentStatus].filter(Boolean);
  return {
    name: c.name,
    aliases: c.aliases,
    summary: bits.join("；").slice(0, 90),
  };
}

/**
 * 用 LLM 从对话中蒸馏主要 NPC 角色。窗口较大时按块增量传递已知角色列表再合并，
 * 避免只看一小段或跨块拆名。JSON 解析失败时回退到场景字段频率统计。
 */
export async function extractCharacters(params: ExtractParams): Promise<ExtractedCharacterInfo[]> {
  const {
    messages,
    playerCharacterName,
    worldBookName,
    whitelist = [],
    existingProfiles = [],
    provider,
    complete,
    signal,
  } = params;
  const chunks = buildWindowTextChunks(messages);
  const merged = new Map<string, ExtractedCharacterInfo>();
  const runningProfiles = new Map<string, ExistingCharacterBrief>();
  for (const p of existingProfiles) {
    const key = normalizeName(p.name);
    if (key) runningProfiles.set(key, p);
  }

  let succeeded = false;
  try {
    for (const text of chunks) {
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      const parsed = await extractFromText(
        text,
        playerCharacterName,
        worldBookName,
        [...runningProfiles.values()],
        provider,
        complete,
        signal,
      );
      if (!parsed || parsed.length === 0) continue;
      succeeded = true;
      for (const c of parsed) {
        const key = normalizeName(c.name);
        if (!key) continue;
        const prev = merged.get(key);
        const next = prev ? mergeCharacterInfo(prev, c) : c;
        merged.set(key, next);
        runningProfiles.set(key, toBriefFromExtracted(next));
      }
    }
  } catch (e) {
    // 用户停止 / 超时：继续向上抛，避免中止后仍用残缺窗口做兜底提取并写入数据
    if (signal?.aborted) throw e;
    console.warn("[characterExtract] LLM call failed, falling back to scene fields:", e);
    if (!succeeded) return fallbackExtractBySceneFields(messages, playerCharacterName, whitelist);
  }

  if (!succeeded) {
    console.warn("[characterExtract] JSON parse failed, falling back to scene fields");
    return fallbackExtractBySceneFields(messages, playerCharacterName, whitelist);
  }
  // 同一角色被模型拆成两条（「阿箬」与别名「箬丫头」）时按别名合并成一个人
  const deduped = mergeByAliases([...merged.values()]);
  const cleaned = cleanCharacters(deduped, playerCharacterName, whitelist);
  return cleaned.length > 0 ? cleaned : fallbackExtractBySceneFields(messages, playerCharacterName, whitelist);
}

/** 单次注入的角色卡上限 */
export const MAX_INJECT_CARDS = 5;
/** 单次注入总字符上限（为原话参考与行为开关预留空间） */
export const INJECT_MAX_CHARS = 2400;

/** 已加载的会话提取角色卡（绑定 + 卡内容） */
export interface LoadedExtractedCard {
  characterCardId: string;
  name: string;
  /** JSON 字符串：出场触发词（角色名 + 别称） */
  triggerWords: string;
  /** 缓存的注入正文（【角色卡·名】…） */
  systemPrompt: string;
  description: string;
  /** 经校验的原话参考或合成卡示范对话（Few-shot 语气锚点） */
  mesExample?: string;
}

function normalizeText(s: string): string {
  return (s || "").toLowerCase().replace(/\s+/g, "");
}

/** 角色已在本轮【在场人物】注入时，剥除角色卡里重复的「想要的 / 底线 / 分歧时会」三行，避免双写冲突。 */
function stripOnstageDuplicateLines(cardText: string): string {
  const lines = cardText.split(/\r?\n/);
  const kept = lines.filter((line) => !/^(?:想要的|底线|分歧时会)：/.test(line.trim()));
  return kept.join("\n").trim();
}

/**
 * 角色卡关键词注入（规则书同机制）：角色触发词（名/别称）出现在最近对话 → 注入该角色卡与原话参考。
 * forceAll 为 true 时（压缩后首条请求）全量注入，帮助 AI 重建上下文。
 * onstageNames 为本轮【在场人物】已覆盖的人物名，命中时自动去重「想要的/底线/分歧时会」。
 */
export function buildCharacterContext(
  cards: LoadedExtractedCard[],
  recentText: string,
  opts?: { maxCards?: number; maxChars?: number; forceAll?: boolean; onstageNames?: readonly string[] },
): string {
  if (!cards || cards.length === 0) return "";
  const maxCards = opts?.maxCards ?? MAX_INJECT_CARDS;
  const maxChars = opts?.maxChars ?? INJECT_MAX_CHARS;
  const haystack = normalizeText(recentText);
  const onstageSet = new Set((opts?.onstageNames ?? []).map((n) => normalizeName(n)).filter(Boolean));

  const hit: LoadedExtractedCard[] = [];
  for (const c of cards) {
    if (hit.length >= maxCards) break;
    if (opts?.forceAll) {
      hit.push(c);
      continue;
    }
    if (!haystack) continue;
    let words: string[] = [];
    try {
      words = JSON.parse(c.triggerWords || "[]") as string[];
    } catch {
      words = [c.name];
    }
    const candidates = [c.name, ...words];
    const matched = candidates.some((w) => {
      const kw = normalizeText(w);
      return kw && kw.length >= 2 && haystack.includes(kw);
    });
    if (matched) hit.push(c);
  }
  if (hit.length === 0) return "";

  const sections: string[] = [];
  let total = 0;
  let hasQuotes = false;
  for (const c of hit) {
    let words: string[] = [];
    try {
      words = JSON.parse(c.triggerWords || "[]") as string[];
    } catch {
      words = [];
    }
    const inOnstage =
      onstageSet.size > 0 &&
      [c.name, ...words].some((w) => onstageSet.has(normalizeName(w)));
    const rawCore = c.systemPrompt
      ? c.systemPrompt.includes(c.name)
        ? c.systemPrompt
        : `【角色卡·${c.name}】${c.description ? `${c.description}\n` : ""}${c.systemPrompt}`
      : `【角色卡·${c.name}】${c.description || ""}`;
    const core = inOnstage ? stripOnstageDuplicateLines(rawCore) || rawCore : rawCore;
    const quoteLine = formatMesExampleForInjection(c.mesExample, 180);
    const full = quoteLine ? `${core}\n${quoteLine}` : core;
    if (total + full.length + 1 <= maxChars) {
      sections.push(full);
      total += full.length + 1;
      if (quoteLine) hasQuotes = true;
    } else if (total + core.length + 1 <= maxChars) {
      // 预算紧张时优先保住角色正文，舍弃原话，不丢整张卡
      sections.push(core);
      total += core.length + 1;
    } else {
      break;
    }
  }
  if (sections.length === 0) return "";
  const quoteNote = hasQuotes ? "；原话参考仅用于把握说话语气与分寸，切勿照抄复读" : "";
  return (
    `【角色状态·当前会话】以下角色设定来自早前对话的自动提取，角色出场时自动注入，请保持角色性格、底线与说话方式一致${quoteNote}：\n` +
    sections.join("\n")
  );
}

/**
 * 幂等保存提取角色：查重范围限定「当前会话已绑定的提取卡」（续集基线卡内合并，不影响其他卷同名卡），
 * 命中则与旧卡增量 Merge（保留前卷外貌/背景与玩家纠偏规则），否则新建并绑定。返回实际保存/更新的角色数。
 */
export async function saveExtractedCharacters(
  cards: ExtractedCharacterInfo[],
  sessionId: string,
  worldBookId: string | null,
): Promise<number> {
  let saved = 0;
  const bound = await loadSessionCharacterCards(sessionId);
  // triggerWords 是 JSON 数组：必须解析后精确比对，不能用 includes 做子串匹配（"林" 会误中 "林雨"）
  const parseTriggers = (raw?: string | null): string[] => {
    try {
      const v = JSON.parse(raw || "[]");
      return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
    } catch {
      return [];
    }
  };
  for (const info of cards) {
    if (!normalizeName(info.name)) continue;
    const triggerWords = [info.name, ...(info.aliases || [])].map((t) => t.trim()).filter(Boolean);
    const aliasSet = new Set(triggerWords);
    const now = Date.now();
    // 只在本会话已绑定的提取卡中按名字/别称精确匹配（不查全局，避免改到其他卷的卡）
    const existing = bound.find((b) => {
      if (b.name === info.name) return true;
      return parseTriggers(b.triggerWords).some((w) => aliasSet.has(w.trim()));
    });
    if (existing) {
      let existingTags: string[] = [];
      try {
        existingTags = JSON.parse(existing.tags || "[]");
      } catch {
        existingTags = [];
      }
      // 合成卡是主要角色：压缩提取只补描述、触发词与空缺示范，不改 systemPrompt、也不打"提取"标
      const synthetic = existing.origin === "synthesized";
      const mergedCard = synthetic
        ? null
        : mergeWithExistingCard(
            { name: existing.name, systemPrompt: existing.systemPrompt, mesExample: existing.mesExample },
            info,
          );
      const description = ((mergedCard?.merged.relationships || info.relationships || existing.description || info.name) as string).slice(0, 80);
      const newQuotesText = formatQuotesForStorage(info.quotes);
      await updateCharacterCard(existing.characterCardId, {
        description,
        personality: mergedCard?.merged.personality || info.personality,
        scenario: mergedCard?.merged.currentStatus || info.currentStatus,
        ...(synthetic
          ? {
              ...(newQuotesText && !(existing.mesExample || "").trim() ? { mesExample: newQuotesText } : {}),
            }
          : {
              systemPrompt: mergedCard!.systemPrompt,
              mesExample: mergedCard!.mesExample,
              tags: [...existingTags.filter((t) => t !== "提取"), "提取"],
              isExtracted: true,
            }),
        worldBookId,
        triggerWords: [...new Set([...parseTriggers(existing.triggerWords), ...triggerWords])],
        updatedAt: now,
      });
    } else {
      const id = "ccx_" + now + "_" + Math.random().toString(36).slice(2, 8);
      const description = (info.relationships || info.personality || info.name).slice(0, 80);
      await insertCharacterCard({
        id,
        name: info.name,
        description,
        systemPrompt: buildCharacterCardContent(info),
        mesExample: formatQuotesForStorage(info.quotes),
        emoji: "🎭",
        tags: ["提取"],
        isBuiltin: false,
        isExtracted: true,
        origin: "extracted",
        triggerWords,
        personality: info.personality,
        scenario: info.currentStatus,
        worldBookId,
        createdAt: now,
        updatedAt: now,
      });
      await insertSessionCharacterCard({ sessionId, characterCardId: id, worldBookId });
    }
    saved++;
  }
  return saved;
}

/* ---------- 创建模式：单角色完整提炼 ---------- */

function formatDraftQuotes(raw: unknown): string {
  if (typeof raw === "string") return raw.trim();
  const list = parseRawQuotes(raw);
  return formatQuotesForStorage(list);
}

function normalizeDraft(raw: Record<string, unknown>, existing?: CharacterDraft | null): CharacterDraft | null {
  const name = String(raw.name || existing?.name || "").trim();
  if (!name) return null;
  const aliases = Array.isArray(raw.aliases)
    ? raw.aliases.filter((a: unknown): a is string => typeof a === "string").map((a) => a.trim()).filter(Boolean)
    : [];
  const rawTriggers = Array.isArray(raw.triggerWords)
    ? raw.triggerWords.filter((a: unknown): a is string => typeof a === "string").map((a) => a.trim()).filter(Boolean)
    : [];
  const triggerWords = [...new Set([name, ...aliases, ...rawTriggers])];
  const pick = (v: unknown, fallback = "") => {
    const s = typeof v === "string" ? v.trim() : "";
    return s || fallback;
  };
  return {
    name,
    emoji: typeof raw.emoji === "string" && raw.emoji.trim() ? raw.emoji.trim() : existing?.emoji || "🎭",
    tags: Array.isArray(raw.tags)
      ? raw.tags.filter((t: unknown): t is string => typeof t === "string").map((t) => t.trim()).filter(Boolean)
      : existing?.tags ?? [],
    description: pick(raw.description || raw.relationships, existing?.description || "").slice(0, 80),
    appearance: pick(raw.appearance, existing?.appearance || ""),
    personality: pick(raw.personality, existing?.personality || ""),
    triggers: pick(raw.triggers || raw.behaviorTriggers || raw["行为开关"], existing?.triggers || ""),
    speechStyle: pick(raw.speechStyle || raw.speech_style, existing?.speechStyle || ""),
    background: pick(raw.background, existing?.background || ""),
    flaws: pick(raw.flaws || raw["缺点"], existing?.flaws || ""),
    abilities: pick(raw.abilities || raw["能力"], existing?.abilities || ""),
    relationships: pick(raw.relationships, existing?.relationships || ""),
    goals: pick(raw.goals || raw.want, existing?.goals || ""),
    redLine: pick(raw.redLine || raw.red_line || raw["底线"], existing?.redLine || ""),
    refusal: pick(raw.refusal || raw["拒绝方式"], existing?.refusal || ""),
    quotes: formatDraftQuotes(raw.quotes ?? raw.sampleQuotes) || existing?.quotes || "",
    corrections: pick(raw.corrections || raw["纠偏规则"], existing?.corrections || ""),
    triggerWords,
  };
}

export interface CreateExtractParams {
  messages: Message[];
  /** 增量模式：已保存的角色设定（prompt 中提供，AI 重出同名角色最新版本） */
  existing?: CharacterDraft | null;
  provider: {
    model: string;
    baseUrl: string;
    apiKey: string;
    type?: ProviderType;
    protocol?: "openai" | "anthropic" | "gemini";
    thinkingParam?: "auto" | "send" | "omit";
  };
  /** 可选注入的模型调用器（单测用） */
  complete?: (system: string, user: string) => Promise<string>;
  signal?: AbortSignal;
}

/** 构造创建模式角色提炼提示词（纯函数）。 */
export function buildCreateExtractPrompt(
  messages: Message[],
  existing?: CharacterDraft | null,
): { system: string; user: string } {
  const windowText = buildWindowText(messages);
  const system =
    "你是一位资深小说编辑与角色设定师。请从用户的创建对话中提炼出完整、有活人感的「角色设定卡」，用于角色扮演与故事创作。" +
    "只输出一个 JSON 对象，不要任何解释文字或 markdown 代码块。";

  let user =
    "请从下面的创建对话中提炼角色设定：\n" +
    "要求：\n" +
    "1. 只使用对话中明确提及或共同敲定的信息，不要替用户凭空编造；没有的信息填空字符串；\n" +
    "2. 输出 JSON 对象，格式：\n" +
    '{"name":"角色名","aliases":["别名","昵称"],"emoji":"角色表情符号","tags":["标签"],"description":"一句话简介","appearance":"外貌特征","personality":"具体性格与反差（忌空泛形容词）","triggers":"情绪开关、口是心非或标志微行为","speechStyle":"句式节奏与表达倾向","background":"背景来历","flaws":"缺点或弱点","abilities":"特殊能力、专长或标志习惯","relationships":"与主角及其他角色的关系","goals":"独立目标与执念","redLine":"绝不退让的底线","refusal":"意见不同时如何拒绝或周旋","quotes":[{"context":"场景","line":"代表性台词"}],"corrections":"用户的特别禁演/纠偏要求","triggerWords":["出场触发词"]}\n' +
    "3. triggerWords 用角色名与别名；tags 用 2-4 个精炼标签；\n" +
    "4. personality / triggers / speechStyle 写可观察的行为方式，严禁堆砌 MBTI/星座标签；quotes 若对话里有用户给的台词例子就原样保留（最多 3 条），没有可留空数组 []。";

  if (existing) {
    user +=
      "\n5. 这是增量修改：下面提供「已有设定」，请输出完整的最新版本（以新对话中的信息覆盖同名角色旧设定，未提及的字段保留旧值）。";
  }

  user +=
    (existing
      ? `\n\n【已有设定】\n名称：${existing.name}\n外貌：${existing.appearance}\n性格：${existing.personality}\n行为开关：${existing.triggers || ""}\n说话方式：${existing.speechStyle}\n背景：${existing.background}\n缺点：${existing.flaws || ""}\n能力：${existing.abilities || ""}\n关系：${existing.relationships}\n目标：${existing.goals}\n底线：${existing.redLine || ""}\n分歧时会：${existing.refusal || ""}\n代表台词：${existing.quotes || ""}\n纠偏规则：${existing.corrections || ""}\n`
      : "") +
    "\n创建对话如下（==== 之间）：\n====\n" +
    windowText +
    "\n====";

  return { system, user };
}

/**
 * 从创建模式对话中提炼单个完整角色设定。JSON 解析失败返回 null（调用方提示重试）。
 */
export async function extractCharacterForCreate(params: CreateExtractParams): Promise<CharacterDraft | null> {
  const { messages, existing, provider, complete, signal } = params;
  const { system, user } = buildCreateExtractPrompt(messages, existing);

  let raw = "";
  try {
    if (complete) {
      raw = await complete(system, user);
    } else {
      for await (const chunk of streamChat({
        provider,
        model: provider.model,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
        thinking: false,
        options: { thinkingParam: provider.thinkingParam === "omit" ? "omit" : "send" },
        signal,
      })) {
        raw += chunk.content;
      }
    }
  } catch (e) {
    console.warn("[characterExtract] create LLM call failed:", e);
    return null;
  }

  const parsed = parseJsonObject<Record<string, unknown>>(raw);
  if (!parsed) {
    console.warn("[characterExtract] create JSON parse failed");
    return null;
  }
  return normalizeDraft(parsed, existing);
}
