import { test } from "node:test";
import assert from "node:assert/strict";
import { sessionProfile, bookForSession, BLANK_ID } from "../src/lib/sessionProfile.ts";

const BOOK_A = { id: "book-a", name: "A", entries: [] };
const BOOK_B = { id: "book-b", name: "B", entries: [] };
const BOOKS = [BOOK_A, BOOK_B];

test("冒险会话（旧数据，没存底座）：跟随全局启用的规则书，文风可自动匹配，排版开", () => {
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

test("冒险会话存了自己的底座：不再跟随全局", () => {
  const p = sessionProfile({ kind: "adventure", worldBookId: "book-b", stylePresetId: null }, "book-a");
  assert.equal(p.baseId, "book-b");
  assert.equal(p.baseFollowsGlobal, false);
});

test("冒险会话底座写成 blank：按空白处理，联网仍默认关", () => {
  const p = sessionProfile({ kind: "adventure", worldBookId: BLANK_ID }, "book-a");
  assert.equal(p.baseId, null);
  assert.equal(p.baseFollowsGlobal, false);
  assert.equal(p.webSearchDefault, false);
});

test("空白会话（未开排版）：底座空白、文风空白、排版关、联网默认关", () => {
  const p = sessionProfile({ kind: "blank", formatEnabled: false }, "book-global");
  assert.deepEqual(p, {
    baseId: null,
    baseFollowsGlobal: false,
    styleId: null,
    styleBlank: true,
    format: false,
    webSearchDefault: false,
  });
});

test("空白会话开启排版：只有 format 变，底座/文风仍是空白，联网默认关", () => {
  const p = sessionProfile({ kind: "blank", formatEnabled: true }, "book-global");
  assert.equal(p.baseId, null);
  assert.equal(p.styleBlank, true);
  assert.equal(p.format, true);
  assert.equal(p.webSearchDefault, false);
});

test("聊天也行挂底座（talk + worldBookId）：底座生效、排版仍关、联网默认关", () => {
  const p = sessionProfile(
    { kind: "blank", worldBookId: "book-b", stylePresetId: BLANK_ID, formatEnabled: false },
    "book-a",
  );
  assert.equal(p.baseId, "book-b");
  assert.equal(p.format, false);
  assert.equal(p.styleBlank, true);
  assert.equal(p.webSearchDefault, false);
});

test("冒险会话文风写成 blank：styleBlank 生效，但排版照旧开", () => {
  const p = sessionProfile({ kind: "adventure", stylePresetId: BLANK_ID }, "book-a");
  assert.equal(p.styleBlank, true);
  assert.equal(p.format, true);
});

test("会话为空：按冒险处理（等价旧的 kind ?? adventure），联网默认关", () => {
  const p = sessionProfile(null, null);
  assert.equal(p.baseId, null);
  assert.equal(p.baseFollowsGlobal, true);
  assert.equal(p.styleBlank, false);
  assert.equal(p.format, true);
  assert.equal(p.webSearchDefault, false);
});

test("bookForSession：空白返回 null、跟随全局用全局书、自己绑定按 id 找、找不到当空白", () => {
  assert.equal(bookForSession(sessionProfile({ kind: "adventure", worldBookId: BLANK_ID }, "book-a"), BOOKS, BOOK_A), null);
  assert.equal(bookForSession(sessionProfile({ kind: "adventure" }, "book-a"), BOOKS, BOOK_A), BOOK_A);
  assert.equal(bookForSession(sessionProfile({ kind: "adventure", worldBookId: "book-b" }, "book-a"), BOOKS, BOOK_A), BOOK_B);
  assert.equal(bookForSession(sessionProfile({ kind: "adventure", worldBookId: "book-x" }, "book-a"), BOOKS, BOOK_A), null);
});

test("冒险会话关掉排版（U4 真开关）：format=false，其余不变", () => {
  const p = sessionProfile({ kind: "adventure", formatEnabled: false }, "book-a");
  assert.equal(p.format, false);
  assert.equal(p.baseId, "book-a");
  assert.equal(p.baseFollowsGlobal, true);
  assert.equal(p.styleBlank, false);
});

test("冒险会话开着排版（迁移 v11 之后的老故事）：format=true", () => {
  const p = sessionProfile({ kind: "adventure", formatEnabled: true }, null);
  assert.equal(p.format, true);
});

test("BLANK_ID 是保留值 blank", () => {
  assert.equal(BLANK_ID, "blank");
});
