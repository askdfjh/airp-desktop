import { test } from "node:test";
import assert from "node:assert/strict";
import { acquireRequestSlot, resetRequestGateForTests } from "../src/lib/requestGate.ts";

test("同一域名连续请求至少间隔指定的时间", async () => {
  resetRequestGateForTests();
  const url = "https://relay-a.test/v1/chat/completions";
  await acquireRequestSlot(url, { minGapMs: 80 });
  const t0 = Date.now();
  await acquireRequestSlot(url, { minGapMs: 80 });
  assert.ok(Date.now() - t0 >= 60, "第二次请求应等待上一次留下的间隔");
});

test("不同域名互不阻塞", async () => {
  resetRequestGateForTests();
  const t0 = Date.now();
  await Promise.all([
    acquireRequestSlot("https://relay-b.test/v1/models", { minGapMs: 120 }),
    acquireRequestSlot("https://relay-c.test/v1/models", { minGapMs: 120 }),
  ]);
  assert.ok(Date.now() - t0 < 100, "不同域名不应串行等待");
});

test("等待期间中止会立即返回 AbortError", async () => {
  resetRequestGateForTests();
  const url = "https://relay-d.test/v1/chat/completions";
  await acquireRequestSlot(url, { minGapMs: 200 });
  const controller = new AbortController();
  const waiting = acquireRequestSlot(url, { minGapMs: 200, signal: controller.signal });
  controller.abort();
  await assert.rejects(waiting, (err) => err?.name === "AbortError");
});
