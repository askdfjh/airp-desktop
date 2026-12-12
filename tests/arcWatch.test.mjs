import { test } from "node:test";
import assert from "node:assert/strict";
import { decideOnArc, placeKeywords } from "../src/lib/arcWatch.ts";
import { defaultPacing } from "../src/lib/pacing.ts";
import { finishTurn } from "../src/lib/director.ts";

const arc = {
  goal: "潜入坊市暗中筹措灵砂与修复阵盘的初阶材料",
  newPlace: "黑风谷东侧百草坊地下废弃灵眼与坊市暗市废墟",
  antagonist: { name: "孙长老", goal: "", steps: [] },
};

test("R50：模型 true，地点命中即算在主线", () => {
  const d = decideOnArc({
    modelOnArc: true,
    location: "黑风谷东侧百草坊外围渔村",
    playerInput: "我在渔村晒网。",
    castNames: ["老渔夫"],
    arc,
  });
  assert.equal(d.onArc, true);
  assert.deepEqual(d.hits, { location: true, input: false, antagonist: false });
});

test("R50：模型 true，但地点/输入/对手都没命中 → false（无视追到眼前的对手的人）", () => {
  const d = decideOnArc({
    modelOnArc: true,
    location: "青石渡村尾竹屋",
    playerInput: "我留在渔村补屋顶。",
    castNames: ["天剑宗外门弟子甲", "老渔夫"],
    arc,
  });
  assert.equal(d.onArc, false);
  assert.deepEqual(d.hits, { location: false, input: false, antagonist: false });
});

test("R50：玩家输入提到对手本人或卷纲关键词也算主线", () => {
  assert.equal(
    decideOnArc({ modelOnArc: true, location: "青石渡", playerInput: "我去找孙长老问个明白。", arc }).onArc,
    true,
  );
  assert.equal(
    decideOnArc({ modelOnArc: true, location: "青石渡", playerInput: "我去坊市换灵砂。", arc }).onArc,
    true,
  );
});

test("R50：对手本人出现在 cast 才算，对手的手下不算", () => {
  assert.equal(
    decideOnArc({ modelOnArc: true, location: "青石渡", playerInput: "我继续晒网。", castNames: ["孙长老"], arc })
      .onArc,
    true,
  );
  assert.equal(
    decideOnArc({ modelOnArc: true, location: "青石渡", playerInput: "我继续晒网。", castNames: ["孙长老的随从"], arc })
      .onArc,
    false,
  );
});

test("R50：模型 false 或缺失 → 程序不翻案，但三项命中仍写进调试记录", () => {
  const d = decideOnArc({ modelOnArc: false, location: "百草坊", playerInput: "孙长老", arc });
  assert.equal(d.onArc, false);
  assert.deepEqual(d.hits, { location: true, input: true, antagonist: false });
  const missing = decideOnArc({ modelOnArc: undefined, location: "百草坊", playerInput: "孙长老", arc });
  assert.equal(missing.onArc, false);
  assert.equal(missing.model, undefined);
  assert.deepEqual(missing.hits, { location: true, input: true, antagonist: false });
});

test("R50：newPlace 关键词是 2 字片段，长地名也能被短地点命中", () => {
  const ks = placeKeywords(arc.newPlace);
  assert.ok(ks.includes("百草"));
  assert.ok(ks.includes("坊市"));
  assert.ok(!ks.includes("眼与"));
});

test("R51：false 累加；单轮 true 不清零；连续 2 轮 true 才清零", () => {
  let s = defaultPacing(2);
  for (let i = 0; i < 3; i++) s = finishTurn(s, { onArc: false });
  assert.equal(s.offArcRounds, 3);
  s = finishTurn(s, { onArc: true });
  assert.equal(s.offArcRounds, 3);
  assert.equal(s.onArcStreak, 1);
  s = finishTurn(s, { onArc: false });
  assert.equal(s.offArcRounds, 4);
  assert.equal(s.onArcStreak, 0);
  s = finishTurn(s, { onArc: true });
  s = finishTurn(s, { onArc: true });
  assert.equal(s.offArcRounds, 0);
  assert.equal(s.onArcStreak, 0);
});

test("R51：解析缺失时计数和连续数都不动，lastOnArc 保留上一轮", () => {
  let s = defaultPacing(2);
  s = finishTurn(s, { onArc: false });
  s = finishTurn(s, { onArc: true });
  const before = { off: s.offArcRounds, streak: s.onArcStreak, last: s.lastOnArc };
  s = finishTurn(s, { onArc: undefined, onArcModel: undefined });
  assert.equal(s.offArcRounds, before.off);
  assert.equal(s.onArcStreak, before.streak);
  assert.equal(s.lastOnArc, before.last);
});
