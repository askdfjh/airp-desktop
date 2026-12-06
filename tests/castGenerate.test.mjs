import { test } from "node:test";
import assert from "node:assert/strict";
import { generateCastCards } from "../src/lib/randomness/castGenerate.ts";
import { drawSession } from "../src/lib/randomness/draw.ts";
import {
  emptyState,
  applyStateDiff,
  parseStateDiff,
  buildAnchorBlock,
  MAX_KNOWN,
} from "../src/lib/randomness/characterState.ts";
import { maxOverlapRatio, shouldRewrite, ngramSet } from "../src/lib/randomness/repetition.ts";

const OPENING = "这是一段开场白。".repeat(20);

function cardJson(index) {
  return {
    name: `角色${index}`,
    identity: "外门执事",
    goal: "拿到一枚灵石",
    redLine: "账本不外借",
    refusalStyle: "直接把账本收进袖子",
    examples: ["{{user}}：帮帮忙。\n角色：不。", "{{user}}：我们不是朋友吗？\n角色：账本不认朋友。"],
    opening: OPENING,
    quirk: "旧算盘",
    triggers: ["账房"],
  };
}

test("后台生成：一次调用产出全部角色卡，且标记为合成卡", async () => {
  const draw = drawSession({ seed: "castgen-1" });
  const n = draw.cast.length;
  let called = 0;
  const result = await generateCastCards({
    draw,
    complete: async () => {
      called++;
      return JSON.stringify(Array.from({ length: n }, (_, i) => cardJson(i + 1)));
    },
  });

  assert.equal(called, 1);
  assert.equal(result.cards.length, n);
  assert.deepEqual(result.errors, []);
  for (const card of result.cards) assert.equal(card.origin, "synthesized");
});

test("首次输出坏 JSON 会自动重试一次", async () => {
  const draw = drawSession({ seed: "castgen-2" });
  const n = draw.cast.length;
  let called = 0;
  const result = await generateCastCards({
    draw,
    complete: async () => {
      called++;
      return called === 1 ? "抱歉，我无法输出" : JSON.stringify(Array.from({ length: n }, (_, i) => cardJson(i + 1)));
    },
  });

  assert.equal(called, 2);
  assert.equal(result.cards.length, n);
  assert.equal(result.attempts, 2);
});

test("两次都失败时返回错误但不抛异常", async () => {
  const draw = drawSession({ seed: "castgen-3" });
  const result = await generateCastCards({ draw, complete: async () => "still broken" });
  assert.equal(result.cards.length, 0);
  assert.ok(result.errors.length > 0);
});

test("锚点只含称呼/态度/已知/未决，不含口癖", () => {
  let state = emptyState("c1", "老陈");
  state = applyStateDiff(state, { address: "先生", stance: "戒备", known: ["灵石被调包", "账本缺页"], pending: ["账本在哪"] });
  const block = buildAnchorBlock([state]);

  assert.ok(block.includes("老陈"));
  assert.ok(block.includes("先生"));
  assert.ok(block.includes("戒备"));
  assert.ok(block.includes("灵石被调包"));
  assert.ok(!block.includes("口癖"));
  assert.ok(block.split("\n").length <= 3);
});

test("已知事实最多保留 3 条，新的优先", () => {
  let state = emptyState("c1", "老陈");
  state = applyStateDiff(state, { known: ["A", "B", "C", "D", "E"] });
  assert.equal(state.known.length, MAX_KNOWN);
  assert.deepEqual(state.known, ["A", "B", "C"]);
});

test("状态 diff 能解析，未知角色被拒绝", () => {
  const raw = "```json\n{\"c1\":{\"stance\":\"松动\",\"known\":[\"他救过我\"]},\"c9\":{\"stance\":\"敌对\"}}\n```";
  const result = parseStateDiff(raw, ["c1"]);
  assert.equal(result.diffs.c1.stance, "松动");
  assert.deepEqual(result.diffs.c1.known, ["他救过我"]);
  assert.equal(result.diffs.c9, undefined);
  assert.ok(result.errors.some((e) => e.includes("c9")));
});

test("坏 JSON 不抛异常", () => {
  const result = parseStateDiff("模型没输出 JSON", ["c1"]);
  assert.deepEqual(result.diffs, {});
  assert.ok(result.errors.length > 0);
});

test("4-gram 能识别复读，放行正常新文本", () => {
  const prev = ["他慢慢把茶盏推过来，说了一句不相干的话，然后等着我接。"];
  assert.ok(maxOverlapRatio(prev[0], prev) > 0.9);
  assert.ok(shouldRewrite("他慢慢把茶盏推过来，说了一句不相干的话。", prev));

  const fresh = "门外忽然传来三声叩响，节奏和刚才完全不一样。";
  assert.ok(maxOverlapRatio(fresh, prev) < 0.2);
  assert.equal(shouldRewrite(fresh, prev), false);
  assert.ok(ngramSet("一二三四五六", 4).size >= 1);
});
