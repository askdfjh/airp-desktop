import { test } from "node:test";
import assert from "node:assert/strict";
import { defaultPacing } from "../src/lib/pacing.ts";
import { seedStageState } from "../src/lib/randomness/stageState.ts";
import { drawSession } from "../src/lib/randomness/draw.ts";
import {
  ACTIVE_GAP,
  FAMILIAR_GAP,
  FAMILIAR_PROB,
  STAGE_TEMPLATES,
  eventProbability,
  isDailyEntry,
  minEventGap,
  pickWorldEvent,
  shuffle,
} from "../src/lib/worldPulse.ts";

const rngOf = (v) => () => v;

function entry(id, opts = {}) {
  return {
    id,
    uid: 1,
    category: opts.category ?? "风俗",
    title: opts.title ?? id,
    key: opts.key ?? [],
    keysecondary: [],
    content: opts.content ?? `${id}的设定内容`,
    constant: opts.constant ?? false,
    selective: false,
    order: 0,
    position: "system",
    insertionDepth: 4,
    disable: opts.disable ?? false,
    createdAt: 0,
    updatedAt: 0,
  };
}

function stage() {
  const draw = drawSession({ seed: "pulse-stage", stageId: "silver" });
  return { ...seedStageState(draw), chips: ["一份体检报告", "老同事的人情"] };
}

function baseState(extra = {}) {
  return { ...defaultPacing(1), ...extra };
}

function pick(input) {
  return pickWorldEvent({
    turn: 1,
    phase: "rise",
    flatRounds: 2,
    enabled: true,
    ...input,
  });
}

test("概率序列 0.2 / 0.35 / 0.5 / 0.65 / 0.8 封顶", () => {
  assert.equal(eventProbability("rise", 0), 0);
  assert.equal(eventProbability("rise", 1), 0);
  assert.equal(eventProbability("rise", 2), 0.2);
  assert.equal(eventProbability("rise", 3), 0.35);
  assert.equal(eventProbability("rise", 4), 0.5);
  assert.equal(eventProbability("rise", 5), 0.65);
  assert.equal(eventProbability("rise", 6), 0.8);
  assert.equal(eventProbability("climax", 9), 0.8);
  assert.equal(eventProbability("resolve", 9), 0);
});

test("各阶段规则：熟悉 0.15、上行 / 高潮要平淡、收束不出", () => {
  assert.equal(eventProbability("familiar", 0), FAMILIAR_PROB);
  assert.equal(eventProbability("familiar", 9), FAMILIAR_PROB);
  assert.equal(minEventGap("familiar"), FAMILIAR_GAP);
  assert.equal(minEventGap("rise"), ACTIVE_GAP);
  assert.equal(minEventGap("climax"), ACTIVE_GAP);

  const calm = pick({ phase: "rise", flatRounds: 1, stage: stage(), rng: rngOf(0) });
  assert.equal(calm.fired, false);
  assert.equal(calm.blocked, "calm");

  const resolve = pick({ phase: "resolve", flatRounds: 9, stage: stage(), rng: rngOf(0) });
  assert.equal(resolve.fired, false);
  assert.equal(resolve.blocked, "resolve");
});

test("掷出的随机数不大于概率才出事件", () => {
  const missed = pick({ turn: 5, phase: "rise", flatRounds: 2, stage: stage(), rng: rngOf(0.2) });
  assert.equal(missed.fired, false);
  assert.equal(missed.blocked, "roll");
  assert.equal(missed.roll, 0.2);
  const hit = pick({ turn: 5, phase: "rise", flatRounds: 2, stage: stage(), rng: rngOf(0.19) });
  assert.equal(hit.fired, true);
  assert.ok(hit.line);
});

test("太激烈当轮不出", () => {
  const r = pick({ turn: 5, phase: "rise", flatRounds: 3, hot: true, stage: stage(), rng: rngOf(0) });
  assert.equal(r.fired, false);
  assert.equal(r.blocked, "hot");
});

test("收束不出新事件", () => {
  const r = pick({ turn: 9, phase: "resolve", flatRounds: 5, stage: stage(), rng: rngOf(0) });
  assert.equal(r.line, undefined);
  assert.equal(r.blocked, "resolve");
});

test("最少间隔：熟悉 4 轮、上行 / 高潮 3 轮", () => {
  const familiar = pick({ state: baseState({ lastEventTurn: 5 }), turn: 8, phase: "familiar", flatRounds: 0, stage: stage(), rng: rngOf(0) });
  assert.equal(familiar.blocked, "gap");
  const familiarOk = pick({ state: baseState({ lastEventTurn: 5 }), turn: 9, phase: "familiar", flatRounds: 0, stage: stage(), rng: rngOf(0) });
  assert.equal(familiarOk.fired, true);

  const rise = pick({ state: baseState({ lastEventTurn: 5 }), turn: 7, phase: "rise", flatRounds: 2, stage: stage(), rng: rngOf(0) });
  assert.equal(rise.blocked, "gap");
  const riseOk = pick({ state: baseState({ lastEventTurn: 5 }), turn: 8, phase: "rise", flatRounds: 2, stage: stage(), rng: rngOf(0) });
  assert.equal(riseOk.fired, true);
});

test("出中后平淡计数清零，并记下轮次与来源", () => {
  const r = pick({ turn: 5, phase: "rise", flatRounds: 4, stage: stage(), rng: rngOf(0) });
  assert.equal(r.fired, true);
  assert.equal(r.state.flatRounds, 0);
  assert.equal(r.state.lastEventTurn, 5);
  assert.equal(r.state.lastSource, r.source);
  assert.ok(r.state.activeLine.length > 0);
  assert.equal(r.state.activeUntilTurn, 6);
});

test("事件持续 2 轮，第二轮写「仍在发酵」", () => {
  const first = pick({ turn: 5, phase: "rise", flatRounds: 3, stage: stage(), rng: rngOf(0) });
  assert.equal(first.fired, true);
  const second = pickWorldEvent({
    state: first.state,
    turn: 6,
    phase: "rise",
    flatRounds: 0,
    enabled: true,
    stage: stage(),
    rng: rngOf(0),
  });
  assert.equal(second.fired, false);
  assert.equal(second.fermenting, true);
  assert.ok(second.line.startsWith("仍在发酵："));
  assert.ok(second.line.includes(first.state.activeLine));
  // 发酵只写一轮，第三轮回到正常判定
  const third = pickWorldEvent({
    state: second.state,
    turn: 7,
    phase: "rise",
    flatRounds: 2,
    enabled: true,
    stage: stage(),
    rng: rngOf(0),
  });
  assert.equal(third.fermenting, false);
  assert.equal(third.blocked, "gap");
});

test("来源优先级：浮出的议程优先，其次局势 / 规则书轮流", () => {
  const agenda = [{ name: "赵德贵", goal: "把账本攥在手里", move: "托人查了账目", surfaced: true }];
  const withAgenda = pick({ turn: 5, phase: "rise", flatRounds: 2, agenda, stage: stage(), book: { entries: [entry("b1")] }, rng: rngOf(0) });
  assert.equal(withAgenda.source, "agenda");
  assert.equal(withAgenda.surfacedName, "赵德贵");
  assert.ok(withAgenda.line.includes("赵德贵"));

  // 让步卡点了这个人：事件不能再用他做来源
  const avoided = pick({
    turn: 5,
    phase: "rise",
    flatRounds: 2,
    agenda,
    avoidNames: ["赵德贵"],
    stage: stage(),
    rng: rngOf(0),
  });
  assert.notEqual(avoided.source, "agenda");
  assert.equal(avoided.source, "stage");

  const bookFirst = pick({
    state: baseState({ lastSource: "stage" }),
    turn: 5,
    phase: "rise",
    flatRounds: 2,
    stage: stage(),
    book: { entries: [entry("b1")] },
    rng: rngOf(0),
  });
  assert.equal(bookFirst.source, "book");

  const stageFirst = pick({
    state: baseState({ lastSource: "book" }),
    turn: 5,
    phase: "rise",
    flatRounds: 2,
    stage: stage(),
    book: { entries: [entry("b1")] },
    rng: rngOf(0),
  });
  assert.equal(stageFirst.source, "stage");
});

test("局势 / 规则书都没有就空转，不硬凑", () => {
  const r = pick({ turn: 5, phase: "rise", flatRounds: 2, stage: null, book: { entries: [] }, rng: rngOf(0) });
  assert.equal(r.fired, false);
  assert.equal(r.blocked, "empty");
});

test("局势模板 12 句，资源 / 压力 / 筹码各 4 句，每句都标类型", () => {
  assert.equal(STAGE_TEMPLATES.length, 12);
  for (const prefix of ["r", "p", "c"]) {
    const group = STAGE_TEMPLATES.filter((t) => t.id.startsWith(prefix));
    assert.equal(group.length, 4);
    assert.equal(group.filter((t) => t.kind === "daily").length, 2);
    assert.equal(group.filter((t) => t.kind === "trouble").length, 2);
  }
  for (const t of STAGE_TEMPLATES) {
    assert.ok(t.kind === "daily" || t.kind === "trouble");
    assert.ok(t.build({ currency: "退休金", tightest: "体检名额", chip: "一份报告" }).length > 0);
  }
});

test("熟悉阶段只出日常（局势模板也一样）", () => {
  // 只有麻烦类可渲染的局势：筹码与压力都空，麻烦模板无法渲染时也不该硬出
  const s = { ...stage(), currency: "", pressureNotes: [], chips: ["一枚旧钥匙"] };
  for (const v of [0, 0.1, 0.3, 0.5, 0.7, 0.9]) {
    const r = pick({ turn: 1, phase: "familiar", flatRounds: 0, stage: s, rng: rngOf(v) });
    if (r.fired) assert.equal(r.kind, "daily");
    else assert.ok(["roll", "empty"].includes(r.blocked));
  }
});

test("熟悉阶段只抽日常 / 信息类规则书条目", () => {
  const book = {
    entries: [
      entry("t1", { category: "功法", title: "御剑诀" }),
      entry("d1", { category: "风俗", title: "山门早课" }),
    ],
  };
  for (let i = 0; i < 8; i++) {
    const r = pick({ turn: 1 + i * 10, phase: "familiar", flatRounds: 0, book, rng: rngOf(0.05) });
    assert.equal(r.fired, true, `第 ${i} 次应该出事件`);
    assert.equal(r.source, "book");
    assert.ok(r.line.includes("山门早课"));
  }
  assert.equal(isDailyEntry({ category: "地点", title: "剑冢" }), true);
  assert.equal(isDailyEntry({ category: "功法", title: "御剑诀" }), false);
});

test("规则书洗牌抽，抽完重洗", () => {
  const book = { entries: [entry("a", { category: "风俗" }), entry("b", { category: "风俗" })] };
  const first = pick({ turn: 1, phase: "familiar", flatRounds: 0, book, rng: rngOf(0) });
  assert.equal(first.fired, true);
  assert.equal(first.state.deck.length, 1);
  const second = pick({ state: first.state, turn: 10, phase: "familiar", flatRounds: 0, book, rng: rngOf(0) });
  assert.equal(second.fired, true);
  assert.equal(second.state.deck.length, 0);
  assert.notEqual(second.source, undefined);
  const titles = new Set([first.line, second.line]);
  assert.equal(titles.size, 2, "两轮应该分别抽到不同条目");
  // 抽完重洗：第三轮还能抽到
  const third = pick({ state: second.state, turn: 20, phase: "familiar", flatRounds: 0, book, rng: rngOf(0) });
  assert.equal(third.fired, true);
  assert.equal(third.state.deck.length, 1);
});

test("requires 不满足就放回牌底，满足后才抽得出来", () => {
  const book = { entries: [entry("p1", { category: "地点", title: "剑冢", key: ["剑冢"] })] };
  const unmet = pick({ turn: 1, phase: "familiar", flatRounds: 0, book, rng: rngOf(0) });
  assert.equal(unmet.fired, false);
  assert.equal(unmet.blocked, "empty");
  assert.deepEqual(unmet.state.deck, ["p1"]);

  const met = pick({
    state: unmet.state,
    turn: 2,
    phase: "familiar",
    flatRounds: 0,
    book,
    location: "剑冢",
    rng: rngOf(0),
  });
  assert.equal(met.fired, true);
  assert.ok(met.line.includes("剑冢"));
});

test("本轮关键词已命中的条目跳过", () => {
  const book = { entries: [entry("loc", { category: "地点", title: "剑冢", key: ["剑冢"] })] };
  const skipped = pick({
    turn: 1,
    phase: "familiar",
    flatRounds: 0,
    book,
    recentText: "他们一路走进剑冢深处。",
    rng: rngOf(0),
  });
  assert.equal(skipped.fired, false);
  assert.deepEqual(skipped.state.deck, ["loc"]);
});

test("开关关掉：不出事件，也不留发酵尾巴", () => {
  const r = pick({
    state: baseState({ activeUntilTurn: 9, activeLine: "【局势·资源】旧事" }),
    turn: 5,
    phase: "rise",
    flatRounds: 5,
    enabled: false,
    stage: stage(),
    rng: rngOf(0),
  });
  assert.equal(r.fired, false);
  assert.equal(r.blocked, "off");
  assert.equal(r.line, undefined);
  assert.equal(r.state.activeLine, "");
});

test("固定 rng 下序列稳定", () => {
  const book = {
    entries: [
      entry("x1", { category: "风俗" }),
      entry("x2", { category: "典故" }),
      entry("x3", { category: "物产" }),
    ],
  };
  const run = () => {
    let state = baseState();
    const out = [];
    let turn = 1;
    while (turn <= 40) {
      const r = pick({ state, turn, phase: "rise", flatRounds: 3, book, stage: null, rng: rngOf(0.05) });
      state = r.state;
      if (r.line) out.push(`${turn}:${r.line}`);
      turn += 1;
    }
    return out;
  };
  assert.deepEqual(run(), run());
  assert.ok(run().length > 0);
});

test("洗牌本身在固定 rng 下稳定", () => {
  assert.deepEqual(shuffle(["a", "b", "c", "d"], rngOf(0)), ["b", "c", "d", "a"]);
  assert.deepEqual(shuffle(["a", "b", "c", "d"], rngOf(0)), shuffle(["a", "b", "c", "d"], rngOf(0)));
});

test("事件原文克制：带可用提示，不写成天降大祸", () => {
  const r = pick({ turn: 5, phase: "rise", flatRounds: 2, stage: stage(), rng: rngOf(0) });
  assert.equal(r.fired, true);
  assert.ok(r.line.includes("（本段内自然带出这个苗头或风声，不需强行打断主角当前动作）"));
  assert.ok(!/毁灭|末日|全军覆没/.test(r.line));
});

test("熟悉阶段空档保底：前 2 轮 0.15，第 3 轮起每轮 +0.15，封顶 0.75", () => {
  // gap = 距上次事件（或开局）过了几轮
  const seq = [0, 1, 2, 3, 4, 5, 6, 7, 12].map((gap) => eventProbability("familiar", 0, gap));
  assert.deepEqual(seq, [0.15, 0.15, 0.15, 0.3, 0.45, 0.6, 0.75, 0.75, 0.75]);
  // 上行 / 高潮不受空档参数影响
  assert.equal(eventProbability("rise", 2, 9), 0.2);
});

test("熟悉阶段空档：真正掷骰时按递增概率命中，仍受 4 轮冷却", () => {
  // 第 1、2 轮仍按 15%：0.2 掷不中
  const early = pick({ state: baseState(), turn: 2, phase: "familiar", flatRounds: 0, stage: stage(), rng: rngOf(0.2) });
  assert.equal(early.blocked, "roll");
  assert.equal(early.probability, 0.15);
  // 第 3 轮空档 3 轮 → 0.3，0.2 掷中
  const mid = pick({ state: baseState(), turn: 3, phase: "familiar", flatRounds: 0, stage: stage(), rng: rngOf(0.2) });
  assert.equal(mid.probability, 0.3);
  assert.equal(mid.fired, true);
  // 出中之后冷却仍生效：第 5 轮（发酵已结束）直接 blocked gap，不再掷
  const cool = pick({ state: mid.state, turn: 5, phase: "familiar", flatRounds: 0, stage: stage(), rng: rngOf(0) });
  assert.equal(cool.blocked, "gap");
  // 冷却过后空档已 4 轮 → 0.45，也不再退回 0.15
  const after = pick({ state: mid.state, turn: 7, phase: "familiar", flatRounds: 0, stage: stage(), rng: rngOf(0.5) });
  assert.equal(after.probability, 0.45);
  assert.equal(after.fired, false);
});

test("模块4：情感套系的世界事件使用情感氛围模板，不出现问价/手里有货/提防先动手与绝对词", () => {
  const romDraw = drawSession({ seed: "pulse-rom", stageId: "romance", channel: "female" });
  const romStage = seedStageState(romDraw);
  const banned = ["问了一句价", "手里有货", "提防别人先动手", "老规矩不再算数", "不得不", "必须", "绝不", "永远"];
  let state = baseState();
  let fired = 0;
  for (let i = 0; i < 12; i++) {
    const r = pick({ state, turn: 1 + i * 5, phase: "rise", flatRounds: 3, stage: romStage, actors: ["沈知行"], rng: rngOf(0.05) });
    state = r.state;
    if (r.fired && r.line) {
      fired++;
      assert.ok(r.line.includes("【氛围·"), `情感事件应走氛围模板：${r.line}`);
      for (const word of banned) assert.ok(!r.line.includes(word), `情感事件含禁用词「${word}」：${r.line}`);
    }
  }
  assert.ok(fired >= 6, `情感事件触发过少：${fired}`);
});
