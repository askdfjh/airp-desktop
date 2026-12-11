// N3 返工 R31～R36 的验收用例（REWORK_N3.md）
import { test } from "node:test";
import assert from "node:assert/strict";
import { defaultPacing } from "../src/lib/pacing.ts";
import { beginTurn, isFlat } from "../src/lib/director.ts";
import { pickWorldEvent } from "../src/lib/worldPulse.ts";
import { normalizePeople } from "../src/lib/people.ts";
import { advanceAgendas, completeAgenda, pickAgendaNames } from "../src/lib/offstage.ts";
import { buildStatePrompt } from "../src/lib/randomness/stateService.ts";
import { isGenericName } from "../src/lib/castWatch.ts";

const rngOf = (v) => () => v;

const stage = { currency: "退休金", pressureNotes: ["体检名额"], chips: ["一份体检报告"] };

function entry(id, opts = {}) {
  return {
    id,
    uid: 1,
    category: opts.category ?? "风俗",
    title: opts.title ?? id,
    key: opts.key ?? [],
    keysecondary: [],
    content: opts.content ?? `${id}的设定内容`,
    constant: false,
    selective: false,
    order: 0,
    position: "system",
    insertionDepth: 4,
    disable: false,
    createdAt: 0,
    updatedAt: 0,
  };
}

const people = (list) => normalizePeople({ people: list }).people;

// ===== R31 平淡口径 =====

test("R31：差一档或实际就是 1 都算平淡；差半档不算", () => {
  assert.equal(isFlat(1, 2.4), true);
  assert.equal(isFlat(3, 4.5), true);
  assert.equal(isFlat(2.5, 3), false);
  assert.equal(isFlat(2, 3), true);
});

test("R31：上行前段目标 2.x、实际 1 也会累计平淡（旧口径永远够不着）", () => {
  const s = { ...defaultPacing(1), phase: "rise", phaseStartTurn: 1, tensions: [1, 1] };
  const r = beginTurn(s, { p: 0.2, turn: 8, budget: 30_000 });
  assert.equal(r.reason, "太平淡");
  assert.equal(r.state.flatRounds, 1);
});

// ===== R32 议程办完 =====

test("R32：世界事件用掉浮出议程后，这件算办完（清进度、记 doneGoal / doneTurn）", () => {
  const p = people([
    { name: "沈嬷嬷", want: "保住在府里的位置", agenda: { goal: "把账本攥在手里", steps: ["试探口风", "施压逼人", "收网兑现"], filled: 3, lastMove: "托人查了账目", lastMoveTurn: 9, quiet: false, surfaced: true } },
  ])[0];
  const done = completeAgenda(p, 12);
  assert.equal(done.agenda.filled, 0);
  assert.equal(done.agenda.surfaced, false);
  assert.equal(done.agenda.lastMove, "");
  assert.equal(done.agenda.doneGoal, "托人查了账目");
  assert.equal(done.agenda.doneTurn, 12);
});

test("R32：办完的人 12 轮内不被挑中，名额让给别人；过了冷却重新起", () => {
  const list = people([
    { name: "沈嬷嬷", want: "保住位置", identity: "管事嬷嬷", agenda: { goal: "账本", steps: ["a", "b", "c"], filled: 0, lastMove: "", lastMoveTurn: 0, quiet: false, doneGoal: "查账", doneTurn: 10 } },
    { name: "柳三", want: "还清赌债", identity: "外院小厮" },
  ]);
  const within = pickAgendaNames(list, { phase: "rise", turn: 18 });
  assert.ok(!within.includes("沈嬷嬷"));
  assert.ok(within.includes("柳三"));
  const after = pickAgendaNames(list, { phase: "rise", turn: 22 });
  assert.ok(after.includes("沈嬷嬷"));
});

test("R32：冷却后重新起议程，推进请求带「上一件已经办完」", () => {
  const list = people([
    { name: "沈嬷嬷", want: "保住位置", identity: "管事嬷嬷", agenda: { goal: "账本", steps: ["a", "b", "c"], filled: 0, lastMove: "", lastMoveTurn: 0, quiet: false, doneGoal: "托人查了账目", doneTurn: 10 } },
  ]);
  const prompt = buildStatePrompt([], "正文", list, { agendaNames: ["沈嬷嬷"], bondNames: [] });
  assert.match(prompt.user, /上一件已经办完：托人查了账目，这次是接下来的打算，不要重复/);
  const advanced = advanceAgendas({ people: list, phase: "rise", turn: 23, moves: [{ name: "沈嬷嬷", move: "换了个人去问旧账" }] });
  assert.equal(advanced.moved.length, 1);
  assert.equal(advanced.people[0].agenda.filled, 1);
});

// ===== R33 空白底座出事件 =====

test("R33：没有规则书（空白底座）也能出局势事件", () => {
  const r = pickWorldEvent({
    state: defaultPacing(1),
    turn: 1,
    phase: "rise",
    flatRounds: 2,
    enabled: true,
    stage,
    book: null,
    rng: rngOf(0),
  });
  assert.equal(r.fired, true);
  assert.equal(r.source, "stage");
});

// ===== R34 太激烈不看卡有没有出 =====

test("R34：太激烈但收尾卡在冷却里，仍然标 hot、世界事件不出", () => {
  const s = { ...defaultPacing(1), phase: "rise", phaseStartTurn: 1, tensions: [9, 9], lastCardTurns: { hot: 9 } };
  const r = beginTurn(s, { p: 0.3, turn: 10, budget: 30_000 });
  assert.equal(r.card, undefined);
  assert.equal(r.hot, true);
  const pulse = pickWorldEvent({
    state: r.state,
    turn: 10,
    phase: r.phase,
    flatRounds: 3,
    hot: r.hot,
    enabled: true,
    stage,
    rng: rngOf(0),
  });
  assert.equal(pulse.blocked, "hot");
});

// ===== R35 规则书事件写成「一件事」、不和熟悉阶段的卡撞车 =====

test("R35：规则书事件渲染成「身边冒出一件小事 + 相关设定」", () => {
  const book = { entries: [entry("d1", { category: "世界观", title: "凡人与修士", content: "凡人不知修仙之事" })] };
  const r = pickWorldEvent({
    state: defaultPacing(1),
    turn: 1,
    phase: "familiar",
    flatRounds: 0,
    enabled: true,
    book,
    rng: rngOf(0),
  });
  assert.equal(r.source, "book");
  assert.match(r.line, /^【规则书·世界观·凡人与修士】/);
  assert.match(r.line, /这一段身边冒出一件和它有关的小事/);
  assert.match(r.line, /相关设定：凡人不知修仙之事/);
});

test("R35：熟悉阶段节拍卡铺过的条目，世界事件不再抽", () => {
  const book = {
    entries: [
      entry("d1", { category: "风俗", title: "山门早课" }),
      entry("d2", { category: "风俗", title: "坊市集日" }),
    ],
  };
  const state = { ...defaultPacing(1), usedWorldEntryIds: ["d1"] };
  const r = pickWorldEvent({
    state,
    turn: 3,
    phase: "familiar",
    flatRounds: 0,
    enabled: true,
    book,
    rng: rngOf(0),
  });
  assert.equal(r.source, "book");
  assert.match(r.line, /坊市集日/);
  assert.ok(r.state.usedWorldEntryIds.includes("d2"));
});

test("R35：这一卷已经当过事件的条目（按标题认）不再重复", () => {
  const book = {
    entries: [
      entry("d1", { category: "世界观", title: "凡人与修士" }),
      entry("d2", { category: "风俗", title: "坊市集日" }),
    ],
  };
  const state = {
    ...defaultPacing(1),
    rounds: [{ turn: 3, phase: "familiar", target: 2, actual: 1, reason: "太平淡", event: "【规则书·世界观·凡人与修士】这一段身边冒出了一件小事。" }],
  };
  const r = pickWorldEvent({
    state,
    turn: 10,
    phase: "familiar",
    flatRounds: 0,
    enabled: true,
    book,
    rng: rngOf(0),
  });
  assert.equal(r.source, "book");
  assert.match(r.line, /坊市集日/);
});

// ===== R36 体貌式称呼 =====

test("R36：衣着 + 人称尾词算路人；假名不误伤，白名单优先", () => {
  for (const name of ["深灰道袍中年人", "青衫年轻人", "穿斗篷的男子", "灰袍老者"]) {
    assert.equal(isGenericName(name), true, name);
  }
  assert.equal(isGenericName("袁中年"), false);
  assert.equal(isGenericName("深灰道袍中年人", ["深灰道袍中年人"]), false);
});
