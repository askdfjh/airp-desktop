import { test } from "node:test";
import assert from "node:assert/strict";
import { buildWorldContext } from "../src/lib/worldBookEngine.ts";

function entry(id, overrides = {}) {
  return {
    id,
    uid: Number(id) || 1,
    category: "设定",
    title: id,
    key: [id],
    content: `${id}内容`,
    constant: false,
    selective: false,
    order: 100,
    position: "system",
    insertionDepth: 50,
    disable: false,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

function book(entries) {
  return { id: "book", name: "规则书", entries };
}

test("规则书区分顺序注入和深度注入", () => {
  const result = buildWorldContext(book([
    entry("1", { constant: true, injection: { position: "relative", depth: 0, order: 100, role: "system", anchor: "before" } }),
    entry("2", { key: ["触发"], injection: { position: "absolute", depth: 2, order: 300, role: "user", anchor: "depth" } }),
  ]), "触发");
  assert.ok(result.text.includes("1内容"));
  assert.ok(!result.text.includes("2内容"));
  assert.equal(result.injections.length, 1);
  assert.equal(result.injections[0].role, "user");
  assert.equal(result.injections[0].depth, 2);
  assert.ok(result.matchedEntryIds.includes("2"));
});

test("同层顺序注入按 order 从大到小", () => {
  const result = buildWorldContext(book([
    entry("1", { constant: true, injection: { position: "relative", depth: 0, order: 100, role: "system", anchor: "before" } }),
    entry("2", { constant: true, injection: { position: "relative", depth: 0, order: 300, role: "system", anchor: "before" } }),
  ]), "");
  assert.ok(result.text.indexOf("2内容") < result.text.indexOf("1内容"));
});
