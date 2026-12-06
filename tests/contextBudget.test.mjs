import { test } from "node:test";
import assert from "node:assert/strict";
import {
  KEEP_RECENT,
  KEEP_RECENT_TURNS,
  MAX_CONTEXT_WINDOW,
  capContextWindow,
  computeCompressWindow,
  getCompressThresholds,
  sliceRecentTurns,
} from "../src/lib/contextBudget.ts";

/** 构造 n 轮（user + assistant 各一条） */
function turns(n, prefix = "m") {
  const out = [];
  for (let i = 0; i < n; i++) {
    out.push({ id: `${prefix}u${i}`, role: "user", content: `问 ${i}` });
    out.push({ id: `${prefix}a${i}`, role: "assistant", content: `答 ${i}` });
  }
  return out;
}

test("阈值：提示 65、自动 80", () => {
  assert.deepEqual(getCompressThresholds(), { hint: 65, auto: 80 });
});

test("窗口封顶 300K，小窗口不变", () => {
  assert.equal(MAX_CONTEXT_WINDOW, 300_000);
  assert.equal(capContextWindow(1_000_000), 300_000);
  assert.equal(capContextWindow(128_000), 128_000);
});

test("保留口径：10 轮 = 20 条", () => {
  assert.equal(KEEP_RECENT_TURNS, 10);
  assert.equal(KEEP_RECENT, 20);
});

test("不足 10 轮时全部保留", () => {
  const list = turns(3);
  assert.equal(sliceRecentTurns(list).length, 6);
});

test("恰好 10 轮全保留，不切分", () => {
  const list = turns(10);
  assert.equal(sliceRecentTurns(list).length, 20);
});

test("11 轮只丢最旧一轮", () => {
  const list = turns(11);
  const kept = sliceRecentTurns(list);
  assert.equal(kept.length, 20);
  assert.equal(kept[0].id, "mu1");
  assert.equal(kept.at(-1).id, "ma10");
});

test("AI 一条分多条时按轮切，不按条数切", () => {
  const list = [];
  for (let i = 0; i < 12; i++) {
    list.push({ id: `u${i}`, role: "user", content: "" });
    list.push({ id: `a${i}-1`, role: "assistant", content: "" });
    list.push({ id: `a${i}-2`, role: "assistant", content: "" });
  }
  const kept = sliceRecentTurns(list);
  // 10 轮 = 20 个 user 之后的内容；这里每轮 3 条
  assert.equal(kept.length, 30);
  assert.equal(kept[0].id, "u2");
});

test("没有 user 消息时按 20 条兜底", () => {
  const list = Array.from({ length: 35 }, (_, i) => ({ id: `a${i}`, role: "assistant", content: "" }));
  assert.equal(sliceRecentTurns(list).length, 20);
});

test("空列表和 turns=0 都不抛错", () => {
  assert.deepEqual(sliceRecentTurns([]), []);
  assert.deepEqual(sliceRecentTurns(turns(5), 0), []);
});

test("增量窗口：未整理过时，窗口 = 全部 - 保留", () => {
  const list = turns(15);
  const { window, kept } = computeCompressWindow({}, list);
  assert.equal(kept.length, 20);
  assert.equal(window.length, 10);
  assert.equal(window[0].id, "mu0");
});

test("增量窗口：已整理部分不重复进入窗口", () => {
  const list = turns(15);
  const cut = list[7]; // 第 4 轮 assistant
  const { window } = computeCompressWindow({ lastSummarizedMessageId: cut.id }, list);
  assert.equal(window[0].id, list[8].id);
  assert.ok(!window.some((m) => m.id === list[7].id));
});

test("增量窗口：消息都不足保留量时窗口为空", () => {
  const { window, kept } = computeCompressWindow({}, turns(4));
  assert.equal(window.length, 0);
  assert.equal(kept.length, 8);
});

test("增量窗口：断点落在保留区之后时也不会产生负长度", () => {
  const list = turns(8);
  const cut = list[15];
  const { window } = computeCompressWindow({ lastSummarizedMessageId: cut.id }, list);
  assert.ok(window.length >= 0);
});
