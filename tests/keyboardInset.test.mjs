// M4-3 键盘占位：基准高度算法与 A/B 判断（纯函数）
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSync } from "esbuild";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = buildSync({
  entryPoints: [join(root, "src/lib/motion/keyboardInset.ts")],
  bundle: true,
  format: "esm",
  write: false,
  platform: "neutral",
  target: "es2022",
});
const code = out.outputFiles[0].text;
const mod = await import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`);

const { insetOf, modeOf } = mod;

test("insetOf：小于 80px 的差值视为 0（地址栏/候选栏）", () => {
  assert.equal(insetOf(800, 760, 0), 0);
  assert.equal(insetOf(800, 730, 10), 0);
});

test("insetOf：正常键盘高度按基准算", () => {
  assert.equal(insetOf(800, 500, 0), 300);
  assert.equal(insetOf(800, 500, 20), 280);
});

test("modeOf：窗口没变小 → overlay（需要自己抬）", () => {
  assert.equal(modeOf(800, 800, 300), "overlay");
});

test("modeOf：窗口跟着变小 → resize（不需要抬）", () => {
  assert.equal(modeOf(800, 500, 300), "resize");
});

test("modeOf：没有键盘 → none", () => {
  assert.equal(modeOf(800, 800, 0), "none");
  assert.equal(modeOf(800, 500, 0), "none");
});

test("insetOf：横屏基准同样适用", () => {
  assert.equal(insetOf(360, 200, 0), 160);
});
