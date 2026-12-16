import { test } from "node:test";
import assert from "node:assert/strict";
import { beginTurn, finishTurn } from "../src/lib/director.ts";
import { defaultPacing, nextPhase } from "../src/lib/pacing.ts";
import {
  buildVolumePlanPrompt,
  mergePlanPeople,
  parseVolumePlan,
  volumePlanOverlap,
} from "../src/services/volumePlan.ts";
import { decideOnArc } from "../src/lib/arcWatch.ts";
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

test("卷纲按套系分层：情感/日常松绑强制反派、允许关键人物跨卷延续且不造空名占位人", () => {
  // 1. 情感/日常允许无 antagonist，权谋/默认仍要求有对手
  const noBossRaw = {
    goal: "在异地调动前把彼此心意和未来安排说清楚",
    newPlace: "临江旧书店二楼",
    newPeople: [],
    antagonist: { name: "", goal: "", steps: [] },
    beats: {
      familiar: "雨夜两人在书店躲雨聊起调动通知",
      rise: ["一次错过的晚餐让误会悄悄升温", "共同收拾旧物时翻出当年约定"],
      climax: "出发前夜在站台挑明心意与约定",
      resolve: "各自带走半张纪念车票",
    },
    avoid: ["不要再写无故冷战"],
  };
  assert.equal(parseVolumePlan(noBossRaw), null, "默认权谋模式仍要求有对手");
  const romPlan = parseVolumePlan(noBossRaw, { castPack: "romance" });
  assert.ok(romPlan, "情感模式应允许无反派卷纲");
  assert.equal(romPlan.antagonist.name, "");
  assert.ok(parseVolumePlan(noBossRaw, { castPack: "life" }), "日常模式应允许无反派卷纲");

  // 2. 支持中文中性键名「关键人物」
  const keyPersonPlan = parseVolumePlan(
    {
      目标: "一起撑过工作室第一次大展",
      新地点: "城西创意园展厅",
      关键人物: { 名字: "沈知行", 诉求: "守住原创设计不向甲方妥协", 步骤: ["改稿", "谈条件"] },
      节拍: { 高潮: "开幕前夜一起赶出最终方案" },
    },
    { castPack: "romance" },
  );
  assert.ok(keyPersonPlan);
  assert.equal(keyPersonPlan.antagonist.name, "沈知行");

  // 3. mergePlanPeople：无对手时不插空名人物；有关键人物时不打「本卷对手」标签
  const afterEmpty = mergePlanPeople(emptyPeople(), romPlan, "romance");
  assert.equal(afterEmpty.people.length, 0, "空 antagonist 不应往人物表塞入空名角色");
  const afterKey = mergePlanPeople(emptyPeople(), keyPersonPlan, "romance");
  const focal = afterKey.people.find((p) => p.name === "沈知行");
  assert.ok(focal);
  assert.equal(focal.identity, "本卷关键人物");
  assert.deepEqual(focal.agenda?.steps, ["改稿", "谈条件"]);

  // 4. 情感套系允许同一核心人物跨卷推进不同阶段，不因人物同名直接判 0.8 重复
  const romHistory = [
    { no: 1, goal: "初识磨合与试探分寸", antagonists: ["沈知行"], places: ["老城咖啡馆"], climax: "雨夜撑伞送回", ending: "完" },
  ];
  assert.ok(volumePlanOverlap(keyPersonPlan, romHistory, "romance") <= 0.5, "情感续卷延续同一核心人物不应判重复");
  assert.ok(volumePlanOverlap(keyPersonPlan, romHistory, "power") > 0.5, "权谋续卷复用同一对手仍判重复");

  // 5. decideOnArc 在无 antagonist 的情感卷里仍可靠地点/目标判定主线
  const arcHit = decideOnArc({
    modelOnArc: true,
    location: "临江旧书店",
    playerInput: "和他聊异地调动的事",
    castNames: ["沈知行"],
    arc: romPlan,
  });
  assert.equal(arcHit.onArc, true);
  assert.equal(arcHit.hits.location, true);
  assert.equal(arcHit.hits.antagonist, false);

  // 6. 情感卷纲提示词不出现「越高越危险」与强造反派要求
  const romPrompt = buildVolumePlanPrompt({
    volume: 3,
    archive: "第一卷两人渐生默契。",
    unfinished: "",
    history: romHistory,
    mode: "next",
    castPack: "romance",
    stageSummary: "现代情感（核心牵绊「默契与分寸」正在磨合；现实顾虑「彼此节奏不同步」隐约浮现）",
  });
  assert.ok(!romPrompt.user.includes("越高越危险"), "情感卷纲提示词不应出现「越高越危险」");
  assert.ok(romPrompt.system.includes("不需要硬造反派"), "情感卷纲提示词应明确不需要硬造反派");
  assert.ok(romPrompt.user.includes("【当前舞台氛围】"));
  assert.ok(romPrompt.user.includes("关键人物=沈知行"));
});
