import { test } from "node:test";
import assert from "node:assert/strict";
import { groupSessions, storyGroupKey } from "../src/lib/storyGroups.ts";

/** 造一个会话（只填分组逻辑关心的字段） */
function session(over = {}) {
  return {
    id: "s1",
    title: "沈砚的冒险",
    systemPrompt: "",
    providerId: "",
    model: "",
    thinkingEnabled: true,
    createdAt: 1000,
    updatedAt: 1000,
    kind: "adventure",
    ...over,
  };
}

test("普通故事：单个会话自成一本，标题取会话标题", () => {
  const s = session({ id: "a", title: "青云问道", updatedAt: 5000, kind: "adventure" });
  const groups = groupSessions([s], []);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].key, "a");
  assert.equal(groups[0].kind, "story");
  assert.equal(groups[0].title, "青云问道");
  assert.equal(groups[0].latest.id, "a");
  assert.equal(groups[0].volumes.length, 1);
  assert.equal(groups[0].favorite, false);
});

test("3 卷续集：折叠成一本，卷序升序，latest 指向第 3 卷，标题取第一卷", () => {
  const v1 = session({ id: "v1", title: "青云问道", chainId: "v1", chainIndex: 1, updatedAt: 1000 });
  const v2 = session({ id: "v2", title: "青云问道", chainId: "v1", chainIndex: 2, updatedAt: 2000, parentId: "v1" });
  const v3 = session({ id: "v3", title: "青云问道", chainId: "v1", chainIndex: 3, updatedAt: 3000, parentId: "v2" });
  const groups = groupSessions([v3, v1, v2], []);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].key, "v1");
  assert.deepEqual(groups[0].volumes.map((v) => v.id), ["v1", "v2", "v3"]);
  assert.equal(groups[0].latest.id, "v3");
  assert.equal(groups[0].title, "青云问道");
  assert.equal(groups[0].updatedAt, 3000);
});

test("从续集分出的分支（parentId 存在但 chainId 不同）：独立成一本", () => {
  const v2 = session({ id: "v2", title: "青云问道", chainId: "v1", chainIndex: 2, updatedAt: 2000 });
  // branchFromMessage 复制 chainId 的分支会留在同一本里；这里测的是 chainId 不同的情况
  const branch = session({ id: "b1", title: "青云问道（分支）", parentId: "v2", chainId: "b1", chainIndex: 2, updatedAt: 4000 });
  const groups = groupSessions([v2, branch], []);
  assert.equal(groups.length, 2);
  const branchGroup = groups.find((g) => g.key === "b1");
  assert.ok(branchGroup);
  assert.equal(branchGroup.title, "青云问道（分支）");
  assert.equal(branchGroup.volumes.length, 1);
  // 最近更新的分支排在前
  assert.equal(groups[0].key, "b1");
});

test("同一 chainId 的两条同卷号会话（分支复制 chainId）：latest 取最近更新的那条", () => {
  const v2 = session({ id: "v2", title: "青云问道", chainId: "v1", chainIndex: 2, updatedAt: 2000 });
  const branch = session({ id: "b2", title: "青云问道", chainId: "v1", chainIndex: 2, parentId: "v2", updatedAt: 6000 });
  const groups = groupSessions([v2, branch], []);
  assert.equal(groups[0].latest.id, "b2");
  assert.equal(groups[0].updatedAt, 6000);
});

test("聊天（kind=blank）：kind 为 chat", () => {
  const chat = session({ id: "c1", title: "帮我改简历", kind: "blank" });
  const groups = groupSessions([chat], []);
  assert.equal(groups[0].kind, "chat");
  assert.equal(groups[0].key, "c1");
});

test("收藏：组内任意一卷收藏即整本收藏，收藏排在最前", () => {
  const older = session({ id: "old", title: "老故事", updatedAt: 1000 });
  const v1 = session({ id: "v1", title: "新故事", chainId: "v1", chainIndex: 1, updatedAt: 2000 });
  const v2 = session({ id: "v2", title: "新故事", chainId: "v1", chainIndex: 2, updatedAt: 3000, parentId: "v1" });
  // 收藏挂在第 1 卷上，整本仍算收藏
  const groups = groupSessions([older, v2, v1], [{ id: "f1", sessionId: "v1", createdAt: 1 }]);
  assert.equal(groups[0].key, "v1");
  assert.equal(groups[0].favorite, true);
  assert.equal(groups[1].favorite, false);
});

test("storyGroupKey：chainId 优先，缺省用自身 id", () => {
  assert.equal(storyGroupKey(session({ id: "x" })), "x");
  assert.equal(storyGroupKey(session({ id: "x", chainId: "root" })), "root");
});
