import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildOpeningBrief,
  formatOpeningBrief,
  openingSignature,
  pickRandom,
  rememberOpeningBrief,
  resetRecentOpeningsForTests,
  resolveOpeningBriefPool,
  shuffle,
  STAGE_BRIEF_POOLS,
  SUB_BRIEF_POOLS,
  TOPIC_BRIEF_POOLS,
  WORLD_BRIEF_POOLS,
} from "../src/lib/openingRandomizer.ts";
import { appendOpeningPicks, emptyOpeningCooldown } from "../src/lib/randomness/openingCooldown.ts";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  getCompatibleTropes,
  pickRandomCompatibleTrope,
} from "../src/lib/popularTropes.ts";
import {
  resolveAutoStyleForSession,
  resolveAutoStylePresetId,
  resolveAutoProseCraft,
  AUTO_PROSE_PROFILES,
  TOPIC_STYLE_MAP,
} from "../src/lib/styleMatcher.ts";
import { TOPIC_SCHEMES } from "../src/lib/topicSchemes.ts";
import { resolveGenerationPreset, resolveSessionAutoProse } from "../src/lib/generationPreset.ts";
import { BUILTIN_PRESETS } from "../src/stores/generationStore.ts";
import {
  buildProtagonistPrompt,
  resolveEffectiveAudience,
} from "../src/lib/worldAudience.ts";
import { FEMALE_NAME_POOL, MALE_NAME_POOL, pickRandomName } from "../src/lib/randomNames.ts";

test("随机工具按注入 RNG 选末项并可洗牌", () => {
  assert.equal(pickRandom(["a", "b", "c"], (max) => max - 1), "c");
  const out = shuffle(["a", "b", "c", "d"], (max) => max - 1);
  assert.equal(out.length, 4);
  assert.deepEqual([...out].sort(), ["a", "b", "c", "d"]);
});

test("开局简报包含具体场景/处境/异动/关系，并避开刚用过的组合", () => {
  resetRecentOpeningsForTests();
  const first = buildOpeningBrief({ worldBaseId: "cultivation", rng: () => 0 });
  rememberOpeningBrief(first);
  const second = buildOpeningBrief({ worldBaseId: "cultivation", rng: (max) => max - 1 });
  assert.notEqual(openingSignature(first), openingSignature(second));
  const prompt = formatOpeningBrief(second);
  for (const value of [second.scene, second.situation, second.incident, second.relation]) {
    assert.ok(prompt.includes(value), `简报提示缺少：${value}`);
  }
  assert.match(prompt, /不得改写成常见的/);
});

test("AI 即兴从完整兼容池选题材，不再固定前三", () => {
  const pool = getCompatibleTropes({ worldviewId: "cultivation", audience: "male" });
  assert.ok(pool.length > 3, `兼容池应大于 3，实际 ${pool.length}`);
  const picked = pickRandomCompatibleTrope(
    { worldviewId: "cultivation", audience: "male" },
    (max) => max - 1,
  );
  assert.ok(picked);
  assert.equal(picked.id, pool[pool.length - 1].id);
  assert.notEqual(picked.id, pool[0].id);
});

test("自动文风按题材精确匹配，玩家视角与文风解耦不再强行切 player-control", () => {
  const cases = [
    ["all-rules", "stable"],
    ["male-upgrade", "creative"],
    ["female-palace", "roleplay"],
    ["female-era", "longform"],
    ["female-daily", "balanced"],
    ["unknown-topic", "balanced"],
  ];
  for (const [topicSchemeId, expected] of cases) {
    assert.equal(resolveAutoStylePresetId({ topicSchemeId }), expected, topicSchemeId);
  }
  assert.equal(resolveAutoStylePresetId({ topicSchemeId: "all-rules", mode: "player" }), "stable");
  assert.equal(resolveAutoStylePresetId({ topicSchemeId: "female-romance", mode: "player" }), "roleplay");
  assert.equal(
    resolveAutoStylePresetId({ genre: "情感 / 婚恋", systemPrompt: "【叙事视角】你用第二人称「你」来描述用户的角色" }),
    "roleplay",
  );
  assert.equal(resolveAutoStyleForSession({ genre: "规则怪谈" }), "stable");
  assert.equal(resolveAutoStyleForSession({ genre: "先婚后爱" }), "roleplay");
});

test("题材自动笔触匹配：按题材 × 底座 × 舞台细分，且不含高压绝对词", () => {
  assert.equal(resolveAutoProseCraft({ topicSchemeId: "female-romance", worldBaseId: "modern" }).id, "romance-modern");
  assert.equal(resolveAutoProseCraft({ topicSchemeId: "female-romance", worldBaseId: "ancient" }).id, "ancient-refined");
  assert.equal(resolveAutoProseCraft({ topicSchemeId: "female-romance", worldBaseId: "cultivation" }).id, "ancient-refined");
  // 未传 worldBaseId 但有 stageId 时也能反推出底座（修仙情感不误落现代细腻拉扯）
  assert.equal(resolveAutoProseCraft({ genre: "情感 / 婚恋", stageId: "cultivation", castPack: "romance" }).id, "ancient-refined");
  assert.equal(resolveAutoProseCraft({ genre: "情感 / 婚恋", stageId: "zhaidou", castPack: "romance" }).id, "ancient-refined");
  assert.equal(resolveAutoProseCraft({ topicSchemeId: "female-daily", worldBaseId: "ancient" }).id, "life-warm");
  assert.equal(resolveAutoProseCraft({ topicSchemeId: "all-business", worldBaseId: "modern" }).id, "life-warm");
  assert.equal(resolveAutoProseCraft({ topicSchemeId: "all-business", worldBaseId: "era" }).id, "era-grounded");
  assert.equal(resolveAutoProseCraft({ topicSchemeId: "all-rules", worldBaseId: "modern" }).id, "suspense-restraint");
  assert.equal(resolveAutoProseCraft({ topicSchemeId: "female-era", worldBaseId: "era" }).id, "era-grounded");
  assert.equal(resolveAutoProseCraft({ topicSchemeId: "all-apocalypse", worldBaseId: "modern" }).id, "scifi-grit");
  assert.equal(resolveAutoProseCraft({ stageId: "silver", castPack: "life" }).id, "life-warm");
  assert.equal(resolveAutoProseCraft({ topicSchemeId: "male-upgrade", worldBaseId: "cultivation" }).id, "fantasy-brisk");
  assert.equal(resolveAutoProseCraft({ topicSchemeId: "male-power", worldBaseId: "ancient" }).id, "drama-sharp");

  const banned = /必须|一定|绝对|永远|绝不|从不|彻底|完全|不允许|不得|不许|被迫|不得不|无条件|严禁/;
  for (const p of AUTO_PROSE_PROFILES) {
    assert.doesNotMatch(p.craft, banned, `自动笔触 ${p.id} 含有绝对词`);
  }
});

test("动态自动文风：stylePresetId 为 null 时按题材×舞台生效，改手动预设或空白后立即清空不残留", () => {
  const autoSession = { kind: "adventure", stylePresetId: null, genre: "情感 / 婚恋", systemPrompt: "" };
  const autoCraft = resolveSessionAutoProse(autoSession, { stageId: "romance", castPack: "romance", worldBaseId: "modern" });
  assert.equal(autoCraft?.id, "romance-modern");
  const autoPreset = resolveGenerationPreset({
    session: autoSession,
    presets: BUILTIN_PRESETS,
    activePreset: BUILTIN_PRESETS[0],
    stageState: { stageId: "romance", castPack: "romance" },
    worldBaseId: "modern",
  });
  assert.equal(autoPreset?.id, "roleplay");

  const manualSession = { ...autoSession, stylePresetId: "longform" };
  assert.equal(resolveSessionAutoProse(manualSession, { stageId: "romance", castPack: "romance" }), null);
  assert.equal(
    resolveGenerationPreset({ session: manualSession, presets: BUILTIN_PRESETS, activePreset: BUILTIN_PRESETS[0] })?.id,
    "longform",
  );

  const blankSession = { ...autoSession, stylePresetId: "blank" };
  assert.equal(resolveSessionAutoProse(blankSession, { stageId: "romance", castPack: "romance" }), null);
  assert.equal(
    resolveGenerationPreset({ session: blankSession, presets: BUILTIN_PRESETS, activePreset: BUILTIN_PRESETS[0] }),
    undefined,
  );
});

test("所有内置题材都有明确自动文风映射", () => {
  for (const topic of TOPIC_SCHEMES) {
    assert.ok(TOPIC_STYLE_MAP[topic.id], `题材 ${topic.id} 缺少自动文风映射`);
  }
});

test("频道优先级：用户选择 > 题材专属 > 世界推断", () => {
  assert.equal(resolveEffectiveAudience({ uiAudience: "male", topicAudience: "female", worldAudience: "female" }), "male");
  assert.equal(resolveEffectiveAudience({ uiAudience: "all", topicAudience: "female", worldAudience: "male" }), "female");
  assert.equal(resolveEffectiveAudience({ uiAudience: "all", topicAudience: "all", worldAudience: "male" }), "male");
});

test("主角性别锁定，系统随机名字不参与反向猜性别", () => {
  const male = buildProtagonistPrompt({ playerName: "林晚秋", typedName: true, audience: "male" });
  assert.match(male, /主角性别固定为男性/);
  assert.match(male, /不得根据名字气质猜测或反转性别/);

  const female = buildProtagonistPrompt({
    playerName: "沈砚",
    typedName: false,
    generatedName: true,
    audience: "female",
  });
  assert.match(female, /主角性别固定为女性/);
  assert.match(female, /只作为称呼/);

  const card = buildProtagonistPrompt({
    playerName: "卡名",
    typedName: false,
    audience: "female",
    characterBound: true,
  });
  assert.match(card, /以用户所选角色卡为准/);
});

test("随机名字按频道取池，不串男女池", () => {
  const male = pickRandomName(undefined, "male", (max) => max - 1);
  const female = pickRandomName(undefined, "female", (max) => max - 1);
  assert.ok(MALE_NAME_POOL.includes(male), `男频名字不在男池：${male}`);
  assert.ok(FEMALE_NAME_POOL.includes(female), `女频名字不在女池：${female}`);
});

test("formatOpeningBrief：allow 放开对应禁止项，全放开时整句消失", () => {
  resetRecentOpeningsForTests();
  const brief = buildOpeningBrief({ worldBaseId: "ancient", audience: "female", rng: () => 0 });
  const plain = formatOpeningBrief(brief);
  assert.ok(plain.includes("醒来/穿越/系统提示/被退婚"), "默认应禁止四类模板开局");
  const withSystem = formatOpeningBrief(brief, ["system"]);
  assert.ok(!withSystem.includes("系统提示"), "选了系统后不该再禁止系统提示");
  assert.ok(withSystem.includes("穿越"), "没选穿越时仍应保留穿越");
  const all = formatOpeningBrief(brief, ["rebirth", "transmigration", "system"]);
  assert.ok(!all.includes("不得改写成常见的"), "三项都放开后这句应整句消失");
  assert.ok(all.includes("不得把这份简报当成选项列表"));
});

test("formatOpeningBrief：带细分时多一行「细分方向」", () => {
  resetRecentOpeningsForTests();
  const sub = { id: "sect", label: "宗门", hint: "主角身在宗门体系里，师门、同门与宗规是主要压力。" };
  const brief = buildOpeningBrief({ worldBaseId: "cultivation", audience: "male", rng: () => 0, sub });
  assert.equal(brief.sub.label, "宗门");
  const text = formatOpeningBrief(brief);
  assert.ok(text.includes("- 细分方向：宗门（"), "应写出细分方向行");
  const noSub = buildOpeningBrief({ worldBaseId: "cultivation", audience: "male", rng: () => 0 });
  assert.ok(!formatOpeningBrief(noSub).includes("细分方向"), "没给细分时不该出现该行");
});



test("resolveOpeningBriefPool 按题材/细分/舞台/底座四层精确命中，且全部池子场景 ≥ 8", () => {
  const allPools = [
    ...Object.entries(WORLD_BRIEF_POOLS).map(([k, v]) => [`world:${k}`, v]),
    ...Object.entries(SUB_BRIEF_POOLS).map(([k, v]) => [`sub:${k}`, v]),
    ...Object.entries(TOPIC_BRIEF_POOLS).map(([k, v]) => [`topic:${k}`, v]),
    ...Object.entries(STAGE_BRIEF_POOLS).map(([k, v]) => [`stage:${k}`, v]),
  ];
  const FORBIDDEN_REL = ["旧怨", "旧情", "前搭档", "旧相识", "旧同学", "旧同伴", "旧同门", "旧友", "旧名", "多年前", "多年未", "许久未", "曾经闹翻"];
  for (const [name, pool] of allPools) {
    assert.ok(pool.scene.length >= 8, `${name} 场景不足 8 条，实际 ${pool.scene.length}`);
    assert.ok(pool.situation.length >= 5, `${name} 处境不足 5 条`);
    assert.ok(pool.relation.length >= 5, `${name} 关系不足 5 条`);
    for (const s of [...pool.scene, ...pool.situation, ...pool.relation]) {
      assert.doesNotMatch(s, /醒来/, `${name} 含禁用词「醒来」：${s}`);
    }
    for (const r of pool.relation) {
      for (const bad of FORBIDDEN_REL) assert.ok(!r.includes(bad), `${name}.relation 含禁用词「${bad}」：${r}`);
    }
  }

  for (const pool of [WORLD_BRIEF_POOLS.modern, SUB_BRIEF_POOLS["modern:city"], TOPIC_BRIEF_POOLS["female-entertainment:modern"]]) {
    const joined = [...pool.scene, ...pool.situation, ...pool.relation].join("\n");
    for (const bad of ["城中村", "医院", "县城", "供销社", "知青"]) {
      assert.ok(!joined.includes(bad), `现代/都市/娱乐圈池不应含「${bad}」`);
    }
  }

  assert.equal(
    resolveOpeningBriefPool({ worldBaseId: "modern", topicId: "female-entertainment", subId: "city" }),
    TOPIC_BRIEF_POOLS["female-entertainment:modern"],
  );
  assert.equal(
    resolveOpeningBriefPool({ worldBaseId: "modern", topicId: "all-rebirth", subId: "campus" }),
    SUB_BRIEF_POOLS["modern:campus"],
  );
  assert.equal(
    resolveOpeningBriefPool({ worldBaseId: "ancient", subId: "jianghu" }),
    SUB_BRIEF_POOLS["ancient:jianghu"],
  );
  assert.equal(
    resolveOpeningBriefPool({ worldBaseId: "cultivation", subId: "clan" }),
    SUB_BRIEF_POOLS["cultivation:clan"],
  );
  assert.equal(
    resolveOpeningBriefPool({ worldBaseId: "modern", stageId: "esports" }),
    STAGE_BRIEF_POOLS.esports,
  );
  assert.equal(
    resolveOpeningBriefPool({ worldBaseId: "future", stageId: "cyber" }),
    STAGE_BRIEF_POOLS.cyber,
  );
});

test("buildOpeningBrief 四维持久化冷却：连续抽选降低近期场景/处境/关系/异动命中率", () => {
  const pool = SUB_BRIEF_POOLS["modern:work"];
  const hotScene = pool.scene[0];
  const hotSit = pool.situation[0];
  const hotRel = pool.relation[0];
  let cooldown = emptyOpeningCooldown();
  cooldown = appendOpeningPicks(cooldown, [
    { kind: "scene", value: hotScene },
    { kind: "scene", value: hotScene },
    { kind: "situation", value: hotSit },
    { kind: "situation", value: hotSit },
    { kind: "relation", value: hotRel },
    { kind: "relation", value: hotRel },
  ]);
  let hitHot = 0;
  for (let i = 0; i < 40; i++) {
    const b = buildOpeningBrief({ worldBaseId: "modern", sub: { id: "work", label: "职场", hint: "x" }, cooldown });
    if (b.scene === hotScene) hitHot += 1;
    assert.ok(pool.scene.includes(b.scene), `应从 modern:work 场景池抽选，实际：${b.scene}`);
  }
  assert.ok(hitHot < 15, `冷却后首项命中率应明显受压制，40 次命中 ${hitHot} 次`);
});

test("QuickStart 选题材默认锁定 topic.worldBaseId，不自动随机跳到其他时代", () => {
  const src = readFileSync(resolve(process.cwd(), "src/components/Home/QuickStart.tsx"), "utf8");
  assert.match(src, /setBaseChoice\(topic\.worldBaseId\)/);
  assert.match(src, /setRolledBase\(topic\.worldBaseId\)/);
  assert.match(src, /pickTopicBase\(topic,\s*cat,\s*secureFloat,\s*effectiveBase\)/);
});
