import { streamChat, type ApiMessage } from "@/providers";
import { isMetaSuggestion } from "@/lib/sceneTemplate";
import { logError } from "@/lib/appLog";
import { cleanPersonName } from "@/lib/castWatch";
import { pickKey } from "@/lib/jsonPick";
import {
  normalizeNpcOrigin,
  originOptionsForMode,
  originBadgeLabel,
  type NpcOriginLayer,
  type StoryVoiceMode,
} from "@/lib/randomness/npcVoiceLayer";
import type { ProtagonistArchive } from "@/types";

/** R22：cast 条目里的键名（toward / 态度 / 对主角）兜底取中文键 */
function pickKeyOf(obj: Record<string, unknown>, keys: readonly string[]): unknown {
  return pickKey(obj, keys);
}

/** R22：toward 的中英文写法都收，其它一律 none */
function toToward(value: unknown): CastToward {
  const v = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (v === "yield" || v === "让步" || v === "顺从" || v === "yielding") return "yield";
  if (v === "hold" || v === "坚持" || v === "对抗" || v === "holding") return "hold";
  return "none";
}

/** 这一段里某个人对主角的姿态：让步 / 坚持自己 / 与本段无关 */
export type CastToward = "yield" | "hold" | "none";

export interface CastMember {
  name: string;
  toward: CastToward;
  origin?: NpcOriginLayer;
}

/** 格式分析结果：章节名 + 场景信息 + 对话推荐 + 角色后台进展（独立 API 请求生成） */
export interface SceneAnalysis {
  chapterTitle?: string;
  /** 故事书名（仅会话还是默认标题时请求，规范 UI3-6） */
  storyTitle?: string;
  location?: string;
  time?: string;
  characters?: string;
  cause?: string;
  suggestions: string[];
  /** 其他主要角色在幕后的进展（玩家不可见，注入下一轮正文生成上下文） */
  hiddenProgress?: string;
  /** 这一段的紧张度（0～10 整数，叙事节奏用；缺失时按上一轮值） */
  tension?: number;
  /** 这一段出场的有名字的人（N1 只记录，N2 用它做让步检测与人物收集） */
  cast?: CastMember[];
  /** 这一段没有名字的路人（最多 4 个，不进人物表，只做展示） */
  extras?: string[];
  /** 这一段是否把本卷主线解决了（高潮 → 收束） */
  arcResolved?: boolean;
  /** N4c：这一段和本卷卷纲主线有没有关系（没有卷纲时不问） */
  onArc?: boolean;
  /** 首幕提取的主角身份 / 位置 / 眼前目标 */
  protagonist?: ProtagonistArchive;
}

/** 场景分析调用结果：成功时含 SceneAnalysis，失败时 error 携带真实原因 */
export interface SceneAnalysisResult {
  analysis: SceneAnalysis | null;
  error?: string;
}

export interface AnalyzeArc {
  goal: string;
  antagonist: string;
  place: string;
}

export interface AnalyzeSuggestionContext {
  genre?: string;
  castPack?: "romance" | "life" | "power" | "thriller";
  /** 在场或近期活跃的主要角色及其表面交流意愿（只含表面意愿，绝不含隐藏敌意） */
  activeMainPeople?: Array<{ name: string; tier: string; away?: boolean }>;
  /** 连续停留在同一地点或同一件事上的轮数 */
  stuckRounds?: number;
}

function buildSuggestionGuidance(ctx?: AnalyzeSuggestionContext): { contextBlock: string; rulesText: string } {
  const isRomance = ctx?.castPack === "romance";
  const stuck = (ctx?.stuckRounds ?? 0) >= 2;
  const ctxLines: string[] = [];
  if (ctx?.genre) ctxLines.push(`题材：${ctx.genre}`);
  if (ctx?.activeMainPeople && ctx.activeMainPeople.length > 0) {
    const peopleText = ctx.activeMainPeople
      .slice(0, 4)
      .map((p) => `${p.name}（交流意愿：${p.tier}${p.away ? "，正在回避中勿硬缠" : ""}）`)
      .join("、");
    ctxLines.push(`主要角色现状：${peopleText}`);
  }
  if (stuck) {
    ctxLines.push(
      `节奏提醒：已在当前地点或同一件公事上连续停留 ${ctx?.stuckRounds} 轮，推荐选项务必打破循环（收尾当前事务 / 切换时间或场景 / 转向私人互动）`,
    );
  }
  const contextBlock = ctxLines.length > 0 ? `\n【推荐语境】${ctxLines.join("；")}\n` : "";

  const rulesText = isRomance
    ? `- suggestions 必须输出 3 条结构分化、玩家可直接执行的剧情行动或对话，严禁三条都围着同一件公事细节原地打转：
  1. 推进或干脆收尾当前事务（推动结果落地，不重复琐碎流程）；
  2. 围绕主要角色展开私人/情感向互动（试探心思、轻松拌嘴、私下搭话或观察情绪；若某角色正在回避中，则给彼此留余地或转向其他角色，勿死缠烂打）；
  3. 推进时间或切换场景（如下班后、傍晚、次日或换到非办公/生活化场所，自然开启新的相处契机）`
    : `- suggestions 必须输出 3 条结构分化、玩家可直接执行的剧情行动或对话，严禁三条都困在同一个步骤里原地打转：
  1. 推进或收尾眼下正在处理的事（拿结果、定方案或做取舍）；
  2. 与主要角色展开实质互动（试探口风、交换筹码、私人对话或改变相处节奏；对正在回避的角色勿硬缠）；
  3. 推进时间或切换场景/线索（换个时间点、换个地点或另辟路径）`;

  return { contextBlock, rulesText };
}

export function buildAnalyzePrompt(
  body: string,
  currentChapterTitle?: string,
  includeHiddenProgress = true,
  withTitle = false,
  withArc = false,
  arc?: AnalyzeArc,
  withProtagonist = false,
  voiceMode?: StoryVoiceMode | null,
  suggestionCtx?: AnalyzeSuggestionContext,
): string {
  const originChoices = originOptionsForMode(voiceMode);
  const castOriginField = originChoices.length > 0
    ? `, "origin": "${originChoices.map((o) => originBadgeLabel(o, voiceMode)).join(" / ")} / 未知"`
    : "";
  const { contextBlock, rulesText } = buildSuggestionGuidance(suggestionCtx);
  return `你是小说版面编辑。根据下方故事正文，提取版面信息并严格输出 JSON（不要 Markdown 代码块标记，不要任何解释文字，只输出 JSON 对象本身）：
${arc ? `\n【本卷主线】${arc.goal}${arc.antagonist ? `；关键人物/对手：${arc.antagonist}` : ""}；主线地点：${arc.place}\n` : ""}${contextBlock}
{
  "chapterTitle": "章节名：仅当剧情推进到新阶段（场景切换/重大事件/时间跳跃）时才更新，4-10 字古典章回体风格（如：初入宗门、山门惊变）；否则原样返回当前章节名${currentChapterTitle ? `「${currentChapterTitle}」` : "（没有则返回空字符串）"}",
  "location": "当前具体地点，一句话",
  "time": "当前时间（如：辰时·上午、深夜）",
  "characters": "本段出场角色名，用顿号分隔",
  "cause": "本段剧情的起因，一句话",
  "tension": 这一段冲突和危险的程度，0～10 的整数（0 日常、3 小麻烦、5 明确冲突、7 生死或决裂、10 决战）,
  "cast": [{"name": "本段出场的有名字的人（不含主角）", "toward": "yield / hold / none"${castOriginField}}],
  "extras": ["本段出场但没有名字的路人，如「拎保温杯的大姐」「工作人员」，最多 4 条"],
  "arcResolved": 本卷核心矛盾是否已彻底分出胜负或落定结局（true / false；仅到达某地点、暂时脱险、刚与对手照面或冲突仍悬而未决一律填 false）,${withArc ? `
  "onArc": 主角是否主动推进本卷卷纲主线、或主动与本卷关键人物/对手正面互动交锋（true / false；日常起居、帮工、闲聊、闲逛，以及避开主线与关键人物一律 false）` : ""}
  "suggestions": ["方向1：推进或收尾当前事务", "方向2：与主要角色的私人/关系向互动", "方向3：推进时间或切换新场景"]${withTitle ? `,
  "storyTitle": "故事书名：用正文呈现的故事内核起一个 4-8 字书名（如：青云问道、雾港档案），不要用「主角的冒险」这类占位名"` : ""}${withProtagonist ? `,
  "protagonist": {"identity": "主角当前身份/处境（8-22字）", "location": "主角此刻身处何地（6-18字）", "goal": "主角眼前最紧迫的目标（8-24字）"}` : ""}${includeHiddenProgress ? `,
  "hiddenProgress": "一句话概括其他主要角色（不包含主角）在幕后的各自进展——他们的行动、计划、动向；这是玩家不可见的幕后信息，正文中不得出现"` : ""}
}

要求：
${rulesText}
- 严禁元操作类选项（查看世界设定/图鉴/背景资料/角色设定等），严禁把注入的设定条目原样抄入推荐
- tension 只看这一段本身的冲突和危险程度，不看主角有多强；赶路、翻书、打听、闲聊这种没有对立、没有危险的段落给 0～2；出现明确的阻拦、欺骗、威胁或动手才给 3～5；生死、决裂、摊牌才到 7 以上。不要因为主角身份特殊或背景宏大就抬高分数
- cast 最多 6 个人，只写这一段真的开口或动手的人；toward 是他们这一段对主角的姿态：
  yield = 顺着主角、附和他、夸他；hold = 坚持自己的打算、拒绝、提条件；none = 和主角没有直接来往
- cast 只写有名字的人：姓名（沈砚舟）、称号（沈嬷嬷）、固定称呼（赵师兄、柳掌柜）都算；
  「翻手机的男人」「工作人员」「拎保温杯的大姐」这类没有名字的路人一律写进 extras，不要写进 cast
- arcResolved 只在「这一段已经把本卷的主要冲突解决掉」时才给 true，普通推进一律 false${withArc ? "\n- onArc：只有主角主动去做跟【本卷主线】有关的事才算 true——追查、准备、沟通推进、与关键人物或对手正面交锋；主角离开主线地点、在做别的事时，哪怕对方找上门或正文顺口提了一句主线，只要主角避开、无视或拒绝，就算 false" : ""}
- 所有字段值为空时用空字符串（cast / extras 用空数组、arcResolved 用 false）
- 整个 JSON 控制在 800 token 以内，不要解释

【故事正文】
${body}`;
}

/**
 * 独立执行格式分析：正文完成后调用（可绑定独立模型，建议用快速模型）。
 * 复用 chatStream（Rust 后端流式，无 CORS 问题），无思考、无工具，输出收集为完整 JSON。
 */
export async function analyzeScene(params: {
  baseUrl: string;
  apiKey: string;
  model: string;
  protocol?: "openai" | "anthropic" | "gemini";
  body: string;
  currentChapterTitle?: string;
  includeHiddenProgress?: boolean;
  /** 顺带请求故事书名（仅会话标题仍是默认值时传，规范 UI3-6） */
  withTitle?: boolean;
  /** N4c：有卷纲时顺带问 onArc */
  withArc?: boolean;
  /** R46：带进提示词的本卷主线（目标/对手/地点），只给场景分析 */
  arc?: AnalyzeArc;
  /** 首幕顺带抽取主角身份 / 位置 / 目标 */
  withProtagonist?: boolean;
  /** 跨认知层级题材时附带出身标签识别 */
  voiceMode?: StoryVoiceMode | null;
  /** 推荐分化语境（题材 / 套系 / 主要角色表面意愿 / 原地停滞轮数） */
  suggestionContext?: AnalyzeSuggestionContext;
  /** 失败是否重试一次（默认 true；用主模型分析时可传 false 控制成本） */
  retry?: boolean;
  signal?: AbortSignal;
}): Promise<SceneAnalysisResult> {
  const { signal } = params;
  let lastError: string | undefined;
  const maxAttempts = params.retry === false ? 1 : 2;
  // 失败重试一次（超时/请求失败等瞬时问题）；用户主动中止不重试
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const result = await analyzeSceneOnce(params);
    if (result.analysis || !result.error || signal?.aborted) return result;
    lastError = result.error;
    if (attempt < maxAttempts) {
      // 限流（429）时立即重试只会继续撞墙，等过窗口再试
      const rateLimited = /429|rate.?limit|too many|限流/i.test(result.error ?? "");
      console.warn(`[sceneAnalyze] 第 ${attempt} 次失败（${result.error}），${rateLimited ? "等待限流窗口后重试" : "重试 1 次"}`);
      await new Promise((r) => setTimeout(r, rateLimited ? 6000 : 300));
    }
  }
  return { analysis: null, error: lastError };
}

async function analyzeSceneOnce(params: {
  baseUrl: string;
  apiKey: string;
  model: string;
  protocol?: "openai" | "anthropic" | "gemini";
  body: string;
  currentChapterTitle?: string;
  includeHiddenProgress?: boolean;
  withTitle?: boolean;
  withArc?: boolean;
  arc?: AnalyzeArc;
  withProtagonist?: boolean;
  voiceMode?: StoryVoiceMode | null;
  suggestionContext?: AnalyzeSuggestionContext;
  signal?: AbortSignal;
}): Promise<SceneAnalysisResult> {
  const {
    baseUrl,
    apiKey,
    model,
    protocol,
    body,
    currentChapterTitle,
    includeHiddenProgress,
    withTitle,
    withArc,
    arc,
    withProtagonist,
    voiceMode,
    suggestionContext,
    signal,
  } = params;
  // 注意：Gemini 类上游要求 messages 至少包含一条 contents（user/assistant），纯 system 会被拒 400
  const messages: ApiMessage[] = [
    {
      role: "system",
      content: buildAnalyzePrompt(
        body,
        currentChapterTitle,
        includeHiddenProgress ?? true,
        withTitle ?? false,
        withArc ?? false,
        arc,
        withProtagonist ?? false,
        voiceMode ?? null,
        suggestionContext,
      ),
    },
    { role: "user", content: "请分析上面要求中的故事文本，并严格按格式输出 JSON。" },
  ];
  // 超时保护：格式分析是次要请求，模型服务挂起/不可用时不能无限转圈（45s 未返回即放弃）
  const controller = new AbortController();
  const timeoutMs = 45_000;
  const timer = setTimeout(() => controller.abort(new Error("场景分析请求超时")), timeoutMs);
  const onOuterAbort = () => controller.abort();
  signal?.addEventListener("abort", onOuterAbort);
  let contentOut = "";
  let thinkingOut = "";
  try {
    for await (const chunk of streamChat({
      provider: { baseUrl, apiKey, protocol },
      model,
      messages,
      thinking: false,
      signal: controller.signal,
      // 4000：新增 tension/cast/arcResolved 后 JSON 本身也只几百 token，留余量给开思考的中转
      params: { temperature: 0.35, max_tokens: 4000 },
      // 显式关闭思考：部分 Gemini 中转默认开思考，会把 3000 token 预算全用在 reasoning 上
      options: { thinkingParam: "send" },
    })) {
      if (controller.signal.aborted) break;
      if (chunk.done) break;
      // content 与 thinking 分开收集：思考内容里常含 {，混入正文会导致 JSON 解析失败
      if (chunk.content) contentOut += chunk.content;
      if (chunk.thinking) thinkingOut += chunk.thinking;
    }
    if (controller.signal.aborted) {
      // 外层用户主动中止：视为放弃分析，不算失败
      if (signal?.aborted) return { analysis: null };
      throw new Error("场景分析请求超时或已中止");
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (signal?.aborted) return { analysis: null };
    console.error("[sceneAnalyze] failed:", msg);
    logError("sceneAnalyze", "场景分析请求失败", { model, reason: msg, bodyLen: body.length });
    return { analysis: null, error: msg };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onOuterAbort);
  }
  // 仅当 content 完全为空时，才回退用 thinking 尝试解析（兼容只输出 reasoning_content 的中转）
  const out = contentOut.trim() ? contentOut : thinkingOut;
  if (!out.trim()) {
    console.error("[sceneAnalyze] 未返回任何内容");
    logError("sceneAnalyze", "场景分析未返回任何内容", { model, bodyLen: body.length });
    return { analysis: null, error: "模型未返回任何内容" };
  }
  const analysis = parseSceneAnalysis(out);
  if (!analysis) {
    console.error("[sceneAnalyze] JSON 解析失败:", out.slice(0, 600));
    logError("sceneAnalyze", "场景分析返回无法解析为 JSON", { model, len: out.length, head: out.slice(0, 300) });
    return { analysis: null, error: "模型返回内容无法解析为场景信息" };
  }
  if (out.trim()) console.log("[sceneAnalyze] output:", out.slice(0, 400));
  return { analysis };
}

/** 容错解析分析 JSON：先整体解析（纯 JSON 输出），再剥代码块、取首尾大括号；失败时打印原始输出便于诊断。 */
function parseSceneAnalysisUncached(text: string): SceneAnalysis | null {
  if (!text) return null;
  let t = text.trim();
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) t = fence[1].trim();

  let parsed: unknown = null;
  // 1. 整体解析（模型输出纯 JSON 时直接命中）
  try {
    parsed = JSON.parse(t);
  } catch {
    // 2. 剥除思考/前缀：思考型模型（如 deepseek-v4）会在 JSON 前输出 reasoning，
    //    从后往前找最后一个独立 JSON 对象：定位 "suggestions"/"hiddenProgress" 等关键字段
    const keyIdx = t.lastIndexOf('"suggestions"');
    const startGuess = keyIdx >= 0 ? t.lastIndexOf("{", keyIdx) : t.indexOf("{");
    const start = startGuess >= 0 ? startGuess : t.indexOf("{");
    const end = t.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        parsed = JSON.parse(t.slice(start, end + 1));
      } catch {
        parsed = null;
      }
    }
  }
  if (!parsed) {
    console.error("[sceneAnalyze] JSON 解析失败，原始输出:", text.slice(0, 600));
    return null;
  }
  if (typeof parsed !== "object") return null;
  const d = parsed as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const suggestions = Array.isArray(d.suggestions)
    ? d.suggestions
        .map((s) => (typeof s === "string" ? s.trim() : ""))
        .filter((s) => Boolean(s) && !isMetaSuggestion(s))
        .slice(0, 5)
    : [];
  // 紧张度：容错（缺字段 / 字符串数字 / 越界都降级为 undefined，调用方沿用上一轮）
  let tension: number | undefined;
  const rawTension = typeof d.tension === "string" ? Number(d.tension) : d.tension;
  if (typeof rawTension === "number" && Number.isFinite(rawTension)) {
    tension = Math.min(10, Math.max(0, Math.round(rawTension)));
  }
  // 出场人物：名字清洗、toward 非法值按 none、最多 6 个
  // R22：小模型会把 cast 写成字符串数组、或把键写成中文（态度 / 对主角），这里一起兜住
  const castItems: Array<{ name: string; toward: CastToward; origin?: NpcOriginLayer }> = [];
  const rawCast: unknown = d.cast;
  if (Array.isArray(rawCast)) {
    for (const c of rawCast) {
      if (typeof c === "string") {
        castItems.push({ name: cleanPersonName(c), toward: "none" });
        continue;
      }
      if (!c || typeof c !== "object") continue;
      const item = c as Record<string, unknown>;
      const rawName = typeof item.name === "string" ? item.name : pickKeyOf(item, ["name", "名字", "人物"]);
      const name = cleanPersonName(typeof rawName === "string" ? rawName : "");
      if (!name) continue;
      const origin = normalizeNpcOrigin(pickKeyOf(item, ["origin", "出身", "身份层"]));
      castItems.push({
        name,
        toward: toToward(pickKeyOf(item, ["toward", "态度", "对主角", "姿态"])),
        ...(origin ? { origin } : {}),
      });
    }
  } else if (rawCast && typeof rawCast === "object") {
    // 也见过 {"岑锐":"yield"} 这种「名字 → 姿态」的对象写法
    for (const [name, value] of Object.entries(rawCast as Record<string, unknown>)) {
      const clean = cleanPersonName(name);
      if (clean) castItems.push({ name: clean, toward: toToward(value) });
    }
  }
  const seenCast = new Set<string>();
  const cast: CastMember[] = [];
  for (const item of castItems) {
    if (seenCast.has(item.name)) continue;
    seenCast.add(item.name);
    cast.push(item);
    if (cast.length >= 6) break;
  }
  // 路人（N2 第 0 节）：只做展示，不进人物表；最多 4 个
  const extras: string[] = Array.isArray(d.extras)
    ? d.extras
        .map((x) => cleanPersonName(typeof x === "string" ? x : ""))
        .filter((x) => Boolean(x))
        .filter((x, i, arr) => arr.indexOf(x) === i)
        .slice(0, 4)
    : [];
  const rawProt = d.protagonist && typeof d.protagonist === "object" ? (d.protagonist as Record<string, unknown>) : null;
  const protIdentity = rawProt ? str(rawProt.identity) : "";
  const protLocation = rawProt ? str(rawProt.location) : "";
  const protGoal = rawProt ? str(rawProt.goal) : "";
  const protagonist: ProtagonistArchive | undefined =
    protIdentity || protLocation || protGoal
      ? {
          ...(protIdentity ? { identity: protIdentity.slice(0, 60) } : {}),
          ...(protLocation ? { location: protLocation.slice(0, 60) } : {}),
          ...(protGoal ? { goal: protGoal.slice(0, 80) } : {}),
        }
      : undefined;
  return {
    chapterTitle: str(d.chapterTitle) || undefined,
    storyTitle: str(d.storyTitle) || undefined,
    location: str(d.location) || undefined,
    time: str(d.time) || undefined,
    characters: str(d.characters) || undefined,
    cause: str(d.cause) || undefined,
    suggestions,
    hiddenProgress: str(d.hiddenProgress) || undefined,
    tension,
    cast: cast.length > 0 ? cast : undefined,
    extras: extras.length > 0 ? extras : undefined,
    arcResolved: d.arcResolved === true ? true : undefined,
    onArc: typeof d.onArc === "boolean" ? d.onArc : undefined,
    protagonist,
  };
}

// 解析结果按原文缓存：同一条消息的场景 JSON 在每次渲染里都会重新解析，
// 流式期间历史消息跟着每帧解析一次是纯浪费（内存上限 400 条，超出丢最早的）。
const sceneCache = new Map<string, SceneAnalysis | null>();
const SCENE_CACHE_MAX = 400;

export function parseSceneAnalysis(text: string): SceneAnalysis | null {
  if (!text) return null;
  const hit = sceneCache.get(text);
  if (hit !== undefined) return hit;
  const out = parseSceneAnalysisUncached(text);
  if (sceneCache.size >= SCENE_CACHE_MAX) {
    const oldest = sceneCache.keys().next().value;
    if (oldest !== undefined) sceneCache.delete(oldest);
  }
  sceneCache.set(text, out);
  return out;
}
