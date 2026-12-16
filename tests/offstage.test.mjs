// N2c 议程（幕后动向）+ 人物关系手动编辑的验收用例（PLAN_叙事导演 第 266–309 行）
import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizePeople, removeEdge, upsertEdge } from "../src/lib/people.ts";
import {
  advanceAgendas,
  agendaStepsForPack,
  buildOffstageLines,
  buildRumorLines,
  defaultAgenda,
  parseAgendaMoves,
  pickAgendaNames,
  stripOffstageLeak,
} from "../src/lib/offstage.ts";

const people = (list) => normalizePeople({ people: list }).people;

const A = { name: "沈嬷嬷", want: "保住在府里的位置", identity: "后宅管事嬷嬷" };
const B = { name: "柳三", want: "还清赌债", identity: "外院小厮" };

test("熟悉 / 收束阶段不推进、不浮出", () => {
  for (const phase of ["familiar", "resolve"]) {
    const r = advanceAgendas({
      people: people([A, B]),
      phase,
      turn: 5,
      moves: [{ name: "沈嬷嬷", move: "托人打听账本去向" }],
    });
    assert.equal(r.moved.length, 0);
    assert.equal(r.people.find((p) => p.name === "沈嬷嬷").agenda, undefined);
    assert.deepEqual(pickAgendaNames(people([A, B]), { phase }), []);
  }
});

test("上行：同一议程至少隔 3 轮才推进一格", () => {
  const first = advanceAgendas({
    people: people([A]),
    phase: "rise",
    turn: 3,
    moves: [{ name: "沈嬷嬷", move: "托人打听账本去向" }],
  });
  assert.equal(first.moved.length, 1);
  const p1 = first.people.find((p) => p.name === "沈嬷嬷");
  assert.equal(p1.agenda.filled, 1);
  assert.equal(p1.agenda.lastMoveTurn, 3);

  const tooSoon = advanceAgendas({
    people: first.people,
    phase: "rise",
    turn: 5,
    moves: [{ name: "沈嬷嬷", move: "约见账房" }],
  });
  assert.equal(tooSoon.moved.length, 0);
  assert.equal(tooSoon.people.find((p) => p.name === "沈嬷嬷").agenda.filled, 1);

  const later = advanceAgendas({
    people: first.people,
    phase: "rise",
    turn: 6,
    moves: [{ name: "沈嬷嬷", move: "约见账房" }],
  });
  assert.equal(later.moved.length, 1);
  assert.equal(later.people.find((p) => p.name === "沈嬷嬷").agenda.filled, 2);
});

test("同一轮最多推进一个议程；台前的人不推进", () => {
  const both = advanceAgendas({
    people: people([A, B]),
    phase: "rise",
    turn: 4,
    moves: [
      { name: "沈嬷嬷", move: "托人打听账本去向" },
      { name: "柳三", move: "托病躲差事" },
    ],
  });
  assert.equal(both.moved.length, 1);

  const onstage = advanceAgendas({
    people: people([A, B]),
    phase: "rise",
    turn: 4,
    castNames: ["沈嬷嬷", "柳三"],
    moves: [{ name: "沈嬷嬷", move: "托人打听账本去向" }],
  });
  assert.equal(onstage.moved.length, 0);
  assert.equal(onstage.people.find((p) => p.name === "沈嬷嬷").agenda, undefined);
});

test("主角插手：退一格，不越过 0", () => {
  const first = advanceAgendas({
    people: people([A]),
    phase: "rise",
    turn: 3,
    moves: [{ name: "沈嬷嬷", move: "托人打听账本去向" }],
  });
  const back = advanceAgendas({
    people: first.people,
    phase: "rise",
    turn: 7,
    moves: [{ name: "沈嬷嬷", move: "账本被人先一步取走", interfered: true }],
  });
  const p = back.people.find((x) => x.name === "沈嬷嬷");
  assert.equal(p.agenda.filled, 0);
  assert.match(back.moved[0].line, /退了一步/);
});

test("走到最后一步标记 surfaced；默认议程有 3 步", () => {
  let cur = people([A]);
  for (const [i, turn] of [3, 6, 9].entries()) {
    cur = advanceAgendas({
      people: cur,
      phase: "rise",
      turn,
      moves: [{ name: "沈嬷嬷", move: ["托人打听账本去向", "约见账房", "把账本递上去"][i] }],
    }).people;
  }
  const agenda = cur.find((p) => p.name === "沈嬷嬷").agenda;
  assert.equal(agenda.filled, 3);
  assert.equal(agenda.surfaced, true);
  assert.equal(defaultAgenda(people([A])[0]).steps.length, 3);
});

test("【幕后动向】只注入最近两轮推进过的人，最多 2 条", () => {
  const cur = advanceAgendas({
    people: people([A, B]),
    phase: "rise",
    turn: 5,
    moves: [{ name: "沈嬷嬷", move: "托人打听账本去向" }],
  }).people;
  const lines = buildOffstageLines(cur, 5);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /沈嬷嬷/);
  assert.equal(buildOffstageLines(cur, 9).length, 0);
  const many = buildOffstageLines(
    [
      { name: "甲", agenda: { goal: "", steps: [], filled: 1, lastMove: "打探", lastMoveTurn: 5, quiet: false } },
      { name: "乙", agenda: { goal: "", steps: [], filled: 1, lastMove: "收买", lastMoveTurn: 5, quiet: false } },
      { name: "丙", agenda: { goal: "", steps: [], filled: 1, lastMove: "告密", lastMoveTurn: 5, quiet: false } },
    ],
    5,
  );
  assert.equal(many.length, 2);
});

test("正文泄露【幕后动向】整行清掉", () => {
  const text = "他退到廊下。【幕后动向】沈嬷嬷正在打听账本。\n【幕后动向】\n- 柳三：托病躲差事\n风起了。";
  const r = stripOffstageLeak(text);
  assert.equal(/幕后动向/.test(r.text), false);
  assert.equal(r.stripped.length, 3);
  assert.match(r.text, /风起了/);
});

test("agenda 提议解析：围栏 / 非法项丢弃", () => {
  const r = parseAgendaMoves('```json\n{"agenda":[{"name":"沈嬷嬷","move":"托人打听账本去向"},{"name":"","move":"x"}]}\n```');
  assert.equal(r.moves.length, 1);
  assert.equal(r.moves[0].name, "沈嬷嬷");
  assert.equal(parseAgendaMoves('{"agenda":[]}').moves.length, 0);
  assert.match(parseAgendaMoves("没有 json").errors[0], /没有找到 JSON/);
});

test("人物关系手动编辑：同一对覆盖、双向去重、锁住双方", () => {
  const state = normalizePeople({ people: [A, B] });
  const added = upsertEdge(state, { a: "沈嬷嬷", b: "柳三", label: "旧仇" }, 7);
  assert.equal(added.edges.length, 1);
  assert.equal(added.edges[0].label, "旧仇");
  assert.equal(added.people.find((p) => p.name === "沈嬷嬷").locked.includes("edges"), true);
  assert.equal(added.people.find((p) => p.name === "柳三").locked.includes("edges"), true);

  const updated = upsertEdge(added, { a: "柳三", b: "沈嬷嬷", label: "师徒", note: "三年前" }, 9);
  assert.equal(updated.edges.length, 1);
  assert.equal(updated.edges[0].label, "师徒");
  assert.equal(updated.edges[0].turn, 7);

  const removed = removeEdge(updated, "柳三", "沈嬷嬷");
  assert.equal(removed.edges.length, 0);
});

test("模块4：议程步骤与风声按套系分级，情感与日常不出现收网/打听特务腔且多轮有变化", () => {
  assert.deepEqual(agendaStepsForPack("romance"), ["留心试探", "主动靠近", "挑明态度"]);
  assert.deepEqual(agendaStepsForPack("life"), ["私下筹备", "着手推进", "见个分晓"]);
  assert.ok(!agendaStepsForPack("romance").some((s) => /施压|收网/.test(s)));
  assert.equal(defaultAgenda(people([{ name: "林嘉" }])[0], "romance").goal, "理清眼下的关系");

  const actor = {
    ...people([{ name: "沈知行" }])[0],
    agenda: { goal: "邀主角一起去看展", steps: agendaStepsForPack("romance"), filled: 2, lastMove: "买好了两张票", lastMoveTurn: 6, quiet: false },
  };
  const seen = new Set();
  for (let turn = 6; turn <= 8; turn++) {
    const lines = buildRumorLines([actor], turn, 1, "romance");
    assert.equal(lines.length, 1);
    assert.ok(!lines[0].includes("打听"), `情感风声含「打听」：${lines[0]}`);
    assert.ok(!lines[0].includes("他"), `风声不应硬写性别代词：${lines[0]}`);
    seen.add(lines[0]);
  }
  assert.ok(seen.size >= 2, "不同轮次风声模板应有变化");

  // 中途动态出场、无初始议程的人物经 advanceAgendas 首次起议程时，应继承会话 castPack 而非退回权谋三步
  const newcomer = { ...people([{ name: "江临" }])[0], want: "", lastSeenTurn: 5 };
  const advRom = advanceAgendas({
    people: [newcomer],
    phase: "rise",
    turn: 7,
    castNames: [],
    moves: [{ name: "江临", move: "顺路买来一杯热饮留在桌角" }],
    castPack: "romance",
  });
  assert.equal(advRom.moved.length, 1);
  assert.deepEqual(advRom.people[0].agenda?.steps, ["留心试探", "主动靠近", "挑明态度"]);
  assert.equal(advRom.people[0].agenda?.goal, "理清眼下的关系");

  const advLife = advanceAgendas({
    people: [newcomer],
    phase: "rise",
    turn: 7,
    castNames: [],
    moves: [{ name: "江临", move: "把下周排班表提前整理出来" }],
    castPack: "life",
  });
  assert.deepEqual(advLife.people[0].agenda?.steps, ["私下筹备", "着手推进", "见个分晓"]);
  assert.equal(advLife.people[0].agenda?.goal, "把眼前的事办妥");
});
