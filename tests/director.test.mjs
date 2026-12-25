import { test } from "node:test";
import assert from "node:assert/strict";
import { defaultPacing } from "../src/lib/pacing.ts";
import { beginTurn, finishTurn } from "../src/lib/director.ts";

const noRng = () => 0.5;

test("太激烈：实际 ≥ 目标+2 时收尾，且优先于其他节拍卡", () => {
  const s = { ...defaultPacing(1), phase: "rise", phaseStartTurn: 1, tensions: [9, 9], recentNewCast: [3, 3] };
  const r = beginTurn(s, { p: 0.3, turn: 10, budget: 24_000 });
  assert.equal(r.reason, "太激烈");
  assert.match(r.card, /收个尾/);
});

test("熟悉阶段的太激烈只在明确冲突（实际 ≥5）时出，4 分不压", () => {
  const four = { ...defaultPacing(1), tensions: [4] };
  const r4 = beginTurn(four, { p: 0.02, turn: 5, budget: 300_000 });
  assert.doesNotMatch(r4.card ?? "", /收个尾/);
  const five = { ...defaultPacing(1), tensions: [5] };
  const r5 = beginTurn(five, { p: 0.02, turn: 5, budget: 300_000 });
  assert.equal(r5.reason, "太激烈");
  assert.match(r5.card, /收个尾/);
});

test("上行：5 分的冲突是正常的，6 分才判太激烈（R9）", () => {
  // 目标 3 附近、实际 5 → 不出收尾卡
  const five = { ...defaultPacing(1), phase: "rise", phaseStartTurn: 1, tensions: [5, 5] };
  const r5 = beginTurn(five, { p: 0.3, turn: 10, budget: 300_000 });
  assert.notEqual(r5.reason, "太激烈");
  // 目标 3、实际 6 → 出
  const six = { ...defaultPacing(1), phase: "rise", phaseStartTurn: 1, tensions: [6, 6] };
  const r6 = beginTurn(six, { p: 0.3, turn: 10, budget: 300_000 });
  assert.equal(r6.reason, "太激烈");
  assert.match(r6.card, /收个尾/);
});

test("节拍卡冷却：同一种卡 3 轮内不重复出（R9）", () => {
  const base = { ...defaultPacing(1), phase: "rise", phaseStartTurn: 1, tensions: [9, 9] };
  const r1 = beginTurn(base, { p: 0.3, turn: 10, budget: 24_000 });
  assert.equal(r1.reason, "太激烈");
  const r2 = beginTurn(r1.state, { p: 0.3, turn: 11, budget: 24_000 });
  assert.notEqual(r2.reason, "太激烈");
  assert.equal(r2.card, undefined);
  const r3 = beginTurn(r2.state, { p: 0.3, turn: 12, budget: 24_000 });
  assert.notEqual(r3.reason, "太激烈");
  const r4 = beginTurn(r3.state, { p: 0.3, turn: 14, budget: 24_000 });
  assert.equal(r4.reason, "太激烈");
});

test("人物过多：连续两轮各新增 >1 人时先不加人", () => {
  const s = { ...defaultPacing(1), phase: "rise", phaseStartTurn: 1, tensions: [4, 4], recentNewCast: [2, 3] };
  const r = beginTurn(s, { p: 0.3, turn: 10, budget: 24_000 });
  assert.equal(r.reason, "人物过多");
  assert.match(r.card, /不要再引入新人物/);
  // 同屏超过 4 人也算
  const s2 = { ...defaultPacing(1), phase: "rise", phaseStartTurn: 1, tensions: [4, 4], recentNewCast: [0, 1] };
  const r2 = beginTurn(s2, { p: 0.3, turn: 10, budget: 24_000, lastCastCount: 5 });
  assert.equal(r2.reason, "人物过多");
});

test("原地打转：常规题材连续 3 轮同场景即可推进，2 轮+复读或情感题材 2 轮即可破局", () => {
  const s2 = {
    ...defaultPacing(1),
    phase: "rise",
    phaseStartTurn: 1,
    tensions: [4, 4],
    stuckRounds: 2,
    recentLocations: ["坊市", "坊市", "坊市"],
  };
  assert.equal(beginTurn(s2, { p: 0.3, turn: 10, budget: 24_000 }).reason, "合适");
  const hitRepeat = beginTurn(s2, { p: 0.3, turn: 10, budget: 24_000, antiRepeat: true });
  assert.equal(hitRepeat.reason, "原地打转");
  assert.match(hitRepeat.card, /时间往后跳/);

  const hitRomance = beginTurn(s2, { p: 0.3, turn: 10, budget: 24_000, castPack: "romance", castNames: ["沈砚"] });
  assert.equal(hitRomance.reason, "原地打转");
  assert.match(hitRomance.card, /收个尾/);

  const s3 = { ...s2, stuckRounds: 3 };
  const hit3 = beginTurn(s3, { p: 0.3, turn: 10, budget: 24_000 });
  assert.equal(hit3.reason, "原地打转");
  assert.match(hit3.card, /时间往后跳/);
});

test("太平淡：实际 ≤ 目标−2 时平淡计数 +1，N1 不出事件也不给卡", () => {
  const s = { ...defaultPacing(1), phase: "rise", phaseStartTurn: 1, tensions: [0, 1] };
  const r = beginTurn(s, { p: 0.3, turn: 10, budget: 24_000 });
  assert.equal(r.reason, "太平淡");
  assert.equal(r.card, undefined);
  assert.equal(r.state.flatRounds, 1);
  const again = beginTurn(r.state, { p: 0.32, turn: 11, budget: 24_000, antiRepeat: false });
  assert.equal(again.state.flatRounds, 2);
  // 合适时清零
  const ok = beginTurn({ ...again.state, tensions: [5, 5] }, { p: 0.34, turn: 12, budget: 24_000 });
  assert.equal(ok.state.flatRounds, 0);
});

test("熟悉阶段：前 3 轮说「按初次见面写」，每 2 轮铺一条没用过的规则书条目", () => {
  const entries = [{ id: "e1", title: "青云山" }, { id: "e2", title: "坊市" }];
  const s = defaultPacing(1);
  const r1 = beginTurn(s, { p: 0, turn: 1, budget: 24_000, worldEntries: entries });
  assert.equal(r1.reason, "熟悉阶段");
  assert.match(r1.card, /初次见面/);
  assert.doesNotMatch(r1.card, /青云山/);
  const r2 = beginTurn(r1.state, { p: 0.01, turn: 2, budget: 24_000, worldEntries: entries });
  assert.match(r2.card, /青云山/);
  const r3 = beginTurn(r2.state, { p: 0.02, turn: 3, budget: 24_000, worldEntries: entries });
  assert.doesNotMatch(r3.card, /青云山/);
  // 第 4 轮：不在前 3 轮、也没有新人，只剩铺条目那半句
  const r4 = beginTurn(r3.state, { p: 0.03, turn: 4, budget: 24_000, worldEntries: entries });
  assert.match(r4.card, /坊市/);
  assert.doesNotMatch(r4.card, /初次见面/);
  assert.deepEqual(r4.state.usedWorldEntryIds, ["e1", "e2"]);
});

test("熟悉阶段：第 4 轮起没有新人、也不是铺条目的轮 → 不出卡（R10）", () => {
  const s = { ...defaultPacing(1), recentNewCast: [0] };
  const r = beginTurn(s, { p: 0.02, turn: 5, budget: 24_000, worldEntries: [{ id: "e1", title: "青云山" }] });
  assert.equal(r.card, undefined);
  assert.equal(r.reason, "合适");
});

test("熟悉阶段：上一轮真出现了新人，就再说一次「按初次见面写」（R10）", () => {
  const s = { ...defaultPacing(1), recentNewCast: [0, 2] };
  const r = beginTurn(s, { p: 0.02, turn: 6, budget: 24_000 });
  assert.equal(r.reason, "熟悉阶段");
  assert.match(r.card, /初次见面/);
});

test("重生：露头那句换成「主角认得的人，对方未必认得主角」", () => {
  const s = { ...defaultPacing(1, ["rebirth"]) };
  const r = beginTurn(s, { p: 0, turn: 1, budget: 24_000 });
  assert.match(r.card, /主角认得的人/);
  assert.doesNotMatch(r.card, /按初次见面写/);
});

test("一轮最多一张卡，并写进 rounds（目标 / 实际 / 节拍卡）", () => {
  const s = { ...defaultPacing(1), phase: "rise", phaseStartTurn: 1, tensions: [9] };
  const r = beginTurn(s, { p: 0.3, turn: 7, budget: 24_000 });
  assert.equal(r.state.rounds.length, 1);
  const rec = r.state.rounds[0];
  assert.equal(rec.turn, 7);
  assert.equal(rec.phase, "rise");
  assert.equal(rec.target, r.target);
  assert.equal(rec.actual, 9);
  assert.equal(rec.card, r.card);
});

test("收一轮：紧张度进 tensions、地点不变累计 stuck、新增人物计数", () => {
  let s = defaultPacing(1);
  s = beginTurn(s, { p: 0.02, turn: 2, budget: 24_000 }).state;
  s = finishTurn(s, { tension: 3, location: "坊市", castNames: ["柳三", "沈嬷嬷"] });
  assert.deepEqual(s.tensions, [3]);
  assert.deepEqual(s.seenNames, ["柳三", "沈嬷嬷"]);
  assert.deepEqual(s.recentNewCast, [2]);
  assert.equal(s.rounds[0].tension, 3);
  s = finishTurn(s, { tension: 4, location: "坊市", castNames: ["柳三"] });
  assert.equal(s.stuckRounds, 1);
  assert.deepEqual(s.recentNewCast, [2, 0]);
  s = finishTurn(s, { location: "城门", castNames: ["周掌柜"] });
  assert.equal(s.stuckRounds, 0);
  assert.deepEqual(s.recentNewCast, [2, 0, 1]);
});

test("高潮阶段报告 arcResolved 就进收束", () => {
  const s = { ...defaultPacing(1), phase: "climax", phaseStartTurn: 30, rounds: [{ turn: 40, phase: "climax", target: 9, actual: 8, reason: "合适" }] };
  const next = finishTurn(s, { tension: 9, arcResolved: true });
  assert.equal(next.phase, "resolve");
  assert.equal(next.phaseStartTurn, 40);
});

test("没有报告时不乱改状态（分析失败也能继续写）", () => {
  const s = { ...defaultPacing(1), tensions: [5] };
  const next = finishTurn(s, {});
  assert.deepEqual(next.tensions, [5]);
  assert.equal(next.phase, "familiar");
});
