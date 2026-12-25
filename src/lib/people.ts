// 人物表（N2 第 1 节）：从每轮场景分析的 cast 收人，合并别称，补全心思，迁移旧角色状态。
// 只做纯函数，不碰 store / DB，方便单测。
// 模型只提议，程序决定收不收（心思只填一次、锁住的不动、删掉的不再收）。

import type {
  PeopleState,
  Person,
  PersonEvent,
  PersonHostility,
  PersonRole,
  PersonTier,
  ProtagonistArchive,
} from "@/types";
import { pickArray, pickKey } from "./jsonPick.ts";
import { isGenericName } from "./castWatch.ts";
import { secureFloat } from "./randomness/openingCooldown.ts";
import { sanitizeNpcIdentity } from "./identitySanitizer.ts";
import { agendaStepsForPack, isCoreAgendaSlot, SLOT_DEFS, type CastPackId, type SlotId } from "./randomness/castPacks.ts";
import {
  mergeNpcOrigin,
  normalizeNpcOrigin,
  originBadgeLabel,
  originVoiceRule,
  type NpcOriginLayer,
  type StoryVoiceMode,
} from "./randomness/npcVoiceLayer.ts";

export const TIERS: PersonTier[] = ["回避", "客套", "接话", "上心", "主动"];
export const DEFAULT_WILLINGNESS = 25;
export const AVOID_THRESHOLD = 20;
export const RECOVERY_WILLINGNESS = 28;

const VALID_HOSTILITY: readonly PersonHostility[] = ["none", "wary", "hidden_hostile", "hostile"];
const LEGACY_TIERS = new Set(["敌对", "厌恶", "戒备", "中立", "松动", "信任", "亲密"]);

export function isValidHostility(v: unknown): v is PersonHostility {
  return typeof v === "string" && (VALID_HOSTILITY as readonly string[]).includes(v);
}

export function isMainPerson(p: Pick<Person, "role" | "promoted">): boolean {
  if (p.role === "main") return true;
  if (p.role === "minor") return false;
  return !p.promoted;
}

export function hostilityLabel(hostility?: PersonHostility): string {
  switch (hostility) {
    case "hostile":
      return "敌对";
    case "hidden_hostile":
      return "暗中敌意";
    case "wary":
      return "戒备";
    default:
      return "";
  }
}

const MAX_IDENTITY = 60;
const MAX_MIND = 60;
const MAX_KEY_MOMENTS = 6;
const MAX_EVENTS = 12;
const MAX_ALIASES = 4;

/** 不是人名（主角、旁白） */
const NOT_PERSON = new Set(["你", "我", "主角", "{{user}}", "玩家"]);

export function emptyPeople(): PeopleState {
  return { people: [], edges: [], log: [] };
}

function str(value: unknown, max = MAX_MIND): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function strList(value: unknown, max: number, each = MAX_MIND): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    const s = str(item, each);
    if (s && !out.includes(s)) out.push(s);
    if (out.length >= max) break;
  }
  return out;
}

export function makePerson(
  name: string,
  turn: number,
  opts: {
    identity?: string;
    address?: string;
    known?: string[];
    pending?: string[];
    promoted?: boolean;
    role?: PersonRole;
    slot?: string;
    temper?: Person["temper"];
    baseWillingness?: number;
    hostility?: PersonHostility;
  } = {},
): Person {
  const baseWillingness =
    typeof opts.baseWillingness === "number" && Number.isFinite(opts.baseWillingness)
      ? Math.max(0, Math.min(100, Math.round(opts.baseWillingness)))
      : DEFAULT_WILLINGNESS;
  return {
    name,
    aliases: [],
    identity: sanitizeNpcIdentity(str(opts.identity, MAX_IDENTITY)),
    firstTurn: turn,
    lastSeenTurn: turn,
    want: "",
    redLine: "",
    refusal: "",
    temper: opts.temper ?? "normal",
    role: opts.role ?? (opts.promoted ? "minor" : "main"),
    slot: opts.slot || undefined,
    baseWillingness,
    hostility: opts.hostility ?? "none",
    events: [],
    mods: [],
    lastRiseTurn: 0,
    keyMoments: [],
    address: opts.address ?? "",
    known: opts.known ?? [],
    pending: opts.pending ?? [],
    promoted: opts.promoted ? true : undefined,
  };
}

// ===== 持久化容错 =====

/**
 * N4a/A4：会话载入时用「描述词 + 身份尾词」规则过一遍人物表。
 * 命中且没被玩家锁过（locked 任一字段 / 手调档位）的人移出人物表，写一条 log；
 * 和这个人相关的关系边一并删掉。角色卡名（cardNames）永远不动。
 */
export function cleanGenericPeople(
  state: PeopleState,
  opts: { cardNames?: readonly string[]; turn?: number } = {},
): { state: PeopleState; removed: string[] } {
  const cards = new Set((opts.cardNames ?? []).map((n) => String(n).trim()).filter(Boolean));
  const removed: Person[] = [];
  const kept = state.people.filter((p) => {
    if (cards.has(p.name)) return true;
    // 程序升格进来的占位人是有意收进表的，不算路人
    if (p.promoted) return true;
    if (p.locked && p.locked.length > 0) return true;
    if (p.manualTier) return true;
    if (!isGenericName(p.name)) return true;
    removed.push(p);
    return false;
  });
  if (removed.length === 0) return { state, removed: [] };
  const names = new Set(removed.map((p) => p.name));
  const log = [
    ...state.log,
    ...removed.map((p) => ({
      turn: p.lastSeenTurn || opts.turn || 0,
      volume: 0,
      who: p.name,
      what: "改记为路人",
    })),
  ].slice(-60);
  return {
    state: {
      ...state,
      people: kept,
      edges: state.edges.filter((e) => !names.has(e.a) && !names.has(e.b)),
      log,
    },
    removed: removed.map((p) => p.name),
  };
}

/**
 * N4b/B0：会话载入时的清理入口——先看有没有可疑的泛称名字，只有确实有才去读这个会话绑定的
 * 角色卡名（避免每次启动给每本书都发一次 DB 查询）；卡上的名字永远不被清掉。
 */
export async function cleanGenericPeopleWithCards(
  state: PeopleState,
  loadCardNames: () => Promise<readonly string[]>,
  opts: { turn?: number } = {},
): Promise<{ state: PeopleState; removed: string[] }> {
  const suspicious = state.people.some(
    (p) => !p.promoted && !(p.locked && p.locked.length > 0) && !p.manualTier && isGenericName(p.name),
  );
  if (!suspicious) return cleanGenericPeople(state, opts);
  let cardNames: readonly string[] = [];
  try {
    cardNames = await loadCardNames();
  } catch (e) {
    console.warn("[people] load card names failed:", e);
  }
  return cleanGenericPeople(state, { ...opts, cardNames });
}

function normalizeEvents(raw: unknown): PersonEvent[] {
  if (!Array.isArray(raw)) return [];
  const out: PersonEvent[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    const fact = str(r.fact, 60);
    if (!fact || out.some((e) => e.fact === fact)) continue;
    out.push({ turn: Number(r.turn) || 0, fact });
  }
  return out.slice(-MAX_EVENTS);
}

function migrateLegacyRelationship(
  rawManualTier: unknown,
  mods: Person["mods"],
  keyMoments: readonly string[],
): { baseWillingness: number; hostility: PersonHostility; events: PersonEvent[] } {
  const sum = mods.reduce((t, m) => t + (Number(m.delta) || 0), 0);
  const manual = typeof rawManualTier === "string" && LEGACY_TIERS.has(rawManualTier) ? rawManualTier : "";
  let hostility: PersonHostility = "none";
  let baseWillingness = DEFAULT_WILLINGNESS;

  if (manual === "敌对" || (!manual && sum <= -60)) {
    hostility = "hostile";
    baseWillingness = 18;
  } else if (manual === "厌恶" || (!manual && sum <= -30)) {
    hostility = "hostile";
    baseWillingness = 22;
  } else if (manual === "戒备" || (!manual && sum <= -10)) {
    hostility = "wary";
    baseWillingness = 22;
  } else if (manual === "亲密" || (!manual && sum >= 60)) {
    baseWillingness = 82;
  } else if (manual === "信任" || (!manual && sum >= 30)) {
    baseWillingness = 65;
  } else if (manual === "松动" || (!manual && sum >= 10)) {
    baseWillingness = 45;
  } else {
    baseWillingness = 28;
  }

  const events: PersonEvent[] = [];
  for (const m of mods) {
    const fact = str(m.reason, 40);
    if (!fact || fact === "玩家调整" || fact === "关系自然淡化") continue;
    if (!events.some((e) => e.fact === fact)) events.push({ turn: m.turn, fact });
  }
  for (const km of keyMoments) {
    const clean = km.replace(/^第\s*\d+\s*轮[：:]\s*/, "").replace(/（主角原话：.*）$/, "").trim().slice(0, 60);
    if (clean && !events.some((e) => e.fact === clean)) events.push({ turn: 0, fact: clean });
  }
  return { baseWillingness, hostility, events: events.slice(-MAX_EVENTS) };
}

export function normalizePeople(raw: unknown): PeopleState {
  if (!raw || typeof raw !== "object") return emptyPeople();
  const d = raw as Record<string, unknown>;
  const people: Person[] = [];
  for (const item of Array.isArray(d.people) ? d.people : []) {
    if (!item || typeof item !== "object") continue;
    const p = item as Record<string, unknown>;
    const name = str(p.name, 20);
    if (!name || people.some((x) => x.name === name)) continue;
    const temper = p.temper === "easy" || p.temper === "hard" ? p.temper : "normal";
    const rawMods: Person["mods"] = Array.isArray(p.mods)
      ? p.mods
          .filter((m): m is Record<string, unknown> => !!m && typeof m === "object")
          .map((m) => ({
            turn: Number(m.turn) || 0,
            delta: Number(m.delta) || 0,
            reason: str(m.reason, 40),
            quote: str(m.quote, 80),
            expireTurn: typeof m.expireTurn === "number" ? m.expireTurn : undefined,
          }))
      : [];
    const keyMoments = strList(p.keyMoments, MAX_KEY_MOMENTS, 80);
    const hasNewFields = typeof p.baseWillingness === "number" || isValidHostility(p.hostility) || p.role === "main" || p.role === "minor";
    const hasLegacyTier = typeof p.manualTier === "string" && LEGACY_TIERS.has(p.manualTier);
    const isLegacy = !hasNewFields && (hasLegacyTier || rawMods.length > 0);

    let baseWillingness =
      typeof p.baseWillingness === "number" && Number.isFinite(p.baseWillingness)
        ? Math.max(0, Math.min(100, Math.round(p.baseWillingness)))
        : DEFAULT_WILLINGNESS;
    let hostility: PersonHostility = isValidHostility(p.hostility) ? p.hostility : "none";
    let mods = rawMods;
    let events = normalizeEvents(p.events);
    if (isLegacy) {
      const migrated = migrateLegacyRelationship(p.manualTier, rawMods, keyMoments);
      baseWillingness = migrated.baseWillingness;
      hostility = migrated.hostility;
      mods = [];
      if (events.length === 0) events = migrated.events;
    }

    const role: PersonRole =
      p.role === "main" || p.role === "minor" ? p.role : p.promoted === true ? "minor" : "main";

    const migratedLocked = Array.isArray(p.locked)
      ? (p.locked.filter((x) => x === "identity" || x === "tier" || x === "edges") as NonNullable<Person["locked"]>)
      : [];
    if (isLegacy && hasLegacyTier && !migratedLocked.includes("tier")) {
      migratedLocked.push("tier");
    }

    people.push({
      name,
      aliases: strList(p.aliases, MAX_ALIASES, 20),
      identity: sanitizeNpcIdentity(str(p.identity, MAX_IDENTITY)),
      firstTurn: Number(p.firstTurn) || 0,
      lastSeenTurn: Number(p.lastSeenTurn) || 0,
      want: str(p.want),
      redLine: str(p.redLine),
      refusal: str(p.refusal),
      temper,
      role,
      slot: str(p.slot, 30) || undefined,
      baseWillingness,
      hostility,
      awayUntilTurn: typeof p.awayUntilTurn === "number" && p.awayUntilTurn > 0 ? p.awayUntilTurn : undefined,
      awayReason: str(p.awayReason, 50) || undefined,
      returnedAtTurn: typeof p.returnedAtTurn === "number" && p.returnedAtTurn > 0 ? p.returnedAtTurn : undefined,
      events,
      agenda: p.agenda && typeof p.agenda === "object" ? (p.agenda as Person["agenda"]) : undefined,
      mods,
      lastRiseTurn: Number(p.lastRiseTurn) || 0,
      keyMoments,
      origin: normalizeNpcOrigin(p.origin),
      locked: migratedLocked.length > 0 ? migratedLocked : undefined,
      manualTier: TIERS.includes(p.manualTier as PersonTier) ? (p.manualTier as PersonTier) : undefined,
      // 旧 character_states 迁移过来的附加字段（照旧注入）
      address: str(p.address, 40),
      known: strList(p.known, 3, 40),
      pending: strList(p.pending, 2, 40),
      // 让步检测（N2 第 3 节）
      recentToward: Array.isArray(p.recentToward)
        ? (p.recentToward.filter((x) => x === "yield" || x === "hold" || x === "none") as Person["recentToward"])
        : undefined,
      complianceHits: typeof p.complianceHits === "number" ? Math.max(0, p.complianceHits) : undefined,
      lastComplyTurn: typeof p.lastComplyTurn === "number" ? p.lastComplyTurn : undefined,
      crossings: typeof p.crossings === "number" ? p.crossings : undefined,
      promoted: p.promoted === true ? true : undefined,
    });
  }
  const protRaw = d.protagonist && typeof d.protagonist === "object" ? (d.protagonist as Record<string, unknown>) : null;
  const protagonist: ProtagonistArchive | undefined = protRaw
    ? {
        identity: str(protRaw.identity, 60) || undefined,
        location: str(protRaw.location, 60) || undefined,
        goal: str(protRaw.goal, 80) || undefined,
      }
    : undefined;
  const hasProt = protagonist && (protagonist.identity || protagonist.location || protagonist.goal);
  return {
    people,
    edges: Array.isArray(d.edges) ? (d.edges as PeopleState["edges"]) : [],
    log: Array.isArray(d.log) ? (d.log as PeopleState["log"]) : [],
    extraWatch: d.extraWatch && typeof d.extraWatch === "object" ? (d.extraWatch as Record<string, number[]>) : undefined,
    dropped: strList(d.dropped, 40, 20),
    rejected: Array.isArray(d.rejected) ? (d.rejected as PeopleState["rejected"]) : undefined,
    protagonist: hasProt ? protagonist : undefined,
  };
}

// ===== 交流意愿分与档位（0～100） =====

export function personScore(p: Person): number {
  const base = typeof p.baseWillingness === "number" && Number.isFinite(p.baseWillingness)
    ? p.baseWillingness
    : DEFAULT_WILLINGNESS;
  const sum = p.mods.reduce((t, m) => t + (Number(m.delta) || 0), 0);
  return Math.max(0, Math.min(100, Math.round(base + sum)));
}

export function tierFromScore(score: number): PersonTier {
  if (score < 20) return "回避";
  if (score < 40) return "客套";
  if (score < 60) return "接话";
  if (score < 80) return "上心";
  return "主动";
}

/** 对外显示的交流意愿档位（只读，由意愿分决定） */
export function tierOf(p: Person): PersonTier {
  return tierFromScore(personScore(p));
}

// ===== 别称合并 =====

/** 一个名字是另一个的子串（都不少于 2 个字），才允许自动合并 */
export function aliasLike(a: string, b: string): boolean {
  const x = (a ?? "").trim();
  const y = (b ?? "").trim();
  if (x.length < 2 || y.length < 2) return false;
  if (x === y) return true;
  return x.includes(y) || y.includes(x);
}

/** 这个名字属于哪个人（主名 / 别称 / 子串） */
export function findPerson(people: readonly Person[], name: string): Person | undefined {
  const n = (name ?? "").trim();
  if (!n) return undefined;
  return (
    people.find((p) => p.name === n) ??
    people.find((p) => p.aliases.some((a) => a === n)) ??
    people.find((p) => aliasLike(p.name, n))
  );
}

/** 记一条别称（最多 4 条，不放主名） */
export function withAlias(p: Person, alias: string): Person {
  const a = (alias ?? "").trim();
  if (!a || a === p.name || p.aliases.includes(a)) return p;
  return { ...p, aliases: [...p.aliases, a].slice(-MAX_ALIASES) };
}

// ===== 收人 =====

export interface CollectOptions {
  /** 角色卡：名字命中时顺手带上身份，并标为 main */
  cards?: Array<{ name: string; identity?: string }>;
  /** 本卷删掉的名字，不再自动收 */
  dropped?: readonly string[];
  /** 跨认知层级题材中，本段场景分析识别出的人物出身层 */
  origins?: Record<string, NpcOriginLayer | undefined>;
  /** 临场新收进人物表时的默认角色定位（默认 minor，只有角色池 / 角色卡 / 卷纲才标 main） */
  defaultRole?: PersonRole;
}

export interface CollectResult {
  people: Person[];
  added: Person[];
}

/** 把这一轮的 cast 收进人物表：按别称合并，更新最近出场；未命中角色池/角色卡的临场新人记为 minor */
export function collectPeople(
  prev: readonly Person[],
  names: readonly string[],
  turn: number,
  opts: CollectOptions = {},
): CollectResult {
  const people = prev.map((p) => ({ ...p }));
  const added: Person[] = [];
  const dropped = opts.dropped ?? [];
  const defaultRole: PersonRole = opts.defaultRole ?? "minor";
  for (const raw of names) {
    const name = (raw ?? "").trim();
    if (!name || NOT_PERSON.has(name)) continue;
    if (dropped.includes(name)) continue;
    const hit = findPerson(people, name);
    const incomingOrigin = opts.origins?.[name];
    if (hit) {
      const target = people.find((p) => p.name === hit.name)!;
      if (target.firstTurn === 0 && turn > 0) target.firstTurn = turn;
      target.lastSeenTurn = Math.max(target.lastSeenTurn, turn);
      if (incomingOrigin && !target.locked?.includes("identity")) {
        target.origin = mergeNpcOrigin(target.origin, incomingOrigin);
      }
      if (!target.identity && !target.locked?.includes("identity")) {
        const card = opts.cards?.find((c) => c.name === name || aliasLike(c.name, name));
        const cleanedId = sanitizeNpcIdentity(card?.identity);
        if (cleanedId) target.identity = cleanedId.slice(0, MAX_IDENTITY);
      }
      continue;
    }
    const card = opts.cards?.find((c) => c.name === name || aliasLike(c.name, name));
    const person = makePerson(name, turn, {
      identity: card?.identity ?? "",
      role: card ? "main" : defaultRole,
    });
    if (incomingOrigin) person.origin = incomingOrigin;
    people.push(person);
    added.push(person);
  }
  return { people, added };
}

// ===== 心思补全 =====

export function needsMind(p: Person): boolean {
  return !p.identity || !p.want || !p.refusal;
}

export interface MindFill {
  name: string;
  identity?: string;
  want?: string;
  redLine?: string;
  refusal?: string;
  temper?: string;
  /** 模型提议的别称（如把「保温杯大姐」并到新起的名字上） */
  alias?: string;
  /** 升格的泛称：原来在 extras 里的路人 */
  from?: string;
}

export interface MindParseResult {
  fills: MindFill[];
  errors: string[];
}

/** 解析补全结果：只接受已知人物的字段，未知名字丢掉 */
export function parseMindFill(raw: string, knownNames: readonly string[]): MindParseResult {
  const fills: MindFill[] = [];
  const errors: string[] = [];
  if (!raw) return { fills, errors: ["空结果"] };
  const cleaned = raw.replace(/```(?:json)?/gi, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end <= start) return { fills, errors: ["没有找到 JSON 对象"] };
  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned.slice(start, end + 1));
  } catch (error) {
    return { fills, errors: [`JSON 解析失败：${(error as Error).message}`] };
  }
  if (!parsed || typeof parsed !== "object") return { fills, errors: ["结果不是对象"] };
  const list = pickArray(parsed, ["people", "人物补全", "人物", "补全"]);
  if (!list) return { fills, errors: ["缺少 people 数组"] };
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    const text = (keys: readonly string[]) => {
      const v = pickKey(r, keys);
      return typeof v === "string" ? v : undefined;
    };
    const name = str(text(["name", "名字", "人物"]), 20);
    const from = str(text(["from", "原描述", "泛称"]), 20);
    if (!name) continue;
    const promoted = !!from && !knownNames.includes(from);
    if (!knownNames.includes(name) && !promoted) {
      errors.push(`未知人物：${name}`);
      continue;
    }
    const temperRaw = text(["temper", "脾气"]);
    fills.push({
      name,
      identity: str(text(["identity", "身份"]), MAX_IDENTITY) || undefined,
      want: str(text(["want", "想要", "想要什么"])) || undefined,
      redLine: str(text(["redLine", "red_line", "底线"])) || undefined,
      refusal: str(text(["refusal", "拒绝方式"])) || undefined,
      temper: temperRaw,
      alias: str(text(["alias", "别称"]), 20) || undefined,
      from: promoted ? from : undefined,
    });
  }
  return { fills, errors };
}

export interface ApplyMindResult {
  people: Person[];
  filled: string[];
  promoted: string[];
}

/**
 * 应用补全：只填空着的字段（首次补全只做一次），identity 被玩家锁住时不动；
 * 泛称升格（from + 新名字）时新建一个人，并把泛称记成别称。
 */
export function applyMindFill(
  people: readonly Person[],
  fills: readonly MindFill[],
  turn: number,
): ApplyMindResult {
  const next = people.map((p) => ({ ...p }));
  const filled: string[] = [];
  const promoted: string[] = [];
  for (const fill of fills) {
    if (fill.from) {
      const exists = findPerson(next, fill.name);
      if (exists) continue;
      const person = makePerson(fill.name, turn, { identity: fill.identity ?? "" });
      person.aliases = [fill.from];
      person.want = fill.want ?? "";
      person.redLine = fill.redLine ?? "";
      person.refusal = fill.refusal ?? "";
      person.temper = fill.temper === "easy" || fill.temper === "hard" ? fill.temper : "normal";
      next.push(person);
      promoted.push(fill.from);
      filled.push(fill.name);
      continue;
    }
    const target = next.find((p) => p.name === fill.name || p.aliases.includes(fill.name));
    if (!target) continue;
    // 「首次补全」：进这个函数前心思还空着的人，这一次收下的都算补齐；以后只补仍空着的
    const firstFill = !target.want && !target.refusal;
    let changed = false;
    if (fill.alias) {
      const aliased = withAlias(target, fill.alias);
      if (aliased.aliases.length !== target.aliases.length) {
        target.aliases = aliased.aliases;
        changed = true;
      }
    }
    const identityLocked = !!target.locked?.includes("identity");
    const cleanedFillIdentity = sanitizeNpcIdentity(fill.identity);
    if (!target.identity && cleanedFillIdentity && !identityLocked) {
      target.identity = cleanedFillIdentity.slice(0, MAX_IDENTITY);
      changed = true;
    }
    if (!target.want && fill.want) {
      target.want = fill.want;
      changed = true;
    }
    if (!target.redLine && fill.redLine) {
      target.redLine = fill.redLine;
      changed = true;
    }
    if (!target.refusal && fill.refusal) {
      target.refusal = fill.refusal;
      changed = true;
    }
    // temper 只在首次补全时定一次；模型给 normal 视为「没把握」，保持默认
    if (firstFill && target.temper === "normal" && (fill.temper === "easy" || fill.temper === "hard")) {
      target.temper = fill.temper;
      changed = true;
    }
    if (changed) filled.push(target.name);
  }
  return { people: next, filled, promoted };
}

/** N4b/B2：压缩提取卡带来的心思（从角色自己的言行提炼） */
export interface CardThought {
  name: string;
  aliases?: readonly string[];
  want?: string;
  redLine?: string;
  refusal?: string;
}

/** 人物表日志：追加后只留最近 60 条 */
export function appendPeopleLog(
  state: PeopleState,
  entries: ReadonlyArray<{ turn?: number; volume?: number; who: string; what: string }>,
): PeopleState {
  if (entries.length === 0) return state;
  const log = [
    ...state.log,
    ...entries.map((e) => ({ turn: e.turn ?? 0, volume: e.volume ?? 0, who: e.who, what: e.what })),
  ].slice(-60);
  return { ...state, log };
}

function trimMind(value: string | undefined): string {
  const s = (value ?? "").trim();
  if (s.length <= MAX_MIND) return s;
  const slice = s.slice(0, MAX_MIND);
  const cut = Math.max(slice.lastIndexOf("；"), slice.lastIndexOf("。"), slice.lastIndexOf("，"), slice.lastIndexOf("、"));
  return (cut >= Math.floor(MAX_MIND * 0.6) ? slice.slice(0, cut) : slice).trim();
}

/**
 * R44：把提取卡的心思并进人物表。同名（含别名）合并；
 * 提取卡某项非空就覆盖人物表这一项，空值不覆盖；identity 不在这里改；
 * protectedNames（合成卡主要角色）只补空缺字段，不覆盖已有底线与拒绝方式。
 * 每次实际改写都记一条 log：「第 N 卷整理：X 的底线改为……」。
 */
export function applyCardThoughts(
  state: PeopleState,
  cards: readonly CardThought[],
  opts: { volume?: number; turn?: number; protectedNames?: readonly string[] } = {},
): { state: PeopleState; filled: string[] } {
  const next = state.people.map((p) => ({ ...p }));
  const filled: string[] = [];
  const logs: Array<{ turn: number; volume: number; who: string; what: string }> = [];
  const volume = opts.volume ?? 0;
  const prefix = volume > 0 ? `第 ${volume} 卷整理：` : "整理：";
  const protectedSet = new Set((opts.protectedNames ?? []).map((n) => (n || "").trim()).filter(Boolean));
  for (const c of cards) {
    const keys = [c.name, ...(c.aliases ?? [])].map((s) => (s || "").trim()).filter(Boolean);
    if (keys.length === 0) continue;
    const target = next.find(
      (p) => keys.includes(p.name) || p.aliases.some((a) => keys.includes(a)),
    );
    if (!target) continue;
    const isProtected =
      protectedSet.has(target.name) || target.aliases.some((a) => protectedSet.has(a));
    let changed = false;
    const put = (field: "want" | "redLine" | "refusal", label: string, value?: string) => {
      const v = trimMind(value);
      if (!v || target[field] === v) return;
      if (isProtected && target[field] && target[field].trim()) return;
      target[field] = v;
      changed = true;
      logs.push({
        turn: opts.turn ?? 0,
        volume,
        who: target.name,
        what: `${prefix}${target.name}的${label}改为「${v}」`,
      });
    };
    put("want", "想要", c.want);
    put("redLine", "底线", c.redLine);
    put("refusal", "分歧时会", c.refusal);
    if (changed && !filled.includes(target.name)) filled.push(target.name);
  }
  if (filled.length === 0) return { state, filled };
  return { state: appendPeopleLog({ ...state, people: next }, logs), filled };
}

/**
 * R45：续集复制基线卡前先过滤。名字或任一触发词在本卷正文里出现过、或本人已在
 * people 里，才继续复制；整卷没露面且人物表里也没有的卡不带进续集。
 * 提取卡（origin=extracted）是从本卷正文里提出来的，永远原样复制，不受这条规则影响。
 */
export function filterBaselineCards<T extends { name: string; triggerWords?: string[] | string; origin?: string | null }>(
  cards: readonly T[],
  volumeText: string,
  people: readonly Person[],
): { keep: T[]; skipped: T[] } {
  const known = new Set<string>();
  for (const p of people) {
    known.add(p.name);
    for (const a of p.aliases) known.add(a);
  }
  const keep: T[] = [];
  const skipped: T[] = [];
  for (const c of cards) {
    const name = (c.name ?? "").trim();
    if (!name || c.origin === "extracted") {
      keep.push(c);
      continue;
    }
    const words = Array.isArray(c.triggerWords)
      ? c.triggerWords
      : typeof c.triggerWords === "string"
        ? (() => {
            try {
              const parsed = JSON.parse(c.triggerWords);
              return Array.isArray(parsed) ? parsed.map(String) : [];
            } catch {
              return [];
            }
          })()
        : [];
    const mentioned =
      volumeText.includes(name) ||
      words.some((w) => {
        const word = (w ?? "").trim();
        return word.length > 0 && volumeText.includes(word);
      });
    if (mentioned || known.has(name)) keep.push(c);
    else skipped.push(c);
  }
  return { keep, skipped };
}

/** 补全请求：只问「空着的心思」，要求从他自己的言行推，不从与主角的关系推 */
export function buildMindPrompt(
  people: readonly Person[],
  recentText: string,
  opts: { promote?: readonly string[]; cards?: Array<{ name: string; identity?: string; redLine?: string; refusal?: string }> } = {},
): { system: string; user: string } {
  const need = people.filter(needsMind);
  const promote = opts.promote ?? [];
  const lines = need.map((p) => {
    const gaps = [
      !p.identity ? "identity" : "",
      !p.want ? "want" : "",
      !p.redLine ? "redLine" : "",
      !p.refusal ? "refusal" : "",
    ].filter(Boolean);
    const known = [
      p.identity ? `身份=${p.identity}` : "",
      p.want ? `想要=${p.want}` : "",
    ].filter(Boolean);
    return `- ${p.name}${known.length ? `（${known.join("；")}）` : ""}：缺 ${gaps.join(" / ")}`;
  });
  const promoteLine =
    promote.length > 0
      ? `\n这些是没有名字的常客，请给他们起一个符合身份的称呼（如「保温杯大姐」→「刘姐」），并在 from 里写回原描述：${promote.join("、")}`
      : "";

  const system = `你是人物档案记录器。只输出一个 JSON 对象，不要任何解释。
规则：
1. 输出 {"people":[{"name":"…","identity":"…","want":"…","redLine":"…","refusal":"…","temper":"easy/normal/hard"}]}
2. 只写给定名单里的人，不得新增；只补他缺的字段，已有的不要重写。
3. identity 一句话说清他是谁（职业 / 位置 / 靠什么活），不超过 30 字。
4. want 是这个人自己想要的（稳住位置、攒钱开店、解开心结、完成心愿等），不是「想和主角好」。
5. redLine 是这个人不会轻易越过的底线；refusal 是和主角意见不同时的自然回应方式（婉拒 / 岔开话题 / 提条件 / 冷处理 / 反问）。
6. temper 是好亲近程度：easy 容易说通、normal、hard 认死理。
7. 必须从这个人自己的言行和身份推，不准从他和主角的关系推，不准写他对主角的感情。
8. 拿不准就留空字符串，不要编。`;

  const user = `【人物名单】\n${lines.join("\n") || "（无）"}${promoteLine}\n\n【最近正文】\n${recentText}\n\n只输出 JSON。`;
  return { system, user };
}

// ===== 旧角色状态迁移 =====

export interface LegacyState {
  name: string;
  address?: string;
  known?: string[];
  pending?: string[];
}

/**
 * 旧 character_states → people（N2 第 1 节）：
 * stance 自由文字丢掉，档位从中立起，address / known / pending 保留成附加字段。
 * 已经在人物表里的只补附加字段，不覆盖心思。
 */
export function migrateCharacterStates(
  people: readonly Person[],
  states: readonly LegacyState[],
  turn = 0,
): { people: Person[]; added: string[] } {
  const next = people.map((p) => ({ ...p }));
  const added: string[] = [];
  for (const state of states) {
    const name = (state.name ?? "").trim();
    if (!name) continue;
    const hit = next.find((p) => p.name === name || p.aliases.includes(name));
    if (hit) {
      if (!hit.address && state.address) hit.address = state.address.slice(0, 40);
      if ((hit.known?.length ?? 0) === 0 && state.known?.length) hit.known = state.known.slice(0, 3);
      if ((hit.pending?.length ?? 0) === 0 && state.pending?.length) hit.pending = state.pending.slice(0, 2);
      continue;
    }
    const person = makePerson(name, turn, {
      address: state.address,
      known: state.known?.slice(0, 3),
      pending: state.pending?.slice(0, 2),
    });
    next.push(person);
    added.push(name);
  }
  return { people: next, added };
}

// ===== 泛称升格（第 0 节） =====

/** 记一次泛称出现；同一泛称 3 轮里出现且这轮有台词，才进升格候选 */
export function trackExtras(
  watch: Record<string, number[]> | undefined,
  extras: readonly string[],
  turn: number,
): { watch: Record<string, number[]>; promote: string[] } {
  const next: Record<string, number[]> = {};
  for (const [name, turns] of Object.entries(watch ?? {})) {
    const kept = [...new Set([...turns, ...(extras.includes(name) ? [turn] : [])])]
      .filter((t) => turn - t < 5)
      .slice(-5);
    if (kept.length > 0) next[name] = kept;
  }
  for (const name of extras) {
    if (!next[name]) next[name] = [turn];
  }
  const promote = Object.entries(next)
    .filter(([, turns]) => turns.length >= 3)
    .map(([name]) => name);
  return { watch: next, promote };
}

/**
 * N3b/阶段 B 卡点①：泛称即时升格。
 *
 * 原来只在第 3/6/9 轮补全请求里让模型起称呼，现代 / 泛称开局前 6 轮人物表一直空着，
 * 【在场人物】整块不存在。这里改成：同一个泛称累计出场到 minTurns（默认 2）次，
 * 就直接由程序按「陌生档」占位写进人物表（lastSeenTurn = turn），并从 extraWatch 移除；
 * 每轮最多升格 max 个（默认 1 人），防止路人刷屏。心思由 refreshStatesForTurn 的
 * peopleNeedingMind 后续补，不再苦等模型起名。
 */
export function promoteWatchedExtras(
  state: PeopleState,
  turn: number,
  opts: { minTurns?: number; max?: number } = {},
): { people: Person[]; extraWatch: Record<string, number[]>; promoted: string[] } {
  const minTurns = Math.max(1, Math.round(opts.minTurns ?? 2));
  const max = Math.max(0, Math.round(opts.max ?? 1));
  const watch: Record<string, number[]> = { ...(state.extraWatch ?? {}) };
  const people = [...state.people];
  const dropped = new Set((state.dropped ?? []).map((n) => String(n).trim()).filter(Boolean));
  const known = (name: string) =>
    dropped.has(name) || people.some((p) => p.name === name || p.aliases.includes(name) || NOT_PERSON.has(name));
  const promoted: string[] = [];
  if (max <= 0) return { people, extraWatch: watch, promoted };
  const candidates = Object.entries(watch)
    .filter(([name, turns]) => name.trim() && turns.length >= minTurns && !known(name))
    .sort((a, b) => {
      const lastA = a[1][a[1].length - 1] ?? 0;
      const lastB = b[1][b[1].length - 1] ?? 0;
      if (lastB !== lastA) return lastB - lastA;
      return b[1].length - a[1].length;
    });
  for (const [name] of candidates) {
    if (promoted.length >= max) break;
    people.push(makePerson(name, turn, { promoted: true }));
    promoted.push(name);
    delete watch[name];
  }
  // 已经在人物表 / 已删 / 主角类名字的泛称记账没有意义，顺手清掉
  for (const name of Object.keys(watch)) if (known(name)) delete watch[name];
  if (promoted.length === 0) return { people: state.people, extraWatch: watch, promoted };
  return { people, extraWatch: watch, promoted };
}

// ===== 玩家操作 =====

export function setPersonIdentity(people: readonly Person[], name: string, identity: string): Person[] {
  return people.map((p) =>
    p.name === name
      ? {
          ...p,
          identity: identity.trim().slice(0, MAX_IDENTITY),
          locked: Array.from(new Set([...(p.locked ?? []), "identity" as const])),
        }
      : p,
  );
}

/** 手动改档位：写一条「玩家调整」的 mod（不受第 2 节限制），并锁住 tier */
export function setPersonTier(people: readonly Person[], name: string, tier: PersonTier, turn = 0): Person[] {
  return people.map((p) => {
    if (p.name !== name) return p;
    const target = tierIndex(tier);
    const delta = tierDelta(personScore(p), target);
    const mods = delta === 0
      ? p.mods
      : [...p.mods, { turn, delta, reason: "玩家调整", quote: "" }];
    return {
      ...p,
      mods,
      manualTier: tier,
      locked: Array.from(new Set([...(p.locked ?? []), "tier" as const])),
    };
  });
}

export function unlockPersonField(people: readonly Person[], name: string, field: "identity" | "tier" | "edges"): Person[] {
  return people.map((p) => {
    if (p.name !== name) return p;
    const locked = (p.locked ?? []).filter((f) => f !== field);
    return { ...p, locked: locked.length > 0 ? locked : undefined, manualTier: field === "tier" ? undefined : p.manualTier };
  });
}

/** 玩家手动切换或清除 NPC 的出身层（记进 identity 锁，避免被分析覆盖） */
export function setPersonOrigin(
  people: readonly Person[],
  name: string,
  origin: NpcOriginLayer | undefined,
): Person[] {
  return people.map((p) =>
    p.name === name
      ? {
          ...p,
          origin,
          locked: origin
            ? Array.from(new Set([...(p.locked ?? []), "identity" as const]))
            : p.locked,
        }
      : p,
  );
}

/** 保存首幕提取到的主角身份 / 位置 / 目标 */
export function setProtagonistArchive(
  state: PeopleState,
  protagonist: ProtagonistArchive | undefined,
): PeopleState {
  if (!protagonist) return state;
  const next: ProtagonistArchive = {
    identity: str(protagonist.identity, 60) || state.protagonist?.identity,
    location: str(protagonist.location, 60) || state.protagonist?.location,
    goal: str(protagonist.goal, 80) || state.protagonist?.goal,
  };
  if (!next.identity && !next.location && !next.goal) return state;
  return { ...state, protagonist: next };
}

// ===== 人物关系手动编辑（N2 第 6 节） =====

function lockEdges(people: readonly Person[], names: readonly string[]): Person[] {
  return people.map((p) =>
    names.includes(p.name) ? { ...p, locked: Array.from(new Set([...(p.locked ?? []), "edges" as const])) } : p,
  );
}

/** 手动加 / 改一条人物关系：同一对（不分方向）覆盖标签，并锁住双方的 edges */
export function upsertEdge(
  state: PeopleState,
  input: { a: string; b: string; label: string; note?: string },
  turn = 0,
): PeopleState {
  const a = input.a.trim();
  const b = input.b.trim();
  const label = input.label.trim().slice(0, 30);
  if (!a || !b || a === b || !label) return state;
  const note = (input.note ?? "").trim().slice(0, 60);
  const exists = state.edges.find((e) => (e.a === a && e.b === b) || (e.a === b && e.b === a));
  const edge = exists
    ? { ...exists, label, note, turn: exists.turn || turn }
    : { a, b, label, note, turn };
  const edges = exists
    ? state.edges.map((e) => (e === exists ? edge : e))
    : [...state.edges, edge];
  return { ...state, edges, people: lockEdges(state.people, [a, b]) };
}

/** 手动删一条人物关系（两个方向都删） */
export function removeEdge(state: PeopleState, a: string, b: string): PeopleState {
  return {
    ...state,
    edges: state.edges.filter((e) => !((e.a === a && e.b === b) || (e.a === b && e.b === a))),
  };
}

/** 删人物：名字进 dropped，本卷不再自动收 */
export function dropPerson(people: readonly Person[], dropped: readonly string[], name: string): { people: Person[]; dropped: string[] } {
  const target = people.find((p) => p.name === name);
  const names = new Set([...dropped, name, ...(target?.aliases ?? [])]);
  return { people: people.filter((p) => p.name !== name), dropped: [...names].slice(0, 40) };
}

function tierIndex(tier: PersonTier): number {
  return Math.max(0, TIERS.indexOf(tier));
}

/** 把分数推到目标档位所需的最小 delta（旧 API 兼容用） */
function tierDelta(score: number, targetIndex: number): number {
  const bounds: Array<[number, number]> = [
    [0, 19],
    [20, 39],
    [40, 59],
    [60, 79],
    [80, 100],
  ];
  const [lo, hi] = bounds[targetIndex] ?? [20, 39];
  if (score >= lo && score <= hi) return 0;
  const mid = Math.round((lo + hi) / 2);
  return Math.max(-100, Math.min(100, mid - score));
}

// ===== 让步检测（N2 第 3 节） =====

/** 记一次出场姿态：只留最近 5 次 */
export function updateToward(person: Person, toward: "yield" | "hold" | "none" | undefined): Person {
  if (!toward) return person;
  const recentToward = [...(person.recentToward ?? []), toward].slice(-5);
  return { ...person, recentToward };
}

/** 最近 5 次出场里 ≥4 次 yield：记一次「顺从」候选 */
export function isCompliant(person: Person): boolean {
  const list = person.recentToward ?? [];
  return list.filter((t) => t === "yield").length >= 4;
}

/** 第一次 0.2，之后每次没中 +0.15，封顶 0.8 */
export function complianceChance(person: Person): number {
  const hits = Math.max(0, person.complianceHits ?? 0);
  return Math.min(0.8, 0.2 + 0.15 * hits);
}

export interface CompliancePick {
  people: Person[];
  /** 这一轮点的那个人的节拍卡（没有就是 undefined） */
  card?: string;
  target?: string;
}

/**
 * 挑一个人出「按自己打算行事」的节拍卡（一轮最多一个）：
 * - 只看这一轮出场的人；最近 5 次里 4 次让步才算；出中后清零并至少隔 5 轮；
 * - 暗中敌意（hidden_hostile）本来就会笑脸附和，不在此处误判；
 * - 情感题材中已到「上心 / 主动」且非高冷（hard）的角色，正常的温柔默契不再硬拉回同事冷漠感。
 */
export function pickComplianceCard(
  people: readonly Person[],
  castNames: readonly string[],
  turn: number,
  rand: () => number = secureFloat,
  opts: { castPack?: CastPackId } = {},
): CompliancePick {
  const next = people.map((p) => ({ ...p }));
  for (const name of castNames) {
    const p = next.find((x) => x.name === name);
    if (!p || !isCompliant(p)) continue;
    if (p.hostility === "hidden_hostile") continue;
    if (opts.castPack === "romance" && p.temper !== "hard" && personScore(p) >= 60) continue;
    if (p.lastComplyTurn && turn - p.lastComplyTurn < 5) continue;
    const chance = complianceChance(p);
    if (rand() <= chance) {
      p.complianceHits = 0;
      p.lastComplyTurn = turn;
      const want = p.want || "各有自己的打算";
      const card =
        opts.castPack === "romance"
          ? `这一段${p.name}保留自己的节奏与分寸（惦记着${want}），不会事事顺着主角附和。`
          : `这一段${p.name}按自己的打算行事——${want}，主角的话不一定合心意。`;
      return { people: next, card, target: p.name };
    }
    p.complianceHits = (p.complianceHits ?? 0) + 1;
  }
  return { people: next };
}

/** 这一轮关系有合格升档：不算顺从（让步记录清空、概率清零） */
export function resetCompliance(person: Person): Person {
  return { ...person, recentToward: [], complianceHits: 0 };
}

// ===== 注入：在场人物（N2 第 5 节） =====

export interface OnstageStateRow {
  name: string;
  address?: string;
  known?: string[];
  pending?: string[];
}

const WILLINGNESS_CUE: Record<PersonTier, string> = {
  回避: "当前处于回避状态，不想与主角多聊，倾向找借口脱身或冷处理",
  客套: "保持分寸与客套，不会无端贴近或轻易交底",
  接话: "愿意顺着话题交流，可正常互动、互相试探或来回拌嘴",
  上心: "明显愿意多聊与留心主角动向，但仍守自身脾气与底线",
  主动: "愿意主动找主角推进交流与私下互动，并非盲从讨好",
};

/**
 * 【在场人物】块：只写这一轮 cast 里的人（最多 5 个，优先主要角色），第三人称，写交流意愿、真实立场与处境。
 * 不给分数；称呼 / 已知 / 未决照旧带上（合并原「角色状态」锚点）。
 */
export function buildOnstageBlock(
  state: PeopleState,
  castNames: readonly string[],
  states: readonly OnstageStateRow[] = [],
  maxPeople = 5,
  voiceMode?: StoryVoiceMode | null,
  currentTurn?: number,
): string {
  const matched: Person[] = [];
  for (const raw of castNames) {
    const name = (raw ?? "").trim();
    if (!name || matched.some((p) => p.name === name)) continue;
    const person = state.people.find((p) => p.name === name || p.aliases.includes(name));
    if (!person || matched.some((p) => p.name === person.name)) continue;
    matched.push(person);
  }
  if (matched.length === 0) return "";

  const mains = matched.filter((p) => isMainPerson(p));
  const minors = matched.filter((p) => !isMainPerson(p));
  const usefulMinors =
    mains.length > 0
      ? minors.filter(
          (p) =>
            !!(
              p.identity ||
              p.want ||
              p.address ||
              p.known?.length ||
              p.pending?.length ||
              (p.hostility && p.hostility !== "none")
            ),
        )
      : minors;
  const chosen = [...mains, ...usefulMinors].slice(0, maxPeople);
  if (chosen.length === 0) return "";

  const lines = chosen.map((p) => {
    const tier = tierOf(p);
    const hostility = p.hostility ?? "none";
    const originBadge = voiceMode ? originBadgeLabel(p.origin, voiceMode) : "";
    const originRule = voiceMode ? originVoiceRule(p.origin, voiceMode) : "";
    const headerTag = originBadge ? `${originBadge}·交流意愿：${tier}` : `交流意愿：${tier}`;
    const parts: string[] = [];
    if (originRule) parts.push(`口吻：${originRule}`);
    parts.push(WILLINGNESS_CUE[tier]);
    if (p.temper === "hard" && (tier === "上心" || tier === "主动")) {
      parts.push("平日高冷，只是对主角破例多言，对外人仍冷淡、嘴上不轻易服软");
    }
    if (hostility === "hostile") {
      parts.push(
        `真实立场为敌对（不因几句好话软化）：交流意愿高时表现为愿意正面交锋、施压、套话或谈条件，意愿低时直接冷拒或暗中反制${p.want ? `，除非涉及他要的：${p.want}` : ""}`,
      );
    } else if (hostility === "hidden_hostile") {
      parts.push(
        "真实立场为暗中敌意：表面维持当前交流意愿（可笑脸附和或套话），私下对主角有算计或恶意；即使被怀疑或撞见破绽也会先圆谎、装傻、狡辩或转移焦点，不会轻易认账，何时彻底撕破脸顺其自然",
      );
    } else if (hostility === "wary") {
      parts.push("真实立场偏戒备，对主角存有防备或旧芥蒂，不轻易交底");
    }
    if (currentTurn && p.awayUntilTurn && p.awayUntilTurn >= currentTurn) {
      parts.push("此前刚因不快避开，这几轮不会主动凑上来；若在密闭空间避不开，也只是少说话、冷处理");
    } else if (currentTurn && p.returnedAtTurn && currentTurn - p.returnedAtTurn <= 2 && p.awayReason) {
      parts.push(`此前因「${p.awayReason}」避开过几轮，如今缓过劲重新照面，表面恢复正常交流，但并未失忆`);
    }
    if (p.want && hostility !== "hostile") parts.push(`想的是${p.want}`);
    if (p.redLine) parts.push(`底线是${p.redLine}`);
    if (p.refusal) parts.push(`分歧时会${p.refusal}`);
    const st = states.find((s) => s.name === p.name);
    const address = st?.address || p.address;
    const known = (st?.known?.length ? st.known : p.known) ?? [];
    const pending = (st?.pending?.length ? st.pending : p.pending) ?? [];
    if (address && address !== "你") parts.push(`称主角为「${address}」`);
    if (known.length > 0) parts.push(`已知：${known.join("；")}`);
    if (pending.length > 0) parts.push(`未决：${pending.join("；")}`);
    return `- ${p.name}（${headerTag}）：${parts.join("；")}。`;
  });

  // 在场的人之间的关系（只写两人都在场的）
  const names = new Set(chosen.map((p) => p.name));
  const edgeLines: string[] = [];
  for (const e of state.edges) {
    if (!names.has(e.a) || !names.has(e.b)) continue;
    edgeLines.push(`${e.a} 与 ${e.b}：${e.label}${e.note ? `（${e.note}）` : ""}`);
    if (edgeLines.length >= 2) break;
  }
  const rel = edgeLines.length > 0 ? `\n- ${edgeLines.join("；")}` : "";
  return `【在场人物】\n${lines.join("\n")}${rel}`;
}

// ===== 合成角色同步进人物表 =====

export interface CastSeedPerson {
  name: string;
  identity: string;
  goal: string;
  redLine: string;
  refusalStyle: string;
  slot?: string;
  temper?: Person["temper"];
  hostility?: PersonHostility;
  baseWillingness?: number;
  origin?: NpcOriginLayer;
}

function initialWillingnessForSlot(slot?: string, temper?: Person["temper"]): number {
  if (slot === "love_lead") return temper === "hard" ? 28 : 36;
  if (
    slot === "confidant" ||
    slot === "sidekick" ||
    slot === "ally" ||
    slot === "mentor" ||
    slot === "family_anchor" ||
    slot === "team_partner"
  ) {
    return temper === "hard" ? 26 : 34;
  }
  if (slot === "pressure_source" || slot === "suspect" || slot === "antagonist" || slot === "rival") {
    return 22;
  }
  return DEFAULT_WILLINGNESS;
}

/**
 * 把后台合成的角色卡同步进人物表（PeopleState）：
 * - 角色池抽出的角色统一标记为 role="main" 并保留 slot；
 * - 若开场首轮已临场出场（同名/别称命中），将其升格为 main 并补齐人设、脾气与初始意愿，不覆盖已有互动；
 * - 新人物建档为尚未出场（firstTurn=0, lastSeenTurn=0），完整保留 want/redLine/refusal/temper；
 * - 优先为前 2 名核心驱动槽位预置与套系匹配的初始议程，若无则给首位有 goal 的角色挂 1 个议程。
 */
export function seedPeopleFromCast(
  state: PeopleState,
  drafts: readonly CastSeedPerson[],
  _turn = 1,
  castPack?: CastPackId,
): PeopleState {
  const dropped = new Set((state.dropped ?? []).map((n) => n.trim()).filter(Boolean));
  const next = state.people.map((p) => ({ ...p }));
  let agendaCount = next.filter((p) => !!p.agenda).length;
  const hasCoreSlot = drafts.some((d) => isCoreAgendaSlot(d.slot));

  const inferPack = (slot?: string): CastPackId | undefined => {
    if (castPack) return castPack;
    if (slot && slot in SLOT_DEFS) return SLOT_DEFS[slot as SlotId].pack;
    return undefined;
  };

  const makeAgenda = (goal: string, slot?: string): Person["agenda"] => ({
    goal: str(goal) || "推进自己的打算",
    steps: agendaStepsForPack(inferPack(slot)),
    filled: 0,
    lastMove: "",
    lastMoveTurn: 0,
    quiet: false,
  });

  for (const draft of drafts) {
    const name = str(draft.name, 20);
    if (!name || NOT_PERSON.has(name) || dropped.has(name)) continue;
    const isCore = isCoreAgendaSlot(draft.slot);
    const wantAgenda = agendaCount < 2 && (hasCoreSlot ? isCore : !!str(draft.goal));
    const temper = draft.temper ?? "normal";
    const baseWillingness =
      typeof draft.baseWillingness === "number"
        ? Math.max(0, Math.min(100, Math.round(draft.baseWillingness)))
        : initialWillingnessForSlot(draft.slot, temper);
    const existing = findPerson(next, name);
    if (existing) {
      existing.role = "main";
      if (!existing.slot && draft.slot) existing.slot = draft.slot;
      if (existing.temper === "normal" && draft.temper) existing.temper = draft.temper;
      if (existing.mods.length === 0 && (existing.baseWillingness ?? DEFAULT_WILLINGNESS) === DEFAULT_WILLINGNESS) {
        existing.baseWillingness = baseWillingness;
      }
      if ((!existing.hostility || existing.hostility === "none") && draft.hostility && draft.hostility !== "none") {
        existing.hostility = draft.hostility;
      }
      const lockedIdentity = existing.locked?.includes("identity") ?? false;
      const cleanedDraftId = sanitizeNpcIdentity(draft.identity);
      if (!existing.identity && !lockedIdentity && cleanedDraftId) existing.identity = str(cleanedDraftId, MAX_IDENTITY);
      if (!lockedIdentity && draft.origin) existing.origin = mergeNpcOrigin(existing.origin, draft.origin);
      if (!existing.want && draft.goal) existing.want = str(draft.goal);
      if (!existing.redLine && draft.redLine) existing.redLine = str(draft.redLine);
      if (!existing.refusal && draft.refusalStyle) existing.refusal = str(draft.refusalStyle);
      if (!existing.agenda && wantAgenda && (existing.want || draft.goal)) {
        existing.agenda = makeAgenda(existing.want || draft.goal, draft.slot);
        agendaCount += 1;
      }
      continue;
    }

    const person = makePerson(name, 0, {
      identity: draft.identity,
      role: "main",
      slot: draft.slot,
      temper,
      baseWillingness,
      hostility: draft.hostility ?? "none",
    });
    if (draft.origin) person.origin = draft.origin;
    person.want = str(draft.goal);
    person.redLine = str(draft.redLine);
    person.refusal = str(draft.refusalStyle);
    if (wantAgenda && person.want) {
      person.agenda = makeAgenda(person.want, draft.slot);
      agendaCount += 1;
    }
    next.push(person);
  }

  return { ...state, people: next };
}
