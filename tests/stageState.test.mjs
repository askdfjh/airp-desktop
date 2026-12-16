import { test } from "node:test";
import assert from "node:assert/strict";
import { drawSession } from "../src/lib/randomness/draw.ts";
import {
  seedStageState,
  buildStageAnchor,
  buildStageStatePrompt,
  parseStageDiff,
  applyStageDiff,
  refreshStageState,
  formatStageOpeningBrief,
  formatStageBackgroundBrief,
  CHIP_LIMIT,
} from "../src/lib/randomness/stageState.ts";

test("开局局势来自抽到的舞台，资源与压力从中位起步", () => {
  const draw = drawSession({ seed: "state-1" });
  const state = seedStageState(draw, 1000);
  assert.equal(state.stageId, draw.stage.id);
  assert.equal(state.stageLabel, draw.stage.label);
  assert.equal(state.currency, draw.stage.currency);
  assert.equal(state.resource, 50);
  assert.equal(state.pressure, 50);
  assert.ok(state.pressureNotes.length > 0);
  assert.ok(state.chips.length <= 2);
  assert.equal(state.updatedAt, 1000);
});

test("锚点写清资源档位、最紧的压力与筹码，并带一致性要求", () => {
  const draw = drawSession({ seed: "state-2", stageId: "cyber" });
  const state = seedStageState(draw);
  const anchor = buildStageAnchor(state);
  assert.ok(anchor.includes("【局势】"));
  assert.ok(anchor.includes(draw.stage.currency));
  assert.ok(anchor.includes("50/100"));
  assert.ok(anchor.includes("要求："));
  assert.ok(anchor.length <= 240);
});

test("没有筹码时锚点也不空转", () => {
  const draw = drawSession({ seed: "state-3", stageId: "cyber" });
  const state = { ...seedStageState(draw), chips: [] };
  const anchor = buildStageAnchor(state);
  assert.ok(anchor.includes("手里暂时没有可动的东西"));
});

test("刷新提示词只要求 diff，不问绝对值", () => {
  const draw = drawSession({ seed: "state-5", stageId: "silver" });
  const state = seedStageState(draw);
  const prompt = buildStageStatePrompt(state, "他把体检报告收进抽屉。");
  assert.ok(prompt.system.includes("resourceDelta"));
  assert.ok(prompt.system.includes("-15 到 15"));
  assert.ok(prompt.user.includes("50/100"));
  assert.ok(prompt.user.includes("他把体检报告收进抽屉。"));
});

test("解析 diff：多余字段丢弃，非法值忽略", () => {
  const parsed = parseStageDiff(
    '```json\n{"resourceDelta":-8,"pressureDelta":"高","chipsAdd":["一枚印章"],"nonsense":1}\n```',
  );
  assert.equal(parsed.error, undefined);
  assert.equal(parsed.diff.resourceDelta, -8);
  assert.equal(parsed.diff.pressureDelta, undefined);
  assert.deepEqual(parsed.diff.chipsAdd, ["一枚印章"]);
  assert.equal("nonsense" in parsed.diff, false);
});

test("没有可用 diff 时不改动状态", () => {
  assert.equal(parseStageDiff("{}").diff, undefined);
  assert.equal(parseStageDiff("这不是 JSON").error.length > 0, true);
});

test("合并夹取：单轮不超过 ±15，总量落在 0-100，筹码最多 3 条且不重复", () => {
  const draw = drawSession({ seed: "state-6", stageId: "cyber" });
  const base = { ...seedStageState(draw), resource: 90, pressure: 5, chips: ["旧钥匙"] };
  const next = applyStageDiff(base, { resourceDelta: 99, pressureDelta: -99, chipsAdd: ["旧钥匙", "账本", "门禁卡"] }, 2000);
  assert.equal(next.resource, 100);
  assert.equal(next.pressure, 0);
  assert.equal(next.chips.includes("旧钥匙"), true);
  assert.equal(next.chips.length, CHIP_LIMIT);
  assert.equal(next.updatedAt, 2000);
});

test("筹码失效按逐字匹配移除", () => {
  const draw = drawSession({ seed: "state-7", stageId: "cyber" });
  const base = { ...seedStageState(draw), chips: ["一份体检报告", "老同事的一通电话"] };
  const next = applyStageDiff(base, { chipsLose: ["一份体检报告"] });
  assert.deepEqual(next.chips, ["老同事的一通电话"]);
});

test("什么都没变时不落库", async () => {
  const draw = drawSession({ seed: "state-8", stageId: "cyber" });
  const state = seedStageState(draw);
  let saved = 0;
  const result = await refreshStageState({
    state,
    recentText: "他们只是聊了几句天气。",
    complete: async () => "{}",
    save: async () => {
      saved += 1;
    },
  });
  assert.equal(result.changed, false);
  assert.equal(saved, 0);
});

test("刷新成功后落库并带回新状态", async () => {
  const draw = drawSession({ seed: "state-9", stageId: "silver" });
  const state = { ...seedStageState(draw), chips: [] };
  let savedState = null;
  const result = await refreshStageState({
    state,
    recentText: "他掏钱办了住院手续。",
    complete: async () => '{"resourceDelta":-10,"pressureDelta":8,"chipsAdd":["住院单据"]}',
    save: async (next) => {
      savedState = next;
    },
  });
  assert.equal(result.changed, true);
  assert.equal(savedState.resource, 40);
  assert.equal(savedState.pressure, 58);
  assert.deepEqual(savedState.chips, ["住院单据"]);
});

test("刷新型号失败不动状态，只带回错误", async () => {
  const draw = drawSession({ seed: "state-10", stageId: "cyber" });
  const state = seedStageState(draw);
  const result = await refreshStageState({
    state,
    recentText: "…",
    complete: async () => {
      throw new Error("网络断了");
    },
    save: async () => {},
  });
  assert.equal(result.changed, false);
  assert.equal(result.state, state);
  assert.ok(result.error.includes("网络断了"));
});

test("开局硬约束把舞台、压力与筹码写进系统提示", () => {
  const draw = drawSession({ seed: "state-11", stageId: "cyber" });
  const brief = formatStageOpeningBrief(draw);
  assert.ok(brief.includes("【本次舞台·硬约束】"));
  assert.ok(brief.includes(draw.stage.label));
  assert.ok(brief.includes(draw.stage.currency));
  assert.ok(brief.includes(draw.stage.pressures[0]));
  assert.ok(brief.includes("第一幕必须落在这个舞台的具体资源与压力上"));
});

test("模块4：seedStageState 按 seed 洗牌压力与焦点，不再永远固定取第 0 条", () => {
  const firstPressures = new Set();
  const chipPairs = new Set();
  for (let i = 0; i < 40; i++) {
    const draw = drawSession({ seed: `shuffle-rom-${i}`, stageId: "romance", channel: "female" });
    const state = seedStageState(draw);
    assert.equal(state.castPack, "romance");
    firstPressures.add(state.pressureNotes[0]);
    chipPairs.add(state.chips.join("|"));
  }
  assert.ok(firstPressures.size >= 4, `压力洗牌不足：${firstPressures.size}`);
  assert.ok(chipPairs.size >= 6, `焦点洗牌不足：${chipPairs.size}`);
});

test("模块4：情感与日常锚点、刷新提示与开局背景不出现生存压力/筹码/可交易东西（含跨底座覆写）", () => {
  for (const cfg of [{ stageId: "romance" }, { stageId: "zhaidou", castPack: "romance" }]) {
    const draw = drawSession({ seed: `m4-rom-${cfg.stageId}`, ...cfg });
    const state = seedStageState(draw);
    const anchor = buildStageAnchor(state);
    const prompt = buildStageStatePrompt(state, "两人沿着江边慢慢走了两圈。");
    const openBrief = formatStageOpeningBrief(draw);
    const bgBrief = formatStageBackgroundBrief(draw, state);
    const all = [anchor, prompt.system, prompt.user, openBrief, bgBrief].join("\n");
    assert.ok(anchor.includes("【氛围】"));
    assert.ok(openBrief.includes(state.pressureNotes[0]), "开局设定应包含本局主顾虑");
    for (const chip of state.chips) assert.ok(openBrief.includes(chip), `开局设定应包含本局牵动：${chip}`);
    for (const bad of ["生存压力", "场上筹码", "可交易东西", "经济或权力设定", "可动筹码"]) {
      assert.ok(!all.includes(bad), `情感向仍含高危商战词「${bad}」`);
    }
  }

  const lifeDraw = drawSession({ seed: "m4-life", stageId: "school" });
  const lifeState = seedStageState(lifeDraw);
  const lifeAnchor = buildStageAnchor(lifeState);
  assert.ok(lifeAnchor.includes("【处境】"));
  assert.ok(!lifeAnchor.includes("生存压力"));
  assert.ok(!lifeAnchor.includes("场上筹码"));
});
