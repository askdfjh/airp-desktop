import { test } from "node:test";
import assert from "node:assert/strict";
import { defaultPacing } from "../src/lib/pacing.ts";
import { isGenericName } from "../src/lib/castWatch.ts";
import { cleanGenericPeople, normalizePeople } from "../src/lib/people.ts";
import * as compressModule from "../src/services/contextCompress.ts";

const {
  compressHintFor,
  maybePromptCompress,
  declineCompressHint,
  COMPRESS_HINT_TEXT,
  COMPRESS_EMPTY_TEXT,
  REMIND_COOLDOWN_MS,
} = compressModule;

const { useUIStore, migrateUIState } = await import("../src/stores/uiStore.ts");
const { useSessionStore } = await import("../src/stores/sessionStore.ts");
const { useProviderStore } = await import("../src/stores/providerStore.ts");

/** 把当前模型窗口临时设成 8000（真实判定走 getContextWindowTokens） */
function useWindow(tokens) {
  useProviderStore.setState({
    providers: [
      { id: "p-n4a", name: "n4a", baseUrl: "http://x", apiKey: "k", modelOverrides: { "m-n4a": { contextWindow: tokens } } },
    ],
    activeProviderId: "p-n4a",
    activeModel: "m-n4a",
  });
}

/* ---------- A1：autoCompress 旧值迁移 ---------- */

function migrateOf(version, state) {
  return migrateUIState(state, version);
}

test("A1 持久化 v3 的 auto / ask 迁移成「提示」，off 保持关闭", () => {
  assert.equal(migrateOf(3, { autoCompress: "auto" }).autoCompress, "hint");
  assert.equal(migrateOf(3, { autoCompress: "ask" }).autoCompress, "hint");
  assert.equal(migrateOf(3, { autoCompress: "off" }).autoCompress, "off");
  // 没有这个键（更老的备份）也回落提示
  assert.equal(migrateOf(3, {}).autoCompress, "hint");
  // 已经是新值的不受迁移影响
  assert.equal(migrateOf(4, { autoCompress: "off" }).autoCompress, "off");
  assert.equal(useUIStore.getState().autoCompress, "hint");
});

test("v4→v5 迁移：默认思考档位落为 low，默认创作风格升级为 auto（保留显式 stable/creative）", () => {
  const m1 = migrateOf(4, { creativity: "balanced" });
  assert.equal(m1.defaultThinkingLevel, "low");
  assert.equal(m1.creativity, "auto");
  const m2 = migrateOf(4, { creativity: "creative" });
  assert.equal(m2.defaultThinkingLevel, "low");
  assert.equal(m2.creativity, "creative");
  const m3 = migrateOf(5, { defaultThinkingLevel: "high", creativity: "balanced" });
  assert.equal(m3.defaultThinkingLevel, "high");
  assert.equal(m3.creativity, "balanced");
  assert.equal(useUIStore.getState().defaultThinkingLevel, "low");
  assert.equal(useUIStore.getState().creativity, "auto");
});

/* ---------- A2：三条提示的条件与优先级 ---------- */

const round = (n, chars = 300) => {
  const body = "字".repeat(chars);
  return [
    { id: `u${n}`, role: "user", content: body },
    { id: `a${n}`, role: "assistant", content: body },
  ];
};
const history = (n, chars = 300) => Array.from({ length: n }, (_, i) => round(i + 1, chars)).flat();

function sessionWith(pacingPatch = {}, extra = {}) {
  return {
    id: "s-n4a",
    title: "N4a 测试",
    chainIndex: 1,
    messages: [],
    pacing: { ...defaultPacing(1), ...pacingPatch },
    ...extra,
  };
}

test("A2 收束阶段出第一条；p≥1.0 出第二条；占用 ≥80% 出第三条", () => {
  const arcSession = sessionWith({ phase: "resolve" });
  assert.equal(compressHintFor(arcSession, history(2), 200_000), "arc");

  // 预算 1000，正文 1200 token → p=1.2
  const longSession = sessionWith({ budget: 1000 });
  assert.equal(compressHintFor(longSession, history(2, 600), 200_000), "long");

  // 8000 窗口：6000 固定注入 + 8 轮正文，占用必然过 80%
  const fullSession = sessionWith();
  assert.equal(compressHintFor(fullSession, history(8), 8000), "full");
  assert.equal(COMPRESS_HINT_TEXT.full.includes("上下文快满了"), true);
});

test("A2 同时满足多条只显示最后一条（占用 > 很长 > 收尾）", () => {
  const both = sessionWith({ phase: "resolve", budget: 1000 });
  assert.equal(compressHintFor(both, history(2, 600), 200_000), "long");
  assert.equal(compressHintFor(both, history(8, 600), 8000), "full");
});

test("A2 都没满足时不出提示", () => {
  assert.equal(compressHintFor(sessionWith({ budget: 1_000_000 }), history(1), 200_000), null);
});

test("A2 前两条拒绝后本卷不再出，第三条只走冷却", () => {
  // 20k 窗口下两轮正文离 80% 还很远，只会出「收尾」那条
  useWindow(20_000);
  useUIStore.setState({ compressing: false, lastCompressDeclineAt: 0, longStoryHint: null });
  const arc = sessionWith({ phase: "resolve" });
  useSessionStore.setState({ sessions: [arc], activeId: arc.id });

  declineCompressHint(arc.id, "arc");
  const after = useSessionStore.getState().sessions[0];
  assert.deepEqual(after.pacing.hintsDeclined, ["arc"]);
  assert.equal(compressHintFor(after, history(2), 20_000), null);
  assert.equal(maybePromptCompress(arc.id, history(2)), false);
  assert.equal(useUIStore.getState().longStoryHint, null);

  // 第三条：拒绝后冷却期内不再出，冷却过后照常出
  useWindow(8000);
  useUIStore.setState({ lastCompressDeclineAt: 0, longStoryHint: null, compressing: false });
  const full = sessionWith();
  useSessionStore.setState({ sessions: [full], activeId: full.id });
  assert.equal(maybePromptCompress(full.id, history(8)), false);
  assert.equal(useUIStore.getState().longStoryHint?.kind, "full");
  declineCompressHint(full.id, "full");
  assert.equal(useUIStore.getState().longStoryHint, null);
  // 冷却中：不再挂提示
  assert.equal(maybePromptCompress(full.id, history(8)), false);
  assert.equal(useUIStore.getState().longStoryHint, null);
  // 冷却过期后：照常出
  useUIStore.setState({ lastCompressDeclineAt: Date.now() - REMIND_COOLDOWN_MS - 1000 });
  maybePromptCompress(full.id, history(8));
  assert.equal(useUIStore.getState().longStoryHint?.kind, "full");
});

test("A2 占用 95% 连续发送 5 次也不会自动整理，也不拦截", () => {
  useWindow(8000);
  useUIStore.setState({ compressing: false, lastCompressDeclineAt: 0, longStoryHint: null, autoCompress: "hint" });
  const s = sessionWith();
  useSessionStore.setState({ sessions: [s], activeId: s.id });
  const msgs = history(8, 600); // 远超 8000 的 95%
  for (let i = 0; i < 5; i += 1) {
    assert.equal(maybePromptCompress(s.id, msgs), false);
    assert.equal(useUIStore.getState().compressing, false);
  }
  assert.equal(useUIStore.getState().longStoryHint?.kind, "full");
  // 自动整理的记账接口已删除
  assert.equal(compressModule.consumePendingAutoCompress, undefined);
});

test("A1 关闭整理提示后既不出提示也不拦截", () => {
  useUIStore.setState({ compressing: false, autoCompress: "off", longStoryHint: null, lastCompressDeclineAt: 0 });
  const s = sessionWith();
  useSessionStore.setState({ sessions: [s], activeId: s.id });
  assert.equal(maybePromptCompress(s.id, history(8)), false);
  assert.equal(useUIStore.getState().longStoryHint, null);
  useUIStore.setState({ autoCompress: "hint" });
});

test("A3 没有可整理内容时给明确提示，提示条留着", () => {
  assert.match(COMPRESS_EMPTY_TEXT, /最近几轮都要保留/);
});

/* ---------- A4：路人通用规则 ---------- */

const GENERIC = [
  "女杂役", "灰袍人", "瘦高个", "瘦高汉子", "药堂老者", "深灰道袍中年人", "伙夫",
  "灰布短褂", "矮个子同门", "内门师兄", "双髻小丫头", "青袍青年", "鼠须散修",
  "络腮胡", "背柴老汉", "短褐壮汉", "矮个守集人",
  "刀疤脸汉子", "独眼客", "白须老叟", "挑担货郎", "村口老妪", "黑脸卒",
];
const REAL = [
  "岑锐", "沈岳", "赵德贵", "沈砚舟", "傅青崖", "周鼎安", "严七", "乌", "老陈",
  "刘全", "胡老", "李老汉", "孙小满", "王虎", "冯执事", "何执役", "陆执事",
  "闭阁老", "沈师兄", "刘叔", "周显", "白素", "黑鸦", "玄机子", "青崖", "孙婆子", "阿福",
];

test("A4 描述词 + 身份尾词判为路人", () => {
  for (const name of GENERIC) assert.equal(isGenericName(name), true, name);
});

test("A4 真名与姓氏称呼不被误判", () => {
  for (const name of REAL) assert.equal(isGenericName(name), false, name);
});

test("A4 人物表清理：路人与关系边移出，锁过的和角色卡名保留", () => {
  const raw = {
    people: [
      { name: "沈砚舟", tier: "core" },
      { name: "刀疤脸汉子", tier: "extra" },
      { name: "药堂老者", tier: "minor", locked: ["identity"] },
      { name: "灰袍人", tier: "extra", manualTier: "中立" },
      { name: "白须老叟", tier: "extra" },
      { name: "村口老妪", tier: "extra" },
    ],
    edges: [
      { a: "沈砚舟", b: "刀疤脸汉子", label: "同行", note: "", turn: 3 },
      { a: "沈砚舟", b: "白须老叟", label: "问路", note: "", turn: 4 },
    ],
    log: [],
  };
  const before = normalizePeople(raw);
  const { state, removed } = cleanGenericPeople(before, { cardNames: ["村口老妪"], turn: 9 });
  assert.deepEqual(removed.sort(), ["刀疤脸汉子", "白须老叟"].sort());
  const names = state.people.map((p) => p.name).sort();
  assert.deepEqual(names, ["药堂老者", "村口老妪", "沈砚舟", "灰袍人"].sort());
  assert.equal(state.edges.length, 0);
  const logged = state.log.filter((l) => l.what === "改记为路人").map((l) => l.who).sort();
  assert.deepEqual(logged, ["刀疤脸汉子", "白须老叟"].sort());
  // 没有命中时原样返回
  const again = cleanGenericPeople(state, { cardNames: ["村口老妪"] });
  assert.deepEqual(again.removed, []);
});
