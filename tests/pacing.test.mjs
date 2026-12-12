import { test } from "node:test";
import assert from "node:assert/strict";
import {
  defaultPacing,
  nextPhase,
  normalizePacing,
  targetTension,
  tensionBaseline,
  volumeBudget,
  volumeProgress,
  VOLUME_BUDGET_CAP,
} from "../src/lib/pacing.ts";
import { estimateHistoryTokens, estimateInjectedTokens } from "../src/services/contextCompress.ts";

test("卷长预算：窗口 × 0.75，上限 30 万（1M 窗口不按 300K 封顶）", () => {
  assert.equal(volumeBudget(32_000), 24_000);
  assert.equal(volumeBudget(400_000), VOLUME_BUDGET_CAP);
  assert.equal(volumeBudget(1_000_000), VOLUME_BUDGET_CAP);
  assert.equal(volumeBudget(0), 24_000); // 认不出窗口时按 32k 兜底
});

test("每卷基线：第 2 卷 +0.5，第 4 卷起封顶 +1.5", () => {
  assert.equal(tensionBaseline(1), 0);
  assert.equal(tensionBaseline(2), 0.5);
  assert.equal(tensionBaseline(4), 1.5);
  assert.equal(tensionBaseline(9), 1.5);
});

test("熟悉阶段：目标 2→3，第 1 卷要 8 轮且 p≥0.10 才进上行", () => {
  const s = defaultPacing(1);
  assert.equal(targetTension(s, { p: 0, turn: 1 }), 2);
  assert.equal(targetTension(s, { p: 0.05, turn: 5 }), 2.5);
  assert.equal(targetTension({ ...s, phaseStartTurn: 9 }, { p: 0.05, turn: 17 }), 3);
  assert.equal(nextPhase(s, { p: 0.09, turn: 12 }), "familiar");
  assert.equal(nextPhase(s, { p: 0.10, turn: 7 }), "familiar");
  assert.equal(nextPhase(s, { p: 0.10, turn: 8 }), "rise");
});

test("熟悉阶段兜底：p 走不满时第 1 卷 15 轮、后续卷 8 轮也要进上行", () => {
  const v1 = defaultPacing(1);
  assert.equal(nextPhase(v1, { p: 0.02, turn: 14 }), "familiar");
  assert.equal(nextPhase(v1, { p: 0.02, turn: 15 }), "rise");
  // 轮数没到 minTurns 时 maxTurns 不提前生效（15 > 8，这里用后续卷验证 8）
  const v2 = { ...defaultPacing(2), phase: "familiar" };
  assert.equal(nextPhase(v2, { p: 0.01, turn: 4 }), "familiar");
  assert.equal(nextPhase(v2, { p: 0.01, turn: 8 }), "rise");
});

test("本卷进度只算正文：注入内容变多 p 不变", () => {
  const messages = [
    { role: "user", content: "我先四处看看。" },
    { role: "assistant", content: "街上有卖糖人的，也有挑水的。" },
  ];
  const budget = volumeBudget(32_000);
  const history = estimateHistoryTokens(messages);
  const before = volumeProgress(history, budget);
  const injectedSmall = estimateInjectedTokens({ archive: "" });
  const injectedBig = estimateInjectedTokens({ archive: "档案".repeat(5000) });
  assert.ok(injectedBig > injectedSmall);
  assert.equal(volumeProgress(history, budget), before);
  assert.equal(volumeProgress(estimateHistoryTokens(messages), budget), before);
});

test("后续卷：熟悉阶段 4 轮且 p≥0.05 就能进上行", () => {
  const s = { ...defaultPacing(2), phase: "rise" };
  const fresh = { ...s, phase: "familiar" };
  assert.equal(nextPhase(fresh, { p: 0.04, turn: 5 }), "familiar");
  assert.equal(nextPhase(fresh, { p: 0.05, turn: 3 }), "familiar");
  assert.equal(nextPhase(fresh, { p: 0.05, turn: 4 }), "rise");
});

test("玩家主动卷进冲突：第 3 轮起连续两轮 ≥5 才提前结束熟悉阶段", () => {
  const s = { ...defaultPacing(1), tensions: [5, 6] };
  assert.equal(nextPhase(s, { p: 0.01, turn: 3 }), "rise");
  // 4 分不算冲突（模型对日常探索常给 4）
  const four = { ...defaultPacing(1), tensions: [4, 4] };
  assert.equal(nextPhase(four, { p: 0.01, turn: 5 }), "familiar");
  // 第 2 轮就「提前」等于没有熟悉段
  const early = { ...defaultPacing(1), tensions: [5, 5] };
  assert.equal(nextPhase(early, { p: 0.01, turn: 2 }), "familiar");
  const one = { ...defaultPacing(1), tensions: [5] };
  assert.equal(nextPhase(one, { p: 0.01, turn: 3 }), "familiar");
});

test("上行：目标按进度 2→6，超了停在 6；每 8 轮第 7、8 轮回落 1.5", () => {
  const s = { ...defaultPacing(1), phase: "rise", phaseStartTurn: 9 };
  assert.equal(targetTension(s, { p: 0.10, turn: 9 }), 2);
  assert.equal(targetTension(s, { p: 0.40, turn: 20 }), 4);
  assert.equal(targetTension(s, { p: 0.70, turn: 30 }), 6);
  assert.equal(targetTension(s, { p: 0.80, turn: 30 }), 6);
  // 第 7、8 轮回落（turn=15 → slot 7，turn=16 → slot 8）
  assert.equal(targetTension(s, { p: 0.40, turn: 15 }), 4 - 1.5);
  assert.equal(targetTension(s, { p: 0.40, turn: 16 }), 4 - 1.5);
  // turn=40 → slot 8，满格也回落
  assert.equal(targetTension(s, { p: 0.80, turn: 40 }), 6 - 1.5);
});

test("上行回落按「进入上行后的轮数」算，回落后不低于 2（R8）", () => {
  const s = { ...defaultPacing(1), phase: "rise", phaseStartTurn: 9 };
  // 刚进上行的第 1、2 轮不回落（旧写法按绝对轮数算，第 15、16 轮正好落进 7、8 格）
  assert.ok(targetTension(s, { p: 0.60, turn: 9 }) > 4);
  assert.ok(targetTension(s, { p: 0.60, turn: 10 }) > 4);
  assert.equal(targetTension(s, { p: 0.60, turn: 15 }), 3.8); // elapsed 6 → 第 7 格，5.3 − 1.5
  // 目标本来就在 2 附近时，回落不能压到 0.5
  const low = { ...defaultPacing(1), phase: "rise", phaseStartTurn: 15 };
  assert.equal(targetTension(low, { p: 0.10, turn: 21 }), 2);
});

test("上行目标也吃轮数：p 涨不动时 60 轮也能从 2 推到 6（R9）", () => {
  const s = { ...defaultPacing(1), phase: "rise", phaseStartTurn: 9 };
  assert.equal(targetTension(s, { p: 0.10, turn: 9 + 28 }), 3.9); // elapsed 28（第 5 格）→ ratio 0.467
  assert.equal(targetTension(s, { p: 0.10, turn: 9 + 60 }), 6); // elapsed 60（第 5 格）→ ratio 1
});

test("高潮 7→9、收束 9→4，各按进入阶段的轮数走", () => {
  const c = { ...defaultPacing(1), phase: "climax", phaseStartTurn: 50 };
  assert.equal(targetTension(c, { p: 0.75, turn: 50 }), 7);
  assert.equal(targetTension(c, { p: 0.85, turn: 54 }), 9);
  assert.equal(targetTension(c, { p: 0.95, turn: 60 }), 9);
  const r = { ...defaultPacing(1), phase: "resolve", phaseStartTurn: 60 };
  assert.equal(targetTension(r, { p: 0.95, turn: 60 }), 9);
  assert.equal(targetTension(r, { p: 0.99, turn: 66 }), 6);
  assert.equal(targetTension(r, { p: 0.99, turn: 80 }), 4);
});

test("p ≥ 1 后目标停在平稳段，不再变化", () => {
  const r = { ...defaultPacing(1), phase: "resolve", phaseStartTurn: 60 };
  assert.equal(targetTension(r, { p: 1.2, turn: 60 }), 4);
  assert.equal(targetTension(r, { p: 1.2, turn: 90 }), 4);
  const rise = { ...defaultPacing(1), phase: "rise", phaseStartTurn: 9 };
  assert.equal(targetTension(rise, { p: 1.2, turn: 30 }), 6);
});

test("每卷基线叠到目标上（第 2 卷整体 +0.5，封顶 10）", () => {
  const s = { ...defaultPacing(2), phase: "rise", phaseStartTurn: 5 };
  assert.equal(targetTension(s, { p: 0.05, turn: 5 }), 2.5);
  const climax = { ...defaultPacing(3), phase: "climax", phaseStartTurn: 40 };
  assert.equal(targetTension(climax, { p: 0.9, turn: 50 }), 10); // 9 + 1 封顶
});

test("阶段切换：上行 p≥0.70 进高潮；高潮 arcResolved 或 p≥1 进收束，不回退", () => {
  const rise = { ...defaultPacing(1), phase: "rise" };
  assert.equal(nextPhase(rise, { p: 0.69, turn: 30 }), "rise");
  assert.equal(nextPhase(rise, { p: 0.70, turn: 30 }), "climax");
  const climax = { ...defaultPacing(1), phase: "climax" };
  assert.equal(nextPhase(climax, { p: 0.8, turn: 40 }), "climax");
  assert.equal(nextPhase(climax, { p: 0.8, turn: 40, arcResolved: true }), "resolve");
  assert.equal(nextPhase(climax, { p: 1.0, turn: 60 }), "resolve");
  const resolve = { ...defaultPacing(1), phase: "resolve" };
  assert.equal(nextPhase(resolve, { p: 0.1, turn: 5 }), "resolve");
});

test("normalizePacing：旧会话没有这一列 / 坏值都回落默认", () => {
  const d = defaultPacing(1);
  assert.deepEqual(normalizePacing(undefined), d);
  assert.deepEqual(normalizePacing("坏值"), d);
  const bad = normalizePacing({ phase: "nope", tensions: ["x", 3], rounds: [{ turn: "a" }] });
  assert.equal(bad.phase, "familiar");
  assert.deepEqual(bad.tensions, [3]);
  assert.equal(bad.rounds[0].turn, 0);
  const good = normalizePacing({ volume: 3, phase: "rise", tensions: [2, 3] }, { hooks: ["rebirth"] });
  assert.equal(good.volume, 3);
  assert.equal(good.phase, "rise");
  assert.deepEqual(good.hooks, ["rebirth"]);
});
