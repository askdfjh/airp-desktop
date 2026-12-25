// 关键事触发与交流意愿提示词验收用例
import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizePeople, personScore } from "../src/lib/people.ts";
import { acceptBondProposal } from "../src/lib/bond.ts";
import { bondPassDue, detectKeyDeed, namedPeopleIn } from "../src/lib/keyDeed.ts";
import { buildStatePrompt, refreshCharacterStates } from "../src/lib/randomness/stateService.ts";

const TEXT = "执事带人闯进来，指着岑锐说灯是他偷的。我把灯的事认了下来，说是我拿的。";

const people = () => normalizePeople({ people: [{ name: "岑锐", baseWillingness: 25 }, { name: "周执事", baseWillingness: 25 }] });
const person = (name, baseWillingness = 25, extra = {}) =>
  normalizePeople({
    people: [{ name, baseWillingness, hostility: "none", role: "main", ...extra }],
  }).people[0];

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
  assert.equal(detectKeyDeed("我点点头，继续扫地", people().people).hit, false);
  assert.equal(detectKeyDeed("这时他冲上来，救了主角", people().people).hit, false, "没点名就不算");
  assert.equal(detectKeyDeed("我喊了一声：岑锐救了我", people().people).hit, true);
});

test("R26 判定：普通一句「我替他扛下这活」不算关键事（不符合正则）", () => {
  assert.equal(detectKeyDeed("我替岑锐扛下这堆柴", people().people).hit, false);
});

test("当轮评估节奏：每 2 轮评估一次，非偶数轮命中扛事也立刻评估", () => {
  assert.equal(bondPassDue(3, true), true, "扛事当轮立刻评");
  assert.equal(bondPassDue(3, false), false, "非偶数轮且没扛事，不评");
  assert.equal(bondPassDue(2, false), true, "每 2 轮例行评估");
  assert.equal(bondPassDue(4, false), true, "每 2 轮例行评估");
});

test("高冷人设扛事（up_big）按 ×0.6 缩放为 +8 并记下客观过往", () => {
  const p = person("岑锐", 25, { temper: "hard" });
  const d = acceptBondProposal(
    p,
    {
      name: "岑锐",
      change: "up_big",
      delta: 14,
      reason: "替他认下偷灯罪名",
      fact: "执事查灯时替岑锐认下罪名",
      quote: "我把灯的事认了下来",
    },
    { turn: 4, recentText: TEXT, people: [p] },
  );
  assert.equal(d.accepted, true);
  assert.equal(d.delta, 8);
  assert.equal(personScore(d.person), 33);
  assert.equal(d.person.events[0].fact, "执事查灯时替岑锐认下罪名");
});

// ===== 提示词口径 =====

test("状态提示词：使用 5 档交流意愿枚举 + 独立敌意列 + 客观过往事实", () => {
  const p = normalizePeople({
    people: [{ name: "岑锐", want: "保住差事", redLine: "不背黑锅", refusal: "冷处理", baseWillingness: 25 }],
  }).people[0];
  const prompt = buildStatePrompt([], TEXT, [p], { bondNames: ["岑锐"] });
  assert.match(prompt.system, /交流意愿/);
  assert.match(prompt.system, /down_big\|down\|same\|up\|up_big/);
  assert.match(prompt.system, /hidden_hostile/);
  assert.match(prompt.system, /客观可见的互动经过/);
  assert.match(prompt.user, /【关系名单】/);
  assert.match(prompt.user, /交流意愿=客套/);
});

test("提示词：名单里的人不必在这一段 cast 里也能评；不在表里的人不进名单", () => {
  const p = normalizePeople({ people: [{ name: "岑锐" }] }).people[0];
  const prompt = buildStatePrompt([], TEXT, [p], { bondNames: ["岑锐", "不在表里的人"] });
  assert.match(prompt.user, /名字=岑锐/);
  assert.doesNotMatch(prompt.user, /不在表里的人/);
});

test("提示词：扛事当轮把玩家原话写进请求", () => {
  const p = normalizePeople({ people: [{ name: "岑锐" }] }).people[0];
  const prompt = buildStatePrompt([], TEXT, [p], {
    bondNames: ["岑锐"],
    bondFocus: { names: ["岑锐"], deed: "我站出来说：灯是我拿的，跟岑锐没关系" },
  });
  assert.match(prompt.user, /【本轮主角的动作】/);
  assert.match(prompt.user, /本轮主角为 岑锐 做了这件事：我站出来说：灯是我拿的，跟岑锐没关系/);
});

test("接线：focus 传入状态刷新，交流意愿变化与客观过往落库", async () => {
  let saved = null;
  let user = "";
  const state = normalizePeople({ people: [{ name: "岑锐", want: "保住差事", baseWillingness: 25 }] });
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
        bonds: [
          {
            name: "岑锐",
            change: "up_big",
            hostility: "none",
            reason: "替他认下偷灯的事",
            fact: "在执事面前替岑锐认下偷灯",
            quote: "我把灯的事认了下来",
          },
        ],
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
  assert.equal(personScore(after), 39);
  assert.equal(after.events[0].fact, "在执事面前替岑锐认下偷灯");
});
