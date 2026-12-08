// M2a-1 页面方向推算单测：方向错了，页面就会"反着推"。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transformSync } from "esbuild";

const src = readFileSync(new URL("../src/lib/motion/navDirection.ts", import.meta.url), "utf8");
const code = transformSync(src, { loader: "ts", format: "esm" }).code;
const mod = await import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`);

const { navDirection, screenKeyOf } = mod;

test("home → chat 是前进", () => {
  const r = navDirection(["home"], "chat");
  assert.equal(r.dir, "forward");
  assert.deepEqual(r.stack, ["home", "chat"]);
});

test("home → chat → home 是返回", () => {
  const r = navDirection(["home", "chat"], "home");
  assert.equal(r.dir, "back");
  assert.deepEqual(r.stack, ["home"]);
});

test("启动直接在 chat（栈只有 chat）→ home 仍是返回（命中父级规则）", () => {
  const r = navDirection(["chat"], "home");
  assert.equal(r.dir, "back");
  assert.deepEqual(r.stack, ["home"]);
});

test("对话页打开设置是同级，关掉设置回对话是返回", () => {
  const a = navDirection(["home", "chat"], "settings");
  assert.equal(a.dir, "lateral");
  assert.deepEqual(a.stack, ["home", "chat", "settings"]);

  const b = navDirection(a.stack, "chat");
  assert.equal(b.dir, "back");
  assert.deepEqual(b.stack, ["home", "chat"]);
});

test("对话页打开设置后点底栏书架：同级", () => {
  const r = navDirection(["home", "chat", "settings"], "home");
  assert.equal(r.dir, "lateral");
});

test("书架 / 新故事 / 素材 之间全部同级", () => {
  let stack = ["home"];
  for (const next of ["quickstart", "library", "home"]) {
    const r = navDirection(stack, next);
    assert.equal(r.dir, "lateral", `${stack.join(",")} → ${next}`);
    stack = r.stack;
  }
});

test("新故事开局进对话是前进，从故事设定去素材库是同级", () => {
  const a = navDirection(["home", "quickstart"], "chat");
  assert.equal(a.dir, "forward");

  const b = navDirection(a.stack, "library");
  assert.equal(b.dir, "lateral");
});

test("连续 25 次同级切换，栈不超过 20 项", () => {
  let stack = ["home"];
  for (let i = 0; i < 25; i++) {
    const next = i % 2 === 0 ? "quickstart" : "library";
    stack = navDirection(stack, next).stack;
    assert.ok(stack.length <= 20, `第 ${i + 1} 次后栈长 ${stack.length}`);
  }
});

test("screenKeyOf：设置打开时一律是 settings，connect 显示书架", () => {
  assert.equal(screenKeyOf({ simpleRoute: "chat", settingsOpen: true }), "settings");
  assert.equal(screenKeyOf({ simpleRoute: "home", settingsOpen: true }), "settings");
  assert.equal(screenKeyOf({ simpleRoute: "connect", settingsOpen: false }), "home");
  assert.equal(screenKeyOf({ simpleRoute: "settings", settingsOpen: false }), "home");
  assert.equal(screenKeyOf({ simpleRoute: "chat", settingsOpen: false }), "chat");
});
