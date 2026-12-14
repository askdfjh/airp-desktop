// 内容层止血回归：本轮提示预算、敌对档位指令、开局简报池与防重复记忆
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildFor, HISTORY, SESSIONS } from "./helpers/builderFixture.mjs";
import { buildOnstageBlock, normalizePeople } from "../src/lib/people.ts";
import { WORLD_BRIEF_POOLS, buildOpeningBrief, openingSignature, rememberOpeningBrief, resetRecentOpeningsForTests } from "../src/lib/openingRandomizer.ts";

// ===== 1. 【在场人物】不被整块丢弃 =====

const CAST_NAMES = ["守门弟子", "执事师兄", "药堂堂主", "同铺杂役"];

const historyWithCast = HISTORY.map((m) =>
  m.role === "assistant"
    ? {
        ...m,
        sceneAnalysis: JSON.stringify({
          location: "青云山石阶",
          time: "清晨",
          characters: `我、${CAST_NAMES.join("、")}`,
          cause: "寻师",
          hiddenProgress: "守门弟子已通报内门",
          cast: CAST_NAMES.map((name) => ({ name, toward: "hold" })),
          extras: [],
        }),
      }
    : m,
);

// 每人都写满字段，保证【在场人物】块远超 300 字（旧 600 字预算下会被整块丢掉）
const peopleWithCast = normalizePeople({
  people: CAST_NAMES.map((name, i) => ({
    name,
    identity: `青云山外门第${i + 1}位管事`,
    want: "把这一批新人的差事分清楚，顺便给自己留一条退路",
    redLine: "不在名册上的人一律不得进二门",
    refusal: "当场把话说死，不给对方留台阶",
    known: ["主角在寻师", "主角随身带着一封旧信"],
    pending: ["要不要替主角通报", "这封旧信该不该交上去"],
  })),
});

test("节拍卡 + 世界事件 + 4 名在场人物：在场人物不被整块丢弃", async () => {
  const list = await buildFor("adventureBlankStyle", {
    history: historyWithCast,
    people: peopleWithCast,
    pacingHint: "熟悉阶段·目标：让主角先摸清山门的规矩，再决定要不要报出师父的名号",
    worldEventLine: "山巅传来三声钟响，山门今日提前关闭。",
  });
  const hint = String(list.find((m) => m.role === "system" && String(m.content).includes("【在场人物】"))?.content ?? "");
  assert.ok(hint, "本轮提示里必须保留【在场人物】");
  assert.match(hint, /【本段节拍】/);
  assert.match(hint, /【世界事件】/);
  const kept = CAST_NAMES.filter((name) => hint.includes(name));
  assert.ok(kept.length >= 3, `在场人物至少保留 3 位，实际：${kept.join("、") || "无"}`);
  // 高优先级项先占预算，人物块按行裁剪也仍大于旧 600 字上限的剩余额度
  assert.ok(hint.length <= 1500, `本轮提示不应无限膨胀，实际 ${hint.length} 字`);
});

test("有程序议程时不再注入场景分析的 hiddenProgress，标题区分", async () => {
  const session = {
    ...SESSIONS.adventureBlankStyle,
    pacing: { rounds: [{ turn: 3 }] },
  };
  const { useSessionStore } = await import("../src/stores/sessionStore.ts");
  const { useUIStore } = await import("../src/stores/uiStore.ts");
  const { buildApiMessageList } = await import("../src/services/apiMessageBuilder.ts");
  const { BOOK } = await import("./helpers/builderFixture.mjs");
  useSessionStore.setState({ sessions: [session], activeSessionId: session.id, messages: {} });
  useUIStore.setState({ webSearchOn: false, pacingOn: true, peopleOn: true, hiddenProgressOn: true, uiMode: "simple" });

  const people = normalizePeople({
    people: [
      {
        name: "执事师兄",
        want: "把新人的差事攥在自己手里",
        agenda: { goal: "清点杂役名册", steps: ["调走名册", "换人"], filled: 0, lastMove: "把名册从执事房取走", lastMoveTurn: 3, quiet: false },
      },
    ],
  });
  const list = buildApiMessageList({
    sessionId: session.id,
    history: historyWithCast,
    lastUserContent: "我站在山门前。",
    fallbackSession: session,
    activeWorldBook: BOOK,
    activeGenPreset: undefined,
    activeInjections: [],
    sessionCards: [],
    sessionStates: [],
    people,
    stageState: null,
    parentMessages: [],
  });
  const all = list.map((m) => String(m.content)).join("\n");
  assert.match(all, /【幕后动向】/, "有议程时应注入程序跟踪的幕后动向");
  assert.doesNotMatch(all, /【场景暗线·正文勿直接写出】/, "议程非空时不该再注入场景暗线");

  // 同一份输入、议程为空时，hiddenProgress 才以「场景暗线」出现
  const noAgenda = normalizePeople({ people: [{ name: "执事师兄", want: "把新人的差事攥在自己手里" }] });
  const list2 = buildApiMessageList({
    sessionId: session.id,
    history: historyWithCast,
    lastUserContent: "我站在山门前。",
    fallbackSession: session,
    activeWorldBook: BOOK,
    activeGenPreset: undefined,
    activeInjections: [],
    sessionCards: [],
    sessionStates: [],
    people: noAgenda,
    stageState: null,
    parentMessages: [],
  });
  const all2 = list2.map((m) => String(m.content)).join("\n");
  assert.match(all2, /【场景暗线·正文勿直接写出】/);
});

// ===== 2. 敌对 / 厌恶档位的指令 =====

test("敌对与厌恶：写出拒绝或提条件，且 want 只出现一次", () => {
  const want = "把主角赶出山门";
  for (const tier of ["敌对", "厌恶"]) {
    const state = normalizePeople({
      people: [{ name: "执事师兄", identity: "外门执事", want, manualTier: tier }],
    });
    const block = buildOnstageBlock(state, ["执事师兄"]);
    assert.match(block, /对主角持敌意，默认拒绝或提条件/, tier);
    assert.match(block, new RegExp(`除非涉及他要的：${want}`), tier);
    assert.doesNotMatch(block, /想的是/, `${tier} 档不该再叠一遍「想的是」`);
    const hits = block.split(want).length - 1;
    assert.equal(hits, 1, `${tier} 档 want 应只出现一次，实际 ${hits} 次`);
  }

  // 中立档保持原样：只写「想的是」，不加敌意约束
  const neutral = normalizePeople({ people: [{ name: "守门弟子", want: "调进内门", manualTier: "中立" }] });
  const block = buildOnstageBlock(neutral, ["守门弟子"]);
  assert.match(block, /想的是调进内门/);
  assert.doesNotMatch(block, /默认拒绝或提条件/);
});

// ===== 3. 开局简报池不再自相矛盾 =====

test("WORLD_BRIEF_POOLS 不再出现「醒来」与旧怨旧情类关系", () => {
  const FORBIDDEN_RELATION = ["旧怨", "旧情", "前搭档", "旧相识", "旧同学", "旧同伴", "旧同门", "旧友", "旧名", "多年前", "多年未", "许久未", "曾经闹翻"];
  const allText = Object.entries(WORLD_BRIEF_POOLS).flatMap(([base, pool]) =>
    [
      ...pool.scene.map((s) => [base, "scene", s]),
      ...pool.situation.map((s) => [base, "situation", s]),
      ...pool.relation.map((s) => [base, "relation", s]),
    ],
  );
  for (const [base, field, value] of allText) {
    assert.doesNotMatch(value, /醒来/, `${base}.${field} 仍含「醒来」：${value}`);
  }
  for (const [base, field, value] of allText.filter((row) => row[1] === "relation")) {
    for (const word of FORBIDDEN_RELATION) {
      assert.ok(!value.includes(word), `${base}.relation 仍含「${word}」：${value}`);
    }
  }
});

// ===== 4. 开局简报的防重复记忆 =====

test("连续 buildOpeningBrief + rememberOpeningBrief 不重复同一签名", () => {
  resetRecentOpeningsForTests();
  let n = 0;
  const rng = (max) => (n = (n * 37 + 11) % 100000) % max;
  const sigs = [];
  for (let i = 0; i < 5; i++) {
    const brief = buildOpeningBrief({ worldBaseId: "cultivation", rng });
    rememberOpeningBrief(brief);
    sigs.push(openingSignature(brief));
  }
  assert.equal(new Set(sigs).size, sigs.length, `连续开局出现了重复签名：${sigs.join(" / ")}`);
});
