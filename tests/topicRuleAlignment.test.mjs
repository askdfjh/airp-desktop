// 全题材规则对齐回归：规则书、底座映射、题材引擎、细分池、开局禁令与导演规则逐分支校验
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSync } from "esbuild";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const bundle = (entry) =>
  buildSync({
    entryPoints: [join(root, entry)],
    bundle: true,
    format: "esm",
    write: false,
    platform: "neutral",
    target: "es2022",
  }).outputFiles[0].text;
const load = async (entry) =>
  import(`data:text/javascript;base64,${Buffer.from(bundle(entry)).toString("base64")}`);

const { PRESET_WORLD_BOOKS } = await load("src/lib/preset_worldbooks.ts");
const { WORLD_FOUNDATIONS, resolveWorldBaseId } = await load("src/lib/worldFoundations.ts");
const { TOPIC_SCHEMES, RETIRED_TOPIC_IDS, resolveTopicWorldBookId } = await load("src/lib/topicSchemes.ts");
const { topicBaseOptions, subsForTopic } = await load("src/lib/topicBases.ts");
const { HOT_TROPES, getTropeById, isTropeCompatibleWithWorldview } = await load("src/lib/popularTropes.ts");
const { buildOpeningBrief, formatOpeningBrief, resetRecentOpeningsForTests } = await load("src/lib/openingRandomizer.ts");
const { defaultPacing } = await load("src/lib/pacing.ts");
const { beginTurn } = await load("src/lib/director.ts");

const BOOK_TO_WORLDVIEW = {
  "wb-builtin-modern": "modern",
  "wb-builtin-ancient": "ancient",
  "wb-builtin-otherworld": "otherworld",
  "wb-builtin-xianxia": "cultivation",
  "wb-builtin-fantasy": "fantasy",
  "wb-builtin-urban": "urban",
  "wb-builtin-infinite": "infinite",
  "wb-builtin-scifi": "scifi",
  "wb-builtin-apocalypse": "apocalypse",
  "wb-builtin-palace": "palace",
  "wb-builtin-folklore": "folklore",
  "wb-builtin-rulehorror": "rulehorror",
  "wb-builtin-zhaidou": "zhaidou",
  "wb-builtin-retro": "retro",
  "wb-builtin-romance": "romance",
  "wb-builtin-entertainment": "entertainment",
};

const EXPECTED_BOOK_BASE = {
  "wb-builtin-modern": "modern",
  "wb-builtin-urban": "modern",
  "wb-builtin-romance": "modern",
  "wb-builtin-entertainment": "modern",
  "wb-builtin-rulehorror": "modern",
  "wb-builtin-folklore": "modern",
  "wb-builtin-retro": "era",
  "wb-builtin-ancient": "ancient",
  "wb-builtin-palace": "ancient",
  "wb-builtin-zhaidou": "ancient",
  "wb-builtin-xianxia": "cultivation",
  "wb-builtin-scifi": "future",
  "wb-builtin-otherworld": "otherworld",
  "wb-builtin-fantasy": "otherworld",
  "wb-builtin-infinite": "infinite",
  "wb-builtin-apocalypse": "apocalypse",
};

test("1. 每个题材 × 每个底座解析出的规则书均真实存在，且消除错配", () => {
  const bookIds = new Set(PRESET_WORLD_BOOKS.map((b) => b.id));
  assert.ok(bookIds.has("wb-builtin-ancient"), "缺少古代架空通用规则书 wb-builtin-ancient");
  assert.ok(bookIds.has("wb-builtin-otherworld"), "缺少异世西幻规则书 wb-builtin-otherworld");

  for (const topic of TOPIC_SCHEMES) {
    for (const base of topicBaseOptions(topic)) {
      const bookId = resolveTopicWorldBookId(topic, base);
      assert.ok(bookId && bookIds.has(bookId), `${topic.id}/${base} 解析出的规则书不存在：${bookId}`);

      if (base === "otherworld") {
        assert.equal(bookId, "wb-builtin-otherworld", `${topic.id}/otherworld 不应再落到东方玄幻`);
      }
      if (base === "ancient") {
        assert.notEqual(bookId, "wb-builtin-palace", `${topic.id}/ancient 不应强塞后宫宫廷书`);
      }
    }
  }

  // 专项规则书验证
  const palaceTopic = TOPIC_SCHEMES.find((t) => t.id === "female-palace");
  assert.equal(resolveTopicWorldBookId(palaceTopic, "ancient"), "wb-builtin-zhaidou");
  const zhaidouBook = PRESET_WORLD_BOOKS.find((b) => b.id === "wb-builtin-zhaidou");
  assert.ok(zhaidouBook.entries.some((e) => e.constant && /内宅/.test(e.content)), "古言宅斗应保留宅斗常驻条目");
  assert.ok(
    zhaidouBook.entries.some((e) => !e.constant && e.key.includes("入宫") && /后宫/.test(e.content)),
    "古言宅斗应含按关键词触发的宫廷礼制条目",
  );

  for (const id of ["male-upgrade", "male-invincible", "male-cautious"]) {
    const t = TOPIC_SCHEMES.find((item) => item.id === id);
    assert.equal(resolveTopicWorldBookId(t, "modern"), "wb-builtin-urban", `${id}/modern 应走都市异能书`);
  }

  const folklore = TOPIC_SCHEMES.find((t) => t.id === "all-folklore");
  assert.equal(resolveTopicWorldBookId(folklore, "ancient"), "wb-builtin-folklore");
});

test("2. 每个题材的 tropeId 存在且与自身全部可用底座的世界观兼容", () => {
  const tropeIds = new Set(HOT_TROPES.map((t) => t.id));
  const byId = new Map(TOPIC_SCHEMES.map((t) => [t.id, t]));

  assert.equal(byId.get("male-power")?.tropeId, "power");
  assert.equal(byId.get("male-behind")?.tropeId, "power");
  assert.equal(byId.get("male-career")?.tropeId, "career");
  assert.equal(byId.get("female-career")?.tropeId, "career");
  assert.equal(byId.get("female-romance")?.tropeId, "romance");

  for (const topic of TOPIC_SCHEMES) {
    assert.ok(tropeIds.has(topic.tropeId), `${topic.id} 的 tropeId 无效：${topic.tropeId}`);
    const trope = getTropeById(topic.tropeId);
    assert.ok(trope);
    for (const base of topicBaseOptions(topic)) {
      const bookId = resolveTopicWorldBookId(topic, base);
      const bookWorldview = bookId ? BOOK_TO_WORLDVIEW[bookId] : undefined;
      assert.ok(
        isTropeCompatibleWithWorldview(trope, bookWorldview ?? base),
        `${topic.id}/${base}（book=${bookId}, worldview=${bookWorldview}）与热梗 ${trope.id} 不兼容`,
      );
    }
  }
});

test("3. 细分池 subsForTopic 收窄准确，且所有打标种子都落在白名单内", () => {
  for (const topic of TOPIC_SCHEMES) {
    if (RETIRED_TOPIC_IDS.includes(topic.id)) continue;
    for (const seed of topic.openingSeeds) {
      if (!seed.sub) continue;
      const base = seed.bases?.[0] ?? topic.worldBaseId;
      const allowed = subsForTopic(topic.id, base).map((s) => s.id);
      assert.ok(
        allowed.includes(seed.sub),
        `${topic.id}/${seed.id} 的细分 ${seed.sub} 不在 subsForTopic(${topic.id}, ${base}) 内`,
      );
    }
  }

  for (const modernRealistic of ["all-rebirth", "all-transmigration", "all-system", "all-apocalypse", "all-rules", "all-business", "male-career", "female-romance", "female-career"]) {
    const ids = subsForTopic(modernRealistic, "modern").map((s) => s.id);
    assert.ok(!ids.includes("awaken"), `${modernRealistic}/modern 不应抽到「灵气复苏」`);
  }
  assert.deepEqual(
    subsForTopic("male-upgrade", "ancient").map((s) => s.id),
    ["power", "jianghu"],
  );
});

test("4. 已清理的内置规则书常驻条目不再强塞冲突词", () => {
  const romance = PRESET_WORLD_BOOKS.find((b) => b.id === "wb-builtin-romance");
  const romanceConstant = romance.entries.filter((e) => e.constant).map((e) => e.content).join("\n");
  assert.doesNotMatch(romanceConstant, /霸道总裁/);
  assert.doesNotMatch(romanceConstant, /初遇→好感/);

  const rulehorror = PRESET_WORLD_BOOKS.find((b) => b.id === "wb-builtin-rulehorror");
  const ruleConstant = rulehorror.entries.filter((e) => e.constant).map((e) => e.content).join("\n");
  assert.doesNotMatch(ruleConstant, /敲门声/);
  assert.doesNotMatch(ruleConstant, /第二个自己/);

  const apocalypse = PRESET_WORLD_BOOKS.find((b) => b.id === "wb-builtin-apocalypse");
  const apocConstant = apocalypse.entries.filter((e) => e.constant).map((e) => e.content).join("\n");
  assert.doesNotMatch(apocConstant, /T病毒/);
  assert.doesNotMatch(apocConstant, /一阶到九阶/);
});

test("5. 开局简报与导演对穿越、退婚和强关系题材正确放行", () => {
  resetRecentOpeningsForTests();
  const brief = buildOpeningBrief({ worldBaseId: "ancient", audience: "female", rng: () => 0 });

  const transPrompt = formatOpeningBrief(brief, ["transmigration"]);
  assert.doesNotMatch(transPrompt, /不得改写成常见的“[^”]*醒来/);
  assert.doesNotMatch(transPrompt, /不得改写成常见的“[^”]*穿越/);
  assert.match(transPrompt, /这具身体/);

  const breakoffPrompt = formatOpeningBrief(brief, [], { allowBreakoff: true, allowExistingRelations: true });
  assert.doesNotMatch(breakoffPrompt, /不得改写成常见的“[^”]*被退婚/);
  assert.match(breakoffPrompt, /固有关系/);

  const directorTrans = beginTurn(defaultPacing(1, ["transmigration"]), { p: 0, turn: 1, budget: 24_000 });
  assert.match(directorTrans.card ?? "", /这具身体/);
  assert.doesNotMatch(directorTrans.card ?? "", /不要表现得早就认识主角/);
});

test("6. 全部 16 本内置规则书 id 都能还原回对应底座", () => {
  assert.equal(PRESET_WORLD_BOOKS.length, 16);
  for (const book of PRESET_WORLD_BOOKS) {
    assert.equal(
      resolveWorldBaseId(book.id),
      EXPECTED_BOOK_BASE[book.id],
      `resolveWorldBaseId(${book.id}) 映射错误`,
    );
  }
  assert.ok(WORLD_FOUNDATIONS.some((f) => f.id === "ancient" && f.builtinBookId === "wb-builtin-ancient"));
  assert.ok(WORLD_FOUNDATIONS.some((f) => f.id === "otherworld" && f.builtinBookId === "wb-builtin-otherworld"));
});
