import { test } from "node:test";
import assert from "node:assert/strict";
import { sessionProfile, BLANK_ID } from "../src/lib/sessionProfile.ts";

test("冒险会话：底座跟随全局启用的规则书，文风可自动匹配，排版开", () => {
  const p = sessionProfile({ kind: "adventure", stylePresetId: null }, "book-global");
  assert.deepEqual(p, {
    baseId: "book-global",
    baseFollowsGlobal: true,
    styleId: null,
    styleBlank: false,
    format: true,
    webSearchDefault: false,
  });
});

test("冒险会话显式绑定文风：styleId 透传", () => {
  const p = sessionProfile({ kind: "adventure", stylePresetId: "preset-x" }, "book-global");
  assert.equal(p.styleId, "preset-x");
  assert.equal(p.styleBlank, false);
});

test("空白会话（未开排版）：底座空白、文风空白、排版关、联网默认开", () => {
  const p = sessionProfile({ kind: "blank", formatEnabled: false }, "book-global");
  assert.deepEqual(p, {
    baseId: null,
    baseFollowsGlobal: false,
    styleId: null,
    styleBlank: true,
    format: false,
    webSearchDefault: true,
  });
});

test("空白会话开启排版：只有 format 变，底座/文风仍是空白", () => {
  const p = sessionProfile({ kind: "blank", formatEnabled: true }, "book-global");
  assert.equal(p.baseId, null);
  assert.equal(p.styleBlank, true);
  assert.equal(p.format, true);
  assert.equal(p.webSearchDefault, true);
});

test("会话为空：按冒险处理（等价旧的 kind ?? adventure）", () => {
  const p = sessionProfile(null, null);
  assert.equal(p.baseId, null);
  assert.equal(p.baseFollowsGlobal, true);
  assert.equal(p.styleBlank, false);
  assert.equal(p.format, true);
  assert.equal(p.webSearchDefault, false);
});

test("BLANK_ID 是保留值 blank", () => {
  assert.equal(BLANK_ID, "blank");
});
