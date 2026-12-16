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
  applySceneStageFocus,
  getRomanceWeightOption,
  ROMANCE_FLAVORS,
} from "../src/lib/openingPlans.ts";
import { STAGE_BY_ID } from "../src/lib/randomness/stagePool.ts";
import { TOPIC_STAGE_SCOPES } from "../src/lib/randomness/stageScopes.ts";
import { drawSession } from "../src/lib/randomness/draw.ts";
import { resolveCastPack } from "../src/lib/randomness/castPacks.ts";
import { TOPIC_SCHEMES } from "../src/lib/topicSchemes.ts";
import {
  buildOpeningBrief,
  LIFE_INCIDENTS,
  ROMANCE_INCIDENTS,
  resetRecentOpeningsForTests,
} from "../src/lib/openingRandomizer.ts";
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
    assert.ok(cfg.flavors.length >= 6, "口味数应不少于 6");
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

test("口味多选：支持组合、年上/年下互斥替选、上限 3 项、切校园自动清理先婚后爱", () => {
  const cfg = getOpeningPlanConfig("female-romance", "modern");
  assert.ok(cfg);
  const campus = getOpeningScenePlan("female-romance", "modern", "campus");
  const mature = getOpeningScenePlan("female-romance", "modern", "mature-restart");
  assert.ok(campus && mature);

  let sel = toggleOpeningFlavor([], "mutual-crush", cfg.flavors, mature, cfg.maxFlavors);
  sel = toggleOpeningFlavor(sel, "older-care", cfg.flavors, mature, cfg.maxFlavors);
  assert.deepEqual(sel, ["mutual-crush", "older-care"]);

  // 点年下恋人自动替掉年上恋人
  sel = toggleOpeningFlavor(sel, "younger-bold", cfg.flavors, mature, cfg.maxFlavors);
  assert.deepEqual(sel, ["mutual-crush", "younger-bold"]);

  // 多选第 3 项（先婚后爱）
  sel = toggleOpeningFlavor(sel, "marriage-first", cfg.flavors, mature, cfg.maxFlavors);
  assert.deepEqual(sel, ["mutual-crush", "younger-bold", "marriage-first"]);

  // 超出 3 项上限时平滑挤掉最早的一项
  sel = toggleOpeningFlavor(sel, "reunion", cfg.flavors, mature, cfg.maxFlavors);
  assert.deepEqual(sel, ["younger-bold", "marriage-first", "reunion"]);

  // 切到青春校园自动清掉不搭配的先婚后爱
  const sanitized = sanitizeFlavorsForScene(sel, campus, cfg.flavors);
  assert.deepEqual(sanitized, ["younger-bold", "reunion"]);

  // 青春校园下点击先婚后爱不生效
  assert.deepEqual(
    toggleOpeningFlavor(sanitized, "marriage-first", cfg.flavors, campus, cfg.maxFlavors),
    ["younger-bold", "reunion"],
  );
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

test("未选场景时随机冷却会避开刚抽过的场景，且支持按已选口味过滤兼容场景", () => {
  const cfg = getOpeningPlanConfig("female-romance", "modern");
  assert.ok(cfg);
  // 已选「先婚后爱」时，随机场景不应抽到青春校园或恋综录制
  for (let i = 0; i < 40; i++) {
    const picked = pickScenePlanWithCooldown(cfg, ["marriage-first"]);
    assert.ok(picked);
    assert.notEqual(picked.id, "campus");
    assert.notEqual(picked.id, "dating-show");
  }
  const cultCfg = getOpeningPlanConfig("female-romance", "cultivation");
  assert.ok(cultCfg);
  for (let i = 0; i < 30; i++) {
    const picked = pickScenePlanWithCooldown(cultCfg, ["marriage-first"]);
    assert.ok(picked);
    assert.notEqual(picked.id, "fellow-youth");
  }

  const prompt = formatOpeningPlanPrompt(
    getOpeningScenePlan("female-romance", "modern", "mature-restart"),
    getOpeningFlavorTags("female-romance", "modern", ["reunion", "younger-bold"]),
  );
  assert.match(prompt, /熟龄人生/);
  assert.match(prompt, /破镜重圆 \+ 年下恋人/);
  const castSum = summarizeOpeningPlanForCast(
    getOpeningScenePlan("female-romance", "modern", "mature-restart"),
    getOpeningFlavorTags("female-romance", "modern", ["reunion", "younger-bold"]),
  );
  assert.match(castSum, /熟龄人生/);
  assert.match(castSum, /年下恋人/);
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

test("其余全部女频题材与女频入口通用题材共用感情线层，复用 ROMANCE_FLAVORS 不建冗余词库", () => {
  const femaleNonRomance = [
    ["female-palace", "ancient", "parallel"],
    ["female-entertainment", "modern", "parallel"],
    ["female-era", "era", "parallel"],
    ["female-career", "modern", "parallel"],
    ["female-daily", "modern", "accent"],
    ["female-change", "modern", "accent"],
  ];
  const baseFlavorIds = new Set(ROMANCE_FLAVORS.map((f) => f.id));

  for (const [topicId, base, expectedWeight] of femaleNonRomance) {
    const cfg = getOpeningPlanConfig(topicId, base, "female");
    assert.ok(cfg, `缺少 ${topicId} 女频感情线层`);
    assert.equal(cfg.scenes.length, 0, `${topicId} 不应建冗余场景词库`);
    assert.equal(cfg.defaultRomanceWeight, expectedWeight);
    assert.equal(cfg.romanceWeights?.length, 3);
    assert.ok(cfg.flavors.length >= 5);
    for (const f of cfg.flavors) assert.ok(baseFlavorIds.has(f.id), `${topicId} 口味应复用 ROMANCE_FLAVORS`);
  }

  // 通用题材：仅在女频入口生效；男频 / 全部不触发
  const femRebirth = getOpeningPlanConfig("all-rebirth", "ancient", "female");
  assert.ok(femRebirth && femRebirth.defaultRomanceWeight === "parallel" && femRebirth.flavors.length === 7);
  const femRules = getOpeningPlanConfig("all-rules", "modern", "female");
  assert.ok(femRules && femRules.defaultRomanceWeight === "accent");
  assert.ok(!femRules.flavors.some((f) => f.id === "marriage-first"), "规则怪谈不放出先婚后爱");
  assert.equal(getOpeningPlanConfig("all-rebirth", "ancient", "male"), null);
  assert.equal(getOpeningPlanConfig("all-rebirth", "ancient", "all"), null);
  assert.equal(getOpeningPlanConfig("male-power", "ancient", "male"), null);

  // 提示词与配角摘要正确渲染感情线比重
  const w = getRomanceWeightOption("parallel");
  const fls = getOpeningFlavorTags("female-palace", "ancient", ["marriage-first", "bickering"], "female");
  const prompt = formatOpeningPlanPrompt(null, fls, w);
  assert.match(prompt, /【感情线规划】/);
  assert.match(prompt, /感情线比重：并行/);
  assert.match(prompt, /先婚后爱 \+ 欢喜冤家/);
  const summary = summarizeOpeningPlanForCast(null, fls, w);
  assert.match(summary, /感情线比重「并行」/);
});

test("女频配角混编：保证核心关系人，宅斗/宫廷走情感套系且保留宫宅背景位，悬疑/末世不混入家门长辈", () => {
  assert.equal(resolveCastPack({ stageId: "palace", topicId: "female-palace" }), "romance");
  assert.equal(resolveCastPack({ stageId: "zhaidou", topicId: "female-career" }), "life");

  // 宅斗/宫廷 parallel：castPack=romance，同时含 love_lead 与宫宅高位主事 order
  const palaceDraw = drawSession({
    seed: "palace-par-1",
    stageId: "palace",
    castPack: "romance",
    romanceWeight: "parallel",
    channel: "female",
    disableMechanics: true,
  });
  assert.equal(palaceDraw.castPack, "romance");
  const pSlots = palaceDraw.cast.map((m) => m.slot);
  assert.ok(pSlots.includes("love_lead"), "宅斗并行应包含核心关系人");
  assert.ok(pSlots.includes("order"), "宅斗并行应借出宫宅背景高位主事");
  assert.ok(pSlots.length >= 4 && pSlots.length <= 5);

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

  // 娱乐圈切主线 main：升级为 romance 套系，保留 1 个圈内主事背景位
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
      romanceWeight: "parallel",
      channel: "female",
      disableMechanics: true,
    });
    assert.ok(!apoc.cast.some((m) => m.slot === "family_bar"), "末世混编不应抽到家门长辈");
  }
});

test("全部题材开局种子无高压绝对词", () => {
  for (const topic of TOPIC_SCHEMES) {
    for (const seed of topic.openingSeeds) {
      assert.doesNotMatch(seed.focus, BANNED_WORDS, `${topic.id}:${seed.id} 含高压绝对词`);
    }
  }
});
