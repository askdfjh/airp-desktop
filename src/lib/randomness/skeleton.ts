// 带占位符的骨架：模板只提供"语法"，内容全部来自抽到的角色变量。
// 同一条模板 + 不同基因，产出必须不同——这是防"脑补成同一套路"的关键。

import { deriveRng } from "./rng.ts";
import type { SessionDraw, CastMember } from "./draw.ts";

export type SkeletonKind = "opening" | "secret" | "world" | "event";

export interface SkeletonTemplate {
  id: string;
  kind: SkeletonKind;
  text: string;
  /** 需要机制才能成立的模板 */
  needsMechanic?: boolean;
}

export const SKELETONS: readonly SkeletonTemplate[] = [
  // 开局：必须是"当下这一瞬间"，不做前情提要
  { id: "open-01", kind: "opening", text: "{a.slot}正在低头摆弄{a.item}——你撞见的那一刻，ta没有抬头，只把手里的东西往身后收了收。" },
  { id: "open-02", kind: "opening", text: "{currency}又涨了一轮。{a.slot}把你拦在门口，说这事跟你没关系，语气不像在商量。" },
  { id: "open-03", kind: "opening", text: "你推门进去，{a.flavor}正站在屋子中央。第一句话不是问候，而是问你凭什么进来。" },
  { id: "open-04", kind: "opening", text: "{a.slot}刚处理完一桩麻烦，{a.item}还摆在桌上。ta看着你，等你先开口。" },
  { id: "open-05", kind: "opening", text: "所有人都在等{a.slot}表态。ta说了一句没人料到的话，然后转头看向你。" },
  { id: "open-06", kind: "opening", text: "{a.slot}约你在这个时辰见面。人到齐了，ta却迟迟不说正事，只在手里反复摩挲{a.item}。" },
  { id: "open-07", kind: "opening", needsMechanic: true, text: "「{mechanic}」在这座{stage}里已不是传闻：{mechanicEffect}而{a.slot}，正站在最难受的位置上。" },

  // 暗线：绑定两个角色的功能位与软肋，而不是写死"谁是债主"
  { id: "sec-01", kind: "secret", text: "{b.slot}手里握着足以让{a.slot}翻不了身的东西，而{a.slot}至今以为只有自己知道。" },
  { id: "sec-02", kind: "secret", text: "{a.slot}欠{b.slot}一条命，这笔账从没被提起，但两边都在等对方先开口。" },
  { id: "sec-03", kind: "secret", text: "{b.slot}曾替{a.slot}顶下一桩事，代价是{a.item}落进了{b.slot}手里。" },
  { id: "sec-04", kind: "secret", text: "{a.slot}与{b.slot}明面上各走各路，实际共用同一条消息渠道，谁先暴露谁先出局。" },
  { id: "sec-05", kind: "secret", text: "{b.slot}一直在查{a.slot}的底，查到的最后一条线索，是{a.item}。" },
  { id: "sec-06", kind: "secret", text: "{b.slot}要的是{a.slot}永远别开口；而{a.slot}留着{a.item}，本来就是为了有一天能开口。" },

  // 世界状态：核心资源 × 异常 × 被波及的人
  { id: "world-01", kind: "world", text: "眼下{currency}{anomaly}，首当其冲的是{target.slot}——{target.short}。" },
  { id: "world-02", kind: "world", text: "{currency}{anomaly}。{target.slot}被推到风口上，所有人都在看ta怎么接。" },
  { id: "world-03", kind: "world", text: "因为{currency}{anomaly}，{target.slot}原本的打算彻底作废，只能临时改道。" },

  // 事件：必须破坏"当前角色的目标"，而不是与角色无关的"突然停电"
  { id: "evt-01", kind: "event", text: "{b.slot}突然找上门，要{a.slot}立刻放下手里的事去处理一桩急事——那件事正好踩着{a.slot}的底线。" },
  { id: "evt-02", kind: "event", text: "{b.slot}当众提起一件{a.slot}极力想压下去的旧事，场面一下子僵住。" },
  { id: "evt-03", kind: "event", text: "一场意外砸坏了{a.item}。{a.slot}第一次在人前失态。" },
  { id: "evt-04", kind: "event", text: "{a.item}不见了。{a.slot}停下所有事，只问了一句：最后一个碰过它的人是谁。" },
  { id: "evt-05", kind: "event", text: "有人把{a.item}放在了不该出现的地方。{a.slot}一眼认出那不是自己放的。" },
  { id: "evt-06", kind: "event", text: "{b.slot}送来一句话：让你别管。{a.slot}听完只笑了一下，反而决定要管。" },
];

/** 世界资源的异常状态：都写成可接在抽象资源后的谓语，避免只有"灵石"念得通 */
export const ANOMALIES: readonly string[] = [
  "忽然不够分了",
  "被人做局，真假一时难辨",
  "价钱三天翻了十倍",
  "被最有势力的一方强行攥住",
  "一夜之间被划成违禁",
  "被外来势力包圆，本地人再也碰不到",
  "开始不翼而飞，去向不明",
  "被押出去当了抵押",
];

export interface RenderedSkeleton {
  id: string;
  kind: SkeletonKind;
  text: string;
  /** 用到的角色，便于后续做去重与"谁在场"判定 */
  refs: { a?: string; b?: string; target?: string };
}

function pickPair(draw: SessionDraw, rng: ReturnType<typeof deriveRng>): [CastMember, CastMember] {
  const first = rng.int(draw.cast.length);
  let second = rng.int(draw.cast.length - 1);
  if (second >= first) second++;
  return [draw.cast[first], draw.cast[second]];
}

/** 长描述嵌进句子会读不断，取前两段做短版 */
function shortFlavor(flavor: string): string {
  return flavor.split("、").slice(0, 2).join("、");
}

function roleRef(draw: SessionDraw, member: CastMember): string {
  const idx = draw.cast.indexOf(member);
  return idx >= 0 ? `角色${idx + 1}` : "某人";
}

function fill(
  template: string,
  draw: SessionDraw,
  members: { a: CastMember; b: CastMember; target: CastMember },
  anomaly: string,
  mechanicLabel: string,
  mechanicEffect: string,
): string {
  const tokens: Record<string, string> = {
    currency: draw.stage.currency,
    stage: draw.stage.label,
    anomaly,
    mechanic: mechanicLabel,
    mechanicEffect,
    "a.slot": roleRef(draw, members.a),
    "a.flavor": members.a.persona.flavor,
    "a.short": shortFlavor(members.a.persona.flavor),
    "a.item": members.a.quirk.item,
    "a.action": members.a.quirk.action,
    "b.slot": roleRef(draw, members.b),
    "b.flavor": members.b.persona.flavor,
    "b.short": shortFlavor(members.b.persona.flavor),
    "target.slot": roleRef(draw, members.target),
    "target.flavor": members.target.persona.flavor,
    "target.short": shortFlavor(members.target.persona.flavor),
  };
  const text = template.replace(/\{([a-zA-Z.]+)\}/g, (_, key: string) => {
    if (!(key in tokens)) throw new Error(`骨架里有未知占位符：{${key}}`);
    return tokens[key];
  });
  if (/[{}]/.test(text)) throw new Error(`骨架渲染后仍有残留占位符：${text}`);
  return text;
}

export function renderSkeleton(draw: SessionDraw, kind: SkeletonKind, seed: string): RenderedSkeleton {
  const rng = deriveRng(seed, `skeleton:${kind}`);
  const pool = SKELETONS.filter((item) => item.kind === kind && (!item.needsMechanic || draw.mechanics.length > 0));
  if (pool.length === 0) throw new Error(`没有可用的 ${kind} 模板`);
  const template = pool[rng.int(pool.length)];

  const [a, b] = pickPair(draw, rng);
  const target = draw.cast[rng.int(draw.cast.length)];
  const anomaly = ANOMALIES[rng.int(ANOMALIES.length)];
  const mechanic = draw.mechanics.length > 0 ? draw.mechanics[rng.int(draw.mechanics.length)] : undefined;

  const text = fill(template.text, draw, { a, b, target }, anomaly, mechanic?.label ?? "", mechanic?.effect ?? "");
  return { id: template.id, kind, text, refs: { a: a.persona.id, b: b.persona.id, target: target.persona.id } };
}

export interface Sketch {
  opening: string;
  secret: string;
  worldState: string;
  events: string[];
}

/** 一次抽齐开场 / 暗线 / 世界状态 / 两条事件，供角色卡与提示词直接使用 */
export function renderSketch(draw: SessionDraw, seed = draw.seed): Sketch {
  const opening = renderSkeleton(draw, "opening", seed);
  const secret = renderSkeleton(draw, "secret", `${seed}:s`);
  const worldState = renderSkeleton(draw, "world", `${seed}:w`);

  const rng = deriveRng(seed, "skeleton:events");
  const pool = SKELETONS.filter((item) => item.kind === "event").map((item) => item.id);
  const first = pool[rng.int(pool.length)];
  const remaining = pool.filter((id) => id !== first);
  const second = remaining[rng.int(remaining.length)];

  const renderById = (id: string) => {
    const member = draw.cast[rng.int(draw.cast.length)];
    const other = draw.cast.filter((m) => m !== member)[rng.int(draw.cast.length - 1)];
    const template = SKELETONS.find((item) => item.id === id) as SkeletonTemplate;
    const anomaly = ANOMALIES[rng.int(ANOMALIES.length)];
    return fill(template.text, draw, { a: member, b: other, target: member }, anomaly, "", "");
  };

  return {
    opening: opening.text,
    secret: secret.text,
    worldState: worldState.text,
    events: [renderById(first), renderById(second)],
  };
}
