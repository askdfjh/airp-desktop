import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildOpeningBrief,
  formatOpeningBrief,
  openingSignature,
  pickRandom,
  rememberOpeningBrief,
  resetRecentOpeningsForTests,
  shuffle,
} from "../src/lib/openingRandomizer.ts";
import {
  getCompatibleTropes,
  pickRandomCompatibleTrope,
} from "../src/lib/popularTropes.ts";
import { resolveAutoStyleForSession, resolveAutoStylePresetId, TOPIC_STYLE_MAP } from "../src/lib/styleMatcher.ts";
import { TOPIC_SCHEMES } from "../src/lib/topicSchemes.ts";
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

test("自动文风按题材精确匹配，玩家视角固定 player-control", () => {
  const cases = [
    ["all-rules", "stable"],
    ["male-upgrade", "creative"],
    ["female-palace", "roleplay"],
    ["female-era", "longform"],
    ["unknown-topic", "balanced"],
  ];
  for (const [topicSchemeId, expected] of cases) {
    assert.equal(resolveAutoStylePresetId({ topicSchemeId }), expected, topicSchemeId);
  }
  assert.equal(resolveAutoStylePresetId({ topicSchemeId: "all-rules", mode: "player" }), "player-control");
  assert.equal(
    resolveAutoStylePresetId({ systemPrompt: "【叙事规则】你用第二人称「你」来描述用户的角色" }),
    "player-control",
  );
  assert.equal(resolveAutoStyleForSession({ genre: "规则怪谈" }), "stable");
  assert.equal(resolveAutoStyleForSession({ genre: "先婚后爱" }), "roleplay");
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
