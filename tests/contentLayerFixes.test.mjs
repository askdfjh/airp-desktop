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
  // 阶段 B 卡点④：不再互斥，hiddenProgress 降级成次级补充一起送
  assert.match(all, /【场景暗线·正文勿直接写出】/, "有议程时场景暗线应降级保留，而不是整块丢掉");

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

// ===== 2. 敌对与暗中敌意指令（隐藏立场仅进提示词，绝不进 UI） =====

test("敌对与暗中敌意：独立立场指令准确注入，且敌对时 want 只出现一次", () => {
  const want = "把主角赶出山门";
  const hostileState = normalizePeople({
    people: [{ name: "执事师兄", identity: "外门执事", want, hostility: "hostile", baseWillingness: 45 }],
  });
  const blockH = buildOnstageBlock(hostileState, ["执事师兄"]);
  assert.match(blockH, /交流意愿：接话/);
  assert.match(blockH, /真实立场为敌对/);
  assert.match(blockH, new RegExp(`除非涉及他要的：${want}`));
  assert.doesNotMatch(blockH, /想的是/, "敌对时不该再叠一遍「想的是」");
  assert.equal(blockH.split(want).length - 1, 1, "敌对时 want 应只出现一次");

  // 笑面虎（高交流意愿 + 暗中敌意）：表面维持热络，被怀疑时先狡辩圆谎
  const hiddenState = normalizePeople({
    people: [{ name: "林师姐", identity: "同门师姐", want: "借机夺走名额", hostility: "hidden_hostile", baseWillingness: 70 }],
  });
  const blockHidden = buildOnstageBlock(hiddenState, ["林师姐"]);
  assert.match(blockHidden, /交流意愿：上心/);
  assert.match(blockHidden, /真实立场为暗中敌意/);
  assert.match(blockHidden, /圆谎|狡辩/);

  // 无敌意保持常态：写「想的是」，不加敌意约束
  const neutral = normalizePeople({ people: [{ name: "守门弟子", want: "调进内门", baseWillingness: 25, hostility: "none" }] });
  const blockN = buildOnstageBlock(neutral, ["守门弟子"]);
  assert.match(blockN, /想的是调进内门/);
  assert.doesNotMatch(blockN, /真实立场为敌对/);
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

test("细粒度去重：连续 4 次开局不重复同一 incident，最近 3 个 scene 也不撞", () => {
  resetRecentOpeningsForTests();
  let n = 0;
  const rng = (max) => (n = (n * 41 + 7) % 100000) % max;
  const incidents = [];
  const scenes = [];
  for (let i = 0; i < 4; i++) {
    const brief = buildOpeningBrief({ worldBaseId: "modern", rng });
    rememberOpeningBrief(brief);
    incidents.push(brief.incident);
    scenes.push(brief.scene);
  }
  assert.equal(new Set(incidents).size, incidents.length, `连续开局撞了同一异动：${incidents.join(" / ")}`);
  // 最近 3 个场景互不相同（第 4 次只跟前面 3 次比）
  for (let i = 0; i < scenes.length; i++) {
    const prev = scenes.slice(Math.max(0, i - 3), i);
    assert.ok(!prev.includes(scenes[i]), `第 ${i + 1} 次开局场景与最近 3 次重复：${scenes[i]}`);
  }
});

// ===== 5. offstage 与 hiddenProgress 同时存在：优先级保留 / 降级 =====

test("预算不足时保【幕后动向】、先裁【场景暗线】", async () => {
  const longHidden = "守门弟子已经把名册送到内门执事手里，二门那边正在核对每个人的来历。";
  const history = historyWithCast.map((m) =>
    m.role === "assistant"
      ? {
          ...m,
          sceneAnalysis: JSON.stringify({
            ...JSON.parse(m.sceneAnalysis),
            hiddenProgress: longHidden,
          }),
        }
      : m,
  );
  const session = { ...SESSIONS.adventureBlankStyle, pacing: { rounds: [{ turn: 3 }] } };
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
        agenda: {
          goal: "清点杂役名册",
          steps: ["调走名册", "换人"],
          filled: 0,
          lastMove: "把名册从执事房取走，顺手把两个不听话的名字划掉",
          lastMoveTurn: 3,
          quiet: false,
        },
      },
      ...CAST_NAMES.slice(1).map((name) => ({
        name,
        identity: "青云山外门管事",
        want: "把这一批新人的差事分清楚",
      })),
    ],
  });
  const list = buildApiMessageList({
    sessionId: session.id,
    history,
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
    // 把预算先吃掉（1200 字预算下），让 hidden 挤不进来
    pacingHint: "熟悉阶段·目标：".padEnd(620, "让主角先摸清山门的规矩"),
    worldEventLine: "山巅传来三声钟响。".padEnd(460, "山门今日提前关闭，各房都要派人去二门听差遣。"),
  });
  const hint = String(list.find((m) => m.role === "system" && String(m.content).includes("【幕后动向】"))?.content ?? "");
  const joined = list.map((m) => String(m.content)).join("\n");
  assert.match(joined, /【幕后动向】/, "预算紧张时【幕后动向】必须保留");
  assert.doesNotMatch(joined, /【场景暗线·正文勿直接写出】/, "预算紧张时应先裁掉【场景暗线】");
  assert.ok(hint.length <= 1600, `本轮提示不应无限膨胀，实际 ${hint.length} 字`);
});
