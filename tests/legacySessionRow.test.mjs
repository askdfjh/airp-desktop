import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeLegacySessionRow } from "../src/lib/legacySessionRow.ts";

// R4：0.3.4 及更早的备份/合并数据里，会话行没有 worldBookId 这一列，直接进库会把
// 故事排版关掉、聊天没有底座与文风。这里固定「旧行进来要怎么补、新行不许动」。

test("旧故事行（没有 worldBookId）：formatEnabled 补 1", () => {
  const row = {
    id: "s-adventure",
    kind: "adventure",
    formatEnabled: 0,
    stylePresetId: "preset-1",
  };
  const out = normalizeLegacySessionRow(row);
  assert.equal(out.formatEnabled, 1);
  assert.equal(out.worldBookId, undefined);
  assert.equal(out.stylePresetId, "preset-1");
});

test("旧故事行没有 formatEnabled 字段：也补 1", () => {
  const out = normalizeLegacySessionRow({ id: "s2", kind: "adventure" });
  assert.equal(out.formatEnabled, 1);
});

test("旧聊天行：worldBookId / stylePresetId 补 blank", () => {
  const out = normalizeLegacySessionRow({ id: "s3", kind: "blank", formatEnabled: 0 });
  assert.equal(out.worldBookId, "blank");
  assert.equal(out.stylePresetId, "blank");
  assert.equal(out.formatEnabled, 0);
});

test("旧聊天行缺 kind：按故事处理，不动底座字段", () => {
  const out = normalizeLegacySessionRow({ id: "s4" });
  assert.equal(out.formatEnabled, 1);
  assert.equal(out.worldBookId, undefined);
});

test("新行（带 worldBookId 键）原样保留：用户自己关掉的排版不许掰回来", () => {
  const row = { id: "s5", kind: "adventure", formatEnabled: 0, worldBookId: "book-1" };
  const out = normalizeLegacySessionRow(row);
  assert.deepEqual(out, row);
  assert.equal(out.formatEnabled, 0);
});

test("新聊天行（worldBookId 为 null）也在新格式里，不再补值", () => {
  const row = { id: "s6", kind: "blank", worldBookId: null, stylePresetId: null, formatEnabled: 1 };
  const out = normalizeLegacySessionRow(row);
  assert.deepEqual(out, row);
});

test("不修改入参对象", () => {
  const row = { id: "s7", kind: "blank" };
  normalizeLegacySessionRow(row);
  assert.deepEqual(row, { id: "s7", kind: "blank" });
});

test("脏数据（null / 数组 / 字符串）原样返回，不抛异常", () => {
  const arr = [1, 2];
  assert.equal(normalizeLegacySessionRow(null), null);
  assert.equal(normalizeLegacySessionRow(arr), arr);
  assert.equal(normalizeLegacySessionRow("x"), "x");
});
