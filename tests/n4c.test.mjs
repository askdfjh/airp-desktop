import { test } from "node:test";
import assert from "node:assert/strict";
import { beginTurn, finishTurn } from "../src/lib/director.ts";
import { defaultPacing, nextPhase } from "../src/lib/pacing.ts";
import { mergePlanPeople, parseVolumePlan, volumePlanOverlap } from "../src/services/volumePlan.ts";
import { emptyPeople } from "../src/lib/people.ts";
import { genericStagesForBase, stagesForBase } from "../src/lib/randomness/baseStages.ts";
import { STAGES } from "../src/lib/randomness/stagePool.ts";
import { resolveWorldBaseId } from "../src/lib/worldFoundations.ts";

const PLAN = {
  goal: "查清矿山账册被谁抽换",
  newPlace: "青芜城北的旧石桥",
  newPeople: [{ name: "祁九娘", role: "掌管渡口的寡妇" }],
  antagonist: { name: "霍长史", goal: "把矿税亏空推给何氏", steps: ["封账", "传唤", "栽赃"] },
  beats: {
    familiar: "渡口的水比往年低",
    rise: ["桥下捞起一只空账箱", "祁九娘认出箱上的火漆"],
    climax: "霍长史当众开箱",
    resolve: "账册沉进河底",
  },
  avoid: ["不要再写族议"],
};

test("C1 卷纲解析：中文键名、缺字段容错", () => {
  const p = parseVolumePlan({
    目标: "夺回矿契",
    新地点: "落霞涧",
    新人物: [{ 名字: "阿箬", 身份: "药堂学徒" }],
    对手: { 名字: "何屏山", 目标: "压下矿债", 步骤: ["立契", "逼签"] },
    节拍: { 熟悉: "山门落雨", 上行: ["井口有人"], 高潮: "当众撕契", 收束: "矿归主角" },
  });
  assert.equal(p.goal, "夺回矿契");
  assert.equal(p.antagonist.name, "何屏山");
  assert.equal(p.beats.climax, "当众撕契");
  assert.equal(p.newPeople[0].name, "阿箬");
  assert.equal(parseVolumePlan({ goal: "只有目标" }), null);
  assert.equal(parseVolumePlan("x"), null);
});

test("C1 查重：相同 / 换皮超线，不同主线不超；未完的上一卷不算重复", () => {
  const history = [
    { no: 1, goal: "护送商队穿过沙海", antagonists: ["沙匪"], places: ["沙海"], climax: "沙暴里决战", ending: "完" },
    { no: 2, goal: "查清矿山账册被谁抽换", antagonists: ["霍长史"], places: ["矿洞"], climax: "霍长史当众开箱", ending: "未完", unfinished: "账册下落不明" },
  ];
  const same = parseVolumePlan(PLAN);
  assert.ok(volumePlanOverlap(same, history) > 0.5);
  const fresh = parseVolumePlan({ ...PLAN, goal: "替药堂找回失窃的药方", antagonist: { name: "柳掌柜", goal: "垄断药材", steps: ["抬价", "断货"] }, beats: { ...PLAN.beats, climax: "药堂对质" } });
  assert.ok(volumePlanOverlap(fresh, history) <= 0.5);
  const cont = parseVolumePlan({ ...PLAN, goal: "继续追查账册下落", antagonist: { name: "柳掌柜", goal: "垄断药材", steps: ["抬价"] } });
  assert.ok(volumePlanOverlap(cont, history) <= 0.5);
  // 同一个对手换卷再用，直接判重复
  const sameBoss = parseVolumePlan({ ...PLAN, goal: "另起炉灶" });
  assert.ok(volumePlanOverlap(sameBoss, history) > 0.5);
});

test("C1 卷纲写进人物表：新人物中立，对手带议程，已有的人不重复", () => {
  const before = emptyPeople();
  before.people.push({
    name: "祁九娘", aliases: [], identity: "渡口船娘", firstTurn: 3, lastSeenTurn: 3,
    want: "", redLine: "", refusal: "", temper: "normal", mods: [], lastRiseTurn: 0, keyMoments: [],
  });
  const after = mergePlanPeople(before, parseVolumePlan(PLAN));
  assert.equal(after.people.filter((p) => p.name === "祁九娘").length, 1);
  const boss = after.people.find((p) => p.name === "霍长史");
  assert.ok(boss);
  assert.equal(boss.agenda.goal, "把矿税亏空推给何氏");
  assert.deepEqual(boss.agenda.steps, ["封账", "传唤", "栽赃"]);
});

test("C2 熟悉阶段：卷纲卡替换铺规则书那一轮，带新地点", () => {
  const s = defaultPacing(2);
  const r = beginTurn(s, { p: 0.01, turn: 2, budget: 20000, plan: parseVolumePlan(PLAN) });
  assert.equal(r.phase, "familiar");
  assert.ok(r.card.includes("渡口的水比往年低"));
  assert.ok(r.card.includes("青芜城北的旧石桥"));
  assert.equal(r.reason, "卷纲");
});

test("C2 上行每 8 轮取一条；偏离 6 轮后暂停", () => {
  const s = defaultPacing(2);
  s.phase = "rise";
  s.phaseStartTurn = 1;
  s.tensions = [3, 3];
  const r1 = beginTurn(s, { p: 0.2, turn: 9, budget: 20000, plan: parseVolumePlan(PLAN) });
  // R48：上行节拍是可选口气，渲染时统一带尾巴
  assert.ok(r1.card.startsWith("桥下捞起一只空账箱"));
  assert.ok(r1.card.includes("（如果主角眼下在做别的事，这一段可以只露个苗头，不必展开）"));
  assert.equal(r1.state.riseBeatsUsed, 1);
  const r2 = beginTurn(r1.state, { p: 0.3, turn: 10, budget: 20000, plan: parseVolumePlan(PLAN) });
  assert.notEqual(r2.reason, "卷纲");
  r1.state.offArcRounds = 6;
  const r3 = beginTurn(r1.state, { p: 0.4, turn: 17, budget: 20000, plan: parseVolumePlan(PLAN) });
  assert.notEqual(r3.reason, "卷纲");
  assert.equal(r3.state.riseBeatsUsed, 1);
});

test("C2 上行→高潮：有卷纲要 2 条节拍；撞主线可提前；p≥0.9 直接进", () => {
  const s = defaultPacing(2);
  s.phase = "rise";
  s.riseBeatsUsed = 0;
  assert.equal(nextPhase(s, { p: 0.72, turn: 20, hasPlan: true }), "rise");
  s.riseBeatsUsed = 2;
  assert.equal(nextPhase(s, { p: 0.72, turn: 20, hasPlan: true }), "climax");
  s.riseBeatsUsed = 0;
  assert.equal(nextPhase(s, { p: 0.3, turn: 20, hasPlan: true, onArc: true, actual: 6 }), "climax");
  assert.equal(nextPhase(s, { p: 0.9, turn: 20, hasPlan: true }), "climax");
  assert.equal(nextPhase(s, { p: 0.72, turn: 20, hasPlan: false }), "climax");
});

test("C3/R51 偏离计数：false 累加；单轮 true 不清零，连续 2 轮 true 才清零", () => {
  let s = defaultPacing(2);
  for (let i = 0; i < 6; i += 1) s = finishTurn(s, { onArc: false });
  assert.equal(s.offArcRounds, 6);
  s = finishTurn(s, { onArc: true });
  assert.equal(s.offArcRounds, 6);
  s = finishTurn(s, { onArc: false });
  s = finishTurn(s, { onArc: true });
  s = finishTurn(s, { onArc: true });
  assert.equal(s.offArcRounds, 0);
});

test("R48 第一轮偏离就收卷纲卡：上一段 onArc=false 时不出，哪怕 offArcRounds 还是 0", () => {
  const s = defaultPacing(2);
  s.phase = "rise";
  s.phaseStartTurn = 1;
  s.lastOnArc = false;
  s.offArcRounds = 0;
  const r = beginTurn(s, { p: 0.2, turn: 9, budget: 20000, plan: parseVolumePlan(PLAN) });
  assert.equal(r.card, undefined);
  assert.equal(r.state.riseBeatsUsed, 0);
  s.lastOnArc = true;
  const r2 = beginTurn(s, { p: 0.2, turn: 9, budget: 20000, plan: parseVolumePlan(PLAN) });
  assert.equal(r2.reason, "卷纲");
});

test("R47 通用舞台：只取通用类且都属于题材底座；没有通用项时退回该底座全部舞台", () => {
  const modern = genericStagesForBase("modern");
  assert.deepEqual(modern, ["modern", "workplace", "mystery", "school"]);
  assert.ok(!modern.includes("rural"));
  assert.ok(!modern.includes("esports"));
  for (const id of modern) {
    const st = STAGES.find((s) => s.id === id);
    assert.equal(st.base, "modern");
  }
  // 修仙底座只有修仙舞台，没有通用项 → 退回原底座
  assert.deepEqual(genericStagesForBase("cultivation"), stagesForBase("cultivation"));
  // 书上的 worldBaseId 存的是内置书 id，要归一成底座 id
  assert.equal(resolveWorldBaseId("wb-builtin-xianxia"), "cultivation");
  assert.equal(resolveWorldBaseId("cultivation"), "cultivation");
  assert.equal(resolveWorldBaseId(""), "");
});
