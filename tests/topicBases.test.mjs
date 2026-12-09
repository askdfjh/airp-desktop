// TB-A1 题材背景与开局池（纯逻辑，不碰 DOM/网络）
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSync } from "esbuild";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const bundle = (entry) =>
  buildSync({ entryPoints: [join(root, entry)], bundle: true, format: "esm", write: false, platform: "neutral", target: "es2022" })
    .outputFiles[0].text;
const load = async (entry) => import(`data:text/javascript;base64,${Buffer.from(bundle(entry)).toString("base64")}`);

const { TOPIC_SCHEMES, getTopicScheme } = await load("src/lib/topicSchemes.ts");
const { topicBaseOptions, topicSeedsFor, pickTopicBase } = await load("src/lib/topicBases.ts");

/** 改动前 getTopicOpeningScenarios 的内联规则，用来做逐项对照 */
function legacySeeds(topic, base, audience) {
  const matchBase = (seed) => seed.bases?.includes(base) ?? false;
  const matchAud = (seed) => {
    if (topic.audience !== "all") return topic.audience === audience;
    return seed.audiences?.includes(audience ?? "") ?? false;
  };
  if (audience && audience !== "all") {
    return [
      ...topic.openingSeeds.filter((s) => matchBase(s) && matchAud(s)),
      ...topic.openingSeeds.filter((s) => !s.bases?.length && matchAud(s)),
    ];
  }
  return topic.openingSeeds.filter((s) => matchBase(s) || !s.bases?.length);
}

test("topicBaseOptions：默认背景在前、去重、保持定义顺序", () => {
  const sys = getTopicScheme("all-system");
  assert.deepEqual(topicBaseOptions(sys), ["cultivation", "modern", "ancient", "otherworld"]);
  const infinite = TOPIC_SCHEMES.filter((t) => topicBaseOptions(t).length === 1);
  assert.ok(infinite.length > 0, "应存在单背景题材");
  for (const t of infinite) {
    const opts = topicBaseOptions(t);
    assert.equal(opts.length, 1);
    assert.equal(opts[0], t.worldBaseId);
  }
});

test("topicSeedsFor 与旧内联规则逐题材、逐背景、逐频道数量一致", () => {
  let compared = 0;
  for (const t of TOPIC_SCHEMES) {
    for (const base of topicBaseOptions(t)) {
      for (const aud of ["male", "female", "all", undefined]) {
        const legacy = legacySeeds(t, base, aud);
        const next = topicSeedsFor(t, base, aud);
        assert.equal(next.length, legacy.length, `${t.id}/${base}/${aud}`);
        assert.deepEqual(
          next.map((s) => s.id),
          legacy.map((s) => s.id),
          `${t.id}/${base}/${aud} 顺序也要一致`,
        );
        compared += 1;
      }
    }
  }
  assert.ok(compared > 100, `对照组合数应足够多，实际 ${compared}`);
});

test("topicSeedsFor 输出的是原种子对象（未做拷贝变体）", () => {
  const sys = getTopicScheme("all-system");
  const seeds = topicSeedsFor(sys, "cultivation", "male");
  assert.ok(seeds.every((s) => sys.openingSeeds.includes(s)));
});

test("pickTopicBase：固定 rng 可命中每个候选", () => {
  const sys = getTopicScheme("all-system");
  const hit = new Set();
  for (let i = 0; i < 8; i += 1) {
    hit.add(pickTopicBase(sys, "male", () => i / 8));
  }
  assert.deepEqual([...hit].sort(), ["ancient", "cultivation", "modern", "otherworld"]);
});

test("pickTopicBase：avoid 生效，且候选不足 2 个时忽略 avoid", () => {
  const sys = getTopicScheme("all-system");
  for (let i = 0; i < 6; i += 1) {
    const picked = pickTopicBase(sys, "male", () => i / 6, "cultivation");
    assert.notEqual(picked, "cultivation", "候选 ≥2 时应避开上一次的背景");
  }
  const single = TOPIC_SCHEMES.find((t) => topicBaseOptions(t).length === 1);
  assert.equal(pickTopicBase(single, "male", Math.random, single.worldBaseId), single.worldBaseId);
});

test("pickTopicBase：开局池为空的背景不会被抽中", () => {
  const sys = getTopicScheme("all-system");
  // 女性频道下系统流只有 modern/ancient/cultivation/otherworld 的若干种子；
  // 用一个只在 cultivation 有女性种子的自定义题材验证「空池不入选」
  const fake = {
    ...sys,
    worldBaseId: "cultivation",
    expandableWorldBaseIds: ["modern"],
    openingSeeds: sys.openingSeeds.filter((s) => s.bases?.includes("cultivation")),
  };
  for (let i = 0; i < 6; i += 1) {
    assert.equal(pickTopicBase(fake, "male", () => i / 6), "cultivation");
  }
});
