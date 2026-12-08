// M2b-6 共享元素过渡的纯逻辑单测（不依赖浏览器）
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSync } from "esbuild";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = buildSync({
  entryPoints: [join(root, "src/lib/motion/heroTransition.ts")],
  bundle: true,
  format: "esm",
  write: false,
  platform: "neutral",
  target: "es2022",
});
const code = out.outputFiles[0].text;
const hero = await import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`);

const base = {
  from: "home",
  to: "chat",
  supported: true,
  enabled: true,
  reducedMotion: false,
  sessionBusy: false,
  keyboardOpen: false,
  documentHidden: false,
  source: "found",
  uiMode: "simple",
};

test("正常书架 → 对话页：走展开", () => {
  assert.equal(hero.heroDecision({ ...base }).use, "hero-forward");
});

test("正常对话页 → 书架：走收回", () => {
  assert.equal(hero.heroDecision({ ...base, from: "chat", to: "home" }).use, "hero-back");
});

test("展开：逐条 fallback 条件", () => {
  const cases = [
    [{ supported: false }, "unsupported"],
    [{ enabled: false }, "disabled"],
    [{ reducedMotion: true }, "reduced-motion"],
    [{ documentHidden: true }, "document-hidden"],
    [{ uiMode: "classic" }, "classic-ui"],
    [{ sessionBusy: true }, "session-busy"],
    [{ keyboardOpen: true }, "keyboard-open"],
    [{ source: "missing" }, "source-missing"],
    [{ source: "offscreen" }, "source-offscreen"],
  ];
  for (const [patch, reason] of cases) {
    const r = hero.heroDecision({ ...base, ...patch });
    assert.equal(r.use, "fallback", JSON.stringify(patch));
    assert.equal(r.reason, reason, JSON.stringify(patch));
  }
});

test("收回：没有正在读的书 → fallback", () => {
  const r = hero.heroDecision({ ...base, from: "chat", to: "home", source: "missing" });
  assert.equal(r.use, "fallback");
  assert.equal(r.reason, "no-active-book");
});

test("不是书架 ↔ 对话：一律 fallback", () => {
  for (const [from, to] of [["home", "library"], ["home", "quickstart"], ["chat", "library"], ["library", "chat"]]) {
    const r = hero.heroDecision({ ...base, from, to });
    assert.equal(r.use, "fallback");
    assert.equal(r.reason, "not-shelf-chat");
  }
});

test("多个 fallback 同时命中：返回表格里靠前的那个", () => {
  const r = hero.heroDecision({
    ...base,
    supported: false,
    enabled: false,
    reducedMotion: true,
    sessionBusy: true,
    source: "missing",
  });
  assert.equal(r.reason, "unsupported");

  const r2 = hero.heroDecision({ ...base, enabled: false, uiMode: "classic", sessionBusy: true });
  assert.equal(r2.reason, "disabled");
});

test("token：旧回调晚于新路由执行时不覆盖路由", async () => {
  const gate = hero.createRouteGate();
  const applied = [];
  // 第一次：拿到 token 1，但回调延后执行
  const t1 = gate.next();
  // 第二次：新路由先到，token 变成 2 并立刻生效
  const t2 = gate.next();
  if (gate.isCurrent(t2)) applied.push("library");
  // 第一次的回调这时才执行
  if (gate.isCurrent(t1)) applied.push("chat");
  await Promise.resolve();
  assert.deepEqual(applied, ["library"]);
  assert.equal(gate.peek(), 2);
});

test("慢过渡：1 次不停用，2 次停用", () => {
  hero.__resetHeroStats();
  hero.noteHeroDuration(60, { autoDisable: true });
  assert.equal(hero.heroAutoDisabled(), false);
  hero.noteHeroDuration(140, { autoDisable: true });
  assert.equal(hero.heroAutoDisabled(), false);
  hero.noteHeroDuration(180, { autoDisable: true });
  assert.equal(hero.heroAutoDisabled(), true);
  hero.__resetHeroStats();
  assert.equal(hero.heroAutoDisabled(), false);
});

test("桌面不参与自动停用：连续 5 次 200ms 也不停", () => {
  hero.__resetHeroStats();
  for (let i = 0; i < 5; i++) hero.noteHeroDuration(200, { autoDisable: false });
  assert.equal(hero.heroAutoDisabled(), false);
  hero.__resetHeroStats();
});

test("等待加载的时间要扣掉：满 150ms 等待也不算慢", () => {
  // 起点 1000ms，ready 在 1160ms，其中等了 140ms → 实际 20ms
  assert.equal(hero.heroElapsed(1000, 1160, 140), 20);
  // 等待比总耗时还长（异常数据）时归零，不出现负数
  assert.equal(hero.heroElapsed(1000, 1100, 200), 0);
  // 没等待时就是差值
  assert.equal(hero.heroElapsed(1000, 1105, 0), 105);
});

test("收回找目标：可见的继续阅读卡片优先", () => {
  const view = { width: 1200, height: 800 };
  const list = [
    { id: "continue", rect: { top: 120, bottom: 300, left: 40, right: 400, width: 360, height: 180 } },
    { id: "row", rect: { top: 350, bottom: 410, left: 40, right: 400, width: 360, height: 60 } },
  ];
  assert.equal(hero.pickHeroTarget(list, view).id, "continue");
});

test("收回找目标：卡片不在屏幕内就找列表行", () => {
  const view = { width: 1200, height: 800 };
  const list = [
    { id: "continue", rect: { top: -300, bottom: -120, left: 40, right: 400, width: 360, height: 180 } },
    { id: "row", rect: { top: 300, bottom: 360, left: 40, right: 400, width: 360, height: 60 } },
  ];
  assert.equal(hero.pickHeroTarget(list, view).id, "row");
});

test("收回找目标：都不在屏幕内返回 null", () => {
  const view = { width: 1200, height: 800 };
  const list = [
    { id: "continue", rect: { top: 900, bottom: 1080, left: 40, right: 400, width: 360, height: 180 } },
    { id: "row", rect: { top: 1200, bottom: 1260, left: 40, right: 400, width: 360, height: 60 } },
    { id: "hidden", rect: { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 } },
  ];
  assert.equal(hero.pickHeroTarget(list, view), null);
});
