import { test } from "node:test";
import assert from "node:assert/strict";
import { branchSessionFields, findDuplicateVolumeFixes } from "../src/lib/branchSession.ts";
import { groupSessions } from "../src/lib/storyGroups.ts";

function session(over = {}) {
  return {
    id: "s1",
    title: "青云问道",
    systemPrompt: "",
    providerId: "",
    model: "",
    thinkingEnabled: false,
    createdAt: 1000,
    updatedAt: 1000,
    deleted: 0,
    kind: "adventure",
    chainId: "book-a",
    chainIndex: 1,
    parentId: null,
    ...over,
  };
}

test("分支自成一本书：chainId 用自己的 id，卷号保留", () => {
  const vol3 = session({ id: "v3", chainIndex: 3, parentId: "v2" });
  const b = branchSessionFields(vol3, "branch-1", 5000);
  assert.equal(b.chainId, "branch-1");
  assert.equal(b.chainIndex, 3);
  assert.equal(b.parentId, "v2", "继承原卷的上一卷，不是原卷自己");
  assert.match(b.title, /另一条故事线/);
  assert.equal(b.genre, vol3.genre ?? null, "题材名随分支继承（UR5）");
});

test("UR5：分支继承题材名", () => {
  const vol = session({ id: "v1", genre: "重生" });
  assert.equal(branchSessionFields(vol, "b1", 5000).genre, "重生");
});

test("分支不会顶替原书：书架出现两本书，原书 latest 仍是第 3 卷", () => {
  const v1 = session({ id: "v1", chainIndex: 1 });
  const v2 = session({ id: "v2", chainIndex: 2, parentId: "v1", updatedAt: 2000 });
  const v3 = session({ id: "v3", chainIndex: 3, parentId: "v2", updatedAt: 3000 });
  const branch = branchSessionFields(v3, "b1", 9000);
  branch.updatedAt = 9000;

  const groups = groupSessions([v1, v2, v3, branch], []);
  assert.equal(groups.length, 2, "原书 + 分支书");
  const original = groups.find((g) => g.key === "book-a");
  assert.equal(original.latest.id, "v3", "原书的 latest 不能被分支顶替");
  const branchGroup = groups.find((g) => g.key === "b1");
  assert.equal(branchGroup.latest.id, "b1");
  assert.equal(branchGroup.volumes.length, 1);
});

test("脏数据修复：同一本书里重复卷号，保留最早的一条", () => {
  const v3 = session({ id: "v3", chainIndex: 3, createdAt: 1000 });
  const dup = session({ id: "dup", chainIndex: 3, createdAt: 8000, updatedAt: 9000 });
  const fixes = findDuplicateVolumeFixes([dup, v3]);
  assert.equal(fixes.length, 1);
  assert.equal(fixes[0].id, "dup");
  assert.equal(fixes[0].chainId, "dup");
  assert.match(fixes[0].title, /另一条故事线/);
  assert.deepEqual(fixes[0].ids, ["dup"]);
});

test("脏数据修复：分支后续卷沿 parentId 一起迁到新书，不留在原书", () => {
  const v1 = session({ id: "v1", chainIndex: 1, createdAt: 1000 });
  const v2 = session({ id: "v2", chainIndex: 2, parentId: "v1", createdAt: 2000 });
  const v3 = session({ id: "v3", chainIndex: 3, parentId: "v2", createdAt: 3000, updatedAt: 4000 });
  const dup = session({ id: "dup", chainIndex: 3, parentId: "v2", createdAt: 8000, updatedAt: 9000 });
  const dupNext = session({ id: "dup-next", chainIndex: 4, parentId: "dup", createdAt: 10000, updatedAt: 10000 });
  const fixes = findDuplicateVolumeFixes([v1, v2, v3, dup, dupNext]);
  assert.equal(fixes.length, 1);
  assert.deepEqual(fixes[0].ids.sort(), ["dup", "dup-next"]);

  const fixed = [v1, v2, v3, ...fixes[0].ids.map((id) => ({ ...([dup, dupNext].find((s) => s.id === id)), chainId: "dup" }))];
  const groups = groupSessions(fixed, []);
  const original = groups.find((g) => g.key === "book-a");
  const branch = groups.find((g) => g.key === "dup");
  assert.equal(original.latest.id, "v3", "原书最新卷仍是第 3 卷，不被分支后续卷顶掉");
  assert.equal(branch.latest.id, "dup-next", "分支后续卷归到分支书");
});
