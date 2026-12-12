// N4c/C1：新卷卷纲 —— 后台生成、解析、查重，并写进 storyArc.current / 人物表 / 对手议程。

import type { ProviderConfig, StoryArc, StoryArcVolume, VolumePlan } from "@/types";
import { streamChat } from "@/providers";
import { useSessionStore } from "@/stores/sessionStore";
import { useProviderStore } from "@/stores/providerStore";
import { makePerson, normalizePeople } from "@/lib/people";
import { normalizePacing, tensionBaseline } from "@/lib/pacing";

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

/** 解析模型输出的卷纲；缺目标 / 对手 / 高潮就判失败（null） */
export function parseVolumePlan(raw: unknown): VolumePlan | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const goal = txt(pick(o, ["goal", "目标", "本卷目标", "卷目标"]));
  const newPlace = txt(pick(o, ["newPlace", "新地点", "地点", "新场所"]));
  const antRaw = pick(o, ["antagonist", "对手", "主要对手", "反派"]);
  const a = antRaw && typeof antRaw === "object" && !Array.isArray(antRaw) ? (antRaw as Record<string, unknown>) : {};
  const antagonist = {
    name: txt(pick(a, ["name", "名字", "姓名"])),
    goal: txt(pick(a, ["goal", "目标", "目的"])),
    steps: list(pick(a, ["steps", "步骤", "行动", "计划"]), 5, MAX_BEAT),
  };
  const beatsRaw = pick(o, ["beats", "节拍", "节拍卡"]);
  const b = beatsRaw && typeof beatsRaw === "object" && !Array.isArray(beatsRaw) ? (beatsRaw as Record<string, unknown>) : {};
  const climax = txt(pick(b, ["climax", "高潮"])) || txt(pick(o, ["climax", "高潮"]));
  if (!goal || !antagonist.name || !climax) return null;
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
 */
export function volumePlanOverlap(plan: VolumePlan, history: readonly StoryArcVolume[]): number {
  let max = 0;
  const last = history[history.length - 1];
  for (const v of history) {
    // 上卷未完：如果新卷纲就是接着这件未完的事写，这一卷不算重复（仍要求换地点、换人物）
    const continuing = !!(last && v.no === last.no && last.unfinished && overlap(plan.goal, last.unfinished) > 0.25);
    // 同一个对手换卷再用，直接判重复（哪怕上一卷未完，也要换新对手）
    if (v.antagonists.some((a) => a && a === plan.antagonist.name)) max = Math.max(max, 0.8);
    if (continuing) continue;
    max = Math.max(
      max,
      overlap(plan.goal, v.goal),
      overlap(plan.beats.climax, v.climax),
      overlap(plan.antagonist.goal, v.goal),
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
  /** replan：玩家最近在做什么；first：开局简报 + 已写正文 */
  recent?: string;
}

export function buildVolumePlanPrompt(input: PlanPromptInput): { system: string; user: string } {
  const baseline = tensionBaseline(input.volume);
  const historyLines = input.history.length
    ? input.history
        .map(
          (v) =>
            `第 ${v.no} 卷：目标=${v.goal || "（无）"}；对手=${v.antagonists.join("、") || "（无）"}；地点=${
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
        ? "玩家已经连续偏离原主线。请以玩家现在正在做的事为新主线重排本卷卷纲；旧对手可以留作幕后议程，也可以放掉。"
        : "这是下一卷的卷纲：接着档案和上卷未完的事往下写。";
  const system = `你是长篇连载小说的卷纲策划。只输出一个 JSON 对象，不要解释、不要 Markdown 代码块。
硬性要求：
1. goal（本卷目标）、antagonist（本卷主要对手）、beats.climax（卷末高潮）不能和上面任何一卷相同或换皮。
2. 上卷未完的事可以接着写，但必须换到新地点、新人物；newPlace 必须是历史里没出现过的具体地点。
3. newPeople 写 1～3 个本卷新出场的人，name 要有名有姓，role 一句话说清身份；不要用历史人物换名顶替。
4. antagonist 必须有独立目标 goal 和 3～5 步 steps（每步一个具体动作），不要写成「打败主角」。
5. beats.familiar 是熟悉阶段的一句场景引子；beats.rise 给 2～4 条上行节拍（每条一句具体事件）；beats.resolve 是收束时的一句落点。
6. avoid 写 2～4 条本卷不要重复的旧桥段。
7. 所有字段用中文，短句，不要写散文。`;
  const user = `【已有卷记录】
${historyLines}

【本卷档案】
${input.archive || "（无）"}

【上卷未完的事】
${input.unfinished || "（无）"}

【下一卷基线紧张度】
${baseline}（0～10，越高越危险；本卷目标与高潮要配得上这个强度）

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
    params: { temperature: 0.8, max_tokens: 1800 },
    signal,
  })) {
    if (ch.content) out += ch.content;
  }
  return out.trim();
}

/** 把卷纲的新人物与对手议程并进人物表（纯函数，方便单测） */
export function mergePlanPeople(
  state: ReturnType<typeof normalizePeople>,
  plan: VolumePlan,
): ReturnType<typeof normalizePeople> {
  const next = state.people.map((p) => ({ ...p }));
  const ensure = (name: string, role: string) => {
    const found = next.find((p) => p.name === name);
    if (found) return found;
    const person = makePerson(name, 0, { identity: role });
    next.push(person);
    return person;
  };
  for (const np of plan.newPeople) ensure(np.name, np.role);
  const boss = ensure(plan.antagonist.name, "本卷对手");
  boss.agenda = {
    goal: plan.antagonist.goal,
    steps: plan.antagonist.steps,
    filled: 0,
    lastMove: "",
    lastMoveTurn: 0,
    quiet: false,
  };
  return { ...state, people: next };
}

/** 把卷纲写进会话：storyArc.current + 新人物（中立）+ 对手议程 */
export function applyPlanToSession(
  sessionId: string,
  plan: VolumePlan,
  volume: number,
): void {
  const ss = useSessionStore.getState();
  const session = ss.sessions.find((s) => s.id === sessionId);
  if (!session) return;
  const arc: StoryArc = { volumes: session.storyArc?.volumes ?? [], current: plan };
  ss.setSessionStoryArc(sessionId, arc);
  const people = mergePlanPeople(normalizePeople(session.people), plan);
  ss.setSessionPeople(sessionId, people);
  console.log(`[volumePlan] 第 ${volume} 卷卷纲：${plan.goal}｜对手 ${plan.antagonist.name}｜新地点 ${plan.newPlace}`);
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
  const prompt = buildVolumePlanPrompt({
    volume: opts.mode === "first" ? 1 : Math.max(1, volume),
    archive,
    unfinished,
    history,
    mode: opts.mode,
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
      const candidate = parseVolumePlan(parsed);
      if (!candidate) {
        console.warn(`[volumePlan] 第 ${attempt + 1} 次解析失败，原文前 200 字：`, raw.slice(0, 200));
        continue;
      }
      lastDup = volumePlanOverlap(candidate, history);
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
  applyPlanToSession(sessionId, plan, opts.mode === "first" ? 1 : volume);
}
