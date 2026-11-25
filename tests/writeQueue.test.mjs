import { test } from "node:test";
import assert from "node:assert/strict";
import { enqueueSerialWrite, flushSerialWrites, serialWriteCount } from "../src/lib/writeQueue.ts";

test("同一个实体的写入按入队顺序串行执行", async () => {
  const order = [];
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const first = enqueueSerialWrite("message:a", async () => {
    order.push("first:start");
    await gate;
    order.push("first:end");
  });
  const second = enqueueSerialWrite("message:a", async () => {
    order.push("second");
  });
  await Promise.resolve();
  assert.deepEqual(order, ["first:start"]);
  release();
  await Promise.all([first, second]);
  assert.deepEqual(order, ["first:start", "first:end", "second"]);
});

test("不同实体可以并行写入", async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let secondRan = false;
  const first = enqueueSerialWrite("message:a", () => gate);
  const second = enqueueSerialWrite("message:b", async () => { secondRan = true; });
  await second;
  assert.equal(secondRan, true);
  release();
  await first;
});

test("前一次写入失败不会阻塞同一实体的后续写入", async () => {
  const failed = enqueueSerialWrite("message:a", async () => { throw new Error("boom"); });
  const next = enqueueSerialWrite("message:a", async () => "ok");
  await assert.rejects(failed, /boom/);
  assert.equal(await next, "ok");
});

test("flushSerialWrites 等待所有已入队写入完成", async () => {
  let done = false;
  enqueueSerialWrite("message:a", async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
    done = true;
  });
  assert.equal(serialWriteCount(), 1);
  await flushSerialWrites();
  assert.equal(done, true);
  assert.equal(serialWriteCount(), 0);
});

test("flushSerialWrites 会继续等待 flush 期间新入队的写入", async () => {
  let secondDone = false;
  enqueueSerialWrite("message:a", async () => {
    await Promise.resolve();
    enqueueSerialWrite("message:b", async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      secondDone = true;
    });
  });
  await flushSerialWrites();
  assert.equal(secondDone, true);
});
