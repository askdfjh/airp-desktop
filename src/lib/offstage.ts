// 议程（N2 第 4 节，原幕后动向）：人物私下推进的目标由程序控节奏，模型只写一句动向，
// 并判断主角有没有插手。纯函数，不碰 store / DB，方便单测。

import type { Person, PersonAgenda } from "@/types";
import type { Phase } from "./pacing";
import { isMainPerson } from "./people";
import { pickArray, pickKey } from "./jsonPick.ts";
import { PACK_AGENDA_STEPS, agendaStepsForPack, type CastPackId } from "./randomness/castPacks.ts";

export { PACK_AGENDA_STEPS, agendaStepsForPack };
export const MAX_AGENDAS = 3;
/** R32：一条议程办完之后，同一人至少隔这么多轮才会被重新挑中 */
export const DONE_COOLDOWN = 12;
export const AGENDA_STEPS: readonly string[] = PACK_AGENDA_STEPS.power;
const MAX_MOVE = 40;
const MAX_LINE = 60;
/** 模型拿来凑数的空动向（实测出现过「未提及。」「本轮未出场，未行动。」）：
 *  整句只由「未 / 没 / 无 + 出场、行动、提及…」这类词组成，才算空话。 */
const EMPTY_MOVE_RE = /^(?=.*(?:未|没|无))[本轮到未提及出场身行动没动静无，,。.、；;\s]{1,16}$/;

/** 每个阶段两次推进之间至少隔几轮；熟悉 / 收束不推进 */
const CADENCE: Record<Phase, number> = { familiar: 3, rise: 3, climax: 2, resolve: 3 };

/** 熟悉阶段与收束阶段一律不推进、不浮出 */
export function canAdvance(phase: Phase): boolean {
  return phase === "rise" || phase === "climax";
}

export function defaultAgenda(person: Person, pack?: CastPackId): PersonAgenda {
  const fallbackGoal =
    pack === "romance" ? "理清眼下的关系" : pack === "life" ? "把眼前的事办妥" : "稳住自己的处境";
  return {
    goal: person.want || fallbackGoal,
    steps: agendaStepsForPack(pack),
    filled: 0,
    lastMove: "",
    lastMoveTurn: 0,
    quiet: false,
  };
}

/**
 * 挑这一卷能同时拥有议程的人：最多 3 个，优先本卷对手（卷纲）、其次存在敌意/戒备的人，
 * 再其次已经有议程的主要角色；这一段在台前的人（castNames）不选。
 * R32：刚办完（12 轮内）的人不选，名额让给别人；处于回避冷却中的非敌对角色暂不推议程。
 */
export function pickAgendaNames(
  people: readonly Person[],
  opts: { castNames?: readonly string[]; phase: Phase; rivals?: readonly string[]; turn?: number },
): string[] {
  if (!canAdvance(opts.phase)) return [];
  const cast = opts.castNames ?? [];
  const rivals = opts.rivals ?? [];
  const turn = opts.turn ?? 0;
  const cooling = (p: Person) => {
    const done = p.agenda?.doneTurn ?? 0;
    return done > 0 && turn - done < DONE_COOLDOWN;
  };
  const isHostileLike = (p: Person) =>
    p.hostility === "hostile" || p.hostility === "hidden_hostile" || p.hostility === "wary";
  const isAvoidingPeaceful = (p: Person) =>
    !isHostileLike(p) && typeof p.awayUntilTurn === "number" && turn > 0 && turn <= p.awayUntilTurn;
  const eligible = people.filter(
    (p) => p.name && !cast.includes(p.name) && !cooling(p) && !isAvoidingPeaceful(p),
  );
  const scored = eligible
    .map((p) => {
      const rival = rivals.includes(p.name);
      const hostileScore =
        p.hostility === "hostile"
          ? 60
          : p.hostility === "hidden_hostile"
            ? 55
            : p.hostility === "wary"
              ? 40
              : 0;
      const mainBonus = isMainPerson(p) ? 15 : 0;
      const hasCoreSignal = rival || hostileScore > 0 || !!p.agenda || !!p.want;
      const score = hasCoreSignal
        ? (rival ? 100 : 0) + hostileScore + (p.agenda ? 20 : 0) + mainBonus + (p.want ? 5 : 0)
        : 0;
      return { p, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score);
  const picked = scored.slice(0, MAX_AGENDAS).map((x) => x.p.name);
  // R19：候选不够 3 个时，按「最近 10 轮出场过」补足；主要角色和有 want 的优先，其次按最近出场排序。
  if (picked.length < MAX_AGENDAS && turn > 0) {
    const fillers = eligible
      .filter((p) => !picked.includes(p.name) && p.lastSeenTurn > 0 && turn - p.lastSeenTurn <= 10)
      .sort(
        (a, b) =>
          (isMainPerson(b) ? 1 : 0) - (isMainPerson(a) ? 1 : 0) ||
          (b.want ? 1 : 0) - (a.want ? 1 : 0) ||
          b.lastSeenTurn - a.lastSeenTurn,
      );
    for (const p of fillers) {
      if (picked.length >= MAX_AGENDAS) break;
      picked.push(p.name);
    }
  }
  return picked;
}

export interface AgendaMove {
  name: string;
  move: string;
  interfered?: boolean;
}

/** 模型给的一句动向（`{"agenda":[{"name":"…","move":"…","interfered":false}]}`） */export function parseAgendaMoves(raw: string): { moves: AgendaMove[]; errors: string[] } {
  const errors: string[] = [];
  if (!raw) return { moves: [], errors: ["空结果"] };
  const cleaned = raw.replace(/```(?:json)?/gi, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end <= start) return { moves: [], errors: ["没有找到 JSON 对象"] };
  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned.slice(start, end + 1));
  } catch (error) {
    return { moves: [], errors: [`JSON 解析失败：${(error as Error).message}`] };
  }
  if (!parsed || typeof parsed !== "object") return { moves: [], errors: ["结果不是对象"] };
  const list = pickArray(parsed, ["agenda", "议程", "幕后动向", "动向"]);
  if (!list) return { moves: [], errors: ["缺少 agenda 数组"] };
  const moves: AgendaMove[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    const rawName = pickKey(r, ["name", "名字", "人物"]);
    const rawMove = pickKey(r, ["move", "动向", "行动", "做了什么"]);
    const name = typeof rawName === "string" ? rawName.trim() : "";
    const move = typeof rawMove === "string" ? rawMove.trim().replace(/\s+/g, " ").slice(0, MAX_MOVE) : "";
    if (!name || !move) continue;
    // 模型常拿「未提及。／本轮未出场，未行动。」凑数，这种动向不算推进
    if (EMPTY_MOVE_RE.test(move)) continue;
    const rawInterfered = pickKey(r, ["interfered", "插手", "干预"]);
    moves.push({ name, move, interfered: rawInterfered === true });
  }
  return { moves, errors };
}

export interface AgendaAdvanceInput {
  people: readonly Person[];
  castNames?: readonly string[];
  phase: Phase;
  turn: number;
  rivals?: readonly string[];
  moves: readonly AgendaMove[];
  /** 当前会话配角与局势套系：中途新出场人物首次起议程时按套系匹配步骤，避免退回权谋三步 */
  castPack?: CastPackId;
}

export interface AgendaAdvanceResult {
  people: Person[];
  /** 这一轮真的推进了的人（注入 1～2 条） */
  moved: Array<{ name: string; line: string }>;
}

/**
 * 程序决定推不推进：熟悉 / 收束不动；上行、高潮按间隔 + 每轮最多 1 个；
 * 台前的人不推进；模型说主角插手了就退一格；走到最后一步标记 surfaced。
 */
export function advanceAgendas(input: AgendaAdvanceInput): AgendaAdvanceResult {
  const { phase, turn, moves } = input;
  const names = pickAgendaNames(input.people, { castNames: input.castNames, phase, rivals: input.rivals, turn });
  if (names.length === 0) return { people: [...input.people], moved: [] };
  const byName = new Map(moves.map((m) => [m.name, m]));
  const interval = CADENCE[phase];
  let budget = 1;
  const moved: AgendaAdvanceResult["moved"] = [];
  const people = input.people.map((p) => {
    if (!names.includes(p.name)) return p;
    const agenda = p.agenda ?? defaultAgenda(p, input.castPack);
    const ready = agenda.lastMoveTurn === 0 || turn - agenda.lastMoveTurn >= interval;
    const m = byName.get(p.name);
    if (budget <= 0 || !ready || !m) {
      return { ...p, agenda: { ...agenda, quiet: !m } };
    }
    budget -= 1;
    const steps = agenda.steps.length > 0 ? agenda.steps : agendaStepsForPack(input.castPack);
    const filled = m.interfered ? Math.max(0, agenda.filled - 1) : Math.min(steps.length, agenda.filled + 1);
    const surfaced = filled >= steps.length;
    const line = m.interfered ? `${p.name}的打算被搅乱，退了一步` : `${p.name}：${m.move}`;
    moved.push({ name: p.name, line: line.slice(0, MAX_LINE) });
    return {
      ...p,
      agenda: {
        ...agenda,
        steps,
        filled,
        lastMove: m.move,
        lastMoveTurn: turn,
        quiet: false,
        surfaced: surfaced || agenda.surfaced,
      },
    };
  });
  return { people, moved };
}

/** R32：世界事件用掉浮出的议程 = 这件算办完：进度清零、记下目标与轮次，进入 12 轮冷却 */
export function completeAgenda(person: Person, turn: number): Person {
  if (!person.agenda) return person;
  const a = person.agenda;
  const steps = a.steps?.length ? a.steps : AGENDA_STEPS;
  return {
    ...person,
    agenda: {
      ...a,
      filled: 0,
      lastMove: "",
      quiet: false,
      surfaced: false,
      doneGoal: (a.lastMove || a.goal || steps[steps.length - 1] || "").slice(0, MAX_MOVE),
      doneTurn: turn,
    },
  };
}

/** 本轮提示里的【幕后动向】：只给最近两轮有过推进、没被判定安静的人，最多 2 条 */
export function buildOffstageLines(people: readonly Person[], turn: number, limit = 2): string[] {
  return people
    .filter((p) => p.agenda && p.agenda.lastMoveTurn > 0 && turn - p.agenda.lastMoveTurn <= 1 && !p.agenda.quiet)
    .sort((a, b) => (b.agenda?.lastMoveTurn ?? 0) - (a.agenda?.lastMoveTurn ?? 0))
    .slice(0, limit)
    .map((p) => `- ${p.name}：${p.agenda!.lastMove}`);
}

const RUMOR_TEMPLATES: Readonly<Record<CastPackId, ReadonlyArray<(name: string, goal: string) => string>>> = {
  romance: [
    (name, goal) => `- 身边人顺口提到，${name}近来一直惦记着「${goal}」，心思藏得不深。`,
    (name, goal) => `- 熟人闲聊时提起，${name}最近为「${goal}」留了心，只是还没当面明说。`,
    (name, goal) => `- 听说${name}这几天正围绕「${goal}」盘算着什么，态度比先前认真了不少。`,
    (name, goal) => `- 隐约听人说起，${name}对「${goal}」似乎已经有了想法，正在等个合适由头开口。`,
  ],
  life: [
    (name, goal) => `- 圈里传出些动静，${name}近来一直在忙「${goal}」，看样子快有眉目了。`,
    (name, goal) => `- 有人顺口提了一句，${name}最近为「${goal}」跑动得挺勤，多半快到见分晓的时候。`,
    (name, goal) => `- 听说${name}这阵子悄悄在为「${goal}」做准备，暂时还没对外张扬。`,
    (name, goal) => `- 熟人聊起来说，${name}手头正紧盯着「${goal}」，这几天大概会有新动作。`,
  ],
  power: [
    (name, goal) => `- 有风声说，${name}近来一直在围绕「${goal}」做准备，旁人摸不清底细。`,
    (name, goal) => `- 外头隐约传出动静，${name}对「${goal}」似乎快走到最后一步，不少人都在观望。`,
    (name, goal) => `- 听说${name}这几天暗中为「${goal}」铺好了路，只差一个挑明的契机。`,
    (name, goal) => `- 有人留意到，${name}近来频频插手「${goal}」相关事务，看架势不打算再按兵不动。`,
  ],
  thriller: [
    (name, goal) => `- 有风声说，${name}近来一直在围绕「${goal}」暗中布局，旁人摸不清底细。`,
    (name, goal) => `- 暗地里传出动静，${name}对「${goal}」似乎快走到最后一步，局势随时可能生变。`,
    (name, goal) => `- 听说${name}这几天悄悄为「${goal}」留好了后手，只差一个动手的时机。`,
    (name, goal) => `- 有人留意到，${name}近来频频试探「${goal}」相关的细节，气氛隐约紧了起来。`,
  ],
};

function stableIndex(seed: string, len: number): number {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return len > 0 ? h % len : 0;
}

/**
 * 风声（N3）：议程走到倒数第二步时给一句风声。
 * 它不算世界事件、不占事件间隔，只作为【幕后动向】的一行；
 * 按套系与轮次轮换多句中性模板，避免每轮复读同一句特务腔。
 */
export function buildRumorLines(
  people: readonly Person[],
  turn: number,
  limit = 1,
  pack: CastPackId = "power",
): string[] {
  const bank = RUMOR_TEMPLATES[pack] ?? RUMOR_TEMPLATES.power;
  return people
    .filter((p) => {
      const a = p.agenda;
      if (!a || a.surfaced) return false;
      const total = a.steps?.length ?? 0;
      if (total < 2) return false;
      if (a.filled !== total - 1) return false;
      return a.lastMoveTurn > 0 && turn - a.lastMoveTurn <= 2;
    })
    .sort((a, b) => (b.agenda?.lastMoveTurn ?? 0) - (a.agenda?.lastMoveTurn ?? 0))
    .slice(0, limit)
    .map((p) => {
      const goal = (p.agenda!.goal || "自己的打算").slice(0, 30);
      const tpl = bank[stableIndex(`${p.name}:${turn}`, bank.length)];
      return tpl(p.name, goal);
    });
}

/** 正文泄露「【幕后动向】」整行清掉（表头后面跟的列表项也一起清），返回清理后的正文与被删的行 */
export function stripOffstageLeak(text: string): { text: string; stripped: string[] } {
  if (!text) return { text, stripped: [] };
  const stripped: string[] = [];
  const kept: string[] = [];
  const HEADER = /^\s*(?:[-•·]\s*)?【?幕后动向】?/;
  const HEADER_ONLY = /^\s*(?:[-•·]\s*)?【?幕后动向】?\s*[:：]?\s*$/;
  let inBlock = false;
  for (const line of text.split(/\r?\n/)) {
    const isHeader = HEADER.test(line) || line.includes("【幕后动向");
    if (isHeader) {
      stripped.push(line.trim());
      inBlock = HEADER_ONLY.test(line);
      continue;
    }
    if (inBlock && /^\s*[-•·]\s*/.test(line)) {
      stripped.push(line.trim());
      continue;
    }
    inBlock = false;
    kept.push(line);
  }
  return { text: kept.join("\n").replace(/\n{3,}/g, "\n\n").trim(), stripped };
}
