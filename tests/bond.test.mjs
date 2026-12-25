// 交流意愿与独立敌意记账 + 让步检测 + 【在场人物】注入的验收用例
import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizePeople, personScore, tierOf, buildOnstageBlock, complianceChance, isCompliant, pickComplianceCard, resetCompliance, updateToward } from "../src/lib/people.ts";
import {
  acceptBondProposal,
  applyBondProposals,
  decayBonds,
  parseBondProposals,
  quoteFound,
  recoverAwayPeople,
  sanitizeEventFact,
} from "../src/lib/bond.ts";
import { beginTurn } from "../src/lib/director.ts";
import { refreshCharacterStates } from "../src/lib/randomness/stateService.ts";

const TEXT =
  "沈砚舟把披风解下来递给你，说夜里风大别站在廊下。闻人鹤在旁边笑了一声，说这倒不像你。";

const person = (name, baseWillingness = 25, extra = {}) =>
  normalizePeople({
    people: [
      {
        name,
        baseWillingness,
        hostility: "none",
        role: "main",
        ...extra,
      },
    ],
  }).people[0];

const proposal = (name, change = "up", over = {}) => ({
  name,
  change,
  delta: change === "up_big" ? 14 : change === "up" ? 8 : change === "down" ? -10 : change === "down_big" ? -20 : 0,
  reason: "递披风",
  fact: "夜里在廊下递来披风",
  quote: "夜里风大别站在廊下",
  ...over,
});

test("quote 去标点后能在正文里找到才算数", () => {
  assert.equal(quoteFound("夜里风大，别站在廊下。", TEXT), true);
  assert.equal(quoteFound("他把披风递给你", TEXT), false);
  assert.equal(quoteFound("夜里风", TEXT), false, "太短的引句不算证据");
});

test("交流意愿涨跌按 temper 不对称缩放：hard 涨慢掉快，easy 涨快掉慢", () => {
  // up (+8): normal +8 / easy +10 / hard +5
  for (const [temper, expected] of [
    ["normal", 8],
    ["easy", 10],
    ["hard", 5],
  ]) {
    const p = person("沈砚舟", 30, { temper });
    const d = acceptBondProposal(p, proposal("沈砚舟", "up"), { turn: 4, recentText: TEXT, people: [p] });
    assert.equal(d.accepted, true, temper);
    assert.equal(d.delta, expected, `up ${temper}`);
  }
  // down (-10): normal -10 / easy -8 / hard -13
  for (const [temper, expected] of [
    ["normal", -10],
    ["easy", -8],
    ["hard", -13],
  ]) {
    const p = person("沈砚舟", 50, { temper });
    const d = acceptBondProposal(p, proposal("沈砚舟", "down", { reason: "敷衍冷场", quote: "这倒不像你" }), {
      turn: 4,
      recentText: TEXT,
      people: [p],
    });
    assert.equal(d.accepted, true, temper);
    assert.equal(d.delta, expected, `down ${temper}`);
  }
});

test("仅口头好话 / 恭维正向封顶 +3", () => {
  const p = person("闻人鹤", 25);
  const words = acceptBondProposal(p, proposal("闻人鹤", "up", { kind: "words" }), {
    turn: 4,
    recentText: TEXT,
    people: [p],
  });
  assert.equal(words.delta, 3);
  const praised = acceptBondProposal(p, proposal("闻人鹤", "up_big", { reason: "夸主角" }), {
    turn: 4,
    recentText: TEXT,
    people: [p],
  });
  assert.equal(praised.delta, 3);
});

test("quote 在最近正文里找不到就不收", () => {
  const p = person("沈砚舟");
  const d = acceptBondProposal(p, proposal("沈砚舟", "up", { quote: "我把整座城都送给你" }), {
    turn: 4,
    recentText: TEXT,
    people: [p],
  });
  assert.equal(d.accepted, false);
  assert.match(d.why, /找不到/);
});

test("取消 6 轮升档冷却，但同一正向理由本卷只计一次防重复刷分", () => {
  const p = person("沈砚舟", 30, { lastRiseTurn: 8 });
  const noCooldown = acceptBondProposal(p, proposal("沈砚舟", "up", { reason: "主动借伞" }), {
    turn: 10,
    recentText: TEXT,
    people: [p],
  });
  assert.equal(noCooldown.accepted, true, "不再被 6 轮冷却卡死");

  const again = acceptBondProposal(noCooldown.person, proposal("沈砚舟", "up", { reason: "主动借伞" }), {
    turn: 12,
    recentText: TEXT,
    people: [noCooldown.person],
  });
  assert.equal(again.accepted, false);
  assert.match(again.why, /已记过/);
});

test("取消名额上限与跨档门禁，交流意愿可自然跨入上心/主动", () => {
  const others = [person("甲", 85), person("乙", 85), person("丙", 85)];
  const target = person("沈砚舟", 55);
  const d = acceptBondProposal(target, proposal("沈砚舟", "up"), {
    turn: 8,
    recentText: TEXT,
    people: [...others, target],
  });
  assert.equal(d.accepted, true);
  assert.equal(personScore(d.person), 63);
  assert.equal(tierOf(d.person), "上心");
});

test("跌破 20（回避）自动挂 4 轮回避冷却，期满恢复标准客套且保留敌意与过往", () => {
  const p = person("沈砚舟", 25, { temper: "hard" });
  const dropped = acceptBondProposal(
    p,
    proposal("沈砚舟", "down", { reason: "当面冷言呛回", fact: "在走廊因方案争执不欢而散", hostility: "wary", quote: "这倒不像你" }),
    { turn: 6, recentText: TEXT, people: [p] },
  );
  assert.equal(dropped.accepted, true);
  assert.equal(personScore(dropped.person), 12);
  assert.equal(tierOf(dropped.person), "回避");
  assert.equal(dropped.enteredAvoidance, true);
  assert.equal(dropped.person.awayUntilTurn, 10);
  assert.equal(dropped.person.hostility, "wary");

  // 第 9 轮仍在冷却中
  const stillAway = recoverAwayPeople({ people: [dropped.person], edges: [], log: [] }, 9);
  assert.deepEqual(stillAway.returned, []);
  assert.equal(tierOf(stillAway.state.people[0]), "回避");

  // 第 11 轮冷却期满：恢复标准客套（28），但保留 hostility 与 events
  const recovered = recoverAwayPeople({ people: [dropped.person], edges: [], log: [] }, 11);
  assert.deepEqual(recovered.returned, ["沈砚舟"]);
  const after = recovered.state.people[0];
  assert.equal(personScore(after), 28);
  assert.equal(tierOf(after), "客套");
  assert.equal(after.hostility, "wary");
  assert.equal(after.awayUntilTurn, undefined);
  assert.equal(after.returnedAtTurn, 11);
  assert.ok(after.events.some((e) => e.fact.includes("走廊")));
});

test("独立敌意列：笑面虎支持高意愿+hidden_hostile，hostile 一坏到底且面板过滤剧透词", () => {
  const smiling = person("林师姐", 72, { hostility: "hidden_hostile" });
  assert.equal(tierOf(smiling), "上心");
  // 被揭穿后模型判定转 hostile
  const exposed = acceptBondProposal(
    smiling,
    proposal("林师姐", "same", { reason: "暗中设局被拆穿", fact: "在议事厅被当场对质旧账", hostility: "hostile", quote: "这倒不像你" }),
    { turn: 12, recentText: TEXT, people: [smiling] },
  );
  assert.equal(exposed.accepted, true);
  assert.equal(exposed.person.hostility, "hostile");
  // 一坏到底：后续就算表面客套交流意愿升高，hostility 也不会退回 none
  const later = acceptBondProposal(
    exposed.person,
    proposal("林师姐", "up", { reason: "表面约谈条件", fact: "在茶楼再次约见谈条件", hostility: "none", quote: "夜里风大别站在廊下" }),
    { turn: 15, recentText: TEXT, people: [exposed.person] },
  );
  assert.equal(later.accepted, true);
  assert.equal(later.person.hostility, "hostile", "hostile 一坏到底，不退回 none");
  assert.equal(sanitizeEventFact("暗中算计主角夺名额"), "", "剧透与评价词被过滤");
});

test("解析：支持 5 档离散 change、独立 hostility 与客观 fact，坏字段丢掉", () => {
  const raw = JSON.stringify({
    bonds: [
      { name: "沈砚舟", change: "up", hostility: "none", reason: "递披风", fact: "夜里廊下递披风", quote: "夜里风大别站在廊下" },
      { name: "路人甲", change: "up", reason: "递披风", quote: "夜里风大别站在廊下" },
      { name: "闻人鹤", change: "same", reason: "无变化", quote: "这倒不像你" },
    ],
  });
  const out = parseBondProposals(raw, ["沈砚舟", "闻人鹤"]);
  assert.equal(out.proposals.length, 1);
  assert.equal(out.proposals[0].name, "沈砚舟");
  assert.equal(out.proposals[0].change, "up");
  assert.equal(out.proposals[0].fact, "夜里廊下递披风");
  assert.equal(out.errors.length, 2);
});

test("一批提议：收下的入账并写日志，拒收的进 rejected", () => {
  const state = normalizePeople({ people: [{ name: "沈砚舟", baseWillingness: 25 }, { name: "闻人鹤", baseWillingness: 25 }] });
  const out = applyBondProposals(
    state,
    [proposal("沈砚舟", "up"), proposal("闻人鹤", "up", { quote: "编出来的一句话" })],
    { turn: 8, recentText: TEXT },
  );
  assert.equal(out.accepted.length, 1);
  assert.equal(out.rejected.length, 1);
  assert.equal(out.state.log.length, 1);
  assert.equal(out.state.rejected?.[0].name, "闻人鹤");
});

test("温和冷却：不再 20 轮清零正面积累，仅长期未见时极缓微降且不低于 40", () => {
  const active = normalizePeople({
    people: [
      {
        name: "沈砚舟",
        baseWillingness: 25,
        mods: [{ turn: 3, delta: 40, reason: "并肩处理危机", quote: "夜里风大别站在廊下" }],
        lastSeenTurn: 18,
        events: [{ turn: 3, fact: "并肩处理危机" }],
      },
    ],
  });
  const soon = decayBonds(active, 25);
  assert.equal(personScore(soon.people[0]), 65, "未超 12 轮不衰减");

  const idle = decayBonds(active, 35);
  assert.equal(personScore(idle.people[0]), 63, "久未照面仅温和微降 2 分");
  assert.equal(idle.people[0].events.length, 1, "过往客观记录不丢失");
});

test("节拍卡：有人一直顺着时，出「顺从」卡优先于「太平淡」", () => {
  const state = {
    rounds: [{ turn: 1, target: 10, actual: 10 }],
    phase: "rise",
    flatRounds: 0,
    lastCardTurns: {},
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

test("【在场人物】：只写这一段出场的人，明确交流意愿且不泄露分数/temper", () => {
  const state = normalizePeople({
    people: [
      { name: "沈砚舟", want: "保住世子位", redLine: "不杀无辜", refusal: "反问", temper: "hard", baseWillingness: 25 },
      { name: "闻人鹤", want: "查清父亲的死", temper: "easy", baseWillingness: 45 },
      { name: "阿棠", want: "出宫", temper: "normal", baseWillingness: 25 },
    ],
  });
  const block = buildOnstageBlock(state, ["沈砚舟", "闻人鹤"], []);
  assert.match(block, /沈砚舟（交流意愿：客套）/);
  assert.match(block, /闻人鹤（交流意愿：接话）/);
  assert.doesNotMatch(block, /阿棠/, "没出场的人不能写进来");
  assert.doesNotMatch(block, /hard|easy|normal/, "不写 temper");
  assert.doesNotMatch(block, /分数|score/, "不给分数");
});

// ===== 让步检测 =====

const withToward = (list, extra = {}) =>
  normalizePeople({
    people: [{ name: "沈嬷嬷", recentToward: list, want: "保住在府里的位置", baseWillingness: 25, ...extra }],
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

test("让步检测：出中后清零、至少隔 5 轮；暗中敌意与情感高意愿非高冷角色不误伤", () => {
  const p = withToward(["yield", "yield", "yield", "yield"], { complianceHits: 1 });
  const hit = pickComplianceCard([p], ["沈嬷嬷"], 10, () => 0);
  assert.equal(hit.target, "沈嬷嬷");
  assert.match(hit.card, /^这一段沈嬷嬷按自己的打算行事——/);
  assert.match(hit.card, /保住在府里的位置/);
  assert.equal(hit.people[0].complianceHits, 0);
  assert.equal(hit.people[0].lastComplyTurn, 10);

  const again = pickComplianceCard(hit.people, ["沈嬷嬷"], 12, () => 0);
  assert.equal(again.card, undefined, "5 轮内不再点同一个人");

  const hidden = withToward(["yield", "yield", "yield", "yield"], { hostility: "hidden_hostile" });
  assert.equal(pickComplianceCard([hidden], ["沈嬷嬷"], 10, () => 0).card, undefined, "暗中敌意本来就假意附和，不误伤");

  const romanceWarm = withToward(["yield", "yield", "yield", "yield"], { baseWillingness: 70, temper: "normal" });
  assert.equal(
    pickComplianceCard([romanceWarm], ["沈嬷嬷"], 10, () => 0, { castPack: "romance" }).card,
    undefined,
    "情感局已上心的非高冷角色不强行拉回冷漠同事",
  );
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

// ===== 状态请求：bonds 走 5 档离散枚举 + 客观过往落库 =====

test("状态请求：顺带收交流意愿提议，收下的落库并写客观过往、拒收的写进 rejected", async () => {
  let saved = null;
  let system = "";
  let user = "";
  const state = normalizePeople({
    people: [
      { name: "沈砚舟", baseWillingness: 25, role: "main" },
      { name: "闻人鹤", want: "查清父亲的死", baseWillingness: 25, role: "main" },
    ],
  });
  const result = await refreshCharacterStates({
    states: [],
    recentText: TEXT,
    people: state,
    bond: { castNames: ["沈砚舟", "闻人鹤"], text: TEXT, turn: 6 },
    turn: 6,
    complete: async (s, u) => {
      system = s;
      user = u;
      return JSON.stringify({
        bonds: [
          {
            name: "沈砚舟",
            change: "up",
            hostility: "none",
            reason: "递披风",
            fact: "夜里在廊下递披风挡风",
            quote: "夜里风大别站在廊下",
          },
          {
            name: "闻人鹤",
            change: "up",
            reason: "瞎编的关心",
            quote: "我把整座城送给你",
          },
        ],
      });
    },
    save: async () => {},
    savePeople: async (next) => {
      saved = next;
    },
  });
  assert.match(system, /bonds/);
  assert.match(system, /down_big\|down\|same\|up\|up_big/);
  assert.match(user, /【关系名单】/);
  assert.equal(result.bonds.accepted.length, 1);
  assert.equal(result.bonds.accepted[0].name, "沈砚舟");
  assert.equal(result.bonds.rejected[0].name, "闻人鹤");
  const shen = saved.people.find((p) => p.name === "沈砚舟");
  assert.equal(personScore(shen), 33);
  assert.equal(shen.events[0].fact, "夜里在廊下递披风挡风");
  assert.equal(saved.log.at(-1).who, "沈砚舟");
});
