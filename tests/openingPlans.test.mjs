import { test } from "node:test";
import assert from "node:assert/strict";
import {
  formatOpeningPlanPrompt,
  getOpeningFlavorTags,
  getOpeningPlanConfig,
  getOpeningScenePlan,
  pickScenePlanWithCooldown,
  sanitizeFlavorsForScene,
  summarizeOpeningPlanForCast,
  toggleOpeningFlavor,
  applyNeutralStageFocusForTopic,
  applySceneStageFocus,
  getRomanceWeightOption,
  ROMANCE_AVOIDS,
  ROMANCE_FLAVORS,
} from "../src/lib/openingPlans.ts";
import { STAGE_BY_ID } from "../src/lib/randomness/stagePool.ts";
import { BOOK_STAGE_SCOPES, resolveStageScope, TOPIC_STAGE_SCOPES } from "../src/lib/randomness/stageScopes.ts";
import { stagesForBase } from "../src/lib/randomness/baseStages.ts";
import { drawSession } from "../src/lib/randomness/draw.ts";
import { resolveCastPack, SLOT_DEFS } from "../src/lib/randomness/castPacks.ts";
import {
  isFemaleChannelContext,
  resolveFemaleAtmosphereCraft,
  resolveMaleCraftGuide,
} from "../src/lib/styleMatcher.ts";
import { TOPIC_SCHEMES } from "../src/lib/topicSchemes.ts";
import {
  buildOpeningBrief,
  COMMON_INCIDENTS,
  formatOpeningBrief,
  LIFE_INCIDENTS,
  ROMANCE_INCIDENTS,
  resetRecentOpeningsForTests,
} from "../src/lib/openingRandomizer.ts";
import {
  PLOT_GENE_POOL,
  pickPlotGene,
  resolvePlotGenePool,
} from "../src/lib/randomness/plotGenePool.ts";
import { getTopicScheme } from "../src/lib/topicSchemes.ts";

const BANNED_WORDS = /必须|一定|绝对|永远|绝不|从不|彻底|完全|不允许|不得|不许|被迫|不得不|无条件|严禁/;
const SPY_WORDS = /暗号|第二份名单|信物.*混进|时间不多了/;
const GENDER_WORDS = /[他她]/;

test("情感 / 婚恋开局规划：三个底座全覆盖，且每个场景池完备无谍战词/绝对词", () => {
  const expectedCounts = { modern: 6, ancient: 5, cultivation: 4 };
  const topic = getTopicScheme("female-romance");
  assert.ok(topic);
  const validSeedIds = new Set(topic.openingSeeds.map((s) => s.id));

  for (const [base, count] of Object.entries(expectedCounts)) {
    const cfg = getOpeningPlanConfig("female-romance", base);
    assert.ok(cfg, `缺少 female-romance:${base} 规划`);
    assert.equal(cfg.scenes.length, count, `female-romance:${base} 场景数应为 ${count}`);
    assert.equal(cfg.flavors.length, 5, "情感避雷项应为 5 项高差异雷点");
    for (const sc of cfg.scenes) {
      assert.ok(sc.briefPool.scene.length >= 8, `${sc.id} 场景池应 ≥ 8`);
      assert.ok(sc.briefPool.situation.length >= 6, `${sc.id} 处境池应 ≥ 6`);
      assert.ok(sc.briefPool.incident.length >= 6, `${sc.id} 异动池应 ≥ 6`);
      assert.ok(sc.briefPool.relation.length >= 6, `${sc.id} 关系池应 ≥ 6`);
      for (const sid of sc.seedIds ?? []) {
        assert.ok(validSeedIds.has(sid), `${sc.id} 关联的预设开局 ${sid} 不存在`);
      }
      const allText = [
        sc.hint,
        sc.proseTint ?? "",
        ...sc.briefPool.scene,
        ...sc.briefPool.situation,
        ...sc.briefPool.incident,
        ...sc.briefPool.relation,
      ].join("\n");
      assert.doesNotMatch(allText, BANNED_WORDS, `${sc.id} 含绝对/高压词`);
      assert.doesNotMatch(allText, SPY_WORDS, `${sc.id} 含谍战残留词`);
      assert.doesNotMatch(allText, GENDER_WORDS, `${sc.id} 含性别代词`);
    }
    for (const fl of cfg.flavors) {
      assert.doesNotMatch(fl.hint, BANNED_WORDS, `口味 ${fl.id} 含绝对/高压词`);
      assert.doesNotMatch(fl.hint, GENDER_WORDS, `口味 ${fl.id} 含性别代词`);
    }
  }
});

test("雷点排除多选：支持同时避雷多项且不互相挤掉，允许同时避雷年上与年下", () => {
  const cfg = getOpeningPlanConfig("female-romance", "modern");
  assert.ok(cfg);

  let sel = toggleOpeningFlavor([], "no-older", cfg.flavors, null, cfg.maxFlavors);
  sel = toggleOpeningFlavor(sel, "no-younger", cfg.flavors, null, cfg.maxFlavors);
  assert.deepEqual(sel, ["no-older", "no-younger"]);

  sel = toggleOpeningFlavor(sel, "no-marriage-first", cfg.flavors, null, cfg.maxFlavors);
  sel = toggleOpeningFlavor(sel, "no-reunion", cfg.flavors, null, cfg.maxFlavors);
  sel = toggleOpeningFlavor(sel, "no-multi-spark", cfg.flavors, null, cfg.maxFlavors);
  assert.equal(sel.length, 5, "避雷项应允许全部勾选而不挤掉早先选项");

  // 再次点击取消单个避雷项
  sel = toggleOpeningFlavor(sel, "no-reunion", cfg.flavors, null, cfg.maxFlavors);
  assert.deepEqual(sel, ["no-older", "no-younger", "no-marriage-first", "no-multi-spark"]);

  // 清理无效旧 id
  assert.deepEqual(sanitizeFlavorsForScene([...sel, "legacy-invalid"], null, cfg.flavors), sel);
});

test("情感/生活开局简报彻底隔离谍战异动池，且场景规划精准命中自身四维池", () => {
  resetRecentOpeningsForTests();
  const campus = getOpeningScenePlan("female-romance", "modern", "campus");
  assert.ok(campus);
  const brief = buildOpeningBrief({
    worldBaseId: "modern",
    topicId: "female-romance",
    scenePool: campus.briefPool,
    castPack: "romance",
  });
  assert.ok(campus.briefPool.scene.includes(brief.scene));
  assert.ok(campus.briefPool.incident.includes(brief.incident));
  assert.doesNotMatch(brief.incident, SPY_WORDS);

  // 未指定 scenePool 但 castPack=romance 时，使用 ROMANCE_INCIDENTS 而非 COMMON_INCIDENTS
  const fallbackRomance = buildOpeningBrief({
    worldBaseId: "modern",
    topicId: "female-romance",
    castPack: "romance",
  });
  assert.ok(ROMANCE_INCIDENTS.includes(fallbackRomance.incident));

  const fallbackLife = buildOpeningBrief({
    worldBaseId: "modern",
    stageId: "silver",
    castPack: "life",
  });
  assert.ok(LIFE_INCIDENTS.includes(fallbackLife.incident));
});

test("开局提示词与配角摘要：默认保留 1v1 归宿与随机池，勾选避雷项后明确排除", () => {
  const cfg = getOpeningPlanConfig("female-romance", "modern");
  assert.ok(cfg);
  const picked = pickScenePlanWithCooldown(cfg, []);
  assert.ok(picked);

  // 未选避雷：默认全部进池，且保留 1v1 情感归宿与允许修罗场张力
  const openPrompt = formatOpeningPlanPrompt(
    getOpeningScenePlan("female-romance", "modern", "mature-restart"),
    [],
  );
  assert.match(openPrompt, /熟龄人生/);
  assert.match(openPrompt, /一对一专一发展/);
  assert.match(openPrompt, /未设特别避雷/);

  // 勾选避雷项：严格输出避雷排除列表
  const avoidPrompt = formatOpeningPlanPrompt(
    getOpeningScenePlan("female-romance", "modern", "mature-restart"),
    getOpeningFlavorTags("female-romance", "modern", ["no-reunion", "no-younger"]),
  );
  assert.match(avoidPrompt, /避雷排除/);
  assert.match(avoidPrompt, /破镜重圆、年下/);
  const castSum = summarizeOpeningPlanForCast(
    getOpeningScenePlan("female-romance", "modern", "mature-restart"),
    getOpeningFlavorTags("female-romance", "modern", ["no-reunion", "no-younger"]),
  );
  assert.match(castSum, /熟龄人生/);
  assert.match(castSum, /避雷排除「破镜重圆、年下」/);
});

test("场景只定生活圈：场景与口味不重名不重叠，且不再用「唯独 / 偏偏」套路", () => {
  const OVERLAP = /先婚|联姻|重圆|旧识|年上|年下|修罗场|师徒|暗恋|冤家/;
  for (const base of ["modern", "ancient", "cultivation"]) {
    const cfg = getOpeningPlanConfig("female-romance", base);
    assert.ok(cfg);
    const flavorLabels = new Set(cfg.flavors.map((f) => f.label));
    for (const sc of cfg.scenes) {
      assert.ok(!flavorLabels.has(sc.label), `${sc.id} 与口味重名`);
      assert.doesNotMatch(sc.label, OVERLAP, `${sc.id} 场景名混入了关系结构`);
      const pool = [sc.hint, ...sc.briefPool.incident, ...sc.briefPool.relation].join("\n");
      assert.doesNotMatch(pool, /唯独|偏偏|不动声色|护短|霸道|高冷/, `${sc.id} 仍有「唯独 / 偏偏 / 霸总」套路`);
    }
  }
  for (const inc of ROMANCE_INCIDENTS) {
    assert.doesNotMatch(inc, BANNED_WORDS, "ROMANCE_INCIDENTS 含绝对词");
    assert.doesNotMatch(inc, GENDER_WORDS, "ROMANCE_INCIDENTS 含性别代词");
    assert.doesNotMatch(inc, /唯独|偏偏|不动声色|护短/, "ROMANCE_INCIDENTS 含套路词");
  }
});

test("每个情感场景有自己的舞台气质：市井 / 书院不再被套宅斗压力", () => {
  for (const base of ["modern", "ancient", "cultivation"]) {
    const cfg = getOpeningPlanConfig("female-romance", base);
    assert.ok(cfg);
    const scope = TOPIC_STAGE_SCOPES["female-romance"]?.[base];
    for (const sc of cfg.scenes) {
      assert.ok(sc.stageId && STAGE_BY_ID.get(sc.stageId), `${sc.id} stageId 无效`);
      if (scope && sc.stageId !== "school") assert.ok(scope.includes(sc.stageId), `${sc.id} 舞台不在题材范围内`);
      const f = sc.stageFocus;
      assert.ok(f, `${sc.id} 缺少场景专属舞台气质`);
      assert.ok(f.pressures.length >= 4 && f.chips.length >= 3, `${sc.id} 压力/筹码不足`);
      const text = [f.label ?? "", f.currency, ...f.pressures, ...f.chips].join("\n");
      assert.doesNotMatch(text, BANNED_WORDS, `${sc.id} 舞台气质含绝对词`);
      assert.doesNotMatch(text, GENDER_WORDS, `${sc.id} 舞台气质含性别代词`);
      assert.doesNotMatch(text, /嫡庶|把柄|定罪|生死|天劫|保送/, `${sc.id} 残留高压舞台词`);
    }
  }
  const town = getOpeningScenePlan("female-romance", "ancient", "town-warm");
  const draw = { stage: { ...STAGE_BY_ID.get("zhaidou"), pressures: [...STAGE_BY_ID.get("zhaidou").pressures], chips: [...STAGE_BY_ID.get("zhaidou").chips] } };
  const applied = applySceneStageFocus(draw, town);
  assert.equal(applied.stage.label, "市井小城");
  assert.doesNotMatch(applied.stage.pressures.join(""), /嫡庶|名声/);
  // 舞台不一致时不覆盖
  const other = { stage: { ...STAGE_BY_ID.get("palace"), pressures: [...STAGE_BY_ID.get("palace").pressures], chips: [...STAGE_BY_ID.get("palace").chips] } };
  assert.equal(applySceneStageFocus(other, town), other);
});

test("其余全部女频题材与女频入口通用题材共用感情线层：默认主线，可选点缀与无感情线，复用 ROMANCE_AVOIDS", () => {
  const femaleNonRomance = [
    ["female-palace", "ancient"],
    ["female-entertainment", "modern"],
    ["female-era", "era"],
    ["female-career", "modern"],
    ["female-daily", "modern"],
    ["female-change", "modern"],
  ];
  const baseAvoidIds = new Set(ROMANCE_AVOIDS.map((f) => f.id));
  assert.equal(ROMANCE_FLAVORS, ROMANCE_AVOIDS);

  for (const [topicId, base] of femaleNonRomance) {
    const cfg = getOpeningPlanConfig(topicId, base, "female");
    assert.ok(cfg, `缺少 ${topicId} 女频感情线层`);
    assert.equal(cfg.scenes.length, 0, `${topicId} 不应建冗余场景词库`);
    assert.equal(cfg.defaultRomanceWeight, "main", `${topicId} 女频感情线比重应默认主线`);
    assert.deepEqual(
      cfg.romanceWeights?.map((w) => w.id),
      ["main", "accent", "none"],
    );
    assert.equal(cfg.flavors.length, 5);
    for (const f of cfg.flavors) assert.ok(baseAvoidIds.has(f.id), `${topicId} 避雷项应复用 ROMANCE_AVOIDS`);
  }

  // 通用题材：仅在女频入口生效，默认主线；男频 / 全部不触发（保持男频高随机零前置选择）
  const femRebirth = getOpeningPlanConfig("all-rebirth", "ancient", "female");
  assert.ok(femRebirth && femRebirth.defaultRomanceWeight === "main" && femRebirth.flavors.length === 5);
  const femRules = getOpeningPlanConfig("all-rules", "modern", "female");
  assert.ok(femRules && femRules.defaultRomanceWeight === "main");
  assert.ok(!femRules.flavors.some((f) => f.id === "no-marriage-first"), "规则怪谈不放出先婚后爱避雷项");
  assert.equal(getOpeningPlanConfig("all-rebirth", "ancient", "male"), null);
  assert.equal(getOpeningPlanConfig("all-rebirth", "ancient", "all"), null);
  assert.equal(getOpeningPlanConfig("male-power", "ancient", "male"), null);

  // 提示词与配角摘要正确渲染主线与无感情线
  const wMain = getRomanceWeightOption("main");
  const fls = getOpeningFlavorTags("female-palace", "ancient", ["no-marriage-first", "no-older"], "female");
  const prompt = formatOpeningPlanPrompt(null, fls, wMain);
  assert.match(prompt, /【感情线规划】/);
  assert.match(prompt, /感情线比重：主线/);
  assert.match(prompt, /先婚后爱、年上/);
  const summary = summarizeOpeningPlanForCast(null, fls, wMain);
  assert.match(summary, /感情线比重「主线」/);
  assert.match(summary, /避雷排除「先婚后爱、年上」/);

  const wNone = getRomanceWeightOption("none");
  const nonePrompt = formatOpeningPlanPrompt(null, fls, wNone);
  assert.match(nonePrompt, /无感情线/);
  assert.doesNotMatch(nonePrompt, /避雷排除/);
});

test("女频配角混编：主线/点缀保证核心关系人，无感情线回归原题材套系，末世不混入家门长辈", () => {
  assert.equal(resolveCastPack({ stageId: "palace", topicId: "female-palace" }), "romance");
  assert.equal(resolveCastPack({ stageId: "zhaidou", topicId: "female-career" }), "life");

  // 宅斗/宫廷 main：castPack=romance，同时含 love_lead 与宫宅高位主事 order
  const palaceDraw = drawSession({
    seed: "palace-main-1",
    stageId: "palace",
    castPack: "romance",
    romanceWeight: "main",
    channel: "female",
    disableMechanics: true,
  });
  assert.equal(palaceDraw.castPack, "romance");
  const pSlots = palaceDraw.cast.map((m) => m.slot);
  assert.ok(pSlots.includes("love_lead"), "宅斗主线应包含核心关系人");
  assert.ok(pSlots.includes("order"), "宅斗主线应借出宫宅背景高位主事");
  assert.ok(pSlots.length >= 4 && pSlots.length <= 5);

  // 宫廷切无感情线 none：退回 power 背景套系，不强插 love_lead
  const palaceNone = drawSession({
    seed: "palace-none-1",
    stageId: "palace",
    castPack: "romance",
    romanceWeight: "none",
    channel: "female",
    disableMechanics: true,
  });
  assert.equal(palaceNone.castPack, "power");
  assert.ok(!palaceNone.cast.some((m) => m.slot === "love_lead"), "无感情线不应强插核心关系人");

  // 轻松日常 accent：以生活套系为主，额外保证 love_lead
  const dailyDraw = drawSession({
    seed: "daily-acc-1",
    stageId: "modern",
    castPack: "life",
    romanceWeight: "accent",
    channel: "female",
    disableMechanics: true,
  });
  assert.equal(dailyDraw.castPack, "life");
  const dSlots = dailyDraw.cast.map((m) => m.slot);
  assert.ok(dSlots.includes("love_lead"));
  assert.ok(dSlots.includes("overseer") && dSlots.includes("companion"));

  // 娱乐圈主线 main：升级为 romance 套系，保留 1 个圈内主事背景位
  const entMain = drawSession({
    seed: "ent-main-1",
    stageId: "entertainment",
    castPack: "life",
    romanceWeight: "main",
    channel: "female",
    disableMechanics: true,
  });
  assert.equal(entMain.castPack, "romance");
  const eSlots = entMain.cast.map((m) => m.slot);
  assert.ok(eSlots.includes("love_lead") && eSlots.includes("confidant") && eSlots.includes("overseer"));

  // 末世 / 规则怪谈混编不出现家门长辈 family_bar
  for (let i = 0; i < 20; i++) {
    const apoc = drawSession({
      seed: `apoc-fem-${i}`,
      stageId: "apocalypse",
      castPack: "thriller",
      romanceWeight: "main",
      channel: "female",
      disableMechanics: true,
    });
    assert.ok(!apoc.cast.some((m) => m.slot === "family_bar"), "末世混编不应抽到家门长辈");
  }
});

test("女频专属氛围写作层：按频道与底座自适应触发，男频不触发且不含绝对写死词", () => {
  assert.equal(isFemaleChannelContext({ topicSchemeId: "male-upgrade", audience: "male" }), false);
  assert.equal(resolveFemaleAtmosphereCraft({ topicSchemeId: "male-upgrade", audience: "male" }), null);
  assert.equal(resolveFemaleAtmosphereCraft({ topicSchemeId: "all-rebirth", audience: "male" }), null);

  const femModern = resolveFemaleAtmosphereCraft({ topicSchemeId: "female-romance", worldBaseId: "modern", audience: "female" });
  assert.ok(femModern);
  assert.match(femModern, /感官切面/);
  assert.match(femModern, /距离与分寸/);
  assert.match(femModern, /现代语境/);
  assert.doesNotMatch(femModern, BANNED_WORDS);

  const femAncient = resolveFemaleAtmosphereCraft({ topicSchemeId: "female-palace", worldBaseId: "ancient", audience: "female" });
  assert.ok(femAncient && /古代语境/.test(femAncient));

  const femApoc = resolveFemaleAtmosphereCraft({ topicSchemeId: "all-apocalypse", worldBaseId: "apocalypse", audience: "female" });
  assert.ok(femApoc && /末世或近未来语境/.test(femApoc));

  // 旧存档无 audience 字段时，按 systemPrompt 里的女频特征兜底识别
  assert.equal(
    isFemaleChannelContext({ genre: "重生逆袭", systemPrompt: "【感情线规划】主线" }),
    true,
  );

  // 男频轻量叙事技法：仅显式男频/男频题材触发，女频不触发
  const maleGuide = resolveMaleCraftGuide({ topicSchemeId: "male-upgrade", audience: "male" });
  assert.ok(maleGuide && /节奏利落/.test(maleGuide));
  assert.doesNotMatch(maleGuide, BANNED_WORDS);
  assert.equal(resolveMaleCraftGuide({ topicSchemeId: "female-romance", audience: "female" }), null);
});

test("避雷过滤与跨模块冲突修复：避雷同步过滤情感配角槽位、男频通用题材排除纯言情舞台、古代日常隔离宅斗压力", () => {
  // 1. 避雷多人修罗场 + 破镜重圆 + 年上：情感配角池不抽出 love_rival / old_tie / elder_guide
  for (let i = 0; i < 20; i++) {
    const d = drawSession({
      seed: `avoid-slot-${i}`,
      stageId: "romance",
      castPack: "romance",
      channel: "female",
      avoidIds: ["no-multi-spark", "no-reunion", "no-older"],
      disableMechanics: true,
    });
    const slots = d.cast.map((m) => m.slot);
    assert.ok(!slots.includes("love_rival"), "避雷多人修罗场不应抽到 love_rival");
    assert.ok(!slots.includes("old_tie"), "避雷破镜重圆不应抽到 old_tie");
    assert.ok(!slots.includes("elder_guide"), "避雷年上不应抽到 elder_guide");
  }

  // 2. 男频入口玩现代重生 / 现代穿越时，舞台白名单自动排除 romance
  const maleRebirthStages = resolveStageScope({ topicId: "all-rebirth", base: "modern", audience: "male" });
  assert.ok(maleRebirthStages && !maleRebirthStages.includes("romance"));
  const femRebirthStages = resolveStageScope({ topicId: "all-rebirth", base: "modern", audience: "female" });
  assert.ok(femRebirthStages && femRebirthStages.includes("romance"));

  // 3. 古代轻松日常 / 古代经营落到 zhaidou 时，覆写为中性市井烟火气质
  const zhaidouStage = STAGE_BY_ID.get("zhaidou");
  assert.ok(zhaidouStage);
  const dailyAncient = applyNeutralStageFocusForTopic(
    { stage: { ...zhaidouStage, pressures: [...zhaidouStage.pressures], chips: [...zhaidouStage.chips] } },
    "female-daily",
  );
  assert.equal(dailyAncient.stage.label, "古代市井小城");
  assert.doesNotMatch(dailyAncient.stage.pressures.join(""), /嫡庶|名声|把柄/);
});

test("全部题材开局种子无高压绝对词", () => {
  for (const topic of TOPIC_SCHEMES) {
    for (const seed of topic.openingSeeds) {
      assert.doesNotMatch(seed.focus, BANNED_WORDS, `${topic.id}:${seed.id} 含高压绝对词`);
    }
  }
});

test("通用开局异动池无谍战/绝对/性别词，且自定义主角性别覆盖频道默认值", () => {
  assert.ok(COMMON_INCIDENTS.length >= 12);
  for (const line of COMMON_INCIDENTS) {
    assert.doesNotMatch(line, SPY_WORDS, `COMMON_INCIDENTS 含谍战残留: ${line}`);
    assert.doesNotMatch(line, BANNED_WORDS, `COMMON_INCIDENTS 含绝对词: ${line}`);
    assert.doesNotMatch(line, GENDER_WORDS, `COMMON_INCIDENTS 含性别代词: ${line}`);
  }
  const forcedFemale = drawSession({ seed: "gender-f", channel: "male", customGender: "female", disableMechanics: true });
  assert.equal(forcedFemale.protagonistGender, "female");
  const forcedMale = drawSession({ seed: "gender-m", channel: "female", customGender: "male", disableMechanics: true });
  assert.equal(forcedMale.protagonistGender, "male");
});

test("剧本基因池：28 条唯一且无绝对/谍战/性别词，按频道与悬疑隔离路由，接入开局简报与冷却降权", () => {
  assert.equal(PLOT_GENE_POOL.length, 28);
  const ids = new Set(PLOT_GENE_POOL.map((g) => g.id));
  assert.equal(ids.size, 28, "剧本基因 id 存在重复");
  for (const gene of PLOT_GENE_POOL) {
    const text = `${gene.label} ${gene.hook} ${gene.drive}`;
    assert.doesNotMatch(text, BANNED_WORDS, `plotGene ${gene.id} 含绝对/高压词`);
    assert.doesNotMatch(text, SPY_WORDS, `plotGene ${gene.id} 含谍战残留词`);
    assert.doesNotMatch(text, GENDER_WORDS, `plotGene ${gene.id} 含性别代词`);
    assert.doesNotMatch(text, /偏偏|不动声色|唯独|护短|霸道|高冷/, `plotGene ${gene.id} 含网文套话词`);
  }

  // 路由隔离：悬疑/规则/末世只走 suspense + general；显式男频题材不被泛化 female 频道覆盖
  const suspensePool = resolvePlotGenePool({ topicId: "all-rules", worldBaseId: "modern" });
  assert.ok(suspensePool.some((g) => g.pool === "suspense"));
  assert.ok(suspensePool.every((g) => g.pool === "suspense" || g.pool === "general"));

  const femalePool = resolvePlotGenePool({ audience: "female", topicId: "female-romance" });
  assert.ok(femalePool.some((g) => g.pool === "female"));
  assert.ok(femalePool.every((g) => g.pool === "female" || g.pool === "general"));

  const malePool = resolvePlotGenePool({ audience: "female", topicId: "male-upgrade" });
  assert.ok(malePool.some((g) => g.pool === "male"));
  assert.ok(malePool.every((g) => g.pool === "male" || g.pool === "general"));

  const allPool = resolvePlotGenePool({ audience: "all", worldBaseId: "modern" });
  assert.ok(allPool.every((g) => g.pool !== "suspense"));

  // 无感情线 / 避雷多人修罗场 / 轻松日常基调过滤
  const noRomPool = resolvePlotGenePool({ audience: "female", topicId: "female-career", romanceWeight: "none" });
  assert.ok(!noRomPool.some((g) => g.id === "f01" || g.id === "f07"), "无感情线应排除暧昧拉扯基因");
  const noSparkPool = resolvePlotGenePool({ audience: "female", topicId: "female-romance", avoidIds: ["no-multi-spark"] });
  assert.ok(!noSparkPool.some((g) => g.id === "f07"), "避雷多人修罗场应排除 f07");
  const cozyPool = resolvePlotGenePool({ audience: "female", topicId: "female-daily", castPack: "life" });
  assert.ok(!cozyPool.some((g) => g.highConflict), "轻松日常应排除强对抗基因");

  // 接入开局简报与格式化
  resetRecentOpeningsForTests();
  const brief = buildOpeningBrief({ worldBaseId: "modern", audience: "female", topicId: "female-daily" });
  assert.ok(brief.plotGene && (brief.plotGene.pool === "female" || brief.plotGene.pool === "general"));
  assert.ok(!brief.plotGene.highConflict);
  const formatted = formatOpeningBrief(brief);
  assert.match(formatted, /局面张力（只出题、不替主角答题）/);
  assert.ok(formatted.includes(brief.plotGene.hook));

  // 近期冷却避重（传 recentIds 时优先跳过已抽过的基因）
  const recentIds = malePool.slice(0, malePool.length - 1).map((g) => g.id);
  const lastGene = malePool[malePool.length - 1];
  const picked = pickPlotGene({ audience: "male", recentIds, rng: () => 0 });
  assert.equal(picked.id, lastGene.id);
});

test("配角槽位不塞具体职业举例，且异世西幻底座不再混入蒸汽朋克舞台", () => {
  for (const slot of Object.values(SLOT_DEFS)) {
    assert.doesNotMatch(slot.hint, /如[^）]*等/, `槽位 ${slot.id} 不应枚举具体角色/职业举例`);
    assert.doesNotMatch(slot.hint, /记者|技术员|技术掮客|舰长|制片人|村干部|厂长|甲方|投资人|库管/, `槽位 ${slot.id} 含跨时代职业词`);
  }
  assert.deepEqual([...stagesForBase("otherworld")], ["western"], "otherworld 底座应只保留西幻大陆");
  assert.deepEqual([...(BOOK_STAGE_SCOPES["wb-builtin-otherworld"] ?? [])], ["western"], "异世西幻规则书应只保留西幻大陆");
  assert.ok(!TOPIC_STAGE_SCOPES["female-daily"]?.modern?.includes("silver"), "轻松日常不应混入退休生活舞台");
});
