/**
 * 关键事程序判定（N2e R26）：只看玩家本轮自己说的话。
 * 命中「主角替人扛事」的说法，并且点到了人物表里的某个人（主名或别名）→ 当轮额外评一次关系。
 * 不认正文里别人的行为：判定输入只有玩家原话。
 */

import type { Person } from "@/types";

/** 玩家原话里的「扛事」说法（R26 第 1 条） */
export const KEY_DEED_RE =
  /替[他她](?:认下|扛下|顶)|认下.*(?:罪|错)|是我(?:拿|偷|做)的|救了|救命|挡下|挡刀|作证|说出.*秘密|交出.*秘密/;

export interface KeyDeedHit {
  /** 命中且点到了人名 */
  hit: boolean;
  /** 被点到的人（人物表主名，可能不止一个） */
  names: string[];
  /** 玩家这一轮的原话（记关键事时当 quote） */
  deed: string;
}

const NONE: KeyDeedHit = { hit: false, names: [], deed: "" };

/** 玩家输入里点到了哪些人物表里的人（主名 / 别名都算） */
export function namedPeopleIn(text: string, people: readonly Person[]): string[] {
  const body = String(text ?? "");
  if (!body) return [];
  const out: string[] = [];
  for (const p of people) {
    const forms = [p.name, ...(p.aliases ?? [])].map((s) => String(s ?? "").trim()).filter(Boolean);
    if (forms.some((form) => form && body.includes(form)) && !out.includes(p.name)) out.push(p.name);
  }
  return out;
}

/** 判定本轮输入是不是「主角替某人扛事」 */
export function detectKeyDeed(input: string, people: readonly Person[]): KeyDeedHit {
  const deed = String(input ?? "").trim();
  if (!deed || !KEY_DEED_RE.test(deed)) return NONE;
  const names = namedPeopleIn(deed, people);
  if (names.length === 0) return { hit: false, names: [], deed };
  return { hit: true, names, deed };
}

/**
 * 这一轮要不要发关系请求：每 3 个用户轮一次（原有节奏），
 * 或者本轮命中了「主角替人扛事」（R26 当轮评估，不等 3 轮）。
 */
export function bondPassDue(userTurns: number, keyDeedHit: boolean): boolean {
  if (userTurns > 0 && userTurns % 3 === 0) return true;
  return keyDeedHit;
}
