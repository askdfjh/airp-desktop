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
