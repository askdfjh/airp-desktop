// M4-1 弹层拖动判定（纯函数）
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSync } from "esbuild";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = buildSync({
  entryPoints: [join(root, "src/lib/motion/sheetDrag.ts")],
  bundle: true,
  format: "esm",
  write: false,
  platform: "neutral",
  target: "es2022",
});
const code = out.outputFiles[0].text;
const mod = await import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`);

const { shouldStartDrag, dragOffset, releaseDecision, velocityOf } = mod;

const base = { onHandle: false, contentAtEdge: false, inputFocused: false };

test("移动 4px：还没决定", () => {
  assert.equal(shouldStartDrag({ ...base, dx: 0, dy: 4, side: "bottom" }), "undecided");
});

test("横向 20px、纵向 8px：交给浏览器滚", () => {
  assert.equal(shouldStartDrag({ ...base, dx: 20, dy: 8, side: "bottom" }), "scroll");
});

test("向上拖底部弹层：不接管", () => {
  assert.equal(shouldStartDrag({ ...base, dx: 0, dy: -20, side: "bottom", contentAtEdge: true }), "scroll");
});

test("向下拖、内容不在顶部、不在把手：滚动内容", () => {
  assert.equal(shouldStartDrag({ ...base, dx: 0, dy: 20, side: "bottom" }), "scroll");
});

test("向下拖、内容不在顶部、在把手：拖动", () => {
  assert.equal(shouldStartDrag({ ...base, dx: 0, dy: 20, side: "bottom", onHandle: true }), "drag");
});

test("向下拖、内容在顶部、输入框聚焦、不在把手：滚动", () => {
  assert.equal(shouldStartDrag({ ...base, dx: 0, dy: 20, side: "bottom", contentAtEdge: true, inputFocused: true }), "scroll");
});

test("顶部弹层向上拖、内容已到底：拖动", () => {
  assert.equal(shouldStartDrag({ ...base, dx: 0, dy: -20, side: "top", contentAtEdge: true }), "drag");
});

test("dragOffset：反方向拉 1000px 也不超过 24", () => {
  assert.ok(Math.abs(dragOffset(-1000, "bottom")) < 24);
  assert.ok(dragOffset(-1000, "bottom") < 0);
});

test("dragOffset：朝关闭方向 1:1", () => {
  assert.equal(dragOffset(120, "bottom"), 120);
});

test("releaseDecision：拖了 35% 高度、速度 0 → 关闭", () => {
  assert.equal(releaseDecision({ offset: 350, height: 1000, velocity: 0 }), "close");
});

test("releaseDecision：拖了 10% 高度、速度 0.8 → 关闭", () => {
  assert.equal(releaseDecision({ offset: 100, height: 1000, velocity: 0.8 }), "close");
});

test("releaseDecision：只拖了 15px、速度 2 → 弹回（距离太小）", () => {
  assert.equal(releaseDecision({ offset: 15, height: 1000, velocity: 2 }), "snap");
});

test("releaseDecision：拖了 20% 高度、速度 0.2 → 弹回", () => {
  assert.equal(releaseDecision({ offset: 200, height: 1000, velocity: 0.2 }), "snap");
});

test("velocityOf：只用最近 80ms 的样本", () => {
  // 早期样本拉得很快，最后 80ms 其实很慢
  const samples = [
    { t: 0, y: 0 },
    { t: 40, y: 200 },
    { t: 120, y: 260 },
    { t: 200, y: 300 },
  ];
  const v = velocityOf(samples, 80);
  // 最近 80ms 内是 t=120..200，位移 40 / 80ms
  assert.equal(v, 0.5);
});

test("velocityOf：样本不足两个返回 0", () => {
  assert.equal(velocityOf([]), 0);
  assert.equal(velocityOf([{ t: 0, y: 10 }]), 0);
});
