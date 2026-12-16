import { test } from "node:test";
import assert from "node:assert/strict";
import { buildTropeOpeningDirective, buildTropeSystemPrompt, getTropeById } from "../src/lib/popularTropes.ts";
import { getTopicOpeningScenarios } from "../src/lib/topicOpenings.ts";
import {
  INFINITE_WORLD_ARCHETYPES,
  WORLD_BRIEF_POOLS,
  formatInfiniteWorldDirective,
  pickInfiniteWorldArchetype,
  resetRecentOpeningsForTests,
} from "../src/lib/openingRandomizer.ts";
import { resolveSessionDraw } from "../src/lib/randomness/autoCast.ts";
import {
  WORK_COOLDOWN_MS,
  appendArchetypeRecord,
  appendLandedWork,
  drawInfiniteArchetype,
  emptyInfiniteWorldHistory,
  extractInfiniteArchetypeId,
  extractLandedWorkTitle,
  getExcludedWorksForArchetype,
  parseInfiniteWorldHistory,
} from "../src/lib/randomness/infiniteWorld.ts";
import {
  LANDED_COOLDOWN_MS,
  PICK_HISTORY_LIMIT,
  appendLandedOpening,
  appendOpeningPicks,
  emptyOpeningCooldown,
  formatOpeningExclusionDirective,
  getExcludedLandedOpenings,
  parseOpeningCooldown,
  pickWeightedWithCooldown,
} from "../src/lib/randomness/openingCooldown.ts";
import { BASE_SUBS } from "../src/lib/topicBases.ts";
import { buildOpeningBrief } from "../src/lib/openingRandomizer.ts";
import { buildProtagonistPrompt } from "../src/lib/worldAudience.ts";
import { drawSession } from "../src/lib/randomness/draw.ts";
import { STAGES } from "../src/lib/randomness/stagePool.ts";
import { renderSketch } from "../src/lib/randomness/skeleton.ts";
import { buildCardPrompt, parseCardResponse, toCharacterCard } from "../src/lib/randomness/cardPrompt.ts";
import { buildCharacterContext } from "../src/lib/characterExtract.ts";
import { normalizePeople, seedPeopleFromCast } from "../src/lib/people.ts";
import { defaultPacing } from "../src/lib/pacing.ts";
import { beginTurn } from "../src/lib/director.ts";
import { STAGE_TEMPLATES, pickWorldEvent } from "../src/lib/worldPulse.ts";
import { buildVolumePlanPrompt } from "../src/services/volumePlan.ts";

test("无限流松绑：允许熟知影视/动漫/游戏/小说世界观，规则书守大框架", () => {
  const infinite = getTropeById("infinite");
  assert.ok(infinite);
  assert.doesNotMatch(infinite.rule, /不要把副本设定写成某个已有作品的复刻/);
  assert.match(infinite.rule, /影视|动漫|游戏|小说/);

  const sys = buildTropeSystemPrompt({ tropeId: "infinite", worldviewId: "infinite" });
  const open = buildTropeOpeningDirective({ tropeId: "infinite", worldviewId: "infinite" });
  assert.match(sys, /经典影视|动漫|小说|游戏/);
  assert.doesNotMatch(sys, /不要引用、复刻或暗示任何具体小说/);
  assert.doesNotMatch(open, /不要出现任何具体作品名/);

  const scenarios = getTopicOpeningScenarios("all-infinite", "infinite", "male");
  assert.ok(scenarios.length > 0);
  assert.match(scenarios[0].systemPromptTemplate, /熟知的影视|动漫|游戏|小说/);
  assert.doesNotMatch(scenarios[0].systemPromptTemplate, /不要引用任何具体作品/);

  const infPool = WORLD_BRIEF_POOLS.infinite;
  for (const field of [infPool.scene, infPool.situation, infPool.relation]) {
    for (const item of field) assert.doesNotMatch(item, /醒来/);
  }
});

test("无限流跨媒介方向池：无硬编码作品举例、连续抽取去重、绑定合法舞台池", () => {
  resetRecentOpeningsForTests();
  assert.ok(INFINITE_WORLD_ARCHETYPES.length >= 12);
  const validStages = new Set(STAGES.map((s) => s.id));
  for (const a of INFINITE_WORLD_ARCHETYPES) {
    assert.doesNotMatch(a.label + a.hint, /[《》]/, `不应硬编码具体书名：${a.label}`);
    assert.ok(a.stages.length > 0, `${a.id} 缺少绑定舞台`);
    for (const sid of a.stages) assert.ok(validStages.has(sid), `${a.id} 包含未知舞台 ${sid}`);
  }
  const picks = [];
  for (let i = 0; i < 6; i++) {
    picks.push(pickInfiniteWorldArchetype(() => 0));
  }
  assert.equal(new Set(picks.map((p) => p.id)).size, 6, "连续 6 次抽取不应重复同一方向");
  const directive = formatInfiniteWorldDirective(picks[0]);
  assert.match(directive, new RegExp(picks[0].label));
  assert.doesNotMatch(directive, /[《》]/, "方向指令不应举具体作品例子，防止锚定");

  // 无限流抽到武侠/科幻等跨界舞台时，resolveSessionDraw 应直接复用，且 preferredStages 能把舞台收敛进匹配方向
  const wuxiaDraw = drawSession({ seed: "inf-wuxia", stageId: "wuxia" });
  const reused = resolveSessionDraw({ worldBaseId: "infinite", audience: "male", draw: wuxiaDraw });
  assert.equal(reused.seed, wuxiaDraw.seed);
  assert.equal(reused.stage.id, "wuxia");

  const scifiArch = INFINITE_WORLD_ARCHETYPES.find((a) => a.id === "scifi");
  const scoped = resolveSessionDraw({
    worldBaseId: "infinite",
    audience: "female",
    preferredStages: scifiArch.stages,
  });
  assert.ok(scifiArch.stages.includes(scoped.stage.id), `抽中舞台 ${scoped.stage.id} 应落在 ${scifiArch.stages.join(",")}`);

  // 跨底座题材（规则怪谈/民俗/末世挂在 modern 底座下）：命中 preferredStages 时必须原样复用 draw，不得退回现代默认池重抽
  for (const [stageId, worldBaseId] of [
    ["rulehorror", "modern"],
    ["folklore", "modern"],
    ["folklore", "ancient"],
    ["apocalypse", "modern"],
  ]) {
    const initial = drawSession({ seed: `cross-${stageId}-${worldBaseId}`, stageId, castPack: "thriller", disableMechanics: true });
    const kept = resolveSessionDraw({
      worldBaseId,
      draw: initial,
      preferredStages: [stageId],
      castPack: "thriller",
      disableMechanics: true,
    });
    assert.equal(kept.seed, initial.seed, `${stageId} 在 ${worldBaseId} 下被意外重抽`);
    assert.equal(kept.stage.id, stageId);
    assert.equal(kept.mechanics.length, 0);
  }
});

test("无限流真随机维度抽样 + 同维度落地作品 14 天冷却排除 + 文本提取", () => {
  const t0 = 1_700_000_000_000;
  let history = emptyInfiniteWorldHistory();
  // 连续不同 seed 真随机抽 10 次并写入历史，应覆盖多个不同维度且不连续撞同一个
  const drawnIds = [];
  for (let i = 0; i < 10; i++) {
    const res = drawInfiniteArchetype({ seed: `rng-seed-${i}`, history, now: t0 + i * 1000 });
    drawnIds.push(res.archetype.id);
    history = appendArchetypeRecord(history, res.archetype.id, t0 + i * 1000);
  }
  assert.ok(new Set(drawnIds).size >= 6, `真随机抽 10 次应覆盖多个维度，实际：${drawnIds.join(",")}`);

  // 落地作品写入、持久化序列化、冷却期内排除、跨维度隔离与过期释放
  let h = emptyInfiniteWorldHistory();
  h = appendArchetypeRecord(h, "anime", t0);
  h = appendLandedWork(h, "anime", "《海贼王》", t0 + 100);
  h = appendArchetypeRecord(h, "wuxia", t0 + 200);
  h = appendLandedWork(h, "wuxia", "倚天屠龙记", t0 + 300);

  const restored = parseInfiniteWorldHistory(JSON.stringify(h));
  assert.deepEqual(getExcludedWorksForArchetype(restored, "anime", t0 + 1000), ["海贼王"]);
  assert.deepEqual(getExcludedWorksForArchetype(restored, "wuxia", t0 + 1000), ["倚天屠龙记"]);

  // 同维度第 2 次抽到 anime，应带上【近期已用作品·本局禁止再选】且含《海贼王》
  const secondAnime = drawInfiniteArchetype({ archetypeId: "anime", history: restored, now: t0 + 1000 });
  const directiveWithExclude = formatInfiniteWorldDirective(secondAnime.archetype, secondAnime.excludedWorks);
  assert.match(directiveWithExclude, /【近期已用作品·本局禁止再选】/);
  assert.match(directiveWithExclude, /《海贼王》/);

  // 超过 14 天后自动过期释放
  assert.deepEqual(getExcludedWorksForArchetype(restored, "anime", t0 + WORK_COOLDOWN_MS + 1000), []);

  // 提取器能从真实样张提取出对应作品名与维度（忽略任务名《卍字案》）
  const sample1 =
    "冰冷的机械音在你脑海中炸响时，你正站在《大宋提刑官》里阴暗森严的死囚牢外……“副本《卍字案》开启，主线任务：协助宋慈查明真凶。”";
  const sample2 = "当冰冷的机械音在耳畔炸响时，你正跌坐在空旷的《全职猎人》天空竞技场候赛大厅内。";
  const sample3 = "这里是经典克苏鲁蒸汽朋克作品《血源诅咒》的世界，你们传送落地的节点……";
  assert.equal(extractLandedWorkTitle(sample1), "大宋提刑官");
  assert.equal(extractLandedWorkTitle(sample2), "全职猎人");
  assert.equal(extractLandedWorkTitle(sample3), "血源诅咒");
  assert.equal(extractInfiniteArchetypeId(directiveWithExclude), "anime");
});

test("主角设定：选中角色卡时把外貌/性格/背景/标签完整注入", () => {
  const prompt = buildProtagonistPrompt({
    playerName: "沈知微",
    typedName: true,
    audience: "female",
    characterBound: true,
    characterProfile: {
      name: "沈知微",
      appearance: "左眼下有一颗淡痣，常穿旧青衫",
      personality: "嘴硬心细，记仇但守信",
      background: "原是药铺学徒，卷入主神空间",
      tags: ["医术", "冷静"],
    },
  });
  assert.match(prompt, /以用户所选角色卡为准/);
  assert.match(prompt, /左眼下有一颗淡痣/);
  assert.match(prompt, /嘴硬心细/);
  assert.match(prompt, /原是药铺学徒/);
  assert.match(prompt, /医术、冷静/);
});

test("合成角色卡：接收故事框架上下文 + systemPrompt 含名字与身份 + 名字兜底命中", () => {
  const draw = drawSession({ seed: "pipeline-card-1", stageId: "infinite" });
  const sketch = renderSketch(draw);
  const prompt = buildCardPrompt(draw, sketch, {
    worldName: "无限流",
    worldSummary: "主神空间：完成副本任务获点数与血统兑换",
    genre: "无限流",
    hooks: ["系统"],
    openingSummary: "倒计时开始：陌生空间亮起倒计时",
    protagonist: "主角名「林彻」",
  });
  assert.match(prompt.user, /【故事框架（世界观 \/ 题材 \/ 开局 \/ 主角）】/);
  assert.match(prompt.user, /无限流/);
  assert.match(prompt.user, /林彻/);

  const draft = parseCardResponse(
    JSON.stringify([
      {
        name: "顾沉舟",
        identity: "资深轮回者",
        goal: "凑齐三千点数换取回归道具",
        redLine: "绝不把护身符交给陌生新人",
        refusalStyle: "冷笑一声直接收起道具转身离开",
        examples: ["{{user}}：借我用一下。\n角色：凭什么？", "{{user}}：算我欠你一次。\n角色：死人欠的账没法还。"],
        opening: "白光散尽，他靠在斑驳水泥墙边低头擦拭怀表，连眼皮都没抬一下，只把表盖咔哒合上，顺手将背包拉链拉紧。",
        quirk: "停走的旧怀表，紧张时反复按表冠",
        triggers: ["安全区"],
      },
    ]),
    1,
  ).cards[0];

  const card = toCharacterCard(draft, draw, "wb-builtin-infinite");
  assert.match(card.systemPrompt, /顾沉舟/);
  assert.match(card.systemPrompt, /资深轮回者/);
  assert.match(card.systemPrompt, /凑齐三千点数/);
  assert.match(card.systemPrompt, /绝不把护身符交给陌生新人/);

  // 正文只提到角色名「顾沉舟」（未提 triggers「安全区」）也能触发注入
  const ctxByName = buildCharacterContext(
    [
      {
        characterCardId: card.id,
        name: card.name,
        triggerWords: JSON.stringify(card.triggerWords),
        systemPrompt: card.systemPrompt,
        description: card.description,
      },
    ],
    "顾沉舟站在走廊拐角处看着倒计时。",
  );
  assert.match(ctxByName, /顾沉舟/);
  assert.match(ctxByName, /绝不把护身符交给陌生新人/);

  // 兼容旧版 systemPrompt 不含角色名的合成卡
  const ctxLegacy = buildCharacterContext(
    [
      {
        characterCardId: "legacy-1",
        name: "谢长风",
        triggerWords: JSON.stringify(["渡口"]),
        systemPrompt: "底线：绝不免费渡人\n面对分歧：直接划船离开",
        description: "渡口老船夫。目标：攒够修船钱",
      },
    ],
    "谢长风把篙往水里一撑。",
  );
  assert.match(ctxLegacy, /【角色卡·谢长风】/);
  assert.match(ctxLegacy, /绝不免费渡人/);
});

test("人物表同步：seedPeopleFromCast 写入合成角色与核心议程，不覆盖已锁字段", () => {
  const initial = normalizePeople({
    people: [
      {
        name: "顾沉舟",
        identity: "自定义锁定身份",
        locked: ["identity"],
      },
    ],
  });
  const seeded = seedPeopleFromCast(initial, [
    {
      name: "顾沉舟",
      identity: "被覆盖的身份",
      goal: "拿到通关钥匙",
      redLine: "不进地下室",
      refusalStyle: "直接摇头退后",
      slot: "crisis",
    },
    {
      name: "唐映雪",
      identity: "情报贩子",
      goal: "低价买断攻略残页",
      redLine: "不赊账",
      refusalStyle: "合上账簿不接话",
      slot: "intel",
    },
    {
      name: "沈牧",
      identity: "小队队长",
      goal: "保住现有积分榜名次",
      redLine: "不背叛老队友",
      refusalStyle: "冷着脸把规则牌指给你看",
      slot: "order",
    },
  ]);

  const gu = seeded.people.find((p) => p.name === "顾沉舟");
  const tang = seeded.people.find((p) => p.name === "唐映雪");
  const shen = seeded.people.find((p) => p.name === "沈牧");
  assert.equal(gu?.identity, "自定义锁定身份");
  assert.equal(gu?.want, "拿到通关钥匙");
  assert.equal(gu?.agenda?.goal, "拿到通关钥匙");
  assert.equal(tang?.want, "低价买断攻略残页");
  assert.equal(tang?.agenda, undefined);
  assert.equal(shen?.agenda?.goal, "保住现有积分榜名次");
});

test("剧情导演：熟悉阶段带规则书摘要与未出场主要角色，且过载/原地打转绑定具体人物", () => {
  const s = defaultPacing(1);
  const r2 = beginTurn(s, {
    p: 0.02,
    turn: 2,
    budget: 24_000,
    worldEntries: [{ id: "w1", title: "主神空间", content: "完成副本任务获点数，死亡即真亡。" }],
  });
  assert.match(r2.card ?? "", /主神空间（完成副本任务获点数/);

  // 第 5 轮（奇数轮、非前 3 轮、无新人）：自然带出尚未出场的候选角色
  const r5 = beginTurn(r2.state, {
    p: 0.05,
    turn: 5,
    budget: 24_000,
    worldEntries: [{ id: "w1", title: "主神空间" }],
    castCandidates: [{ name: "顾沉舟", identity: "资深轮回者", want: "凑齐三千点数" }],
  });
  assert.equal(r5.reason, "熟悉阶段");
  assert.match(r5.card ?? "", /顾沉舟/);
  assert.match(r5.card ?? "", /资深轮回者/);

  // 人物过多带出当前在场人物
  const overload = beginTurn(
    { ...defaultPacing(1), phase: "rise", phaseStartTurn: 1, tensions: [4], recentNewCast: [2, 2] },
    { p: 0.3, turn: 10, budget: 24_000, castNames: ["顾沉舟", "唐映雪"] },
  );
  assert.equal(overload.reason, "人物过多");
  assert.match(overload.card ?? "", /顾沉舟、唐映雪/);
});

test("世界事件：局势模板跨题材通用，传入 actors 时绑定具体角色且避开 avoidNames", () => {
  for (const t of STAGE_TEMPLATES) {
    const out = t.build({ currency: "灵石", tightest: "宗门大比名额", chip: "残破玉简", actor: "韩立" });
    assert.doesNotMatch(out, /邻居|那家人/);
  }
  const ev = pickWorldEvent({
    state: defaultPacing(1),
    turn: 5,
    phase: "rise",
    flatRounds: 3,
    enabled: true,
    actors: ["顾沉舟", "唐映雪"],
    avoidNames: ["顾沉舟"],
    stage: {
      stageId: "infinite",
      stageLabel: "副本空间",
      currency: "积分",
      resource: 50,
      pressure: 50,
      pressureNotes: ["规则每局重写"],
      chips: ["攻略残页"],
      updatedAt: 1,
    },
    rng: () => 0,
  });
  assert.equal(ev.fired, true);
  assert.match(ev.line ?? "", /唐映雪/);
  assert.doesNotMatch(ev.line ?? "", /顾沉舟/);
});

test("卷纲提示词：汇入题材、世界观大框架、已有主要角色与舞台局势", () => {
  const prompt = buildVolumePlanPrompt({
    volume: 1,
    archive: "",
    unfinished: "",
    history: [],
    mode: "first",
    genre: "无限流",
    protagonistName: "沈知微",
    worldSummary: "无限流｜主神空间：穿梭各个影视游戏世界完成任务",
    stageSummary: "副本空间（资源「积分」勉强够用；压力「规则每局重写」正在逼近）",
    existingPeople: [{ name: "顾沉舟", identity: "资深轮回者", tier: "戒备", want: "凑齐三千点数" }],
    recent: "众人刚进入第一座副本城市。",
  });
  assert.match(prompt.user, /【题材】\n无限流/);
  assert.match(prompt.user, /【主角】\n沈知微/);
  assert.match(prompt.user, /【世界观大框架】/);
  assert.match(prompt.user, /【当前舞台局势】/);
  assert.match(prompt.user, /【已有主要角色】/);
  assert.match(prompt.user, /顾沉舟/);
});

test("全题材开局冷却：pickWeightedWithCooldown 衰减、14 天落地避重与纯负向排除", () => {
  const t0 = 1_700_000_000_000;
  let cd = emptyOpeningCooldown();
  // 把 item-a 连续记 5 次，衰减抽样应明显避开它
  for (let i = 0; i < 5; i++) {
    cd = appendOpeningPicks(cd, [{ kind: "sub", value: "a" }], t0 + i * 100);
  }
  const hits = [];
  for (let i = 0; i < 8; i++) {
    const picked = pickWeightedWithCooldown(["a", "b", "c"], (x) => x, "sub", cd, { seed: `s-${i}` });
    hits.push(picked);
  }
  assert.ok(hits.some((x) => x !== "a"), "高频历史项不应独占抽取");

  // 滑窗裁剪上限
  let overflow = emptyOpeningCooldown();
  for (let i = 0; i < PICK_HISTORY_LIMIT + 15; i++) {
    overflow = appendOpeningPicks(overflow, [{ kind: "topic", value: `t-${i}` }], t0 + i);
  }
  assert.equal(overflow.picks.length, PICK_HISTORY_LIMIT);

  // 落地地点与书名 14 天冷却 + 跨题材隔离 + 过期释放
  cd = appendLandedOpening(cd, { scope: "修仙", location: "青云宗外门", title: "青云问道" }, t0);
  cd = appendLandedOpening(cd, { scope: "修仙", location: "未知", title: "沈知微的冒险" }, t0 + 10);
  cd = appendLandedOpening(cd, { scope: "都市", location: "陆家嘴写字楼", title: "夜班代码" }, t0 + 20);
  const restored = parseOpeningCooldown(JSON.stringify(cd));

  const xianxiaEx = getExcludedLandedOpenings(restored, "修仙", t0 + 1000);
  assert.deepEqual(xianxiaEx.locations, ["青云宗外门"]);
  assert.deepEqual(xianxiaEx.titles, ["青云问道"]);
  assert.deepEqual(getExcludedLandedOpenings(restored, "都市", t0 + 1000).locations, ["陆家嘴写字楼"]);

  const directive = formatOpeningExclusionDirective(xianxiaEx);
  assert.match(directive, /【近期开局避重·本局勿复用】/);
  assert.match(directive, /青云宗外门/);
  assert.match(directive, /《青云问道》/);
  assert.equal(formatOpeningExclusionDirective({ locations: [], titles: [] }), "");

  // 14 天后自动释放
  const expired = getExcludedLandedOpenings(restored, "修仙", t0 + LANDED_COOLDOWN_MS + 1000);
  assert.deepEqual(expired, { locations: [], titles: [] });
});

test("细分方向 ↔ 舞台强对齐：BASE_SUBS 全部指向合法匹配舞台，buildOpeningBrief 接通冷却", () => {
  const validStages = new Set(STAGES.map((s) => s.id));
  for (const [base, subs] of Object.entries(BASE_SUBS)) {
    for (const sub of subs) {
      assert.ok(sub.stages && sub.stages.length > 0, `${base}/${sub.id} 缺少绑定舞台`);
      for (const sid of sub.stages) {
        assert.ok(validStages.has(sid), `${base}/${sub.id} 含无效舞台 ${sid}`);
      }
    }
  }
  const campus = BASE_SUBS.modern.find((s) => s.id === "campus");
  const jianghu = BASE_SUBS.ancient.find((s) => s.id === "jianghu");
  const court = BASE_SUBS.ancient.find((s) => s.id === "court");
  assert.deepEqual(campus.stages, ["school"]);
  assert.deepEqual(jianghu.stages, ["wuxia"]);
  assert.deepEqual(court.stages, ["palace", "zhaidou"]);

  const cd = appendOpeningPicks(emptyOpeningCooldown(), [{ kind: "scene", value: "早高峰刚过的地铁口" }]);
  const brief = buildOpeningBrief({ worldBaseId: "modern", cooldown: cd });
  assert.doesNotMatch(brief.scene + brief.situation + brief.relation, /醒来/);
});
