// TB-B2 开局覆盖率兜底：任何题材 × 可用背景 × 适用频道都要有得选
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
const { topicBaseOptions, topicSeedsFor } = await load("src/lib/topicBases.ts");
const { WORLD_BRIEF_POOLS } = await load("src/lib/openingRandomizer.ts");
const { RETIRED_TOPIC_IDS, getTopicSchemesByAudience } = await load("src/lib/topicSchemes.ts");

/** 已知缺口：当前数据里确实凑不满 3 条的组合，留给 C 批消化（不许为了过测试改数据） */
const KNOWN_GAPS = [];

const audiencesFor = (topic) => (topic.audience === "all" ? ["male", "female", "all"] : [topic.audience, "all"]);

test("每个题材 × 每个可用背景 × 每个适用频道：开局数 ≥ 3", () => {
  const failures = [];
  for (const t of TOPIC_SCHEMES) {
    for (const base of topicBaseOptions(t)) {
      for (const aud of audiencesFor(t)) {
        const n = topicSeedsFor(t, base, aud).length;
        const known = KNOWN_GAPS.some((g) => g.topic === t.id && g.base === base && g.aud === aud);
        if (n < 3 && !known) failures.push(`${t.id}/${base}/${aud}=${n}`);
      }
    }
  }
  assert.deepEqual(failures, []);
});

test("升级逆袭、无敌流的修仙背景下，专属开局（bases 含 cultivation）各 ≥ 6", () => {
  for (const id of ["male-upgrade", "male-invincible"]) {
    const t = getTopicScheme(id);
    const own = topicSeedsFor(t, "cultivation", t.audience).filter((s) => s.bases?.includes("cultivation"));
    assert.ok(own.length >= 6, `${id} 修仙专属 ${own.length} 条，应 ≥ 6`);
  }
});

test("系统流修仙背景下男频开局 ≥ 6（专属 + 通用）", () => {
  const t = getTopicScheme("all-system");
  const n = topicSeedsFor(t, "cultivation", "male").length;
  assert.ok(n >= 6, `实际 ${n}`);
});

test("每个题材内种子 id 不重复", () => {
  for (const t of TOPIC_SCHEMES) {
    const ids = t.openingSeeds.map((s) => s.id);
    assert.equal(new Set(ids).size, ids.length, `${t.id} 存在重复 id`);
  }
});

test("每个种子 focus 长度 20～90 字", () => {
  const bad = [];
  for (const t of TOPIC_SCHEMES) {
    for (const s of t.openingSeeds) {
      if (s.focus.length < 20 || s.focus.length > 90) bad.push(`${t.id}/${s.id}=${s.focus.length}`);
    }
  }
  assert.deepEqual(bad, []);
});

test("每个题材至少有一个默认背景可用的开局池不为空", () => {
  for (const t of TOPIC_SCHEMES) {
    const n = topicSeedsFor(t, t.worldBaseId, t.audience).length;
    assert.ok(n > 0, `${t.id} 默认背景开局池为空`);
  }
});

test("年代背景：重生 / 经营各频道 ≥ 3，年代生活 ≥ 6，都市事业 ≥ 3", () => {
  const t = (id) => getTopicScheme(id);
  assert.ok(topicSeedsFor(t("all-rebirth"), "era", "male").length >= 3, "重生男频年代");
  assert.ok(topicSeedsFor(t("all-rebirth"), "era", "female").length >= 3, "重生女频年代");
  assert.ok(topicSeedsFor(t("all-business"), "era", "male").length >= 3, "经营男频年代");
  assert.ok(topicSeedsFor(t("all-business"), "era", "female").length >= 3, "经营女频年代");
  assert.ok(topicSeedsFor(t("female-era"), "era", "female").length >= 6, "年代生活女频");
  assert.ok(topicSeedsFor(t("male-career"), "era", "male").length >= 3, "都市事业年代");
  for (const id of ["all-rebirth", "all-business", "male-career", "female-era"]) {
    assert.ok(topicBaseOptions(t(id)).includes("era"), `${id} 未把 era 列为可用背景`);
  }
});

test("废土背景：末世、经营各频道 ≥ 3", () => {
  const t = (id) => getTopicScheme(id);
  assert.ok(topicSeedsFor(t("all-apocalypse"), "apocalypse", "male").length >= 3, "末世男频废土");
  assert.ok(topicSeedsFor(t("all-apocalypse"), "apocalypse", "female").length >= 3, "末世女频废土");
  assert.ok(topicSeedsFor(t("all-business"), "apocalypse", "male").length >= 3, "经营男频废土");
  assert.ok(topicSeedsFor(t("all-business"), "apocalypse", "female").length >= 3, "经营女频废土");
  for (const id of ["all-apocalypse", "all-business"]) {
    assert.ok(topicBaseOptions(t(id)).includes("apocalypse"), `${id} 未把 apocalypse 列为可用背景`);
  }
});

test("年代背景不出现七八十年代规则书的违禁词（开局与 AI 简报池）", () => {
  const forbidden = ["手机", "电脑", "互联网", "微信", "支付宝", "外卖", "高铁"];
  const hits = [];
  for (const t of TOPIC_SCHEMES) {
    for (const s of t.openingSeeds) {
      if (!s.bases?.includes("era")) continue;
      for (const w of forbidden) if (`${s.name}${s.focus}`.includes(w)) hits.push(`${t.id}/${s.id} 含「${w}」`);
    }
  }
  for (const [field, list] of Object.entries(WORLD_BRIEF_POOLS.era)) {
    for (const item of list) for (const w of forbidden) if (item.includes(w)) hits.push(`era.${field} 含「${w}」`);
  }
  assert.deepEqual(hits, []);
});

test("撤下的题材不出现在选题列表里", () => {
  for (const filter of ["all", "male", "female"]) {
    const ids = getTopicSchemesByAudience(filter).map((t) => t.id);
    for (const retired of RETIRED_TOPIC_IDS) {
      assert.ok(!ids.includes(retired), `${retired} 仍出现在 ${filter} 列表里`);
    }
  }
});
