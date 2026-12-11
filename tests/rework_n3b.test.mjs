import { test } from "node:test";
import assert from "node:assert/strict";
import { builtinEntryId, planBuiltinBookSync } from "../src/lib/builtinBookSync.ts";
import { isGenericName } from "../src/lib/castWatch.ts";
import { defaultPacing } from "../src/lib/pacing.ts";
import { pickWorldEvent } from "../src/lib/worldPulse.ts";

const rngOf = (v) => () => v;

/* ---------- R38 内置条目固定 id ---------- */

const entry = (title, category = "世界观", extra = {}) => ({
  category,
  title,
  key: [title],
  content: `${title}的设定`,
  constant: false,
  selective: false,
  order: 10,
  position: "system",
  insertionDepth: 50,
  disable: false,
  ...extra,
});

test("R38 内置条目 id 同输入同输出、换顺序不变、换标题不同", () => {
  const a = entry("凡人与修士");
  const b = entry("天劫", "特殊设定");
  const first = builtinEntryId("wb-builtin-xianxia", a);
  assert.equal(builtinEntryId("wb-builtin-xianxia", a), first);
  assert.ok(first.startsWith("wb-builtin-xianxia::"));
  // 顺序调整不影响 id
  const reordered = [b, a].map((e) => builtinEntryId("wb-builtin-xianxia", e));
  assert.equal(reordered[1], first);
  // 标题不同 → id 不同
  assert.notEqual(builtinEntryId("wb-builtin-xianxia", entry("凡人与修士（旧）")), first);
  // 分类不同 → id 不同
  assert.notEqual(builtinEntryId("wb-builtin-xianxia", entry("凡人与修士", "势力架构")), first);
});

function emptyBook() {
  return { rows: new Map(), tombstones: [] };
}

function applyPlan(book, plan) {
  for (const id of plan.deletes) {
    book.rows.delete(id);
    book.tombstones.push(id);
  }
  for (const update of plan.updates) {
    const row = book.rows.get(update.id);
    Object.assign(row, update.fields);
  }
  for (const insert of plan.inserts) {
    book.rows.set(insert.id, { id: insert.id, ...insert.fields, uid: insert.uid });
  }
  return book;
}

test("R38 同一份定义跑两次更新或插入：第二次没有删除、也没有墓碑", () => {
  const presetId = "wb-builtin-xianxia";
  const entries = [entry("凡人与修士"), entry("天劫", "特殊设定")];
  const book = emptyBook();

  const first = planBuiltinBookSync(presetId, entries, [...book.rows.values()]);
  assert.equal(first.inserts.length, 2);
  assert.equal(first.updates.length, 0);
  assert.equal(first.deletes.length, 0);
  applyPlan(book, first);
  assert.equal(book.tombstones.length, 0);

  const second = planBuiltinBookSync(presetId, entries, [...book.rows.values()]);
  assert.equal(second.inserts.length, 0);
  assert.equal(second.updates.length, 0);
  assert.equal(second.deletes.length, 0);
  applyPlan(book, second);
  assert.equal(book.tombstones.length, 0);
  assert.equal(book.rows.size, 2);
});

test("R38 内容变了只更新那一列，删掉的条目才写墓碑", () => {
  const presetId = "wb-builtin-xianxia";
  const entries = [entry("凡人与修士"), entry("天劫", "特殊设定")];
  const book = applyPlan(emptyBook(), planBuiltinBookSync(presetId, entries, []));

  const id = builtinEntryId(presetId, entries[0]);
  book.rows.get(id).content = "旧内容";
  const changed = planBuiltinBookSync(presetId, entries, [...book.rows.values()]);
  assert.equal(changed.inserts.length, 0);
  assert.equal(changed.updates.length, 1);
  assert.deepEqual(Object.keys(changed.updates[0].fields), ["content"]);
  assert.equal(changed.deletes.length, 0);

  const removed = planBuiltinBookSync(presetId, entries.slice(1), [...book.rows.values()]);
  assert.deepEqual(removed.deletes, [id]);
  assert.equal(removed.updates.length, 0);
});

test("R38 升级第一次：旧的随机 id 整批换成固定 id", () => {
  const presetId = "wb-builtin-xianxia";
  const entries = [entry("凡人与修士"), entry("天劫", "特殊设定")];
  // 模拟旧版本留下的随机 id + 同样的内容
  const legacy = entries.map((e, i) => ({
    id: `legacy-${i}`,
    uid: i + 1,
    ...{
      category: e.category,
      title: e.title,
      key: JSON.stringify(e.key),
      keysecondary: "[]",
      content: e.content,
      constant: 0,
      selective: 0,
      order: e.order,
      position: e.position,
      insertionDepth: e.insertionDepth,
      disable: 0,
      linkedCharacterIds: "[]",
      injection: "{}",
    },
  }));
  const plan = planBuiltinBookSync(presetId, entries, legacy);
  assert.equal(plan.inserts.length, 2);
  assert.deepEqual(plan.deletes.sort(), ["legacy-0", "legacy-1"]);
  assert.equal(plan.updates.length, 0);
});

/* ---------- R39 泛称补词 ---------- */

test("R39 职业 / 关系泛称判路人", () => {
  for (const name of ["伙夫", "灰布短褂", "矮个子同门", "青布短打", "更夫", "樵夫", "内门师兄", "双髻小丫头", "络腮胡", "青袍青年", "鼠须散修", "矮个守集人", "背柴老汉", "短褐壮汉"]) {
    assert.equal(isGenericName(name), true, name);
  }
});

test("R39 姓 + 称呼仍是人，白名单优先", () => {
  for (const name of ["李伙夫", "周同门", "孙婆子", "老陈", "岑执事", "刘师兄", "吴师弟"]) {
    assert.equal(isGenericName(name), false, name);
  }
  assert.equal(isGenericName("伙夫", ["伙夫"]), false);
});

/* ---------- R40 境界条目不当世界事件 ---------- */

function bookEntry(id, category, title) {
  return {
    id,
    uid: 1,
    category,
    title,
    key: [],
    keysecondary: [],
    content: `${title}的设定`,
    constant: false,
    selective: false,
    order: 0,
    position: "system",
    insertionDepth: 50,
    disable: false,
    createdAt: 0,
    updatedAt: 0,
  };
}

test("R40 规则书事件跳过境界类条目", () => {
  const state = defaultPacing(1);
  const book = {
    name: "修仙",
    entries: [
      bookEntry("realm", "境界体系", "金丹期"),
      bookEntry("res", "修炼资源", "灵石与丹药"),
    ],
  };
  const result = pickWorldEvent({
    state,
    turn: 5,
    phase: "rise",
    flatRounds: 3,
    enabled: true,
    book,
    rng: rngOf(0),
  });
  assert.equal(result.fired, true);
  assert.equal(result.source, "book");
  assert.ok(!result.line.includes("金丹期"));
  assert.ok(!result.state.usedWorldEntryIds.includes("realm"));
  assert.ok(result.state.usedWorldEntryIds.includes("res"));
});

test("R40 规则书只剩境界条目时不出事件", () => {
  const state = defaultPacing(1);
  const result = pickWorldEvent({
    state,
    turn: 5,
    phase: "rise",
    flatRounds: 3,
    enabled: true,
    book: { entries: [bookEntry("realm", "境界体系", "金丹期")] },
    rng: rngOf(0),
  });
  assert.equal(result.fired, false);
  assert.equal(result.blocked, "empty");
});

/* ---------- R41 议程事件带上目标 ---------- */

test("R41 议程事件写清「一直在办的事」再写最后一步", () => {
  const result = pickWorldEvent({
    state: defaultPacing(1),
    turn: 8,
    phase: "rise",
    flatRounds: 3,
    enabled: true,
    agenda: [
      {
        name: "伙夫",
        goal: "克扣下来的灵米攒够一袋",
        move: "照常备下灶上饭食，没往外多问一句",
        surfaced: true,
      },
    ],
    rng: rngOf(0),
  });
  assert.equal(result.fired, true);
  assert.equal(result.source, "agenda");
  assert.ok(result.line.includes("伙夫一直在办的事（克扣下来的灵米攒够一袋）"));
  assert.ok(result.line.includes("撞到主角面前：照常备下灶上饭食"));
});

test("R41 goal 为空时退回旧写法", () => {
  const result = pickWorldEvent({
    state: defaultPacing(1),
    turn: 8,
    phase: "rise",
    flatRounds: 3,
    enabled: true,
    agenda: [{ name: "伙夫", move: "照常备下灶上饭食", surfaced: true }],
    rng: rngOf(0),
  });
  assert.equal(result.source, "agenda");
  assert.ok(result.line.startsWith("【伙夫那边】这件事这一段撞到主角面前："));
});
