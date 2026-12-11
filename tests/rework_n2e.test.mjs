// N2e（R26 / R27）验收用例：关键事程序判定、扛事当轮评估、关系提议口径
import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizePeople } from "../src/lib/people.ts";
import { personScore } from "../src/lib/people.ts";
import { acceptBondProposal, applyBondProposals } from "../src/lib/bond.ts";
import { bondPassDue, detectKeyDeed, namedPeopleIn } from "../src/lib/keyDeed.ts";
import { buildStatePrompt, refreshCharacterStates } from "../src/lib/randomness/stateService.ts";

const TEXT = "执事带人闯进来，指着岑锐说灯是他偷的。我把灯的事认了下来，说是我拿的。";

const people = () => normalizePeople({ people: [{ name: "岑锐" }, { name: "周执事" }] });
const person = (name, score = 0, extra = {}) =>
  normalizePeople({
    people: [{ name, ...(score ? { mods: [{ turn: 1, delta: score, reason: "初始" }] } : {}), ...extra }],
  }).people[0];
const proposal = (name, delta, over = {}) => ({
  name,
  delta,
  reason: "替主角扛下罪名",
  quote: "我把灯的事认了下来",
  ...over,
});

// ===== R26 判定 =====

test("R26 判定：替人认罪 + 点名 → 命中，记下人名", () => {
  const hit = detectKeyDeed("我站出来说：灯是我拿的，跟岑锐没关系", people().people);
  assert.equal(hit.hit, true);
  assert.deepEqual(hit.names, ["岑锐"]);
});

test("R26 判定：别称也算点名", () => {
  const p = normalizePeople({ people: [{ name: "岑锐", aliases: ["岑师兄"] }] }).people[0];
  assert.deepEqual(namedPeopleIn("我替岑师兄认下这个罪名", [p]), ["岑锐"]);
  assert.equal(detectKeyDeed("我替岑师兄认下这个罪名", [p]).hit, true);
});

test("R26 判定：命中说法但没点名 → 不触发", () => {
  const hit = detectKeyDeed("我站出来说：灯是我拿的，跟谁都没关系", people().people);
  assert.equal(hit.hit, false);
});

test("R26 判定：只看玩家输入——正文里「他救了主角」而玩家没说 → 不触发", () => {
  // 判定入参只有玩家原话；正文里发生什么不影响（程序不读正文）
  assert.equal(detectKeyDeed("我点点头，继续扫地", people().people).hit, false);
  assert.equal(detectKeyDeed("这时他冲上来，救了主角", people().people).hit, false, "没点名就不算");
  // 玩家自己说出来（带名字）才算
  assert.equal(detectKeyDeed("我喊了一声：岑锐救了我", people().people).hit, true);
});

test("R26 判定：普通一句「我替他扛下这活」不算关键事（不符合正则）", () => {
  assert.equal(detectKeyDeed("我替岑锐扛下这堆柴", people().people).hit, false);
});

test("R26 当轮评估：不在 3 轮节点也发请求，3 轮节点照旧", () => {
  assert.equal(bondPassDue(4, true), true, "扛事当轮立刻评");
  assert.equal(bondPassDue(4, false), false, "既不是节点也没扛事，不评");
  assert.equal(bondPassDue(6, false), true, "原节奏保留");
});

// ===== R26 记账 =====

test("R26 记账：扛事 + 正向 +2（不标 key）也算关键事，quote 用玩家原话", () => {
  const p = person("岑锐", 10);
  const deed = "我站出来说：灯是我拿的，跟岑锐没关系";
  const d = acceptBondProposal(p, proposal("岑锐", 2), {
    turn: 5,
    recentText: TEXT,
    people: [p],
    keyDeed: { names: ["岑锐"], deed },
  });
  assert.equal(d.accepted, true);
  assert.equal(d.person.keyMoments.length, 1);
  assert.match(d.person.keyMoments[0], /第 5 轮：替主角扛下罪名/);
  assert.match(d.person.keyMoments[0], /主角原话：我站出来说/);
  assert.equal(d.person.mods.at(-1).quote, deed);
});

test("R26 记账：扛事但模型给 −3 → 不记关键事", () => {
  const p = person("岑锐", 10);
  const d = acceptBondProposal(p, proposal("岑锐", -3), {
    turn: 5,
    recentText: TEXT,
    people: [p],
    keyDeed: { names: ["岑锐"], deed: "我替岑锐认下偷灯的事" },
  });
  assert.equal(d.accepted, true);
  assert.equal(d.person.keyMoments.length, 0);
});

test("R26 记账：扛事给的是别人 → 不记", () => {
  const state = people();
  const out = applyBondProposals(state, [proposal("周执事", 2, { quote: "指着岑锐说灯是他偷的" })], {
    turn: 5,
    recentText: TEXT,
    keyDeed: { names: ["岑锐"], deed: "我替岑锐认下偷灯的事" },
  });
  assert.equal(out.accepted.length, 1);
  assert.equal(out.state.people.find((p) => p.name === "周执事").keyMoments.length, 0);
});

test("R30：冷却中的扛事 +5 照常入账（按 temper 截断）并记关键事", () => {
  const p = person("岑锐", 2, { lastRiseTurn: 1 });
  const out = applyBondProposals(
    normalizePeople({ people: [p] }),
    [proposal("岑锐", 5, { quote: "执事带人闯进来指着岑锐说灯是他偷的" })],
    { turn: 4, recentText: TEXT, keyDeed: { names: ["岑锐"], deed: "我站出来说：灯是我拿的，跟岑锐没关系" } },
  );
  const after = out.state.people.find((x) => x.name === "岑锐");
  assert.equal(out.rejected.length, 0, "关键事不受冷却限制");
  assert.equal(out.accepted[0].delta, 5, "normal 上限 5");
  assert.equal(personScore(after), 7);
  assert.equal(after.lastRiseTurn, 4, "入账后照常更新冷却起点");
  assert.equal(after.keyMoments.length, 1);
});

test("R30：hard 的扛事也按 temper 截断到 +2", () => {
  const p = person("岑锐", 2, { lastRiseTurn: 1, temper: "hard" });
  const d = acceptBondProposal(
    p,
    proposal("岑锐", 6, { quote: "执事带人闯进来指着岑锐说灯是他偷的" }),
    { turn: 4, recentText: TEXT, people: [p], keyDeed: { names: ["岑锐"], deed: "我替岑锐认下偷灯的事" } },
  );
  assert.equal(d.accepted, true);
  assert.equal(d.delta, 2);
  assert.equal(d.person.keyMoments.length, 1);
});

test("R30：冷却中的普通 +3 仍然拒收", () => {
  const p = person("岑锐", 2, { lastRiseTurn: 1 });
  const d = acceptBondProposal(p, proposal("岑锐", 3, { reason: "递了碗水", quote: "执事带人闯进来指着岑锐说灯是他偷的" }), {
    turn: 4,
    recentText: TEXT,
    people: [p],
  });
  assert.equal(d.accepted, false);
  assert.match(d.why, /冷却/);
});

test("R30：扛事当次仍不能跨档，用的是入账后的新关键事", () => {
  const p = person("岑锐", 27, { keyMoments: [], lastRiseTurn: 1 });
  const d = acceptBondProposal(
    p,
    proposal("岑锐", 5, { quote: "执事带人闯进来指着岑锐说灯是他偷的" }),
    { turn: 4, recentText: TEXT, people: [p], keyDeed: { names: ["岑锐"], deed: "我站出来说：灯是我拿的，跟岑锐没关系" } },
  );
  assert.equal(d.accepted, true);
  assert.equal(d.delta, 1, "截在松动上限 −1");
  assert.equal(d.person.keyMoments.length, 1);
  assert.equal(d.person.crossings, 0);
});

test("R26 记账：模型标 key 的老路还在", () => {
  const p = person("岑锐", 10);
  const d = acceptBondProposal(
    p,
    proposal("岑锐", 4, { key: true, reason: "替他扛下罪名", quote: "执事带人闯进来指着岑锐说灯是他偷的" }),
    { turn: 6, recentText: TEXT, people: [p] },
  );
  assert.equal(d.person.keyMoments.length, 1);
});

// ===== R27 提示词口径 =====

test("R27 提示词：delta 说的是「他对主角的态度」，并给两个反例", () => {
  const p = normalizePeople({
    people: [{ name: "岑锐", want: "保住差事", redLine: "不背黑锅", refusal: "冷处理" }],
  }).people[0];
  const prompt = buildStatePrompt([], TEXT, [p], { bondNames: ["岑锐"] });
  assert.match(prompt.system, /这个人对主角的态度/);
  assert.match(prompt.system, /别人对他做的事/);
  assert.match(prompt.user, /【关系名单】/);
  assert.match(prompt.system, /普通帮忙 \/ 让一步 \/ 交底 \+2～\+3/);
  assert.match(prompt.system, /替他扛事、救他、为他冒险 \+4～\+6/);
});

test("R27 提示词：名单里的人不必在这一段 cast 里也能评；点名的人进名单", () => {
  const p = normalizePeople({ people: [{ name: "岑锐" }] }).people[0];
  const prompt = buildStatePrompt([], TEXT, [p], { bondNames: ["岑锐", "不在表里的人"] });
  assert.match(prompt.user, /名字=岑锐/);
  assert.doesNotMatch(prompt.user, /不在表里的人/);
});

test("R27 提示词：扛事当轮把玩家原话写进请求", () => {
  const p = normalizePeople({ people: [{ name: "岑锐" }] }).people[0];
  const prompt = buildStatePrompt([], TEXT, [p], {
    bondNames: ["岑锐"],
    bondFocus: { names: ["岑锐"], deed: "我站出来说：灯是我拿的，跟岑锐没关系" },
  });
  assert.match(prompt.user, /【本轮主角的动作】/);
  assert.match(prompt.user, /本轮主角为 岑锐 做了这件事：我站出来说：灯是我拿的，跟岑锐没关系/);
  assert.match(prompt.user, /请评估 岑锐 对主角的态度因此如何变化/);
});

test("R27 接线：focus 一路传到记账，关键事落库", async () => {
  let saved = null;
  let user = "";
  const state = normalizePeople({ people: [{ name: "岑锐", want: "保住差事" }] });
  const result = await refreshCharacterStates({
    states: [],
    recentText: TEXT,
    people: state,
    bond: {
      castNames: ["岑锐"],
      text: TEXT,
      turn: 5,
      focus: { names: ["岑锐"], deed: "我站出来说：灯是我拿的，跟岑锐没关系" },
    },
    turn: 5,
    complete: async (_s, u) => {
      user = u;
      return JSON.stringify({
        bonds: [{ name: "岑锐", delta: 3, reason: "替他认下偷灯的事", quote: "我把灯的事认了下来" }],
      });
    },
    save: async () => {},
    savePeople: async (next) => {
      saved = next;
    },
  });
  assert.match(user, /【本轮主角的动作】/);
  assert.equal(result.bonds.accepted.length, 1);
  const after = saved.people.find((p) => p.name === "岑锐");
  assert.equal(after.keyMoments.length, 1);
  assert.equal(personScore(after), 3);
});
