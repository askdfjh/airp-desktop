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

/** 单次提取的角色上限 */
export const MAX_EXTRACT_CHARACTERS = 5;
/** 提取窗口总字符上限（超出截断，控制 token 消耗） */
export const EXTRACT_WINDOW_CHARS = 15000;
/** 出场频率兜底阈值：场景信息中至少出现 N 次才算主要角色 */
export const MIN_MENTIONS = 3;

/** 粗估 token 数：CJK 约 1 token/字，其余约 4 字符/token（避免中文被明显低估）。 */
export function estimateTokens(text: string): number {
  const s = text || "";
  if (!s) return 1;
  const cjk = (s.match(/[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/g) || []).length;
  const rest = Math.max(0, s.length - cjk);
  return Math.max(1, Math.ceil(cjk + rest / 4));
}

export interface ExtractedCharacterInfo {
  name: string;
  aliases: string[];
  appearance: string;
  personality: string;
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
  /** 调用 LLM 所需的 Provider 信息 */
  provider: {
    model: string;
    baseUrl: string;
    apiKey: string;
    type?: ProviderType;
    protocol?: "openai" | "anthropic" | "gemini";
    thinkingParam?: "auto" | "send" | "omit";
  };
  signal?: AbortSignal;
}

function normalizeName(s: string): string {
  return (s || "").trim().replace(/\s+/g, "");
}

function buildWindowText(messages: Message[]): string {
  const recent = messages.slice(-40);
  const out: string[] = [];
  let total = 0;
  for (const m of recent) {
    if (m.role === "system") continue;
    const label = m.role === "user" ? "玩家" : "AI";
    const text = (m.content || "").slice(0, 600);
    out.push(`${label}：${text}`);
    total += text.length + label.length + 2;
    if (total > EXTRACT_WINDOW_CHARS) break;
  }
  return out.join("\n");
}

/** 把整个窗口按约 EXTRACT_WINDOW_CHARS 字符分块（分块提取后合并，避免只看最后一小段）。 */
function buildWindowTextChunks(messages: Message[]): string[] {
  const chunks: string[] = [];
  let lines: string[] = [];
  let total = 0;
  for (const m of messages) {
    if (m.role === "system") continue;
    const label = m.role === "user" ? "玩家" : "AI";
    const text = (m.content || "").slice(0, 600);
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

/** 合并同一角色在多块中的提取结果：空字段互补，aliases 取并集，近况以靠后（更新）的块为准。 */
function mergeCharacterInfo(a: ExtractedCharacterInfo, b: ExtractedCharacterInfo): ExtractedCharacterInfo {
  const pick = (x: string, y: string) => (x && x.trim() ? x : y || "");
  return {
    name: a.name || b.name,
    aliases: [...new Set([...a.aliases, ...b.aliases])],
    appearance: pick(a.appearance, b.appearance),
    personality: pick(a.personality, b.personality),
    speechStyle: pick(a.speechStyle, b.speechStyle),
    background: pick(a.background, b.background),
    relationships: pick(a.relationships, b.relationships),
    currentStatus: b.currentStatus && b.currentStatus.trim() ? b.currentStatus : a.currentStatus,
    want: pick(a.want, b.want),
    redLine: pick(a.redLine, b.redLine),
    refusal: pick(a.refusal, b.refusal),
  };
}

/** 宽松 JSON 数组解析：容忍 markdown 代码块与前后说明文字 */
function parseJsonArray(text: string): ExtractedCharacterInfo[] | null {
  const clean = (text || "").replace(/```json/gi, "").replace(/```/g, "").trim();
  const start = clean.indexOf("[");
  const end = clean.lastIndexOf("]");
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    const arr = JSON.parse(clean.slice(start, end + 1));
    if (!Array.isArray(arr)) return null;
    return arr
      .filter((x) => x && typeof x === "object" && typeof x.name === "string" && x.name.trim())
      .map((x) => ({
        name: String(x.name).trim(),
        aliases: Array.isArray(x.aliases)
          ? x.aliases.filter((a: unknown) => typeof a === "string").map((a: string) => a.trim()).filter(Boolean)
          : [],
        appearance: String(x.appearance || "").trim(),
        personality: String(x.personality || "").trim(),
        speechStyle: String(x.speechStyle || "").trim(),
        background: String(x.background || "").trim(),
        relationships: String(x.relationships || "").trim(),
        currentStatus: String(x.currentStatus || "").trim(),
        want: String(x.want || "").trim(),
        redLine: String(x.redLine || x.red_line || "").trim(),
        refusal: String(x.refusal || "").trim(),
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
    const keys = new Set([normalizeName(item.name), ...item.aliases.map(normalizeName)]);
    const hit = out.find(
      (o) => keys.has(normalizeName(o.name)) || o.aliases.some((a) => keys.has(normalizeName(a))),
    );
    if (!hit) {
      out.push(item);
      continue;
    }
    const merged = mergeCharacterInfo(hit, item);
    hit.appearance = merged.appearance;
    hit.personality = merged.personality;
    hit.speechStyle = merged.speechStyle;
    hit.background = merged.background;
    hit.relationships = merged.relationships;
    hit.currentStatus = merged.currentStatus;
    hit.want = merged.want;
    hit.redLine = merged.redLine;
    hit.refusal = merged.refusal;
    hit.aliases = merged.aliases;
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
      speechStyle: "",
      background: "",
      relationships: "",
      currentStatus: "",
      want: "",
      redLine: "",
      refusal: "",
    }));
}

/** 组装角色卡注入正文（P2 注入时使用） */
export function buildCharacterCardContent(info: ExtractedCharacterInfo): string {
  const parts: string[] = [];
  const push = (label: string, v: string) => {
    if (v && v.trim()) parts.push(`${label}：${v.trim()}`);
  };
  push("定位", info.relationships ? `${info.name}（${info.relationships}）` : "");
  push("外貌", info.appearance);
  push("性格", info.personality);
  push("说话风格", info.speechStyle);
  push("背景", info.background);
  push("关系", info.relationships);
  push("近况", info.currentStatus);
  push("想要的", info.want);
  push("底线", info.redLine);
  push("分歧时会", info.refusal);
  const body = parts.length > 0 ? parts.join("。") + "。" : "暂无详细信息。";
  return `【角色卡·${info.name}】${body}`;
}

/** 对单块窗口文本调用 LLM 提取角色；失败/解析失败返回 null。 */
async function extractFromText(
  windowText: string,
  playerCharacterName: string | undefined,
  worldBookName: string | undefined,
  provider: ExtractParams["provider"],
  signal?: AbortSignal,
): Promise<ExtractedCharacterInfo[] | null> {
  const systemPrompt =
    "你是一位资深小说编辑。请从用户提供的对话记录中，识别出出场的重要角色（NPC），用于建立角色卡，" +
    "保证长对话压缩后角色设定不跑偏。只输出 JSON 数组，不要任何解释文字或 markdown 代码块。";

  const userPrompt =
    "请从下面的对话记录中提取【出场的重要角色】（NPC）：\n" +
    "要求：\n" +
    "1. 只提取对剧情重要、出场频繁（一般 3 次以上）的角色；只写有真名的具体人物，" +
    "「灰袍人」「药堂老者」「瘦高个」这类称呼不算人物，不要提取；" +
    (playerCharacterName ? `当前玩家/主角「${playerCharacterName}」不提取；` : "") +
    "\n2. 最多输出 " + MAX_EXTRACT_CHARACTERS + " 个角色，按重要程度排序；\n" +
    "3. 严格输出 JSON 数组（不要 markdown 代码块、不要多余文字），每个元素格式：\n" +
    '[{"name":"角色名","aliases":["别名","昵称"],"appearance":"外貌特征","personality":"性格特点","speechStyle":"说话风格","background":"背景来历","relationships":"与玩家及其他角色的关系","currentStatus":"当前状态与近况","want":"他想要什么","redLine":"他不会越过的底线","refusal":"和主角意见不同时他怎么拒绝"}]\n' +
    "4. 所有信息必须来自对话记录，不得编造；没有的信息填空字符串；\n" +
    "5. want / redLine / refusal 必须从这个人自己的言行提炼（他说过要什么、在什么上不肯让、被反对时怎么回）；" +
    "不要写成「想和主角好」「很信任主角」这类关系结论；\n" +
    "6. relationships 只写发生过的事实（例：曾一起逃出山门、替他挡过一剑），不写好感判断（很信任主角、对主角有好感）；\n" +
    "7. 对话发生在世界：" + (worldBookName || "未知世界") + "。\n" +
    "对话记录如下（==== 之间）：\n====\n" + windowText + "\n====";

  let raw = "";
  for await (const chunk of streamChat({
    provider,
    model: provider.model,
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user", content: userPrompt },
    ],
    thinking: false,
    options: { thinkingParam: provider.thinkingParam === "omit" ? "omit" : "send" },
    signal,
  })) {
    raw += chunk.content;
  }
  return parseJsonArray(raw);
}

/**
 * 用 LLM 从对话中提取主要 NPC 角色。窗口较大时分块提取再合并（map-reduce），
 * 避免只看到开头/末尾一小段。JSON 解析失败时回退到场景字段频率统计。
 */
export async function extractCharacters(params: ExtractParams): Promise<ExtractedCharacterInfo[]> {
  const { messages, playerCharacterName, worldBookName, whitelist = [], provider, signal } = params;
  const chunks = buildWindowTextChunks(messages);
  const merged = new Map<string, ExtractedCharacterInfo>();
  let succeeded = false;
  try {
    for (const text of chunks) {
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      const parsed = await extractFromText(text, playerCharacterName, worldBookName, provider, signal);
      if (!parsed || parsed.length === 0) continue;
      succeeded = true;
      for (const c of parsed) {
        const key = normalizeName(c.name);
        if (!key) continue;
        const prev = merged.get(key);
        merged.set(key, prev ? mergeCharacterInfo(prev, c) : c);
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
/** 单次注入总字符上限 */
export const INJECT_MAX_CHARS = 2000;

/** 已加载的会话提取角色卡（绑定 + 卡内容） */
export interface LoadedExtractedCard {
  characterCardId: string;
  name: string;
  /** JSON 字符串：出场触发词（角色名 + 别称） */
  triggerWords: string;
  /** 缓存的注入正文（【角色卡·名】…） */
  systemPrompt: string;
  description: string;
}

function normalizeText(s: string): string {
  return (s || "").toLowerCase().replace(/\s+/g, "");
}

/**
  * 角色卡关键词注入（规则书同机制）：角色触发词（名/别称）出现在最近对话 → 注入该角色卡。
 * forceAll 为 true 时（压缩后首条请求）全量注入，帮助 AI 重建上下文。
 */
export function buildCharacterContext(
  cards: LoadedExtractedCard[],
  recentText: string,
  opts?: { maxCards?: number; maxChars?: number; forceAll?: boolean },
): string {
  if (!cards || cards.length === 0) return "";
  const maxCards = opts?.maxCards ?? MAX_INJECT_CARDS;
  const maxChars = opts?.maxChars ?? INJECT_MAX_CHARS;
  const haystack = normalizeText(recentText);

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
  for (const c of hit) {
    const line = c.systemPrompt
      ? c.systemPrompt.includes(c.name)
        ? c.systemPrompt
        : `【角色卡·${c.name}】${c.description ? `${c.description}\n` : ""}${c.systemPrompt}`
      : `【角色卡·${c.name}】${c.description || ""}`;
    if (total + line.length + 1 > maxChars) break;
    sections.push(line);
    total += line.length + 1;
  }
  if (sections.length === 0) return "";
  return "【角色状态·当前会话】以下角色设定来自早前对话的自动提取，角色出场时自动注入，请保持角色设定一致：\n" + sections.join("\n");
}

/**
 * 幂等保存提取角色：查重范围限定「当前会话已绑定的提取卡」（续集基线卡内合并，不影响其他卷同名卡），
 * 命中则更新该卡，否则新建并绑定。返回实际保存/更新的角色数。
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
    const triggerWords = [info.name, ...info.aliases].map((t) => t.trim()).filter(Boolean);
    const aliasSet = new Set(triggerWords);
    const description = (info.relationships || info.name).slice(0, 80);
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
      // 合成卡是主要角色：压缩提取只补描述与触发词，不改 systemPrompt、也不打"提取"标
      const synthetic = existing.origin === "synthesized";
      await updateCharacterCard(existing.characterCardId, {
        description,
        personality: info.personality,
        scenario: info.currentStatus,
        ...(synthetic
          ? {}
          : {
              systemPrompt: buildCharacterCardContent(info),
              tags: [...existingTags.filter((t) => t !== "提取"), "提取"],
              isExtracted: true,
            }),
        worldBookId,
        triggerWords: [...new Set([...parseTriggers(existing.triggerWords), ...triggerWords])],
        updatedAt: now,
      });
    } else {
      const id = "ccx_" + now + "_" + Math.random().toString(36).slice(2, 8);
      await insertCharacterCard({
        id,
        name: info.name,
        description,
        systemPrompt: buildCharacterCardContent(info),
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

function normalizeDraft(raw: Record<string, unknown>): CharacterDraft | null {
  const name = String(raw.name || "").trim();
  if (!name) return null;
  const aliases = Array.isArray(raw.aliases)
    ? raw.aliases.filter((a: unknown) => typeof a === "string").map((a: string) => a.trim()).filter(Boolean)
    : [];
  return {
    name,
    emoji: typeof raw.emoji === "string" && raw.emoji ? raw.emoji : "🎭",
    tags: Array.isArray(raw.tags)
      ? raw.tags.filter((t: unknown) => typeof t === "string").map((t: string) => t.trim()).filter(Boolean)
      : [],
    description: String(raw.description || raw.relationships || "").trim().slice(0, 80),
    appearance: String(raw.appearance || "").trim(),
    personality: String(raw.personality || "").trim(),
    speechStyle: String(raw.speechStyle || "").trim(),
    background: String(raw.background || "").trim(),
    relationships: String(raw.relationships || "").trim(),
    goals: String(raw.goals || "").trim(),
    triggerWords: aliases.length > 0 ? [name, ...aliases] : [name],
  };
}

export interface CreateExtractParams {
  messages: Message[];
  /** 增量模式：已保存的角色设定（prompt 中提供，AI 重出同名角色最新版本） */
  existing?: CharacterDraft | null;
  provider: { model: string; baseUrl: string; apiKey: string };
  signal?: AbortSignal;
}

/**
 * 从创建模式对话中提炼单个完整角色设定。JSON 解析失败返回 null（调用方提示重试）。
 */
export async function extractCharacterForCreate(params: CreateExtractParams): Promise<CharacterDraft | null> {
  const { messages, existing, provider, signal } = params;
  const windowText = buildWindowText(messages);

  const systemPrompt =
    "你是一位资深小说编辑与角色设定师。请从用户的创建对话中提炼出完整的「角色设定卡」，用于角色扮演应用。" +
    "只输出一个 JSON 对象，不要任何解释文字或 markdown 代码块。";

  let userPrompt =
    "请从下面的创建对话中提炼角色设定：\n" +
    "要求：\n" +
    "1. 只使用对话中明确提及的信息，不要编造；没有的信息填空字符串；\n" +
    "2. 输出 JSON 对象，格式：\n" +
    '{"name":"角色名","aliases":["别名","昵称"],"emoji":"角色表情符号","tags":["标签"],"description":"一句话简介","appearance":"外貌特征","personality":"性格特点","speechStyle":"说话风格","background":"背景来历","relationships":"与主角及其他角色的关系","goals":"目标与欲望","triggerWords":["出场触发词"]}\n' +
    "3. triggerWords 用角色名与别名；tags 用 2-4 个精炼标签；\n" +
    "4. appearance/personality/background 等信息具体完整（20-80字）。";

  if (existing) {
    userPrompt +=
      "\n5. 这是增量修改：下面提供「已有设定」，请输出完整的最新版本（以新对话中的信息覆盖同名角色旧设定，未提及的字段保留旧值）。";
  }

  userPrompt +=
    (existing
      ? `\n\n【已有设定】\n名称：${existing.name}\n外貌：${existing.appearance}\n性格：${existing.personality}\n说话风格：${existing.speechStyle}\n背景：${existing.background}\n关系：${existing.relationships}\n目标：${existing.goals}\n`
      : "") +
    "\n创建对话如下（==== 之间）：\n====\n" + windowText + "\n====";

  let raw = "";
  try {
    for await (const chunk of streamChat({
      provider,
      model: provider.model,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
      thinking: false,
      signal,
    })) {
      raw += chunk.content;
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
  return normalizeDraft(parsed);
}
