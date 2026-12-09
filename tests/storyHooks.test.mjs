// TB-D4 可叠加设定（重生 / 穿越 / 系统）
import { test } from "node:test";
import assert from "node:assert/strict";
import { availableHooks, hookFromTropeId, hookTropeIds, STORY_HOOKS, toggleHook } from "../src/lib/storyHooks.ts";

const ids = (hooks) => hooks.map((hook) => hook.id);

test("STORY_HOOKS 三个设定映射到现成热梗 id", () => {
  assert.deepEqual(
    STORY_HOOKS.map((hook) => [hook.id, hook.tropeId]),
    [
      ["rebirth", "reincarnation"],
      ["transmigration", "transmigration"],
      ["system", "system"],
    ],
  );
  assert.equal(hookFromTropeId("reincarnation").label, "重生");
  assert.equal(hookFromTropeId("none"), undefined);
  assert.deepEqual(hookTropeIds(["rebirth", "system"]), ["reincarnation", "system"]);
});

test("availableHooks：题材本身就是该设定时隐藏，不兼容的不出现", () => {
  assert.deepEqual(ids(availableHooks("reincarnation", () => true)), ["transmigration", "system"]);
  assert.deepEqual(ids(availableHooks("transmigration", () => true)), ["rebirth", "system"]);
  assert.deepEqual(ids(availableHooks("system", () => true)), ["rebirth", "transmigration"]);
  // 背景不兼容（比如古代宫闱对 system 不兼容）
  assert.deepEqual(ids(availableHooks("palace", (tropeId) => tropeId !== "system")), ["rebirth", "transmigration"]);
  assert.deepEqual(ids(availableHooks("palace", () => false)), []);
});

test("toggleHook：重生与穿越互斥，系统可叠加，再点一次取消", () => {
  assert.deepEqual(toggleHook([], "rebirth"), ["rebirth"]);
  assert.deepEqual(toggleHook(["rebirth"], "transmigration"), ["transmigration"]);
  assert.deepEqual(toggleHook(["transmigration"], "rebirth"), ["rebirth"]);
  assert.deepEqual(toggleHook(["rebirth"], "system"), ["rebirth", "system"]);
  assert.deepEqual(toggleHook(["rebirth", "system"], "system"), ["rebirth"]);
  assert.deepEqual(toggleHook(["system"], "rebirth"), ["rebirth", "system"]);
});
