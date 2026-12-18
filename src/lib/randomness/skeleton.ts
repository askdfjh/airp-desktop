// 带占位符的骨架：模板只提供"语法"，内容全部来自抽到的角色与舞台变量。
// 按配角套系（romance / life / power / thriller）分层，避免恋爱与日常套进谍战/黑帮暗线。

import { deriveRng } from "./rng.ts";
import { decayWeight, weightedSampleWithoutReplacement } from "./sampler.ts";
import { selectStageFocus, type SessionDraw, type CastMember } from "./draw.ts";
import type { CastPackId } from "./castPacks.ts";

export type SkeletonKind = "opening" | "secret" | "world" | "event";

export interface SkeletonTemplate {
  id: string;
  kind: SkeletonKind;
  text: string;
  /** 适用套系；省略表示全套系通用 */
  packs?: readonly CastPackId[];
  /** 需要机制才能成立的模板 */
  needsMechanic?: boolean;
}

export const SKELETONS: readonly SkeletonTemplate[] = [
  // ===== 机制开局（仅在抽中机制时启用，按套系分级避免恋爱/日常套进冷硬口吻） =====
  { id: "open-07", kind: "opening", packs: ["power", "thriller"], needsMechanic: true, text: "「{mechanic}」在眼下这片{stage}局势里已不是空穴来风：{mechanicEffect}而{a.slot}（{a.short}），正巧被推到了最棘手的位置上。" },
  { id: "open-r06", kind: "opening", packs: ["romance"], needsMechanic: true, text: "眼下这段相处绕不开「{mechanic}」：{mechanicEffect}而{a.slot}（{a.short}），恰好是最先因此动了心思的人。" },
  { id: "open-l06", kind: "opening", packs: ["life"], needsMechanic: true, text: "近来这桩「{mechanic}」正悄悄牵动着眼前的日常：{mechanicEffect}而{a.slot}（{a.short}），正站在最先要应对的位置上。" },

  // ===== 1. 情感关系向（romance） =====
  { id: "open-r01", kind: "opening", packs: ["romance"], text: "{a.slot}（{a.short}）正准备收起手边与{chip}有关的物件，抬头撞见你时神色顿了半拍。" },
  { id: "open-r02", kind: "opening", packs: ["romance"], text: "周围人闲聊的话题不经意绕到{chip}上。{a.slot}不动声色站到你身旁，开口却只问了句不相干的日常。" },
  { id: "open-r03", kind: "opening", packs: ["romance"], text: "你推门进来时，{a.flavor}正坐在靠窗的位置。ta看了你一眼，先把对面那把椅子往外拉开了半分。" },
  { id: "open-r04", kind: "opening", packs: ["romance"], text: "{a.slot}刚送走一位熟人，桌上还留着没动过的茶。ta抬眼看你，像是早料到你会来。" },
  { id: "open-r05", kind: "opening", packs: ["romance"], text: "几个人都在等{a.slot}表态。ta淡淡回了一句出人意料的话，视线却越过众人落在你身上。" },

  { id: "sec-r01", kind: "secret", packs: ["romance"], text: "{a.slot}与{b.slot}早年曾有一段未曾说透的旧事，如今重逢双方都默契地当成没发生过。" },
  { id: "sec-r02", kind: "secret", packs: ["romance"], text: "{b.slot}察觉到{a.slot}近来心思变了，却拿不准该不该点破，只能在一旁留心观察。" },
  { id: "sec-r03", kind: "secret", packs: ["romance"], text: "{a.slot}曾为顾全{b.slot}的体面替人解过围，可{b.slot}并不领情，反倒因此生出几分疏离。" },
  { id: "sec-r04", kind: "secret", packs: ["romance"], text: "{a.slot}与{b.slot}对同一段关系抱着不同期待，表面客气往来，私下却都在等对方先退一步。" },
  { id: "sec-r05", kind: "secret", packs: ["romance"], text: "{b.slot}无意间撞见过{a.slot}最狼狈的一次，两人都心照不宣地守着分寸，没再提起。" },
  { id: "sec-r06", kind: "secret", packs: ["romance"], text: "{a.slot}一直留着与{chip}相关的旧念想，而{b.slot}以为那件事早已翻篇。" },

  { id: "world-r01", kind: "world", packs: ["romance"], text: "眼下{currency}{anomaly}，最先受牵动的是{target.slot}——{target.short}。" },
  { id: "world-r02", kind: "world", packs: ["romance"], text: "{currency}{anomaly}。{target.slot}走到了需要表态的节点上，态度一时还藏着几分。" },
  { id: "world-r03", kind: "world", packs: ["romance"], text: "因为{currency}{anomaly}，{target.slot}原本安稳的打算被打乱，只好重新衡量眼前的关系。" },
  { id: "world-r04", kind: "world", packs: ["romance"], text: "近来关于{currency}的变数让{target.slot}暗自留了心，日常相处里多出几分小心试探。" },
  { id: "world-r05", kind: "world", packs: ["romance"], text: "{currency}{anomaly}，原本各自安好的几个人因此有了绕不开的交集，{target.slot}恰好身在其中。" },

  { id: "evt-r01", kind: "event", packs: ["romance"], text: "一场临时聚会或公事把原本刻意避开的{a.slot}与{b.slot}安排到了同一张桌上，气氛微妙地静了一瞬。" },
  { id: "evt-r02", kind: "event", packs: ["romance"], text: "{b.slot}闲聊时无意提起一件{a.slot}不愿多谈的旧事，{a.slot}面色微敛，话题一下子拐了弯。" },
  { id: "evt-r03", kind: "event", packs: ["romance"], text: "原本说好的安排临时生变，向来{a.short}的{a.slot}头一回显出几分藏不住的在意。" },
  { id: "evt-r04", kind: "event", packs: ["romance"], text: "一桩关于{chip}的小误会在熟人圈里传开了，{a.slot}没急着辩解，只先来确认你的态度。" },

  // ===== 2. 日常成长向（life） =====
  { id: "open-l01", kind: "opening", packs: ["life"], text: "{a.slot}（{a.short}）正对着与{chip}相关的单据或消息出神，看见你走近才顺手合上。" },
  { id: "open-l02", kind: "opening", packs: ["life"], text: "近来{currency}的风声紧了不少。{a.slot}在门口叫住你，递过一句不算客气却很实在的提醒。" },
  { id: "open-l03", kind: "opening", packs: ["life"], text: "你刚进屋，{a.flavor}正站在桌边收拾手头的东西。ta抬头打量你一眼，直接把正事抛了出来。" },
  { id: "open-l04", kind: "opening", packs: ["life"], text: "{a.slot}刚应付完一通棘手交涉，桌面上还摊着{chip}。ta看着你，等你先表态。" },
  { id: "open-l05", kind: "opening", packs: ["life"], text: "一屋子人都在等{a.slot}定调。ta给出一个出乎意料的安排，说完顺势把目光转向你。" },

  { id: "sec-l01", kind: "secret", packs: ["life"], text: "{a.slot}与{b.slot}早年共事时闹过一次不愉快，如今虽同处一圈，话里话外仍留着三分较劲。" },
  { id: "sec-l02", kind: "secret", packs: ["life"], text: "{b.slot}曾替{a.slot}兜过一次差错，这笔人情账一直没明算，双方心里却都记着分寸。" },
  { id: "sec-l03", kind: "secret", packs: ["life"], text: "{a.slot}私下在为另一条出路做准备，偏偏{b.slot}无意间瞥见了端倪，还没决定要不要挑明。" },
  { id: "sec-l04", kind: "secret", packs: ["life"], text: "{b.slot}手里握着{a.slot}很看重的机会或门路，却不急着松口，想先看清对方值不值得托付。" },
  { id: "sec-l05", kind: "secret", packs: ["life"], text: "{a.slot}与{b.slot}表面各忙各的，其实都在盯着同一份{chip}，只是谁也没先撕破脸。" },
  { id: "sec-l06", kind: "secret", packs: ["life"], text: "{b.slot}一直觉得{a.slot}占了自己原本的位置，平时照常客套，遇上关键考核却不肯让步。" },

  { id: "world-l01", kind: "world", packs: ["life"], text: "眼下{currency}{anomaly}，最先感到压力的是{target.slot}——{target.short}。" },
  { id: "world-l02", kind: "world", packs: ["life"], text: "{currency}{anomaly}。{target.slot}被推到了台前，周围人都在看ta怎么接招。" },
  { id: "world-l03", kind: "world", packs: ["life"], text: "因为{currency}{anomaly}，{target.slot}原本排好的计划被打乱，只能临时调整方向。" },
  { id: "world-l04", kind: "world", packs: ["life"], text: "围绕{currency}的新变动刚传开，{target.slot}已经悄悄开始重新盘算手头的人情与安排。" },
  { id: "world-l05", kind: "world", packs: ["life"], text: "{currency}{anomaly}，圈里原本相安无事的格局微微松动，{target.slot}决定先观望再落子。" },

  { id: "evt-l01", kind: "event", packs: ["life"], text: "{b.slot}临时找上门，把一桩烫手活推给{a.slot}——偏偏这件事踩在了{a.slot}最在意的原则上。" },
  { id: "evt-l02", kind: "event", packs: ["life"], text: "{b.slot}当众提起一件{a.slot}一直想淡化处理的旧失误，场面一时安静下来。" },
  { id: "evt-l03", kind: "event", packs: ["life"], text: "一桩意外打乱了{a.slot}原本的节奏，向来{a.short}的ta难得露出一丝急色。" },
  { id: "evt-l04", kind: "event", packs: ["life"], text: "原本说好归属的{chip}临时生变，{a.slot}放下手头的事，第一时间去问到底是谁改了主意。" },

  // ===== 3. 权谋超凡 & 悬疑生存向（power / thriller） =====
  { id: "open-01", kind: "opening", packs: ["power", "thriller"], text: "{a.slot}（{a.short}）正对着{chip}出神——你撞见的那一刻，ta没有抬头，只顺手把东西收了起来。" },
  { id: "open-02", kind: "opening", packs: ["power", "thriller"], text: "{currency}又紧了一轮。{a.slot}把你拦在门口，说这事跟你没关系，语气不像在商量。" },
  { id: "open-03", kind: "opening", packs: ["power", "thriller"], text: "你推门进去，{a.flavor}正站在屋子中央。第一句话不是问候，而是问你凭什么进来。" },
  { id: "open-04", kind: "opening", packs: ["power", "thriller"], text: "{a.slot}刚处理完一桩麻烦，{chip}还摆在桌上。ta看着你，等你先开口。" },
  { id: "open-05", kind: "opening", packs: ["power", "thriller"], text: "所有人都在等{a.slot}表态。ta说了一句没人料到的话，然后转头看向你。" },
  { id: "open-06", kind: "opening", packs: ["power", "thriller"], text: "{a.slot}约你在这个时辰见面。人到齐了，ta却迟迟不提{chip}，只打量着你的反应。" },

  // 权谋/超凡/悬疑向关系张力池（12 维开放张力：覆盖竞合、理念、人情、信息差、临时同盟，不再一味写死「握把柄/查旧账」）
  { id: "sec-01", kind: "secret", packs: ["power", "thriller"], text: "{a.slot}与{b.slot}同时盯上了与{chip}有关的机缘或位置，表面相安无事，实则各自都在抢先落子。" },
  { id: "sec-02", kind: "secret", packs: ["power", "thriller"], text: "{a.slot}欠{b.slot}一桩昔日照拂，这笔人情一直没明算，两边都在掂量何时该还。" },
  { id: "sec-03", kind: "secret", packs: ["power", "thriller"], text: "{a.slot}与{b.slot}大方向相近，但在手段和底线上分歧不小，遇到关键抉择很容易各走各路。" },
  { id: "sec-04", kind: "secret", packs: ["power", "thriller"], text: "{b.slot}手里握着{a.slot}眼下急需的门路或消息，却不急着松口，想先看清对方的分量。" },
  { id: "sec-05", kind: "secret", packs: ["power", "thriller"], text: "{b.slot}无意间察觉了{a.slot}一处不愿外传的隐情或软肋，暂未点破，只留作日后筹码。" },
  { id: "sec-06", kind: "secret", packs: ["power", "thriller"], text: "{a.slot}与{b.slot}因眼前局势暂时需要彼此借力，但双方都不肯把后路交给对方。" },
  { id: "sec-07", kind: "secret", packs: ["power", "thriller"], text: "{a.slot}与{b.slot}早年曾共过一段患难，如今立场各异，再碰面时既有几分旧情也多出几分戒心。" },
  { id: "sec-08", kind: "secret", packs: ["power", "thriller"], text: "{b.slot}一直觉得原本该属于自己的话语权被{a.slot}占了先，平日礼数周全，遇事却不肯退让。" },
  { id: "sec-09", kind: "secret", packs: ["power", "thriller"], text: "{a.slot}对{chip}另有长远打算，而{b.slot}正站在最容易打乱这盘棋的位置上。" },
  { id: "sec-10", kind: "secret", packs: ["power", "thriller"], text: "{b.slot}曾替{a.slot}挡过一次明面上的风波，此后两人在{chip}的归属上便多了一层说不清的牵扯。" },
  { id: "sec-11", kind: "secret", packs: ["power", "thriller"], text: "{a.slot}私下在为另一条出路做准备，{b.slot}隐约看出端倪，却还没决定是拦还是顺水推舟。" },
  { id: "sec-12", kind: "secret", packs: ["power", "thriller"], text: "{a.slot}与{b.slot}对眼下这桩变故各有判断，彼此都在等对方先亮出底牌。" },

  { id: "world-01", kind: "world", packs: ["power", "thriller"], text: "眼下{currency}{anomaly}，首当其冲的是{target.slot}——{target.short}。" },
  { id: "world-02", kind: "world", packs: ["power", "thriller"], text: "{currency}{anomaly}。{target.slot}被推到风口上，所有人都在看ta怎么接。" },
  { id: "world-03", kind: "world", packs: ["power", "thriller"], text: "因为{currency}{anomaly}，{target.slot}原本的打算落了空，只能临时改道。" },

  { id: "evt-01", kind: "event", packs: ["power", "thriller"], text: "{b.slot}突然找上门，要{a.slot}放下手里的事去应对一桩急事——那件事正好碰着{a.slot}的底线。" },
  { id: "evt-02", kind: "event", packs: ["power", "thriller"], text: "{b.slot}在众人面前随口提起一件{a.slot}不愿多谈的旧事，场面一时静了下来。" },
  { id: "evt-03", kind: "event", packs: ["power", "thriller"], text: "一场意外搅乱了{a.slot}原本的安排，向来{a.short}的ta难得露出一丝急色。" },
  { id: "evt-04", kind: "event", packs: ["power", "thriller"], text: "围绕{chip}的归属或去向突然生变，{a.slot}放下手头的事，第一时间去打听缘由。" },
  { id: "evt-05", kind: "event", packs: ["power", "thriller"], text: "原本说好的安排临时改了口风，{a.slot}察觉背后另有推手，决定先按兵不动。" },
  { id: "evt-06", kind: "event", packs: ["power", "thriller"], text: "{b.slot}捎来一句劝告，让{a.slot}别插手眼前的风波；{a.slot}听完只笑了一下，反倒动了心思。" },
];

/** 默认（高危/权谋）资源的异常状态 */
export const ANOMALIES: readonly string[] = [
  "忽然不够分了",
  "被人做局，真假一时难辨",
  "价钱与代价几天内翻了数倍",
  "被最有势力的一方强行攥住",
  "一夜之间成了烫手山芋",
  "被外来势力截走大半，本地人很难插手",
  "接连出现缺口，去向不明",
  "被押出去当了筹码",
];

export const PACK_ANOMALIES: Readonly<Record<CastPackId, readonly string[]>> = {
  romance: [
    "正被双方圈子悄悄放在天平上掂量",
    "因为一桩旧事重提而变得格外微妙",
    "正处在最容易被外人误读的节骨眼上",
    "被一场突如其来的公开场合推到了台前",
    "因为家人与旁人的介入而多出几道无形门槛",
    "正处在容易把心意摆上台面的关口",
  ],
  life: [
    "比往常紧了不少，各方都在重新算账",
    "正赶上换届或考核前的关键节点",
    "因为风向变化而让人一时拿不准轻重",
    "眼看要重新分配，圈里暗地里都在较劲",
    "被一桩意外消息打乱了原本的节奏",
    "成了眼下最绕不开的一道现实考题",
  ],
  power: ANOMALIES,
  thriller: ANOMALIES,
};

export interface RenderedSkeleton {
  id: string;
  kind: SkeletonKind;
  text: string;
  /** 用到的角色，便于后续做去重与"谁在场"判定 */
  refs: { a?: string; b?: string; target?: string };
}

function packMatches(template: SkeletonTemplate, pack: CastPackId): boolean {
  return !template.packs || template.packs.includes(pack);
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
  chip: string,
  mechanicLabel: string,
  mechanicEffect: string,
): string {
  const tokens: Record<string, string> = {
    currency: draw.stage.currency,
    stage: draw.stage.label,
    anomaly,
    chip,
    mechanic: mechanicLabel,
    mechanicEffect,
    "a.slot": roleRef(draw, members.a),
    "a.flavor": members.a.persona.flavor,
    "a.short": shortFlavor(members.a.persona.flavor),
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

export function renderSkeleton(
  draw: SessionDraw,
  kind: SkeletonKind,
  seed: string,
  skeletonCounts?: Record<string, number>,
): RenderedSkeleton {
  const rng = deriveRng(seed, `skeleton:${kind}`);
  const pool = SKELETONS.filter(
    (item) => item.kind === kind && packMatches(item, draw.castPack) && (!item.needsMechanic || draw.mechanics.length > 0),
  );
  if (pool.length === 0) throw new Error(`没有可用的 ${kind} 模板（${draw.castPack}）`);
  const template = skeletonCounts
    ? weightedSampleWithoutReplacement(rng, pool, 1, (item) => decayWeight(1, skeletonCounts[item.id] ?? 0))[0]
    : pool[rng.int(pool.length)];

  const [a, b] = pickPair(draw, rng);
  const target = draw.cast[rng.int(draw.cast.length)];
  const anomalies = PACK_ANOMALIES[draw.castPack] ?? ANOMALIES;
  const anomaly = anomalies[rng.int(anomalies.length)];
  const focusChips = selectStageFocus(draw).chips;
  const chipPool = focusChips.length > 0 ? focusChips : draw.stage.chips;
  const chip = chipPool[rng.int(chipPool.length)] ?? draw.stage.currency;
  const mechanic = draw.mechanics.length > 0 ? draw.mechanics[rng.int(draw.mechanics.length)] : undefined;

  const text = fill(template.text, draw, { a, b, target }, anomaly, chip, mechanic?.label ?? "", mechanic?.effect ?? "");
  return { id: template.id, kind, text, refs: { a: a.persona.id, b: b.persona.id, target: target.persona.id } };
}

export interface Sketch {
  opening: string;
  secret: string;
  worldState: string;
  events: string[];
  /** 命中的模板 id，用于跨局冷却记录 */
  ids: {
    opening: string;
    secret: string;
    world: string;
    events: string[];
  };
}

/** 暗线抽中概率：约 60% 提供一条关系张力参考，40% 留白让大模型按世界观自然生长人物关系 */
export const SECRET_INCLUDE_PROB = 0.6;

/** 一次抽齐开场 / 可选关系张力 / 世界状态 / 两条事件，供角色卡与提示词直接使用 */
export function renderSketch(
  draw: SessionDraw,
  seed = draw.seed,
  skeletonCounts?: Record<string, number>,
): Sketch {
  const opening = renderSkeleton(draw, "opening", seed, skeletonCounts);
  const includeSecret = deriveRng(seed, "secret:roll").next() < SECRET_INCLUDE_PROB;
  const secret = includeSecret ? renderSkeleton(draw, "secret", `${seed}:s`, skeletonCounts) : null;
  const worldState = renderSkeleton(draw, "world", `${seed}:w`, skeletonCounts);

  const rng = deriveRng(seed, "skeleton:events");
  const pool = SKELETONS.filter((item) => item.kind === "event" && packMatches(item, draw.castPack)).map((item) => item.id);
  const [first, second] = skeletonCounts
    ? weightedSampleWithoutReplacement(rng, pool, 2, (id) => decayWeight(1, skeletonCounts[id] ?? 0))
    : (() => {
        const a = pool[rng.int(pool.length)];
        const rest = pool.filter((id) => id !== a);
        return [a, rest[rng.int(rest.length)]];
      })();
  const anomalies = PACK_ANOMALIES[draw.castPack] ?? ANOMALIES;

  const focusChips = selectStageFocus(draw).chips;
  const chipPool = focusChips.length > 0 ? focusChips : draw.stage.chips;

  const renderById = (id: string) => {
    const member = draw.cast[rng.int(draw.cast.length)];
    const other = draw.cast.filter((m) => m !== member)[rng.int(draw.cast.length - 1)];
    const template = SKELETONS.find((item) => item.id === id) as SkeletonTemplate;
    const anomaly = anomalies[rng.int(anomalies.length)];
    const chip = chipPool[rng.int(chipPool.length)] ?? draw.stage.currency;
    return fill(template.text, draw, { a: member, b: other, target: member }, anomaly, chip, "", "");
  };

  return {
    opening: opening.text,
    secret: secret?.text ?? "",
    worldState: worldState.text,
    events: [renderById(first), renderById(second)],
    ids: { opening: opening.id, secret: secret?.id ?? "", world: worldState.id, events: [first, second] },
  };
}
