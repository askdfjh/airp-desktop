import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSync } from "esbuild";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = buildSync({
  entryPoints: [join(root, "src/lib/imageFormat.ts")],
  bundle: true,
  format: "esm",
  write: false,
  platform: "neutral",
  target: "es2022",
});
const mod = await import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString("base64")}`);
const { hasTransparency } = mod;

function rgba(pixels) {
  const data = new Uint8ClampedArray(pixels.length * 4);
  pixels.forEach(([r, g, b, a], i) => {
    data[i * 4] = r;
    data[i * 4 + 1] = g;
    data[i * 4 + 2] = b;
    data[i * 4 + 3] = a;
  });
  return data;
}

test("全部不透明 → false", () => {
  const opaque = rgba(Array.from({ length: 64 }, () => [10, 20, 30, 255]));
  assert.equal(hasTransparency(opaque, 16), false);
  assert.equal(hasTransparency(rgba([[0, 0, 0, 255]]), 4), false);
});

test("任一像素 alpha < 255 → true（含半透明）", () => {
  const px = Array.from({ length: 4 }, () => [0, 0, 0, 255]);
  px[2] = [0, 0, 0, 128];
  assert.equal(hasTransparency(rgba(px, 1), 4), true);
});

test("步长跳过中间像素时，靠末尾补查仍能命中最后一个像素", () => {
  const px = Array.from({ length: 5 }, () => [0, 0, 0, 255]);
  px[4] = [0, 0, 0, 0];
  assert.equal(hasTransparency(rgba(px, 1), 16), true);
});

test("按采样规则被跳过的像素会漏判（记录行为）", () => {
  const px = Array.from({ length: 100 }, () => [0, 0, 0, 255]);
  px[4] = [0, 0, 0, 0]; // 16 字节步长只查第 3、7… 个像素
  assert.equal(hasTransparency(rgba(px, 1), 16), false);
});
