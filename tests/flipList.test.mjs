// M3-1 列表 FLIP：可见范围、位移求差、超上限挑选（纯逻辑，不碰 DOM）
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSync } from "esbuild";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = buildSync({
  entryPoints: [join(root, "src/lib/motion/flipList.ts")],
  bundle: true,
  format: "esm",
  write: false,
  platform: "neutral",
  target: "es2022",
});
const code = out.outputFiles[0].text;
const mod = await import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`);

const { filterVisible, diffRects, pickAnimated, viewportInContainer, screenCenterInContainer } = mod;

// R1：这两个函数要读窗口尺寸
globalThis.window = { innerHeight: 800, innerWidth: 400 };

const rect = (key, top, left = 0, height = 60) => ({ key, left, top, width: 300, height });

test("filterVisible：保留窗口内 ± 一屏余量，窗口外一屏以上的丢掉", () => {
  const rects = [rect("a", -1200), rect("b", -200), rect("c", 100), rect("d", 900), rect("e", 3000)];
  const kept = filterVisible(rects, { top: 0, bottom: 600 }, 600).map((r) => r.key);
  assert.deepEqual(kept, ["b", "c", "d"]);
});

test("diffRects：位移 <1px 不算移动", () => {
  const before = [rect("a", 100), rect("b", 160)];
  const after = [rect("a", 100.4), rect("b", 220)];
  const diff = diffRects(before, after);
  assert.equal(diff.moved.length, 1);
  assert.equal(diff.moved[0].key, "b");
  assert.equal(diff.moved[0].dy, -60);
});

test("diffRects：added 与 removed 各归各位", () => {
  const before = [rect("a", 100), rect("b", 160)];
  const after = [rect("b", 100), rect("c", 160)];
  const diff = diffRects(before, after);
  assert.deepEqual(diff.added, ["c"]);
  assert.deepEqual(diff.removed, ["a"]);
  assert.equal(diff.moved.length, 1);
  assert.equal(diff.moved[0].key, "b");
});

test("diffRects：完全没变时三组都是空的", () => {
  const before = [rect("a", 100), rect("b", 160)];
  const diff = diffRects(before, [rect("a", 100), rect("b", 160)]);
  assert.equal(diff.moved.length + diff.added.length + diff.removed.length, 0);
});

test("pickAnimated：超上限时优先保留离屏幕中心近的", () => {
  const items = [
    { key: "far", left: 0, top: 2000 },
    { key: "near", left: 0, top: 10 },
    { key: "mid", left: 0, top: 100 },
  ];
  const { play, skip } = pickAnimated(items, { left: 0, top: 0 }, 2);
  assert.deepEqual(play.map((i) => i.key), ["near", "mid"]);
  assert.deepEqual(skip.map((i) => i.key), ["far"]);
});

test("pickAnimated：没超上限就全播", () => {
  const items = [{ key: "a", left: 0, top: 10 }];
  const { play, skip } = pickAnimated(items, { left: 0, top: 0 }, 3);
  assert.equal(play.length, 1);
  assert.equal(skip.length, 0);
});

test("R1：屏幕范围换算成容器坐标（滚了 2000px）", () => {
  const vp = viewportInContainer({ top: -2000 });
  assert.deepEqual(vp, { top: 2000, bottom: 2800 });
  const rows = [rect("a", 1000), rect("d", 1200), rect("b", 2400), rect("e", 3600), rect("c", 4000)];
  const kept = filterVisible(rows, vp, 800).map((r) => r.key);
  assert.deepEqual(kept, ["d", "b", "e"]);
});

test("R1：屏幕中心换算成容器坐标，超上限时优先播屏幕中间的行", () => {
  const center = screenCenterInContainer({ left: 0, top: -2000 });
  assert.deepEqual(center, { left: 200, top: 2400 });
  const items = [
    { key: "list-mid", left: 0, top: 5000 },
    { key: "screen-mid", left: 0, top: 2410 },
    { key: "top", left: 0, top: 900 },
  ];
  const { play } = pickAnimated(items, center, 1);
  assert.deepEqual(play.map((i) => i.key), ["screen-mid"]);
});
