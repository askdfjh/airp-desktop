import { test } from "node:test";
import assert from "node:assert/strict";
import {
  assignCastOriginLayers,
  mergeNpcOrigin,
  normalizeNpcOrigin,
  originBadgeLabel,
  resolveStoryVoiceMode,
} from "../src/lib/randomness/npcVoiceLayer.ts";
import {
  buildOnstageBlock,
  collectPeople,
  normalizePeople,
  setPersonOrigin,
  setProtagonistArchive,
} from "../src/lib/people.ts";
import { parseSceneAnalysis } from "../src/lib/sceneAnalyzer.ts";
import { extractProtagonistFromSession } from "../src/lib/protagonistInfo.ts";
import { splitNovelDialogue } from "../src/lib/novelDialogueHighlight.ts";

test("resolveStoryVoiceMode detects cross-layer genres only", () => {
  assert.equal(resolveStoryVoiceMode({ genre: "无限流", worldBaseId: "infinite" }), "infinite");
  assert.equal(resolveStoryVoiceMode({ genre: "异世界冒险", isInfinite: true }), "infinite");
  assert.equal(resolveStoryVoiceMode({ genre: "古言甜宠", hooks: ["穿书"] }), "transmigration");
  assert.equal(resolveStoryVoiceMode({ genre: "都市悬疑", worldBaseId: "rulehorror" }), "rulehorror");
  assert.equal(resolveStoryVoiceMode({ genre: "都市刑侦", worldBaseId: "modern" }), null);
  assert.equal(resolveStoryVoiceMode({ genre: "武侠江湖", worldBaseId: "wuxia" }), null);
});

test("assignCastOriginLayers separates infinite teammates from dungeon natives", () => {
  const slots = [
    { slot: "info" },
    { slot: "partner" },
    { slot: "rival" },
    { slot: "crisis" },
  ];
  assert.deepEqual(assignCastOriginLayers("infinite", slots), [
    "reincarnator",
    "reincarnator",
    "world_native",
    "world_native",
  ]);
  assert.deepEqual(assignCastOriginLayers("transmigration", slots), [
    "fellow_traveler",
    "world_native",
    "world_native",
    "world_native",
  ]);
  assert.deepEqual(assignCastOriginLayers("rulehorror", slots), [
    "anomaly",
    "civilian",
    "anomaly",
    "anomaly",
  ]);
  assert.deepEqual(assignCastOriginLayers(null, slots), [undefined, undefined, undefined, undefined]);
});

test("normalizeNpcOrigin and mergeNpcOrigin enforce mode boundaries and upgrade direction", () => {
  assert.equal(normalizeNpcOrigin("轮回队友", "infinite"), "reincarnator");
  assert.equal(normalizeNpcOrigin("原著人物", "infinite"), "world_native");
  assert.equal(normalizeNpcOrigin("anomaly", "infinite"), undefined);
  assert.equal(normalizeNpcOrigin("未知", "infinite"), undefined);

  assert.equal(mergeNpcOrigin(undefined, "world_native"), "world_native");
  assert.equal(mergeNpcOrigin("world_native", "reincarnator"), "reincarnator");
  assert.equal(mergeNpcOrigin("reincarnator", "world_native"), "reincarnator");
  assert.equal(mergeNpcOrigin("civilian", "anomaly"), "anomaly");
  assert.equal(mergeNpcOrigin("anomaly", "civilian"), "anomaly");
});

test("buildOnstageBlock injects origin badge and voice boundary when voiceMode is active", () => {
  const baseState = normalizePeople({
    people: [
      {
        name: "林岚",
        aliases: [],
        firstTurn: 1,
        lastSeenTurn: 2,
        affection: 5,
        trust: 5,
        identity: "资深轮回者",
        origin: "reincarnator",
      },
      {
        name: "张大夫",
        aliases: [],
        firstTurn: 1,
        lastSeenTurn: 2,
        affection: 0,
        trust: 0,
        identity: "镇上医馆郎中",
        origin: "world_native",
      },
    ],
  });

  const infiniteBlock = buildOnstageBlock(baseState, ["林岚", "张大夫"], [], 5, "infinite");
  assert.match(infiniteBlock, /轮回队友/);
  assert.match(infiniteBlock, /副本原住民/);
  assert.match(infiniteBlock, /口吻：/);
  assert.equal(originBadgeLabel("world_native", "infinite"), "副本原住民");

  const plainBlock = buildOnstageBlock(baseState, ["林岚", "张大夫"], [], 5, null);
  assert.doesNotMatch(plainBlock, /轮回队友/);
  assert.doesNotMatch(plainBlock, /口吻：/);
});

test("normalizePeople preserves old saves and supports protagonist archive and manual origin edit", () => {
  const legacy = normalizePeople({
    people: [
      {
        name: "旧角色",
        aliases: [],
        firstTurn: 1,
        lastSeenTurn: 1,
        affection: 2,
        trust: 1,
      },
    ],
    edges: [],
    dropped: [],
  });
  assert.equal(legacy.people.length, 1);
  assert.equal(legacy.people[0].origin, undefined);
  assert.equal(legacy.protagonist, undefined);

  const withHero = setProtagonistArchive(legacy, {
    identity: "刚入队的实习快递员",
    location: "暴雨夜的三号分拣站",
    goal: "天亮前查清失踪包裹去向",
  });
  assert.equal(withHero.protagonist?.identity, "刚入队的实习快递员");
  assert.equal(withHero.protagonist?.location, "暴雨夜的三号分拣站");
  assert.equal(withHero.protagonist?.goal, "天亮前查清失踪包裹去向");

  const updatedPeople = setPersonOrigin(withHero.people, "旧角色", "reincarnator");
  assert.equal(updatedPeople[0].origin, "reincarnator");

  const collectedFromLegacy = collectPeople(withHero.people, ["旧角色"], 2, {
    cards: [{ name: "旧角色", identity: "新人队友" }],
    origins: { 旧角色: "world_native" },
  });
  assert.equal(collectedFromLegacy.people[0].origin, "world_native");

  const keptUpgrade = collectPeople(updatedPeople, ["旧角色"], 3, {
    cards: [{ name: "旧角色", identity: "资深轮回者" }],
    origins: { 旧角色: "world_native" },
  });
  assert.equal(keptUpgrade.people[0].origin, "reincarnator");
});

test("parseSceneAnalysis parses protagonist archive and cast origin", () => {
  const raw = JSON.stringify({
    time: "夜十一点",
    place: "九龙城寨巷口",
    mood: "紧绷",
    protagonist: {
      identity: "被卷入主神空间的实习法医",
      location: "九龙城寨潮湿窄巷",
      goal: "在零点钟声前找到队徽并活下来",
    },
    cast: [
      { name: "陈骁", identity: "队长", mood: "冷静", origin: "reincarnator" },
      { name: "阿炳", identity: "茶档伙计", mood: "警惕", origin: "world_native" },
    ],
  });
  const parsed = parseSceneAnalysis(raw);
  assert.ok(parsed);
  assert.equal(parsed.protagonist?.identity, "被卷入主神空间的实习法医");
  assert.equal(parsed.protagonist?.location, "九龙城寨潮湿窄巷");
  assert.equal(parsed.protagonist?.goal, "在零点钟声前找到队徽并活下来");
  assert.equal(parsed.cast[0].origin, "reincarnator");
  assert.equal(parsed.cast[1].origin, "world_native");
});

test("extractProtagonistFromSession prioritizes people.protagonist and opening brief fields", () => {
  const fromBrief = extractProtagonistFromSession(
    {
      id: "s1",
      title: "试炼",
      genre: "无限流",
      systemPrompt: [
        "【开局主角】主角名为「林澈」（男主），第一人称视角。",
        "- 时间与场所：深夜停电的急诊科走廊",
        "- 主角此刻：刚醒来的值班实习医生",
        "- 第一处异动：腕表突然倒计时十分钟",
      ].join("\n"),
    },
    "林澈",
  );
  assert.ok(fromBrief);
  assert.equal(fromBrief.identity, "刚醒来的值班实习医生");
  assert.equal(fromBrief.location, "深夜停电的急诊科走廊");
  assert.equal(fromBrief.goal, "腕表突然倒计时十分钟");
  assert.match(fromBrief.premise, /身份：刚醒来的值班实习医生/);

  const fromArchive = extractProtagonistFromSession(
    {
      id: "s1",
      title: "试炼",
      genre: "无限流",
      systemPrompt: "",
    },
    "林澈",
    {
      protagonist: {
        identity: "编号09轮回新人",
        location: "生化危城地下铁",
        goal: "与队友汇合撤离",
      },
    },
  );
  assert.ok(fromArchive);
  assert.equal(fromArchive.identity, "编号09轮回新人");
  assert.equal(fromArchive.location, "生化危城地下铁");
  assert.equal(fromArchive.goal, "与队友汇合撤离");
});

test("splitNovelDialogue separates paired quotes while leaving unclosed or multiline text safe", () => {
  assert.deepEqual(splitNovelDialogue("他抬头看过去，「别动，门外有人。」然后压低声音。"), [
    { text: "他抬头看过去，", isDialogue: false },
    { text: "「别动，门外有人。」", isDialogue: true },
    { text: "然后压低声音。", isDialogue: false },
  ]);

  assert.deepEqual(splitNovelDialogue("『站住』与“等一下”"), [
    { text: "『站住』", isDialogue: true },
    { text: "与", isDialogue: false },
    { text: "“等一下”", isDialogue: true },
  ]);

  assert.deepEqual(splitNovelDialogue("「还没说完的流式半句"), [
    { text: "「还没说完的流式半句", isDialogue: false },
  ]);

  assert.deepEqual(splitNovelDialogue("「第一行没闭合\n第二行」"), [
    { text: "「第一行没闭合\n第二行」", isDialogue: false },
  ]);
});
