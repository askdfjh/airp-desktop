// 交流意愿、隐藏敌意、主要/临场角色分离、首幕收编与情感节奏防打转专项单测
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildOnstageBlock,
  collectPeople,
  emptyPeople,
  isMainPerson,
  normalizePeople,
  personScore,
  seedPeopleFromCast,
  tierOf,
} from "../src/lib/people.ts";
import { pickAgendaNames } from "../src/lib/offstage.ts";
import { defaultPacing, nextPhase } from "../src/lib/pacing.ts";
import { beginTurn, finishTurn, locationsSimilar } from "../src/lib/director.ts";
import { buildAnalyzePrompt } from "../src/lib/sceneAnalyzer.ts";
import { buildCardPrompt } from "../src/lib/randomness/cardPrompt.ts";
import { drawSession } from "../src/lib/randomness/draw.ts";
import { renderSketch } from "../src/lib/randomness/skeleton.ts";
import { temperForPersona } from "../src/lib/randomness/personaPool.ts";

test("主要角色与临场配角分离：角色池标 main 并按槽位与性格基因定脾气，临场新人标 minor", () => {
  // 临场收进的陌生人默认 minor
  const step1 = collectPeople([], ["前台小周", "沈砚"], 1);
  assert.equal(isMainPerson(step1.people.find((p) => p.name === "前台小周")), false);
  assert.equal(isMainPerson(step1.people.find((p) => p.name === "沈砚")), false);

  // 首幕后角色池收编「沈砚」到 love_lead 槽位 + 新增「周叙」：两者都成为 main
  const seeded = seedPeopleFromCast(
    { ...emptyPeople(), people: step1.people },
    [
      {
        name: "沈砚",
        identity: "项目组技术负责人",
        goal: "把核心模块按期落地",
        redLine: "不接受无理甩锅",
        refusalStyle: "淡淡顶回",
        slot: "love_lead",
        temper: temperForPersona({ categoryIndex: 7 }),
      },
      {
        name: "周叙",
        identity: "合租楼下咖啡店老板",
        goal: "攒够二店启动资金",
        redLine: "不借高利贷",
        refusalStyle: "笑着岔开话题",
        slot: "confidant",
        temper: temperForPersona({ categoryIndex: 6 }),
      },
    ],
    1,
    "romance",
  );
  const shen = seeded.people.find((p) => p.name === "沈砚");
  const zhou = seeded.people.find((p) => p.name === "周叙");
  const minor = seeded.people.find((p) => p.name === "前台小周");
  assert.equal(isMainPerson(shen), true);
  assert.equal(shen.slot, "love_lead");
  assert.equal(shen.temper, "hard", "C7 高冷基因映射为 hard");
  assert.equal(personScore(shen), 28, "高冷 love_lead 初始意愿克制在 28 客套");
  assert.equal(isMainPerson(zhou), true);
  assert.equal(zhou.temper, "easy", "C6 鲜活烟火映射为 easy");
  assert.equal(personScore(zhou), 34);
  assert.equal(isMainPerson(minor), false, "未被收编的临场路人仍保持 minor");
});

test("首幕正文对齐提示：传入 firstTurnBody 时要求优先收编首幕已出场角色", () => {
  const draw = drawSession({ stageId: "romance", castPack: "romance", seed: "t1-align" });
  const prompt = buildCardPrompt(draw, renderSketch(draw), {
    genre: "情感",
    firstTurnBody: "落地窗外雨势渐大，项目经理沈砚把方案推到桌边，抬眼看了你一眼。",
  });
  assert.match(prompt.user, /【首幕已出场正文（必须对齐）】/);
  assert.match(prompt.user, /沈砚/);
  assert.match(prompt.user, /原样保留他们在首幕中已经出现的姓名/);
});

test("情感题材熟悉阶段缩短：满 6 轮或满 3 轮且已有主要角色进入接话即转入上行", () => {
  const s = defaultPacing(1);
  assert.equal(nextPhase(s, { p: 0.02, turn: 3, castPack: "romance", engaged: false }), "familiar");
  assert.equal(nextPhase(s, { p: 0.02, turn: 3, castPack: "romance", engaged: true }), "rise");
  assert.equal(nextPhase(s, { p: 0.02, turn: 6, castPack: "romance", engaged: false }), "rise");
  // 非情感题材保持原节奏（第 6 轮低进度仍在熟悉）
  assert.equal(nextPhase(s, { p: 0.02, turn: 6, castPack: "power", engaged: true }), "familiar");
});

test("模糊地点相似性判定：同一会议室/办公室的不同修饰词仍计原地打转", () => {
  assert.equal(locationsSimilar("公司三楼会议室", "会议室白板旁"), true);
  assert.equal(locationsSimilar("星海科技设计部工位", "设计部工位前"), true);
  assert.equal(locationsSimilar("公司三楼会议室", "街角深夜大排档"), false);

  let s = defaultPacing(1);
  s = finishTurn(s, { location: "星海科技三楼会议室", tension: 1 });
  s = finishTurn(s, { location: "会议室长桌旁", tension: 1 });
  s = finishTurn(s, { location: "公司会议室白板前", tension: 1 });
  assert.equal(s.stuckRounds, 2);
});

test("熟悉阶段第 2 轮即可优先带出未登场的核心主要角色，不再被陌生人话术或背景条目饿死", () => {
  const s = defaultPacing(1);
  const res = beginTurn(s, {
    p: 0.01,
    turn: 2,
    budget: 100_000,
    castPack: "romance",
    worldEntries: [{ id: "e1", title: "城市商圈", content: "热闹街区" }],
    castCandidates: [{ name: "沈砚", identity: "急诊科住院医", want: "熬过轮转考核", slot: "love_lead" }],
  });
  assert.equal(res.reason, "熟悉阶段");
  assert.match(res.card, /沈砚/);
  assert.match(res.card, /急诊科住院医/);
});

test("回避节拍卡：1v1 独处跌入回避时顺势切时间/转场，多人场景则自然避开或冷处理", () => {
  const s = { ...defaultPacing(1), phase: "rise", phaseStartTurn: 1, tensions: [2, 2] };
  const solo = beginTurn(s, {
    p: 0.2,
    turn: 6,
    budget: 100_000,
    awayEvents: [{ name: "沈砚", reason: "因方案争执", solo: true }],
  });
  assert.equal(solo.reason, "回避");
  assert.match(solo.card, /切过时间或转场/);

  const multi = beginTurn(s, {
    p: 0.2,
    turn: 6,
    budget: 100_000,
    awayEvents: [{ name: "沈砚", reason: "因方案争执", solo: false }],
  });
  assert.equal(multi.reason, "回避");
  assert.match(multi.card, /先行避开几轮|冷处理/);
});

test("议程候选按隐藏敌意列与主要角色排序，不再依赖旧档位", () => {
  const people = normalizePeople({
    people: [
      { name: "林师姐", role: "main", baseWillingness: 75, hostility: "hidden_hostile", want: "抢走核心名额", lastSeenTurn: 5 },
      { name: "路人丙", role: "minor", baseWillingness: 25, hostility: "none", want: "买菜", lastSeenTurn: 6 },
      { name: "陈经理", role: "main", baseWillingness: 50, hostility: "hostile", want: "把主角踢出项目", lastSeenTurn: 4 },
    ],
  }).people;
  const picked = pickAgendaNames(people, { phase: "rise", turn: 8 });
  assert.equal(picked[0], "陈经理", "明面敌对优先");
  assert.equal(picked[1], "林师姐", "高意愿暗中敌意紧随其后");
});

test("推荐分化提示词：注入题材、主要角色表面意愿与停滞提醒，绝不泄露隐藏敌意", () => {
  const prompt = buildAnalyzePrompt("两人在会议室对着白板改完了第三稿。", "初入职场", false, false, false, undefined, false, null, {
    genre: "情感",
    castPack: "romance",
    activeMainPeople: [
      { name: "沈砚", tier: "接话" },
      { name: "林薇", tier: "回避", away: true },
    ],
    stuckRounds: 3,
  });
  assert.match(prompt, /【推荐语境】/);
  assert.match(prompt, /沈砚（交流意愿：接话）/);
  assert.match(prompt, /林薇（交流意愿：回避，正在回避中勿硬缠）/);
  assert.match(prompt, /连续停留 3 轮/);
  assert.match(prompt, /推进或干脆收尾当前事务/);
  assert.match(prompt, /推进时间或切换场景/);
  assert.doesNotMatch(prompt, /hidden_hostile|暗中敌意/);
});

test("高冷角色进入上心后在场提示注明「仅对主角破例多言」且归来后保留记忆不失忆", () => {
  const state = normalizePeople({
    people: [
      {
        name: "沈砚",
        role: "main",
        temper: "hard",
        baseWillingness: 68,
        want: "稳住项目节奏",
        returnedAtTurn: 10,
        awayReason: "方案分歧冷场",
      },
    ],
  });
  const block = buildOnstageBlock(state, ["沈砚"], [], 5, null, 11);
  assert.match(block, /交流意愿：上心/);
  assert.match(block, /仅对主角破例多言|只是对主角破例多言/);
  assert.match(block, /方案分歧冷场/);
  assert.match(block, /并未失忆/);
  assert.equal(tierOf(state.people[0]), "上心");
});
