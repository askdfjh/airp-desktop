import { test } from "node:test";
import assert from "node:assert/strict";
import { SessionRequestLifecycle } from "../src/lib/sessionRequestLifecycle.ts";

test("切换会话会中止旧请求", () => {
  const lifecycle = new SessionRequestLifecycle();
  const first = lifecycle.begin();
  lifecycle.abort();
  assert.equal(first.signal.aborted, true);
  assert.equal(lifecycle.current(), first);
  assert.equal(lifecycle.finish(first), true);
  assert.equal(lifecycle.current(), null);
});

test("旧请求结束不会误清新请求", () => {
  const lifecycle = new SessionRequestLifecycle();
  const first = lifecycle.begin();
  const second = lifecycle.begin();
  assert.equal(first.signal.aborted, true);
  assert.equal(lifecycle.finish(first), false);
  assert.equal(lifecycle.current(), second);
  assert.equal(lifecycle.finish(second), true);
  assert.equal(lifecycle.current(), null);
});

test("只有当前请求可以被停止", () => {
  const lifecycle = new SessionRequestLifecycle();
  const current = lifecycle.begin();
  lifecycle.current()?.abort();
  assert.equal(current.signal.aborted, true);
});
