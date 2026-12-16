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
} from "../src/lib/openingPlans.ts";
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

  // 点年下直球自动替掉年上偏爱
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
  // 已选「先婚后爱」时，随机场景不应抽到青春校园或恋综心动
  for (let i = 0; i < 40; i++) {
    const picked = pickScenePlanWithCooldown(cfg, ["marriage-first"]);
    assert.ok(picked);
    assert.notEqual(picked.id, "campus");
    assert.notEqual(picked.id, "dating-show");
  }

  const prompt = formatOpeningPlanPrompt(
    getOpeningScenePlan("female-romance", "modern", "mature-restart"),
    getOpeningFlavorTags("female-romance", "modern", ["reunion", "younger-bold"]),
  );
  assert.match(prompt, /熟龄重启/);
  assert.match(prompt, /破镜重圆 \+ 年下直球/);
  const castSum = summarizeOpeningPlanForCast(
    getOpeningScenePlan("female-romance", "modern", "mature-restart"),
    getOpeningFlavorTags("female-romance", "modern", ["reunion", "younger-bold"]),
  );
  assert.match(castSum, /熟龄重启/);
  assert.match(castSum, /年下直球/);
});
