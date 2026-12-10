// 角色状态 + 人物心思：每 3 轮让模型输出一份 JSON（states 的地址/已知/未决 + people 的心思），
// 代码合并后交给调用方落库。只记录"变的东西"，不写口癖、外貌、说话方式；
// stance（自由文字态度）不再由模型写，人物档位由程序记账（N2 第 2 节）。

import { applyStateDiff, parseStateDiff, type CharacterState } from "./characterState.ts";
import { applyMindFill, parseMindFill, type MindFill } from "@/lib/people";
import type { PeopleState, Person } from "@/types";

export interface StatePrompt {
  system: string;
  user: string;
}

/** 这一轮要补心思的人（缺 identity / want / refusal） */
export function peopleNeedingMind(people: readonly Person[]): Person[] {
  return people.filter((p) => !p.identity || !p.want || !p.refusal);
}

export function buildStatePrompt(
  states: readonly CharacterState[],
  recentText: string,
  people: readonly Person[] = [],
  opts: { promote?: readonly string[] } = {},
): StatePrompt {
  const mind = peopleNeedingMind(people);
  const promote = opts.promote ?? [];
  const system = `你是角色状态记录器。只输出一个 JSON 对象，不要任何解释。
规则：
1. states 的 key 必须是给定的角色 id，不得新增角色；只记录本轮之后发生变化的字段，没变化就不要写。
2. states 字段只能是：address（对 {{user}} 的称呼）、known（已知事实数组）、pending（未决之事数组）。不许写「态度」。
3. known 最多 3 条、pending 最多 2 条，每条不超过 40 字。
4. people 只写给定人物名单里缺字段的人，只补缺的，已有的不要重写：
   {"people":[{"name":"…","identity":"…","want":"…","redLine":"…","refusal":"…","temper":"easy/normal/hard"}]}
   身份一句话（职业 / 位置 / 靠什么活，30 字内）；want 是他自己想要的（保住位置、还清债、找到人），不是「想和主角好」；
   redLine 是他不会越过的底线；refusal 是意见不同时怎么拒绝（拒答 / 反问 / 提条件 / 冷处理）；temper 是好亲近程度。
   必须从这个人自己的言行和身份推，不准从他和主角的关系推，不准写他对主角的感情；拿不准就留空。
5. 禁止记录口癖、外貌、说话风格、比喻。`;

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

  const promoteLine =
    promote.length > 0
      ? `\n这些是没有名字的常客，请给他起一个符合身份的称呼（如「保温杯大姐」→「刘姐」），并在 from 里写回原描述：${promote.join("、")}`
      : "";

  const user = `【角色现状】\n${roster || "（无）"}\n\n【人物名单】\n${mindRoster || "（无）"}${promoteLine}\n\n【最近对话】\n${recentText}\n\n只输出形如 {"角色id":{"known":["…"]},"people":[{"name":"…","want":"…"}]} 的 JSON。`;
  // 名单为空时把 people 的要求收掉，省 token
  const systemOut = mind.length === 0 && promote.length === 0
    ? system.split("4. people")[0] + "4. 不要输出 people 字段。\n5. 禁止记录口癖、外貌、说话风格、比喻。"
    : system;
  return { system: systemOut, user };
}

export interface RefreshResult {
  states: CharacterState[];
  changed: CharacterState[];
  errors: string[];
  /** 同一份回复里补全的人物（N2 第 1 节） */
  people?: PeopleState;
  filled?: string[];
  promoted?: string[];
}

export async function refreshCharacterStates(params: {
  states: readonly CharacterState[];
  recentText: string;
  /** 人物表：有缺心思的人 / 有升格候选时，顺带要一份补全 */
  people?: PeopleState;
  /** 可升格成人的泛称（3 轮里反复出现、有台词），由调用方按 extraWatch 算好 */
  promote?: readonly string[];
  /** 补全时按这一轮记 lastSeen 之外的用途留白（当前只用于日志） */
  turn?: number;
  complete: (system: string, user: string) => Promise<string>;
  save: (changed: CharacterState[]) => Promise<void>;
  savePeople?: (people: PeopleState) => Promise<void>;
}): Promise<RefreshResult> {
  const peopleState = params.people;
  const fills = peopleState ? peopleNeedingMind(peopleState.people) : [];
  const promote = params.promote ?? [];
  if (params.states.length === 0 && fills.length === 0 && promote.length === 0) {
    return { states: [], changed: [], errors: [] };
  }

  const prompt = buildStatePrompt(params.states, params.recentText, peopleState?.people ?? [], { promote });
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

  return { states: next, changed, errors: parsed.errors, people: nextPeople, filled, promoted };
}
