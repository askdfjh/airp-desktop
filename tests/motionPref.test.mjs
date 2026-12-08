// M5-3 动画强度：偏好 + 系统设置的判断与同步（纯逻辑，用假的 matchMedia / document）
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { buildSync } from "esbuild";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = buildSync({
  entryPoints: [join(root, "src/lib/motion/motionPref.ts")],
  bundle: true,
  format: "esm",
  write: false,
  platform: "neutral",
  target: "es2022",
});
const code = out.outputFiles[0].text;
const mod = await import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`);

const { effectiveReduced } = mod;

test("effectiveReduced：跟随系统（开/关）", () => {
  assert.equal(effectiveReduced("system", true), true);
  assert.equal(effectiveReduced("system", false), false);
});

test("effectiveReduced：手动减少即使系统没开也生效", () => {
  assert.equal(effectiveReduced("reduced", false), true);
  assert.equal(effectiveReduced("reduced", true), true);
});

test("effectiveReduced：完整即使系统开了也不减少", () => {
  assert.equal(effectiveReduced("full", true), false);
  assert.equal(effectiveReduced("full", false), false);
});

/** 假的 matchMedia：可改 matches，可手动触发 change */
function fakeWindow(initialReduced) {
  const listeners = new Set();
  const mql = {
    matches: initialReduced,
    addEventListener(type, fn) {
      if (type === "change") listeners.add(fn);
    },
    removeEventListener(type, fn) {
      if (type === "change") listeners.delete(fn);
    },
    fire(matches) {
      mql.matches = matches;
      for (const fn of [...listeners]) fn();
    },
  };
  return { mql, listeners, window: { matchMedia: () => mql } };
}

let env;

before(() => {
  env = fakeWindow(true);
  globalThis.window = env.window;
  globalThis.document = { documentElement: { dataset: {} } };
});

test("startMotionPrefSync：启动时按偏好写根节点", () => {
  const { startMotionPrefSync } = mod;
  let pref = "system";
  const storeFns = new Set();
  const stop = startMotionPrefSync(
    () => pref,
    (fn) => {
      storeFns.add(fn);
      return () => storeFns.delete(fn);
    },
  );
  // 系统开着 → 减少
  assert.equal(globalThis.document.documentElement.dataset.motion, "reduced");

  // 切到完整 → 属性删掉
  pref = "full";
  for (const fn of storeFns) fn();
  assert.equal(globalThis.document.documentElement.dataset.motion, undefined);

  // 切到减少 → 即使系统关掉也减少
  pref = "reduced";
  for (const fn of storeFns) fn();
  assert.equal(globalThis.document.documentElement.dataset.motion, "reduced");

  // 跟随系统 + 系统关掉 → 恢复动画
  pref = "system";
  env.mql.fire(false);
  assert.equal(globalThis.document.documentElement.dataset.motion, undefined);

  // 系统再开 → 立即减少（不用重启应用）
  env.mql.fire(true);
  assert.equal(globalThis.document.documentElement.dataset.motion, "reduced");

  // 完整 + 系统开 → 仍然完整
  pref = "full";
  for (const fn of storeFns) fn();
  assert.equal(globalThis.document.documentElement.dataset.motion, undefined);

  // 清理函数要同时注销 matchMedia 监听和 store 订阅
  stop();
  assert.equal(env.listeners.size, 0);
  assert.equal(storeFns.size, 0);

  // 停掉之后再触发系统变化，不该再改根节点
  env.mql.fire(true);
  assert.equal(globalThis.document.documentElement.dataset.motion, undefined);
});

test("isReducedMotion 读的是根节点属性", () => {
  const { isReducedMotion } = mod;
  assert.equal(isReducedMotion(), false);
  globalThis.document.documentElement.dataset.motion = "reduced";
  assert.equal(isReducedMotion(), true);
  delete globalThis.document.documentElement.dataset.motion;
});

test("isSystemReduced / subscribeSystemMotion 跟着假 matchMedia 走", () => {
  const { isSystemReduced, subscribeSystemMotion } = mod;
  assert.equal(isSystemReduced(), env.mql.matches);
  let called = 0;
  const unsub = subscribeSystemMotion(() => {
    called += 1;
  });
  env.mql.fire(!env.mql.matches);
  assert.equal(called, 1);
  unsub();
  env.mql.fire(!env.mql.matches);
  assert.equal(called, 1);
});

test("只有 motionPref 变化才重算（别的字段变化不该触碰根节点）", () => {
  const { startMotionPrefSync } = mod;
  // 假 store：和 AppShell 里的写法一样，只在 motionPref 变了才回调
  const state = { motionPref: "reduced", other: 0 };
  const listeners = new Set();
  const store = {
    getState: () => state,
    set: (patch) => {
      const prev = { ...state };
      Object.assign(state, patch);
      for (const fn of listeners) fn(state, prev);
    },
    subscribe: (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };

  let reads = 0;
  const stop = startMotionPrefSync(
    () => {
      reads += 1;
      return store.getState().motionPref;
    },
    (fn) =>
      store.subscribe((s, prev) => {
        if (s.motionPref !== prev.motionPref) fn();
      }),
  );
  assert.equal(reads, 1);
  assert.equal(globalThis.document.documentElement.dataset.motion, "reduced");

  // 其他字段变化：不该重新读偏好、也不该重写根节点
  store.set({ other: 1 });
  store.set({ other: 2 });
  assert.equal(reads, 1);

  // 偏好真的变了：重算一次
  store.set({ motionPref: "system" });
  assert.equal(reads, 2);
  // 当前假 matchMedia 是 reduce → 跟随系统仍是减少
  assert.equal(globalThis.document.documentElement.dataset.motion, "reduced");

  stop();
  assert.equal(listeners.size, 0);
});
