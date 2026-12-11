import { test } from "node:test";
import assert from "node:assert/strict";
import { castVerdict, cleanPersonName, isGenericName, newCastCount, splitCastNames } from "../src/lib/castWatch.ts";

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

test("R21：仙侠常见称呼算路人（女杂役 / 执事 / 灰袍人 / 青衫客）", () => {
  for (const name of [
    "女杂役",
    "男杂役",
    "杂役",
    "执事",
    "老执事",
    "管事",
    "外门弟子",
    "内门弟子",
    "修士",
    "道人",
    "道士",
    "和尚",
    "尼姑",
    "书生",
    "商人",
    "货郎",
    "车把式",
    "衙役",
    "捕快",
    "狱卒",
    "乞丐",
    "信使",
    "使者",
    "刺客",
    "黑衣人",
    "蒙面人",
    "灰袍人",
    "青衫客",
    "白衣人",
  ]) {
    assert.equal(isGenericName(name), true, `${name} 应判为路人`);
  }
});

test("R21：有名字的人照旧算人（岑执事 / 卫昭 / 孟执事 / 欧阳掌柜）", () => {
  for (const name of ["岑执事", "卫昭", "孟执事", "欧阳掌柜", "孙婆子", "老王", "灰衣"]) {
    assert.equal(isGenericName(name), false, `${name} 应判为人`);
  }
  // 白名单优先：人物表里已有的名字不再判路人
  assert.equal(isGenericName("女杂役", ["女杂役"]), false);
});

test("R28：体貌 / 地点 + 人形结尾算路人（瘦高个 / 瘦高汉子 / 药堂老者 / 街口妇人）", () => {
  for (const name of ["瘦高个", "瘦高汉子", "药堂老者", "街口妇人", "独眼少年", "隔壁姑娘"]) {
    assert.equal(isGenericName(name), true, `${name} 应判为路人`);
  }
});

test("R28：「姓 + 人形结尾」仍是人（李老者 / 孙婆子），老陈不受影响", () => {
  for (const name of ["李老者", "孙婆子", "老陈", "岑执事", "老王", "欧阳掌柜"]) {
    assert.equal(isGenericName(name), false, `${name} 应判为人`);
  }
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
