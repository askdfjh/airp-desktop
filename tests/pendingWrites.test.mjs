import { test } from "node:test";
import assert from "node:assert/strict";
import { registerPendingWrite, flushPendingWrites, pendingWriteCount } from "../src/lib/pendingWrites.ts";

test("flushPendingWrites 执行所有登记项并清空", async () => {
  let ran = 0;
  registerPendingWrite("a", async () => { ran += 1; });
  registerPendingWrite("b", async () => { ran += 1; });
  assert.equal(pendingWriteCount(), 2);
  assert.equal(await flushPendingWrites(), true);
  assert.equal(ran, 2);
  assert.equal(pendingWriteCount(), 0);
});

test("注销后不再执行", async () => {
  let ran = 0;
  const unregister = registerPendingWrite("c", async () => { ran += 1; });
  unregister();
  await flushPendingWrites();
  assert.equal(ran, 0);});

test("单个写入失败不影响其他写入", async () => {
  let ok = 0;
  registerPendingWrite("bad", async () => { throw new Error("boom"); });
  registerPendingWrite("good", async () => { ok += 1; });
  assert.equal(await flushPendingWrites(), false);
  assert.equal(ok, 1);
  assert.equal(pendingWriteCount(), 0);
});

test("写入卡住时按上限超时返回，不无限阻塞退出", async () => {
  registerPendingWrite("slow", () => new Promise(() => {}));
  const t0 = Date.now();
  assert.equal(await flushPendingWrites(60), false);
  assert.ok(Date.now() - t0 < 500, "按 maxMs 上限返回");
  assert.equal(pendingWriteCount(), 0);
});
