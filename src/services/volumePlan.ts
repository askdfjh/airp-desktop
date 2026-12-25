// N4c/C1：新卷卷纲 —— 后台生成、解析、查重，并写进 storyArc.current / 人物表 / 关键人物议程。
// 按配角与局势套系（romance / life / power / thriller）分级：情感与日常不再强制制造敌对反派或拉高危险度。

import type { ProviderConfig, StoryArc, StoryArcVolume, VolumePlan } from "@/types";
import { streamChat } from "@/providers";
import { useSessionStore } from "@/stores/sessionStore";
import { useProviderStore } from "@/stores/providerStore";
import { useWorldStore } from "@/stores/worldStore";
import { hostilityLabel, isMainPerson, makePerson, normalizePeople, tierOf } from "@/lib/people";
import { normalizePacing, tensionBaseline } from "@/lib/pacing";
import { bookForSession, sessionProfile } from "@/lib/sessionProfile";
import { loadSessionCharacterCards, loadStageState } from "@/lib/db";
import { formatStageSummary, resolveStatePack } from "@/lib/randomness/stageState";
import { agendaStepsForPack, type CastPackId } from "@/lib/randomness/castPacks";

const MAX_TEXT = 80;
const MAX_BEAT = 60;

function txt(v: unknown, max = MAX_TEXT): string {
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}

function list(v: unknown, max = 6, each = MAX_TEXT): string[] {
  if (!Array.isArray(v)) {
    const one = txt(v, each);
    return one ? [one] : [];
  }
  const out: string[] = [];
  for (const item of v) {
    const s = txt(item, each);
    if (s && !out.includes(s)) out.push(s);
    if (out.length >= max) break;
  }
  return out;
}

function pick(obj: Record<string, unknown>, keys: readonly string[]): unknown {
  for (const k of keys) {
    if (obj[k] !== undefined && obj[k] !== null && obj[k] !== "") return obj[k];
  }
  return undefined;
}

export function isRelaxedAntagonistPack(castPack?: CastPackId): boolean {
  return castPack === "romance" || castPack === "life";
}

/** 缺少 stageState 时的兜底套系判断（兼容无舞台状态的旧存档） */
function inferPackFromGenre(genre?: string | null): CastPackId | undefined {
  if (!genre) return undefined;
  if (/恋爱|情感|言情|婚恋|甜宠/.test(genre)) return "romance";
  if (/日常|种田|经营|年代|校园|娱乐|职场|银发|乡土/.test(genre)) return "life";
  if (/末世|怪谈|悬疑|民俗|无限|克苏鲁/.test(genre)) return "thriller";
  return undefined;
}

/**
 * 解析模型输出的卷纲：
 * - 权谋/悬疑（或未指定套系）：缺目标 / 对手 / 高潮判失败；
 * - 情感/日常（romance / life）：松绑强制反派，只要求 goal 与 climax，`antagonist` 允许为空对象或填本卷关键人物。
 */
export function parseVolumePlan(
  raw: unknown,
  opts?: { castPack?: CastPackId },
): VolumePlan | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const goal = txt(pick(o, ["goal", "目标", "本卷目标", "卷目标"]));
  const newPlace = txt(pick(o, ["newPlace", "新地点", "地点", "新场所"]));
  const antRaw = pick(o, ["antagonist", "keyPerson", "对手", "主要对手", "反派", "关键人物", "焦点人物", "核心人物"]);
  const a = antRaw && typeof antRaw === "object" && !Array.isArray(antRaw) ? (antRaw as Record<string, unknown>) : {};
  const antName = txt(pick(a, ["name", "名字", "姓名"]));
  const antagonist = antName
    ? {
        name: antName,
        goal: txt(pick(a, ["goal", "目标", "目的", "诉求"])),
        steps: list(pick(a, ["steps", "步骤", "行动", "计划"]), 5, MAX_BEAT),
      }
    : { name: "", goal: "", steps: [] };
  const beatsRaw = pick(o, ["beats", "节拍", "节拍卡"]);
  const b = beatsRaw && typeof beatsRaw === "object" && !Array.isArray(beatsRaw) ? (beatsRaw as Record<string, unknown>) : {};
  const climax = txt(pick(b, ["climax", "高潮", "转折", "关键节点"])) || txt(pick(o, ["climax", "高潮", "转折"]));
  const relaxed = isRelaxedAntagonistPack(opts?.castPack);
  if (!goal || !climax || (!relaxed && !antagonist.name)) return null;
  const peopleRaw = pick(o, ["newPeople", "新人物", "新人"]);
  const newPeople: Array<{ name: string; role: string }> = [];
  if (Array.isArray(peopleRaw)) {
    for (const p of peopleRaw) {
      if (!p || typeof p !== "object") continue;
      const po = p as Record<string, unknown>;
      const name = txt(pick(po, ["name", "名字", "姓名"]), 20);
      const role = txt(pick(po, ["role", "身份", "角色"]), 30);
      if (name && !newPeople.some((x) => x.name === name)) newPeople.push({ name, role });
      if (newPeople.length >= 5) break;
    }
  }
  return {
    goal,
    newPlace,
    newPeople,
    antagonist,
    beats: {
      familiar: txt(pick(b, ["familiar", "熟悉"]), MAX_BEAT),
      rise: list(pick(b, ["rise", "上行"]), 4, MAX_BEAT),
      climax,
      resolve: txt(pick(b, ["resolve", "收束"]), MAX_BEAT),
    },
    avoid: list(pick(o, ["avoid", "避免", "不要重复"]), 6, MAX_BEAT),
  };
}

/** 去标点后的 2 字片段；停用词不参与（用于卷纲查重） */
const STOP = new Set(["的", "了", "在", "是", "和", "与", "把", "被", "他", "她", "它", "我", "你", "这", "那", "一", "个", "上", "下", "中", "里", "到", "就", "要", "会", "说", "让", "对", "从", "为", "有", "没", "不", "而", "也", "都", "又", "很", "再", "还", "自己", "一个"]);

function shingles(text: string): Set<string> {
  const clean = (text || "").replace(/[\s\p{P}\p{S}]+/gu, "");
  const out = new Set<string>();
  for (let i = 0; i + 1 < clean.length; i += 1) {
    const g = clean.slice(i, i + 2);
    if (!STOP.has(g)) out.add(g);
  }
  return out;
}

function overlap(a: string, b: string): number {
  const A = shingles(a);
  const B = shingles(b);
  if (A.size === 0 || B.size === 0) return 0;
  let hit = 0;
  for (const x of A) if (B.has(x)) hit += 1;
  return hit / Math.min(A.size, B.size);
}

function volumeText(v: StoryArcVolume): string {
  return [v.goal, v.climax, ...(v.antagonists ?? [])].join("；");
}

/**
 * 与历史每一卷算关键词重合率，取最大值。
 * 上一卷是「未完」时，这一段接着写不算重复（只要求换地点、换人物，由提示词约束）。
 * 情感/日常允许同一核心人物跨卷推进不同阶段，不再因人物同名直接判 0.8 重复。
 */
export function volumePlanOverlap(
  plan: VolumePlan,
  history: readonly StoryArcVolume[],
  castPack?: CastPackId,
): number {
  let max = 0;
  const last = history[history.length - 1];
  const relaxed = isRelaxedAntagonistPack(castPack);
  for (const v of history) {
    // 上卷未完：如果新卷纲就是接着这件未完的事写，这一卷不算重复（仍要求换地点、换人物）
    const continuing = !!(last && v.no === last.no && last.unfinished && overlap(plan.goal, last.unfinished) > 0.25);
    // 权谋/悬疑题材：同一个对手换卷再用直接判重复；情感/日常：允许同一核心人物延续不同阶段
    if (!relaxed && plan.antagonist.name && v.antagonists.some((a) => a && a === plan.antagonist.name)) {
      max = Math.max(max, 0.8);
    }
    if (continuing) continue;
    max = Math.max(
      max,
      overlap(plan.goal, v.goal),
      overlap(plan.beats.climax, v.climax),
      plan.antagonist.goal ? overlap(plan.antagonist.goal, v.goal) : 0,
      overlap(plan.goal, volumeText(v)),
    );
  }
  return max;
}

export const PLAN_DUP_LIMIT = 0.5;

export interface PlanPromptInput {
  volume: number;
  archive: string;
  unfinished: string;
  history: StoryArcVolume[];
  mode: "next" | "first" | "replan";
  /** 当前会话配角与局势套系（情感/日常松绑强制反派并柔和紧张度引导） */
  castPack?: CastPackId;
  /** replan：玩家最近在做什么；first：开局简报 + 已写正文 */
  recent?: string;
  /** 本书题材（例如：无限流、修仙） */
  genre?: string;
  /** 当前规则书大框架摘要 */
  worldSummary?: string;
  /** 已有主要角色（人物表 + 合成/提取角色卡） */
  existingPeople?: Array<{ name: string; identity?: string; want?: string; tier?: string; hostility?: string }>;
  /** 主角名（不可写进 newPeople 或 antagonist） */
  protagonistName?: string;
  /** 当前舞台氛围/处境/局势摘要 */
  stageSummary?: string;
}

function buildPlanSystemPrompt(castPack?: CastPackId): string {
  const head = "你是长篇连载小说的卷纲策划。只输出一个 JSON 对象，不要解释、不要 Markdown 代码块。\n要点：\n";
  if (castPack === "romance") {
    return (
      head +
      "1. goal（本卷关系或生活主线目标）与 beats.climax（卷末关键情感节点或转折场面）避免与前面几卷换皮重复，贴合当前世界观与情感相处节奏。\n" +
      "2. 上卷未完的事可以接着写，尽量带出新的相处场景或阶段变化；newPlace 写一个历史里没出现过的具体场景。\n" +
      "3. newPeople 写 0～2 个本卷自然新出场的人（不需要就留空数组），name 有名有姓，role 一句话说清身份；不与【已有主要角色】重名，也不要把主角本人写进 newPeople。\n" +
      "4. 本卷不需要硬造反派或敌对对手。antagonist 字段仅用于记录「本卷最牵动局面的关键人物」（如核心伴侣、家门长辈、关系变数，可从已有主要角色中选取；若本卷冲突主要来自共同抉择或现实距离，可留空对象 {\"name\":\"\",\"goal\":\"\",\"steps\":[]}）；若填写，则给出人物自己的独立生活诉求 goal 与 2～4 步自然推进动作 steps，不要写成刻意陷害或「打败主角」。\n" +
      "5. beats.familiar 是熟悉阶段的一句生活场景引子；beats.rise 给 2～4 条日常与感情推进节拍（每条一句具体事件）；beats.resolve 是收束时的一句余韵落点。\n" +
      "6. avoid 写 2～4 条本卷尽量避开的旧桥段。\n" +
      "7. 所有字段用中文，短句，不要写散文。"
    );
  }
  if (castPack === "life") {
    return (
      head +
      "1. goal（本卷现实目标或成长主线）与 beats.climax（卷末关键节点或见分晓的场面）避免与前面几卷换皮重复，贴合当前世界观与生活逻辑。\n" +
      "2. 上卷未完的事可以接着写，尽量带出新的场景或现实变化；newPlace 写一个历史里没出现过的具体地点。\n" +
      "3. newPeople 写 1～3 个本卷自然新出场的人物，贴合当前世界观，name 有名有姓，role 一句话说清身份；不与【已有主要角色】重名，也不要把主角本人写进 newPeople。\n" +
      "4. 本卷不必硬造反派。antagonist 字段用于记录「本卷带来主要现实考验或竞争的关键人物」（若本卷考验来自客观环境、期限或经营难题，可留空对象 {\"name\":\"\",\"goal\":\"\",\"steps\":[]}）；若填写，则写清人物自己的独立诉求 goal 与 2～4 步具体推进 steps，不要写成无端刁难或「打败主角」。\n" +
      "5. beats.familiar 是熟悉阶段的一句日常场景引子；beats.rise 给 2～4 条上行节拍（每条一句具体事件）；beats.resolve 是收束时的一句落点。\n" +
      "6. avoid 写 2～4 条本卷尽量避开的旧桥段。\n" +
      "7. 所有字段用中文，短句，不要写散文。"
    );
  }
  return (
    head +
    "1. goal（本卷目标）、antagonist（本卷主要对手）、beats.climax（卷末高潮）不能和上面任何一卷相同或换皮，且贴合当前世界观大框架与题材逻辑（如无限流可规划具体副本世界与通关目标）。\n" +
    "2. 上卷未完的事可以接着写，但换到新地点、新人物；newPlace 写一个历史里没出现过的具体地点。\n" +
    "3. newPeople 写 1～3 个本卷新出场的人，name 要有名有姓，role 一句话说清身份；不要用历史人物换名顶替，不要与【已有主要角色】重名，也不要把主角本人写进 newPeople。\n" +
    "4. antagonist 要有独立目标 goal 和 3～5 步 steps（每步一个具体动作），不要写成「打败主角」；若与【已有主要角色】或【当前舞台局势】契合，可从中升格一人作对手或让新对手与之产生冲突。\n" +
    "5. beats.familiar 是熟悉阶段的一句场景引子；beats.rise 给 2～4 条上行节拍（每条一句具体事件）；beats.resolve 是收束时的一句落点。\n" +
    "6. avoid 写 2～4 条本卷不要重复的旧桥段。\n" +
    "7. 所有字段用中文，短句，不要写散文。"
  );
}

export function buildVolumePlanPrompt(input: PlanPromptInput): { system: string; user: string } {
  const baseline = tensionBaseline(input.volume);
  const pack = input.castPack;
  const isRomance = pack === "romance";
  const isLife = pack === "life";
  const personLabel = isRomance || isLife ? "关键人物" : "对手";
  const stageHeader = isRomance ? "【当前舞台氛围】" : isLife ? "【当前舞台处境】" : "【当前舞台局势】";

  const historyLines = input.history.length
    ? input.history
        .map(
          (v) =>
            `第 ${v.no} 卷：目标=${v.goal || "（无）"}；${personLabel}=${v.antagonists.join("、") || "（无）"}；地点=${
              v.places.join("、") || "（无）"
            }；高潮=${v.climax || "（无）"}；结局=${v.ending || "（无）"}${
              v.unfinished ? `；未完=${v.unfinished}` : ""
            }`,
        )
        .join("\n")
    : "（还没有卷记录）";

  const modeLine =
    input.mode === "first"
      ? "这是第 1 卷的补写卷纲：根据开局简报和已经写出的正文，规划这一卷接下来往哪走。"
      : input.mode === "replan"
        ? isRomance
          ? "玩家近期把重心转向了新的相处方向。请以玩家现在正在推进的事为新主线重排本卷卷纲；原先的关系线索可以留作暗线呼应，也可以自然淡化。"
          : isLife
            ? "玩家近期把重心转向了新的方向。请以玩家现在正在做的事为新主线重排本卷卷纲；原先的事务线索可以留作暗线，也可以先放一放。"
            : "玩家已经连续偏离原主线。请以玩家现在正在做的事为新主线重排本卷卷纲；旧对手可以留作幕后议程，也可以放掉。"
        : "这是下一卷的卷纲：接着档案和上卷未完的事往下写。";

  const baselineBlock = isRomance
    ? `【下一卷情感起伏度】\n${Math.min(baseline, 5)}（0～10，以生活感、情感拉扯与现实抉择为主，不必强行制造生死危险）`
    : isLife
      ? `【下一卷节奏起伏度】\n${Math.min(baseline, 6)}（0～10，以现实考验与成长起伏为主，不必强行拔高成极端对抗）`
      : `【下一卷基线紧张度】\n${baseline}（0～10，越高越危险；本卷目标与高潮要配得上这个强度）`;

  const system = buildPlanSystemPrompt(pack);
  const contextSections = [
    input.genre ? `【题材】\n${input.genre}` : "",
    input.protagonistName ? `【主角】\n${input.protagonistName}（主角本人不要写入 newPeople 或 antagonist）` : "",
    input.worldSummary ? `【世界观大框架】\n${input.worldSummary}` : "",
    input.stageSummary ? `${stageHeader}\n${input.stageSummary}` : "",
    input.existingPeople && input.existingPeople.length > 0
      ? `【已有主要角色】\n${input.existingPeople
          .map((p) => {
            const parts = [
              p.identity,
              p.tier ? `交流意愿=${p.tier}` : "",
              p.hostility ? `真实立场=${p.hostility}` : "",
              p.want ? `目标=${p.want}` : "",
            ].filter(Boolean);
            return `- ${p.name}${parts.length > 0 ? `（${parts.join("；")}）` : ""}`;
          })
          .join("\n")}`
      : "",
  ].filter(Boolean);
  const contextText = contextSections.length > 0 ? `${contextSections.join("\n\n")}\n\n` : "";
  const user = `${contextText}【已有卷记录】
${historyLines}

【本卷档案】
${input.archive || "（无）"}

【上卷未完的事】
${input.unfinished || "（无）"}

${baselineBlock}

【任务】
${modeLine}
${input.recent ? `\n【最近正文 / 玩家方向】\n${input.recent.slice(0, 6000)}` : ""}

【输出格式】
{"goal":"…","newPlace":"…","newPeople":[{"name":"…","role":"…"}],"antagonist":{"name":"…","goal":"…","steps":["…","…","…"]},"beats":{"familiar":"…","rise":["…","…"],"climax":"…","resolve":"…"},"avoid":["…"]}`;
  return { system, user };
}

async function askPlan(
  prompt: { system: string; user: string },
  provider: ProviderConfig,
  model: string,
  signal?: AbortSignal,
): Promise<string> {
  let out = "";
  for await (const ch of streamChat({
    provider,
    model,
    messages: [
      { role: "system", content: prompt.system },
      { role: "user", content: prompt.user },
    ],
    thinking: false,
    params: { temperature: 0.8, max_tokens: 2400 },
    options: { thinkingParam: provider.thinkingParam === "omit" ? "omit" : "send" },
    signal,
  })) {
    if (ch.content) out += ch.content;
  }
  return out.trim();
}

/** 把卷纲的新人物与关键人物/对手议程并进人物表（纯函数，方便单测） */
export function mergePlanPeople(
  state: ReturnType<typeof normalizePeople>,
  plan: VolumePlan,
  castPack?: CastPackId,
): ReturnType<typeof normalizePeople> {
  const next = state.people.map((p) => ({ ...p }));
  const ensure = (name: string, role: string) => {
    const found = next.find((p) => p.name === name);
    if (found) {
      found.role = "main";
      if (!found.identity && role) found.identity = role;
      return found;
    }
    const person = makePerson(name, 0, { identity: role, role: "main" });
    next.push(person);
    return person;
  };
  for (const np of plan.newPeople) ensure(np.name, np.role);
  // 情感/日常允许无固定对手（antagonist.name 为空），绝不塞入空名占位人物
  if (plan.antagonist.name) {
    const relaxed = isRelaxedAntagonistPack(castPack);
    const fallbackRole = relaxed ? "本卷关键人物" : "本卷对手";
    const focal = ensure(plan.antagonist.name, fallbackRole);
    if (!relaxed && (!focal.hostility || focal.hostility === "none" || focal.hostility === "wary")) {
      focal.hostility = "hostile";
    }
    const steps = plan.antagonist.steps.length > 0 ? plan.antagonist.steps : agendaStepsForPack(castPack);
    focal.agenda = {
      goal: plan.antagonist.goal || focal.want || (castPack === "romance" ? "理清眼下的关系" : "推进眼前的打算"),
      steps,
      filled: 0,
      lastMove: "",
      lastMoveTurn: 0,
      quiet: false,
    };
  }
  return { ...state, people: next };
}

/** 把卷纲写进会话：storyArc.current + 新人物（中立）+ 关键人物/对手议程 */
export function applyPlanToSession(
  sessionId: string,
  plan: VolumePlan,
  volume: number,
  castPack?: CastPackId,
): void {
  const ss = useSessionStore.getState();
  const session = ss.sessions.find((s) => s.id === sessionId);
  if (!session) return;
  const arc: StoryArc = { volumes: session.storyArc?.volumes ?? [], current: plan };
  ss.setSessionStoryArc(sessionId, arc);
  const people = mergePlanPeople(normalizePeople(session.people), plan, castPack);
  ss.setSessionPeople(sessionId, people);
  const focalLabel = plan.antagonist.name
    ? `${isRelaxedAntagonistPack(castPack) ? "关键人物" : "对手"} ${plan.antagonist.name}`
    : "无固定对手";
  console.log(`[volumePlan] 第 ${volume} 卷卷纲：${plan.goal}｜${focalLabel}｜新地点 ${plan.newPlace}`);
}

/**
 * 后台生成卷纲：解析失败重试一次；查重超 0.5 也重试一次，仍超就记日志照用。
 * 不阻塞调用方；失败只打日志，本卷按「没有卷纲」走。
 */
export async function requestVolumePlan(
  sessionId: string,
  opts: { mode: "next" | "first" | "replan"; recent?: string; signal?: AbortSignal } = { mode: "next" },
): Promise<void> {
  const ss = useSessionStore.getState();
  const session = ss.sessions.find((s) => s.id === sessionId);
  if (!session) return;
  const ps = useProviderStore.getState();
  const provider = ps.providers.find((p) => p.id === session.providerId) ?? ps.providers.find((p) => p.id === ps.activeProviderId);
  const model = session.model || ps.activeModel;
  if (!provider || !model) return;
  const volume = session.chainIndex ?? 1;
  const history = session.storyArc?.volumes ?? [];
  const unfinished = history.filter((v) => v.unfinished).slice(-1)[0]?.unfinished ?? "";
  const pacing = normalizePacing(session.pacing, { volume });
  const archive = session.archive ?? "";
  // 汇集世界观大框架、已有主要角色与舞台局势，让卷纲接得上开局抽签与规则书
  const ws = useWorldStore.getState();
  const profile = sessionProfile(session, ws.activeBook?.id ?? null);
  const book = bookForSession(profile, ws.books, ws.activeBook);
  let worldSummary = "";
  if (profile.baseId !== null && book) {
    const active = book.entries.filter((e) => !e.disable);
    const core = active.filter((e) => e.constant);
    const picked = (core.length > 0 ? core : active).slice(0, 5);
    const detail = picked
      .map((e) => `${e.title}：${e.content.replace(/\s+/g, " ").trim().slice(0, 90)}`)
      .join("；");
    worldSummary = `${book.name}${detail ? `｜${detail}` : ""}`.slice(0, 600);
  }
  const peopleState = normalizePeople(session.people);
  const existingPeople: NonNullable<PlanPromptInput["existingPeople"]> = peopleState.people
    .filter((p) => isMainPerson(p))
    .slice(0, 8)
    .map((p) => ({
      name: p.name,
      identity: p.identity || undefined,
      want: p.want || undefined,
      tier: tierOf(p),
      hostility: hostilityLabel(p.hostility) || undefined,
    }));
  try {
    const cards = await loadSessionCharacterCards(sessionId);
    for (const c of cards) {
      if (existingPeople.length >= 8) break;
      if (!c.name || existingPeople.some((p) => p.name === c.name)) continue;
      existingPeople.push({
        name: c.name,
        identity: c.description?.slice(0, 60) || undefined,
      });
    }
  } catch {
    // 单测或离线内存环境无 DB 时静默跳过
  }
  let stageSummary = "";
  let castPack: CastPackId | undefined;
  try {
    const stage = await loadStageState(sessionId);
    if (stage?.stageLabel) {
      castPack = resolveStatePack(stage);
      stageSummary = formatStageSummary(stage);
    }
  } catch {
    // 单测或离线内存环境无 DB 时静默跳过
  }
  if (!castPack) castPack = inferPackFromGenre(session.genre);
  const protagonistMatch = /主角名为「([^」]+)」/.exec(session.systemPrompt ?? "");
  const protagonistName = protagonistMatch?.[1]?.trim() || undefined;
  const prompt = buildVolumePlanPrompt({
    volume: opts.mode === "first" ? 1 : Math.max(1, volume),
    archive,
    unfinished,
    history,
    mode: opts.mode,
    castPack,
    genre: session.genre ?? undefined,
    protagonistName,
    worldSummary: worldSummary || undefined,
    existingPeople: existingPeople.length > 0 ? existingPeople : undefined,
    stageSummary: stageSummary || undefined,
    recent:
      opts.recent ??
      pacing.rounds
        .slice(-6)
        .map((r) => `${r.turn}. ${r.card ?? ""}`)
        .join("\n"),
  });
  let plan: VolumePlan | null = null;
  let lastDup = 0;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const raw = await askPlan(prompt, provider, model, opts.signal);
      const jsonText = raw.replace(/```json/gi, "").replace(/```/g, "").trim();
      const start = jsonText.indexOf("{");
      const end = jsonText.lastIndexOf("}");
      const parsed = start >= 0 && end > start ? JSON.parse(jsonText.slice(start, end + 1)) : null;
      const candidate = parseVolumePlan(parsed, { castPack });
      if (!candidate) {
        console.warn(`[volumePlan] 第 ${attempt + 1} 次解析失败，原文前 200 字：`, raw.slice(0, 200));
        continue;
      }
      lastDup = volumePlanOverlap(candidate, history, castPack);
      if (lastDup > PLAN_DUP_LIMIT && attempt === 0) {
        console.warn(`[volumePlan] 与历史卷重合 ${lastDup.toFixed(2)}，重试一次`);
        continue;
      }
      plan = candidate;
      break;
    } catch (e) {
      console.warn(`[volumePlan] 第 ${attempt + 1} 次请求失败：`, e);
    }
  }
  if (!plan) {
    console.warn("[volumePlan] 两次都失败，本卷按没有卷纲走");
    return;
  }
  if (lastDup > PLAN_DUP_LIMIT) {
    console.warn(`[volumePlan] 与历史卷重合 ${lastDup.toFixed(2)}，照用：`, plan.goal);
  }
  applyPlanToSession(sessionId, plan, opts.mode === "first" ? 1 : volume, castPack);
}
