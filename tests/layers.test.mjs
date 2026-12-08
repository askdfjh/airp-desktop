// M1-4 浮层栈单测：Esc / 返回键只能关最上层，避免一次点击关掉两层。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transformSync } from "esbuild";

const src = readFileSync(new URL("../src/lib/motion/layers.ts", import.meta.url), "utf8");
const code = transformSync(src, { loader: "ts", format: "esm" }).code;
const {
  pushLayer,
  removeLayer,
  updateLayerDismissible,
  topLayer,
  isTopLayer,
  hasLayerAbove,
  dismissTop,
  layerCount,
  __resetLayers,
} = await import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`);

const fresh = () => {
  __resetLayers();
};

test("后压入的是栈顶", () => {
  fresh();
  pushLayer("a");
  pushLayer("b");
  assert.equal(topLayer().id, "b");
  assert.ok(isTopLayer("b"));
  assert.ok(!isTopLayer("a"));
  assert.ok(hasLayerAbove("a"));
  assert.ok(!hasLayerAbove("b"));
  assert.equal(layerCount(), 2);
});

test("重复 push 同一 id 只提升，不叠加", () => {
  fresh();
  pushLayer("a");
  pushLayer("b");
  pushLayer("a");
  assert.equal(layerCount(), 2);
  assert.equal(topLayer().id, "a");
});

test("移除后栈顶回落到下一层", () => {
  fresh();
  pushLayer("a");
  pushLayer("b");
  removeLayer("b");
  assert.equal(topLayer().id, "a");
  removeLayer("a");
  assert.equal(topLayer(), null);
  assert.equal(layerCount(), 0);
});

test("不可关闭的栈顶挡住 dismissTop", () => {
  fresh();
  pushLayer("sheet");
  pushLayer("confirm", false);
  let closed = [];
  assert.equal(dismissTop((id) => (closed.push(id), true)), false);
  assert.deepEqual(closed, []);
  updateLayerDismissible("confirm", true);
  assert.equal(dismissTop((id) => (closed.push(id), true)), true);
  assert.deepEqual(closed, ["confirm"]);
});

test("空栈 dismissTop 返回 false", () => {
  fresh();
  assert.equal(dismissTop(() => true), false);
});

test("下游关闭后不会误伤下层", () => {
  fresh();
  pushLayer("sheet");
  pushLayer("pop");
  removeLayer("pop");
  assert.ok(isTopLayer("sheet"));
  assert.ok(!hasLayerAbove("sheet"));
});
