// N2b 关系记账 + 让步检测 + 【在场人物】注入的验收用例（PLAN_叙事导演 第 240–322 行）
import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizePeople } from "../src/lib/people.ts";
import { personScore, tierOf } from "../src/lib/people.ts";
import {
  acceptBondProposal,
  applyBondProposals,
  decayBonds,
  parseBondProposals,
  quoteFound,
} from "../src/lib/bond.ts";
import { beginTurn } from "../src/lib/director.ts";
import { buildOnstageBlock } from "../src/lib/people.ts";
import { complianceChance, isCompliant, pickComplianceCard, resetCompliance, updateToward } from "../src/lib/people.ts";
import { refreshCharacterStates } from "../src/lib/randomness/stateService.ts";

const TEXT =
  "沈砚舟把披风解下来递给你，说夜里风大别站在廊下。闻人鹤在旁边笑了一声，说这倒不像你。";

const person = (name, score = 0, extra = {}) =>
  normalizePeople({
    people: [
      {
        name,
        ...(score ? { mods: [{ turn: 1, delta: score, reason: "初始" }] } : {}),
        ...extra,
      },
    ],
  }).people[0];

const proposal = (name, delta, over = {}) => ({
  name,
  delta,
  reason: "递披风",
  quote: "夜里风大别站在廊下",
  ...over,
});

test("quote 去标点后能在正文里找到才算数", () => {
  assert.equal(quoteFound("夜里风大，别站在廊下。", TEXT), true);
  assert.equal(quoteFound("他把披风递给你", TEXT), false);
  assert.equal(quoteFound("夜里风", TEXT), false, "太短的引句不算证据");
});

test("升幅按 temper 封顶：normal +5 / easy +8 / hard 减半取整 +2", () => {
  for (const [temper, cap] of [
    ["normal", 5],
    ["easy", 8],
    ["hard", 2],
  ]) {
    const p = person("沈砚舟", 0, { temper });
    const d = acceptBondProposal(p, proposal("沈砚舟", 20), { turn: 10, recentText: TEXT, people: [p] });
    assert.equal(d.accepted, true, temper);
    assert.equal(d.delta, cap, temper);
  }
});

test("只是说好话 / 恭维最多 +1", () => {
  const p = person("闻人鹤");
  const words = acceptBondProposal(p, proposal("闻人鹤", 5, { kind: "words" }), {
    turn: 10,
    recentText: TEXT,
    people: [p],
  });
  assert.equal(words.delta, 1);
  const praised = acceptBondProposal(p, proposal("闻人鹤", 5, { reason: "夸主角" }), {
    turn: 10,
    recentText: TEXT,
    people: [p],
  });
  assert.equal(praised.delta, 1);
});

test("quote 在最近正文里找不到就不收", () => {
  const p = person("沈砚舟");
  const d = acceptBondProposal(p, proposal("沈砚舟", 3, { quote: "我把整座城都送给你" }), {
    turn: 10,
    recentText: TEXT,
    people: [p],
  });
  assert.equal(d.accepted, false);
  assert.match(d.why, /找不到/);
});

test("升档 6 轮冷却，同一个理由本卷只记一次", () => {
  const p = person("沈砚舟", 0, { lastRiseTurn: 6 });
  const cooling = acceptBondProposal(p, proposal("沈砚舟", 3), { turn: 10, recentText: TEXT, people: [p] });
  assert.equal(cooling.accepted, false);
  assert.match(cooling.why, /冷却/);

  const again = person("沈砚舟", 10, { lastRiseTurn: 1, mods: [{ turn: 1, delta: 10, reason: "递披风" }] });
  const dup = acceptBondProposal(again, proposal("沈砚舟", 3), { turn: 10, recentText: TEXT, people: [again] });
  assert.equal(dup.accepted, false);
  assert.match(dup.why, /已记过/);
});

test("降关系不受升档冷却限制", () => {
  const p = person("沈砚舟", 20, { lastRiseTurn: 9 });
  const d = acceptBondProposal(p, proposal("沈砚舟", -6, { reason: "当众羞辱", quote: "这倒不像你" }), {
    turn: 10,
    recentText: TEXT,
    people: [p],
  });
  assert.equal(d.accepted, true);
  assert.equal(d.delta, -6);
});

test("跨档（松动→信任）要有新的关键事，否则截在原档上限 −1", () => {
  const p = person("沈砚舟", 27);
  const blocked = acceptBondProposal(p, proposal("沈砚舟", 5), { turn: 12, recentText: TEXT, people: [p] });
  assert.equal(blocked.accepted, true);
  assert.equal(tierOf(blocked.person), "松动");
  assert.equal(personScore(blocked.person), 28);

  const keyed = person("沈砚舟", 27, { keyMoments: ["第 3 轮：替他挡了一刀"] });
  const crossed = acceptBondProposal(keyed, proposal("沈砚舟", 5), { turn: 12, recentText: TEXT, people: [keyed] });
  assert.equal(tierOf(crossed.person), "信任");
  assert.equal(crossed.person.crossings, 1);
});

test("信任以上最多 3 人，第四个只能到松动上限", () => {
  const others = [person("甲", 40), person("乙", 40), person("丙", 40)];
  // 有关键事在手，跨档判定先放行，才能单独看名额截断
  const target = person("沈砚舟", 27, { keyMoments: ["第 3 轮：替他挡了一刀"] });
  const d = acceptBondProposal(target, proposal("沈砚舟", 5), {
    turn: 12,
    recentText: TEXT,
    people: [...others, target],
  });
  assert.equal(d.accepted, true);
  assert.equal(tierOf(d.person), "松动");
  assert.equal(personScore(d.person), 29);
});

test("玩家锁在档位上时，模型提议一律不生效", () => {
  const p = person("沈砚舟", 0, { locked: ["tier"] });
  const d = acceptBondProposal(p, proposal("沈砚舟", 3), { turn: 10, recentText: TEXT, people: [p] });
  assert.equal(d.accepted, false);
  assert.match(d.why, /锁定/);
});

test("解析：只认人物表里的名字，坏字段丢掉", () => {
  const raw = JSON.stringify({
    bonds: [
      { name: "沈砚舟", delta: 3, reason: "递披风", quote: "夜里风大别站在廊下" },
      { name: "路人甲", delta: 3, reason: "递披风", quote: "夜里风大别站在廊下" },
      { name: "闻人鹤", delta: "abc", reason: "笑", quote: "这倒不像你" },
    ],
  });
  const out = parseBondProposals(raw, ["沈砚舟", "闻人鹤"]);
  assert.equal(out.proposals.length, 1);
  assert.equal(out.proposals[0].name, "沈砚舟");
  assert.equal(out.errors.length, 2);
});

test("一批提议：收下的入账并写日志，拒收的进 rejected", () => {
  const state = normalizePeople({ people: [{ name: "沈砚舟" }, { name: "闻人鹤" }] });
  const out = applyBondProposals(
    state,
    [proposal("沈砚舟", 3), proposal("闻人鹤", 3, { quote: "编出来的一句话" })],
    { turn: 8, recentText: TEXT },
  );
  assert.equal(out.accepted.length, 1);
  assert.equal(out.rejected.length, 1);
  assert.equal(out.state.log.length, 1);
  assert.equal(out.state.rejected?.[0].name, "闻人鹤");
});

test("衰减：正面 20 轮过期，已在信任以上不落回松动以下", () => {
  const fresh = normalizePeople({
    people: [{ name: "沈砚舟", mods: [{ turn: 1, delta: 4, reason: "递披风", expireTurn: 21 }] }],
  });
  const old = decayBonds(fresh, 22);
  assert.equal(personScore(old.people[0]), 0);
  assert.equal(tierOf(old.people[0]), "中立");

  const trusted = normalizePeople({
    people: [{ name: "沈砚舟", mods: [{ turn: 1, delta: 40, reason: "救命之恩" }] }],
  });
  assert.equal(tierOf(trusted.people[0]), "信任");
  const faded = decayBonds(trusted, 42);
  assert.equal(tierOf(faded.people[0]), "松动");
  assert.equal(personScore(faded.people[0]), 10, "分数要和 mods 对得上");
});

test("节拍卡：有人一直顺着时，出「顺从」卡优先于「太平淡」", () => {
  const state = {
    rounds: [{ turn: 1, target: 10, actual: 10 }],
    phase: "normal",
    flatRounds: 0,
    cards: {},
    worldCursor: 0,
  };
  const result = beginTurn(state, {
    p: 0.5,
    turn: 2,
    budget: 100,
    lastCastCount: 1,
    compliance: { name: "沈砚舟", card: "这一段沈砚舟按自己的打算行事——他要保住位置，主角的话不一定合他的意。" },
  });
  assert.equal(result.reason, "顺从");
  assert.equal(result.card, "这一段沈砚舟按自己的打算行事——他要保住位置，主角的话不一定合他的意。");
  assert.equal(result.state.flatRounds, 0);
});

test("【在场人物】：只写这一段出场的人，第三人称，只给档位", () => {
  const state = normalizePeople({
    people: [
      { name: "沈砚舟", want: "保住世子位", redLine: "不杀无辜", refusal: "反问", temper: "hard" },
      { name: "闻人鹤", want: "查清父亲的死", temper: "easy" },
      { name: "阿棠", want: "出宫", temper: "normal" },
    ],
  });
  const block = buildOnstageBlock(state, ["沈砚舟", "闻人鹤"], []);
  assert.match(block, /沈砚舟（中立）/);
  assert.match(block, /闻人鹤（中立）/);
  assert.doesNotMatch(block, /阿棠/, "没出场的人不能写进来");
  assert.doesNotMatch(block, /hard|easy|normal/, "不写 temper");
  assert.doesNotMatch(block, /分数|score/, "不给分数");
  assert.doesNotMatch(block, /我|你/, "第三人称，不写主角视角");
});

// ===== N2 第 3 节：让步检测 =====

const withToward = (list, extra = {}) =>
  normalizePeople({
    people: [{ name: "沈嬷嬷", recentToward: list, want: "保住在府里的位置", ...extra }],
  }).people[0];

test("让步检测：最近 5 次里 4 次 yield 才算", () => {
  assert.equal(isCompliant(withToward(["yield", "yield", "yield", "hold", "none"])), false);
  assert.equal(isCompliant(withToward(["yield", "yield", "yield", "yield", "hold"])), true);
  const appended = updateToward(withToward(["hold"]), "yield");
  assert.deepEqual(appended.recentToward, ["hold", "yield"]);
  assert.equal(updateToward(withToward(["hold"]), "none").recentToward.length, 2, "none 也算一次出场");
});

test("让步检测：概率从 0.2 起每轮没中 +0.15，封顶 0.8", () => {
  assert.equal(complianceChance(withToward([], { complianceHits: 0 })), 0.2);
  assert.equal(complianceChance(withToward([], { complianceHits: 2 })), 0.5);
  assert.equal(complianceChance(withToward([], { complianceHits: 99 })), 0.8);
});

test("让步检测：出中后清零、至少隔 5 轮，卡是第三人称写他的利益", () => {
  const p = withToward(["yield", "yield", "yield", "yield"], { complianceHits: 1 });
  const hit = pickComplianceCard([p], ["沈嬷嬷"], 10, () => 0);
  assert.equal(hit.target, "沈嬷嬷");
  assert.match(hit.card, /^这一段沈嬷嬷按自己的打算行事——/);
  assert.match(hit.card, /保住在府里的位置/);
  assert.equal(hit.people[0].complianceHits, 0);
  assert.equal(hit.people[0].lastComplyTurn, 10);

  const again = pickComplianceCard(hit.people, ["沈嬷嬷"], 12, () => 0);
  assert.equal(again.card, undefined, "5 轮内不再点同一个人");
});

test("让步检测：没出中时概率累加；关系有升档时清零不算顺从", () => {
  const p = withToward(["yield", "yield", "yield", "yield"], { complianceHits: 0 });
  const miss = pickComplianceCard([p], ["沈嬷嬷"], 10, () => 0.99);
  assert.equal(miss.card, undefined);
  assert.equal(miss.people[0].complianceHits, 1);

  const reset = resetCompliance(p);
  assert.equal(isCompliant(reset), false);
  assert.equal(reset.complianceHits, 0);
  assert.equal(pickComplianceCard([reset], ["沈嬷嬷"], 10, () => 0).card, undefined);
});

// ===== R14：关键事门槛 =====

const LONG_QUOTE = "沈砚舟把披风解下来递给你";

test("关键事：普通帮忙（帮他提水）即使标了 key 也不算", () => {
  const p = person("沈砚舟", 10);
  const d = acceptBondProposal(
    p,
    proposal("沈砚舟", 4, { key: true, reason: "帮他提了桶水", quote: LONG_QUOTE }),
    { turn: 10, recentText: TEXT, people: [p] },
  );
  assert.equal(d.accepted, true, "幅度照收");
  assert.equal(d.person.keyMoments.length, 0, "但不能记成关键事");
});

test("关键事：标了 key 但引句不到 10 字不算", () => {
  const p = person("沈砚舟", 10);
  const d = acceptBondProposal(
    p,
    proposal("沈砚舟", 4, { key: true, reason: "替他扛下罪名", quote: "夜里风大别站" }),
    { turn: 10, recentText: TEXT, people: [p] },
  );
  assert.equal(d.accepted, true);
  assert.equal(d.person.keyMoments.length, 0);
});

test("关键事：替她扛下罪名 + key + 长引句才记", () => {
  const p = person("沈砚舟", 10);
  const d = acceptBondProposal(
    p,
    proposal("沈砚舟", 4, { key: true, reason: "替她扛下罪名", quote: LONG_QUOTE }),
    { turn: 10, recentText: TEXT, people: [p] },
  );
  assert.equal(d.accepted, true);
  assert.equal(d.person.keyMoments.length, 1);
  assert.match(d.person.keyMoments[0], /第 10 轮：替她扛下罪名/);
});

test("关键事只能给下一次升档用：记下当次跨不了档", () => {
  const p = person("沈砚舟", 27);
  const first = acceptBondProposal(
    p,
    proposal("沈砚舟", 5, { key: true, reason: "替他扛下罪名", quote: LONG_QUOTE }),
    { turn: 12, recentText: TEXT, people: [p] },
  );
  assert.equal(first.accepted, true);
  assert.equal(tierOf(first.person), "松动", "当次只能截在松动上限 −1");
  assert.equal(personScore(first.person), 28);
  assert.equal(first.person.keyMoments.length, 1, "关键事已经记下");
  assert.equal(first.person.crossings, 0);

  // 6 轮后换一个理由再升，这次才能用记下的关键事跨进信任
  const next = acceptBondProposal(
    first.person,
    proposal("沈砚舟", 5, { reason: "替他担下罪责", quote: LONG_QUOTE }),
    { turn: 18, recentText: TEXT, people: [first.person] },
  );
  assert.equal(tierOf(next.person), "信任");
  assert.equal(next.person.crossings, 1);
});

// ===== 每 3 轮请求：bonds 和 states / people 同一份 JSON =====

test("状态请求：顺带收关系提议，收下的落库、拒收的写进 rejected", async () => {
  let saved = null;
  let system = "";
  let user = "";
  const state = normalizePeople({ people: [{ name: "沈砚舟" }, { name: "闻人鹤", want: "查清父亲的死" }] });
  const result = await refreshCharacterStates({
    states: [],
    recentText: TEXT,
    people: state,
    bond: { castNames: ["沈砚舟", "闻人鹤"], text: TEXT, turn: 9 },
    turn: 9,
    complete: async (s, u) => {
      system = s;
      user = u;
      return JSON.stringify({
        bonds: [
          { name: "沈砚舟", delta: 4, reason: "递披风", quote: "夜里风大别站在廊下" },
          { name: "闻人鹤", delta: 3, reason: "瞎编的关心", quote: "我把整座城送给你" },
        ],
      });
    },
    save: async () => {},
    savePeople: async (next) => {
      saved = next;
    },
  });
  assert.match(system, /bonds/);
  assert.match(user, /【关系名单】/);
  assert.equal(result.bonds.accepted.length, 1);
  assert.equal(result.bonds.accepted[0].name, "沈砚舟");
  assert.equal(result.bonds.rejected[0].name, "闻人鹤");
  assert.equal(personScore(saved.people.find((p) => p.name === "沈砚舟")), 4);
  assert.equal(saved.log.at(-1).who, "沈砚舟");
});
