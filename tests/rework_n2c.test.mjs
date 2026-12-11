// R17 / R18 / R19 用例：中文键名容错、在场人物不写空话、议程候选兜底
import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizePeople, buildOnstageBlock, parseMindFill } from "../src/lib/people.ts";
import { parseBondProposals } from "../src/lib/bond.ts";
import { parseStateDiff } from "../src/lib/randomness/characterState.ts";
import { parseAgendaMoves, pickAgendaNames } from "../src/lib/offstage.ts";

// R17 的原始返回：从 qwen4 实测里抄回来的（带 ```json 围栏 + 中文键名）
const QWEN_RAW = `\`\`\`json
{
  "角色状态": {
    "c1": { "known": ["炼气期分九层，一层到三层为淬体纳气"], "pending": [] },
    "c2": { "known": ["赵执事说层次不够强行纳气会伤经脉"] }
  },
  "人物补全": [
    { "name": "贺九", "identity": "灯巷三层弟子", "want": "守住自己的层次", "redLine": "不许别人质疑他的层次", "refusal": "反问", "temper": "hard" },
    { "name": "齐铎", "identity": "灯巷二层弟子", "want": "保住二层差事" }
  ],
  "关系变化": [
    { "name": "齐铎", "delta": -3, "reason": "当众揭短压人", "quote": "你连自己炼气一层都没站稳", "kind": "words", "key": false },
    { "name": "贺九", "delta": 1, "reason": "说实话提醒经脉风险", "quote": "赵执事方才说吸不得", "kind": "words", "key": false }
  ],
  "议程": [
    { "name": "赵执事", "动向": "夜里去账房对灯册", "插手": false }
  ]
}
\`\`\``;

test("R17：中文键名 + 围栏也能解析出 bonds / people / states / agenda", () => {
  const bonds = parseBondProposals(QWEN_RAW, ["贺九", "齐铎", "赵执事"]);
  assert.equal(bonds.proposals.length, 2);
  assert.equal(bonds.proposals[0].name, "齐铎");
  assert.equal(bonds.proposals[0].delta, -3);
  assert.equal(bonds.proposals[1].quote, "赵执事方才说吸不得");

  const mind = parseMindFill(QWEN_RAW, ["贺九", "齐铎"]);
  assert.equal(mind.fills.length, 2);
  assert.equal(mind.fills[0].identity, "灯巷三层弟子");
  assert.equal(mind.fills[0].temper, "hard");

  const states = parseStateDiff(QWEN_RAW, ["c1", "c2"]);
  assert.equal(Object.keys(states.diffs).length, 2);
  assert.equal(states.diffs.c1.known[0], "炼气期分九层，一层到三层为淬体纳气");

  const agenda = parseAgendaMoves(QWEN_RAW);
  assert.equal(agenda.moves.length, 1);
  assert.equal(agenda.moves[0].name, "赵执事");
  assert.equal(agenda.moves[0].interfered, false);
});

test("R18：心思全空时【在场人物】只写名字和档位，不写「有自己的盘算」", () => {
  const state = normalizePeople({ people: [{ name: "贺九", want: "", redLine: "", refusal: "" }] });
  const block = buildOnstageBlock(state, ["贺九"]);
  assert.match(block, /贺九（中立）/);
  assert.equal(/盘算/.test(block), false);
  assert.equal(/：/.test(block.split("\n")[1]), false);
});

test("R19：只挑出 1 个有想要的，其余用最近出过场的人补足", () => {  const people = normalizePeople({
    people: [
      { name: "贺九", want: "守住三层位置", lastSeenTurn: 18 },
      { name: "齐铎", lastSeenTurn: 20 },
      { name: "阿吉", lastSeenTurn: 4 },
      { name: "赵执事", lastSeenTurn: 19 },
    ],
  }).people;
  const names = pickAgendaNames(people, { phase: "rise", turn: 22 });
  assert.equal(names.length, 3);
  // 贺九靠 want 入选；其余按最近出场补：齐铎(20) > 赵执事(19)；阿吉(4) 超 10 轮不补
  assert.deepEqual(names, ["贺九", "齐铎", "赵执事"]);
  // 台前的人不选
  const onstage = pickAgendaNames(people, { phase: "rise", turn: 22, castNames: ["齐铎"] });
  assert.equal(onstage.includes("齐铎"), false);
  // 熟悉阶段不动
  assert.deepEqual(pickAgendaNames(people, { phase: "familiar", turn: 22 }), []);
});

test("R19：空动向（未提及 / 本轮未出场）不算推进", () => {
  const raw = JSON.stringify({
    agenda: [
      { name: "卫昭", move: "未提及。" },
      { name: "孟执事", move: "本轮未出场，未行动。" },
      { name: "岑锐", move: "在北崖一带查异变源头，未现身碑道" },
    ],
  });
  const parsed = parseAgendaMoves(raw);
  assert.equal(parsed.moves.length, 1);
  assert.equal(parsed.moves[0].name, "岑锐");
});
