import { test } from "node:test";
import assert from "node:assert/strict";
import { castVerdict, cleanPersonName, newCastCount, splitCastNames } from "../src/lib/castWatch.ts";

test("清名字：去空格、去括号注释、去首尾标点", () => {
  assert.equal(cleanPersonName(" 沈嬷嬷 "), "沈嬷嬷");
  assert.equal(cleanPersonName("沈嬷嬷（府里老人）"), "沈嬷嬷");
  assert.equal(cleanPersonName("柳三(旧识)"), "柳三");
  assert.equal(cleanPersonName("、周掌柜。"), "周掌柜");
  assert.equal(cleanPersonName("   "), "");
});

test("切名字：按顿号 / 逗号 / 分号 / 斜杠，去重保序", () => {
  assert.deepEqual(splitCastNames("柳三、沈嬷嬷，周掌柜;阿蛮/柳三"), ["柳三", "沈嬷嬷", "周掌柜", "阿蛮"]);
  assert.deepEqual(splitCastNames(["柳三", "沈嬷嬷（府里老人）"]), ["柳三", "沈嬷嬷"]);
  assert.deepEqual(splitCastNames(""), []);
  assert.deepEqual(splitCastNames(undefined), []);
});

test("新增人数：已见过的不算", () => {
  assert.equal(newCastCount(["柳三", "沈嬷嬷"], []), 2);
  assert.equal(newCastCount(["柳三", "沈嬷嬷"], ["柳三"]), 1);
  assert.equal(newCastCount(["柳三"], ["柳三", "沈嬷嬷"]), 0);
});

test("人物过多四种情况", () => {
  // 连续两轮各新增 >1
  assert.deepEqual(castVerdict([2, 3], 3), { overload: true, reason: "new-per-round" });
  // 同屏 >4 人
  assert.deepEqual(castVerdict([0, 1], 5), { overload: true, reason: "too-many-on-screen" });
  // 同屏 4 人以内、每轮只新增 1 个：正常
  assert.deepEqual(castVerdict([1, 1], 4), { overload: false, reason: "" });
  // 只有一轮新增 2 个：还不够
  assert.deepEqual(castVerdict([2], 3), { overload: false, reason: "" });
});
