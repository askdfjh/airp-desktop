// 角色状态 + 人物心思 + 关系提议：每 3 轮让模型输出一份 JSON
// （states 的地址/已知/未决 + people 的心思 + bonds 的关系提议），代码合并后交给调用方落库。
// 只记录"变的东西"；stance 不再由模型写；关系由程序按规则记账（N2 第 2 节）。

import { applyStateDiff, parseStateDiff, type CharacterState } from "./characterState.ts";
import { applyMindFill, hostilityLabel, isMainPerson, parseMindFill, resetCompliance, tierOf, type MindFill } from "@/lib/people";
import { applyBondProposals, parseBondProposals } from "@/lib/bond";
import { advanceAgendas, parseAgendaMoves, pickAgendaNames } from "@/lib/offstage";
import type { CastPackId } from "./castPacks.ts";
import type { Phase } from "@/lib/pacing";
import type { PeopleState, Person } from "@/types";

export interface StatePrompt {
  system: string;
  user: string;
}

/** 这一轮要补心思的主要角色（缺 identity / want / refusal；临场路人由模型自由发挥，不再硬补） */
export function peopleNeedingMind(people: readonly Person[]): Person[] {
  return people.filter((p) => isMainPerson(p) && (!p.identity || !p.want || !p.refusal));
}

export interface StatePromptOptions {
  /** 可升格成人的泛称 */
  promote?: readonly string[];
  /** 要评关系的人（这一段出场 / 最近 6 轮出过场 / 玩家输入里点了名的人） */
  bondNames?: readonly string[];
  /** 这一轮要写幕后动向的人（议程，N2 第 4 节） */
  agendaNames?: readonly string[];
  /** R26：玩家本轮亲口替谁扛了事（评估时点名要求） */
  bondFocus?: { names: readonly string[]; deed: string };
}

export function buildStatePrompt(
  states: readonly CharacterState[],
  recentText: string,
  people: readonly Person[] = [],
  opts: StatePromptOptions = {},
): StatePrompt {
  const mind = peopleNeedingMind(people);
  const promote = opts.promote ?? [];
  const bondPeople = (opts.bondNames ?? [])
    .map((name) => people.find((p) => p.name === name || p.aliases.includes(name)))
    .filter((p): p is Person => !!p)
    .slice(0, 6);
  const agendaPeople = (opts.agendaNames ?? [])
    .map((name) => people.find((p) => p.name === name))
    .filter((p): p is Person => !!p)
    .slice(0, 3);

  const rules: string[] = [
    "1. states 的 key 必须是给定的角色 id，不得新增角色；只记录本轮之后发生变化的字段，没变化就不要写。",
    "2. states 字段只能是：address（对 {{user}} 的称呼）、known（已知事实数组）、pending（未决之事数组）。不许写「态度」。",
    "3. known 最多 3 条、pending 最多 2 条，每条不超过 40 字。",
  ];
  let ruleNo = 4;
  if (mind.length > 0 || promote.length > 0) {
    rules.push(
      `${ruleNo++}. people 只写给定人物名单里缺字段的人，只补缺的，已有的不要重写：` +
        '{"people":[{"name":"…","identity":"…","want":"…","redLine":"…","refusal":"…","temper":"easy/normal/hard"}]}；' +
        "身份一句话（职业 / 位置 / 靠什么活，30 字内）；want 是这个人自己想要的（稳住位置、完成心愿、守住分寸、还清欠账等），不是「想和主角好」；" +
        "redLine 是这个人不会轻易越过的底线；refusal 是意见不同时的回应方式（婉拒 / 岔开话题 / 提条件 / 冷处理 / 反问）；temper 是好亲近程度。" +
        "必须从这个人自己的言行和身份推，不准从他和主角的关系推，不准写他对主角的感情；拿不准就留空。",
    );
  }
  if (bondPeople.length > 0) {
    rules.push(
      `${ruleNo++}. bonds 只评给定名单里、这一段真的和 {{user}} 有互动的人，没来往就不要写：` +
        '{"bonds":[{"name":"…","change":"down_big|down|same|up|up_big","hostility":"none|wary|hidden_hostile|hostile","reason":"不超过 12 字","fact":"不超过 22 字的客观经过（不做评价）","quote":"正文原句","kind":"act|words"}]}；' +
        "change 只评估表面「交流意愿」（不代表好感或顺从；别人害他不算主角扣分）：" +
        "up_big=重要私下交心/共渡难关/主动邀约或明显破冰；" +
        "up=聊得投机/正常接梗拌嘴/帮了实忙/分享私事或顺话深聊；" +
        "same=普通公事往来/礼貌寒暄；" +
        "down=敷衍说教/惹人不耐烦/冷场或触碰忌讳；" +
        "down_big=正面冒犯/当众难堪/踩中底线或明确赶人。" +
        "注意：欢喜冤家式的正常斗嘴或嘴硬心软不算下降（记 same 或 up）；纯口头恭维标 kind=\"words\"。" +
        "hostility 是独立隐藏列（阵营不同或拌嘴不算敌对）：" +
        "hidden_hostile=表面维持客气或热络附和，实则暗中算计/设局/使绊子（被怀疑时会先狡辩圆谎，不要轻易转 hostile）；" +
        "hostile=已实质翻脸、撕破脸或恶意彻底实锤暴露（一旦敌对即一坏到底）；" +
        "wary=存有防备或旧芥蒂；none=无实质敌意。" +
        "fact 只写客观可见的互动经过（如「加班后顺路一起吃面」「在会议室因方案争执」），严禁写「有好感/讨厌/暗中算计」等评价或剧透词；" +
        "quote 必须从下面正文里原样摘一句（不少于 6 个字），不许改写或编造。",
    );
  }
  if (agendaPeople.length > 0) {
    rules.push(
      `${ruleNo++}. agenda 只给议程名单里的人各写一句他这一段在背后做了什么（不超过 30 字、第三人称、不写心理活动、` +
        '不写「他想和主角好」），并判断主角有没有插手：{"agenda":[{"name":"…","move":"…","interfered":false}]}；' +
        "没提到的人就不要写；主角这一段没碰到他，interfered 写 false。",
    );
  }
  rules.push(`${ruleNo}. 禁止记录口癖、外貌、说话风格、比喻。`);
  const system = `你是角色状态记录器。只输出一个 JSON 对象，不要任何解释。\n规则：\n${rules.join("\n")}`;

  const roster = states
    .map((state) => {
      const bits = [`id=${state.cardId}`, `名字=${state.name}`, `称呼=${state.address}`];
      if (state.known.length > 0) bits.push(`已知=${state.known.join("、")}`);
      if (state.pending.length > 0) bits.push(`未决=${state.pending.join("、")}`);
      return `- ${bits.join("；")}`;
    })
    .join("\n");

  const mindRoster = mind
    .map((p) => {
      const gaps = [
        !p.identity ? "identity" : "",
        !p.want ? "want" : "",
        !p.redLine ? "redLine" : "",
        !p.refusal ? "refusal" : "",
      ].filter(Boolean);
      const known = [p.identity ? `身份=${p.identity}` : "", p.want ? `想要=${p.want}` : ""].filter(Boolean);
      return `- ${p.name}${known.length ? `（${known.join("；")}）` : ""}：缺 ${gaps.join(" / ")}`;
    })
    .join("\n");

  const bondRoster = bondPeople
    .map((p) => {
      const bits = [`名字=${p.name}`, `交流意愿=${tierOf(p)}`];
      const h = hostilityLabel(p.hostility);
      if (h) bits.push(`当前立场=${h}`);
      if (p.temper !== "normal") bits.push(`脾气=${p.temper}`);
      if (p.want) bits.push(`想要=${p.want}`);
      if (p.redLine) bits.push(`底线=${p.redLine}`);
      if (p.refusal) bits.push(`拒绝方式=${p.refusal}`);
      return `- ${bits.join("；")}`;
    })
    .join("\n");

  const promoteLine =
    promote.length > 0
      ? `\n这些是没有名字的常客，请给他起一个符合身份的称呼（如「保温杯大姐」→「刘姐」），并在 from 里写回原描述：${promote.join("、")}`
      : "";

  const agendaRoster = agendaPeople
    .map((p) => {
      const bits = [`名字=${p.name}`];
      if (p.identity) bits.push(`身份=${p.identity}`);
      const goal = p.agenda?.goal || p.want;
      if (goal) bits.push(`想要=${goal}`);
      if (p.agenda && p.agenda.filled > 0) bits.push(`已经走到第 ${p.agenda.filled} 步`);
      // R32：冷却过后重新起议程，带上「上一件已经办完」，让模型写接下来的打算
      if (p.agenda && p.agenda.filled === 0 && p.agenda.doneGoal) {
        bits.push(`上一件已经办完：${p.agenda.doneGoal}，这次是接下来的打算，不要重复`);
      }
      return `- ${bits.join("；")}`;
    })
    .join("\n");

  const parts = [
    `【角色现状】\n${roster || "（无）"}`,
    `【人物名单】\n${mindRoster || "（无）"}${promoteLine}`,
  ];
  if (bondPeople.length > 0) parts.push(`【关系名单】\n${bondRoster || "（无）"}`);
  const focus = opts.bondFocus;
  if (focus && focus.names.length > 0) {
    const who = focus.names.join("、");
    parts.push(`【本轮主角的动作】\n本轮主角为 ${who} 做了这件事：${focus.deed}。请评估 ${who} 对主角的态度因此如何变化。`);
  }
  if (agendaPeople.length > 0) parts.push(`【议程名单】\n${agendaRoster || "（无）"}`);
  parts.push(`【最近正文】\n${recentText}`);
  parts.push(
    "键名必须原样使用英文：states、people、bonds、agenda，不要翻译，不要加 Markdown 代码块。",
  );
  parts.push(
    '只输出形如 {"角色id":{"known":["…"]},"people":[{"name":"…"}],"bonds":[{"name":"…","change":"up","hostility":"none","reason":"…","fact":"…","quote":"…"}],"agenda":[{"name":"…","move":"…","interfered":false}]} 的 JSON（用不到的部分可以不写）。',
  );
  return { system, user: parts.join("\n\n") };
}

export interface RefreshResult {
  states: CharacterState[];
  changed: CharacterState[];
  errors: string[];
  /** 同一份回复里补全的人物（N2 第 1 节） */
  people?: PeopleState;
  filled?: string[];
  promoted?: string[];
  /** 关系提议的处理结果（N2 第 2 节；不合格的进 rejected） */
  bonds?: {
    accepted: Array<{ name: string; delta: number; reason: string }>;
    rejected: Array<{ name: string; delta: number; reason: string; why: string }>;
  };
  /** 这一轮真的推进了的议程（N2 第 4 节，注入用） */
  agenda?: Array<{ name: string; line: string }>;
}

/** 关系提议需要的上下文：要评的人 + 最近 6 轮正文（校验 quote）+ 轮次 */
export interface BondRequest {
  castNames: readonly string[];
  text: string;
  turn: number;
  /** R26：本轮主角亲口替谁扛了事（触发当轮评估 + 记关键事） */
  focus?: { names: readonly string[]; deed: string };
}

/** 议程推进需要的上下文：阶段 / 轮次 / 台前的人 / 卷纲对手 / 会话套系 */
export interface AgendaRequest {
  phase: Phase;
  turn: number;
  castNames?: readonly string[];
  rivals?: readonly string[];
  castPack?: CastPackId;
}

/** R17：解析失败 / 缺键要看得见——写进 PeopleState.rejected（调试导出里能查到） */
function withParseFailures(state: PeopleState, errors: readonly string[], turn: number): PeopleState {
  const fails = errors
    .filter((e) => /解析失败|缺少 .*数组|没有找到 JSON|结果不是对象|空结果/.test(e))
    .slice(0, 3);
  if (fails.length === 0) return state;
  const rejected = [
    ...(state.rejected ?? []),
    ...fails.map((reason) => ({ turn, name: "（解析）", delta: 0, reason: `解析失败：${reason}`, why: reason })),
  ].slice(-40);
  return { ...state, rejected };
}

export async function refreshCharacterStates(params: {
  states: readonly CharacterState[];
  recentText: string;
  people?: PeopleState;
  /** 可升格成人的泛称（3 轮里反复出现、有台词），由调用方按 extraWatch 算好 */
  promote?: readonly string[];
  /** N2 第 2 节：每 3 轮顺带要一份关系提议 */
  bond?: BondRequest;
  /** N2 第 4 节：每 3 轮顺带推进一次议程（由程序控节奏） */
  agenda?: AgendaRequest;
  turn?: number;
  complete: (system: string, user: string) => Promise<string>;
  save: (changed: CharacterState[]) => Promise<void>;
  savePeople?: (people: PeopleState) => Promise<void>;
}): Promise<RefreshResult> {
  const peopleState = params.people;
  const fills = peopleState ? peopleNeedingMind(peopleState.people) : [];
  const promote = params.promote ?? [];
  const bondNames = (params.bond?.castNames ?? []).filter((name) =>
    (peopleState?.people ?? []).some((p) => p.name === name || p.aliases.includes(name)),
  );
  const agendaNames = peopleState && params.agenda
    ? pickAgendaNames(peopleState.people, {
        castNames: params.agenda.castNames ?? [],
        phase: params.agenda.phase,
        rivals: params.agenda.rivals ?? [],
        turn: params.agenda.turn,
      })
    : [];
  if (
    params.states.length === 0 &&
    fills.length === 0 &&
    promote.length === 0 &&
    bondNames.length === 0 &&
    agendaNames.length === 0
  ) {
    return { states: [], changed: [], errors: [] };
  }

  const prompt = buildStatePrompt(params.states, params.recentText, peopleState?.people ?? [], {
    promote,
    bondNames,
    agendaNames,
    bondFocus: params.bond?.focus,
  });
  let raw = "";
  try {
    raw = await params.complete(prompt.system, prompt.user);
  } catch (error) {
    return {
      states: [...params.states],
      changed: [],
      errors: [`状态刷新失败：${(error as Error).message}`],
      people: peopleState,
    };
  }

  const ids = params.states.map((state) => state.cardId);
  const parsed = parseStateDiff(raw, ids);
  const changed: CharacterState[] = [];
  const next = params.states.map((state) => {
    const diff = parsed.diffs[state.cardId];
    if (!diff) return state;
    const updated = applyStateDiff(state, diff);
    changed.push(updated);
    return updated;
  });
  if (changed.length > 0) await params.save(changed);

  // 心思补全：只填空着的字段；升格只在有泛称候选时发生
  let nextPeople = peopleState;
  let filled: string[] = [];
  let promoted: string[] = [];
  if (peopleState && (fills.length > 0 || promote.length > 0)) {
    const knownNames = peopleState.people.map((p) => p.name);
    const dropped = peopleState.dropped ?? [];
    const mind = parseMindFill(raw, knownNames);
    // 删掉过的泛称不升格（第 6 节：删掉的名字本卷不再自动收）
    const usable = mind.fills.filter((f) => !f.from || !dropped.includes(f.from));
    const applied = applyMindFill(peopleState.people, usable as MindFill[], params.turn ?? 0);
    filled = applied.filled;
    promoted = applied.promoted;
    if (filled.length > 0) {
      const watch = { ...(peopleState.extraWatch ?? {}) };
      for (const key of promoted) delete watch[key];
      nextPeople = { ...peopleState, people: applied.people, extraWatch: watch };
      await params.savePeople?.(nextPeople);
    }
    parsed.errors.push(...mind.errors);
  }

  // 关系提议：程序逐条校验（幅度 / 证据 / 频率 / 跨档 / 名额），不合格的进 rejected
  let bonds: RefreshResult["bonds"];
  if (nextPeople && params.bond && bondNames.length > 0) {
    const parsedBonds = parseBondProposals(raw, nextPeople.people.map((p) => p.name));
    parsed.errors.push(...parsedBonds.errors);
    if (parsedBonds.proposals.length > 0) {
      const applied = applyBondProposals(nextPeople, parsedBonds.proposals, {
        turn: params.bond.turn,
        recentText: params.bond.text,
        keyDeed: params.bond.focus,
      });
      // 关系正常变好的人：这一段的让步不算「顺从」
      let people = applied.state.people;
      for (const a of applied.accepted) {
        if (a.delta > 0) people = people.map((p) => (p.name === a.name ? resetCompliance(p) : p));
      }
      nextPeople = { ...applied.state, people };
      bonds = { accepted: applied.accepted, rejected: applied.rejected };
      if (applied.accepted.length > 0 || applied.rejected.length > 0) await params.savePeople?.(nextPeople);
    }
  }

  // 议程（N2 第 4 节）：模型只给一句动向 + 有没有被插手，推不推进由程序按阶段 / 间隔决定
  let agenda: RefreshResult["agenda"];
  if (nextPeople && params.agenda && agendaNames.length > 0) {
    const parsedAgenda = parseAgendaMoves(raw);
    parsed.errors.push(...parsedAgenda.errors);
    const advanced = advanceAgendas({
      people: nextPeople.people,
      castNames: params.agenda.castNames ?? [],
      phase: params.agenda.phase,
      turn: params.agenda.turn,
      rivals: params.agenda.rivals ?? [],
      moves: parsedAgenda.moves,
      castPack: params.agenda.castPack,
    });
    if (advanced.moved.length > 0) {
      nextPeople = { ...nextPeople, people: advanced.people };
      agenda = advanced.moved;
      await params.savePeople?.(nextPeople);
    }
  }

  // R17：解析失败 / 缺键写进 rejected，别让整条链路静默失效（空响应通常是 429 静默跳过，不记报错噪音）
  if (nextPeople && raw.trim()) {
    const marked = withParseFailures(nextPeople, parsed.errors, params.bond?.turn ?? params.turn ?? 0);
    if (marked !== nextPeople) {
      nextPeople = marked;
      await params.savePeople?.(nextPeople);
    }
  }

  return { states: next, changed, errors: parsed.errors, people: nextPeople, filled, promoted, bonds, agenda };
}
