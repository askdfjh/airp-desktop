import { test } from "node:test";
import assert from "node:assert/strict";
import { ringLevel, ringPct } from "../src/lib/contextRing.ts";

test("圆环分档：<65 次要，65~80 主色，>=80 警示", () => {
  assert.equal(ringLevel(0), "muted");
  assert.equal(ringLevel(64), "muted");
  assert.equal(ringLevel(65), "accent");
  assert.equal(ringLevel(79), "accent");
  assert.equal(ringLevel(80), "warn");
  assert.equal(ringLevel(100), "warn");
});

test("圆环百分比四舍五入，越界不爆表", () => {
  assert.equal(ringPct(30_400, 80_000), 38);
  assert.equal(ringPct(0, 80_000), 0);
  assert.equal(ringPct(90_000, 80_000), 100);
  assert.equal(ringPct(1, 0), 0);
  assert.equal(ringPct(Number.NaN, 80_000), 0);
});
