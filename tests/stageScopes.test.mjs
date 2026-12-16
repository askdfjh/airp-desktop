// 舞台池细分：题材 × 背景 / 规则书 → 舞台池（纯数据 + 纯逻辑）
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

const scopes = await load("src/lib/randomness/stageScopes.ts");
const { TOPIC_SCHEMES } = await load("src/lib/topicSchemes.ts");
const { PRESET_WORLD_BOOKS } = await load("src/lib/preset_worldbooks.ts");

test("池子里的舞台 id 全部存在", () => {
  assert.deepEqual(scopes.unknownScopeStages(), []);
});

test("每个题材的每个背景都有舞台池（无限流由副本方向决定，除外）", () => {
  const missing = [];
  for (const topic of TOPIC_SCHEMES) {
    if (topic.id === "all-infinite") continue;
    for (const base of [topic.worldBaseId, ...topic.expandableWorldBaseIds]) {
      if (!scopes.topicStageScope(topic.id, base)) missing.push(`${topic.id}/${base}`);
    }
  }
  assert.deepEqual(missing, []);
});

test("池子里没有题材不存在的背景（防止写错键）", () => {
  const extra = [];
  for (const [topicId, byBase] of Object.entries(scopes.TOPIC_STAGE_SCOPES)) {
    const topic = TOPIC_SCHEMES.find((t) => t.id === topicId);
    if (!topic) {
      extra.push(topicId);
      continue;
    }
    const bases = [topic.worldBaseId, ...topic.expandableWorldBaseIds];
    for (const base of Object.keys(byBase)) if (!bases.includes(base)) extra.push(`${topicId}/${base}`);
  }
  assert.deepEqual(extra, []);
});

test("内置规则书都有舞台池（通用底座书除外）", () => {
  const generic = new Set(["wb-builtin-modern", "wb-builtin-ancient", "wb-builtin-infinite"]);
  const missing = PRESET_WORLD_BOOKS.filter((b) => !generic.has(b.id) && !scopes.bookStageScope(b.id)).map((b) => b.id);
  assert.deepEqual(missing, []);
});

test("情感题材 / 恋爱模拟书不会抽到悬疑推理、职场商战", () => {
  const banned = ["mystery", "workplace"];
  for (const base of ["modern", "ancient", "cultivation"]) {
    const scope = scopes.topicStageScope("female-romance", base) ?? [];
    for (const id of banned) assert.ok(!scope.includes(id), `female-romance/${base} 含 ${id}`);
  }
  for (const id of banned) assert.ok(!scopes.bookStageScope("wb-builtin-romance").includes(id));
});

test("细分方向与池子无交集时不越界，有交集时收窄", () => {
  assert.deepEqual(
    scopes.resolveStageScope({ topicId: "female-romance", base: "modern", subStages: ["workplace"] }),
    ["romance"],
  );
  assert.deepEqual(
    scopes.resolveStageScope({ topicId: "male-upgrade", base: "modern", subStages: ["modern", "mystery"] }),
    ["modern", "mystery"],
  );
});

test("题材池优先于规则书池；没有题材时用规则书池", () => {
  assert.deepEqual(
    scopes.resolveStageScope({ topicId: "all-apocalypse", base: "modern", bookId: "wb-builtin-modern" }),
    ["apocalypse"],
  );
  assert.deepEqual(scopes.resolveStageScope({ bookId: "wb-builtin-rulehorror" }), ["rulehorror"]);
  assert.deepEqual(scopes.resolveStageScope({ bookId: "wb-builtin-retro" }), ["retro"]);
  assert.equal(scopes.resolveStageScope({ bookId: "wb-builtin-modern" }), undefined);
});
