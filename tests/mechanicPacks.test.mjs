import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MECHANIC_PACKS,
  compatibleMechanics,
  validateCombo,
  isMechanicCompatible,
  composeMechanicBrief,
} from "../src/lib/randomness/mechanicPacks.ts";
import { resolveProtagonistGender, stageAudience } from "../src/lib/randomness/audience.ts";

// 与 stagePool.ts 保持一致（该文件用了 @ 别名，node 测试不解析）
const STAGES = [
  "modern", "workplace", "mystery", "rural", "silver", "school", "esports", "entertainment",
  "romance", "retro", "cultivation", "fantasy", "western", "steampunk", "scifi", "cyber",
  "apocalypse", "infinite", "rulehorror", "mythos", "folklore", "palace", "zhaidou",
  "history", "wuxia",
];

test("每个舞台可选机制数量在 4~9 之间，避免默认全兼容", () => {
  for (const stage of STAGES) {
    const packs = MECHANIC_PACKS.filter((p) => p.allowedStages.includes(stage));
    assert.ok(packs.length >= 4 && packs.length <= 9, `${stage} 可选 ${packs.length} 个`);
  }
});

test("白名单里的舞台 id 都必须真实存在", () => {
  for (const pack of MECHANIC_PACKS) {
    for (const stage of pack.allowedStages) {
      assert.ok(STAGES.includes(stage), `${pack.id} 引用了未知舞台 ${stage}`);
    }
  }
});

test("女频舞台默认女主角，自定义性别优先", () => {
  assert.equal(stageAudience("romance"), "female");
  assert.equal(resolveProtagonistGender({ stageId: "palace" }), "female");
  assert.equal(resolveProtagonistGender({ stageId: "cultivation" }), "male");
  assert.equal(resolveProtagonistGender({ stageId: "palace", customGender: "male" }), "male");
  assert.equal(resolveProtagonistGender({ stageId: "modern", customGender: "female" }), "female");
});

test("男频舞台不会抽到女频专属机制", () => {
  const ids = compatibleMechanics("cultivation", "male").map((p) => p.id);
  assert.ok(!ids.includes("villainess"));
  assert.ok(!ids.includes("pet"));
  assert.ok(!ids.includes("quickwear"));
});

test("互斥组合被拒绝", () => {
  assert.equal(validateCombo(["system", "rulegame"]).ok, false);
  assert.equal(validateCombo(["cautious", "invincible"]).ok, false);
  assert.equal(validateCombo(["madness", "rulegame"]).ok, false);
  assert.equal(validateCombo(["rebirth", "transmigration"]).ok, false);
  assert.equal(validateCombo(["reunion", "oldgrudge"]).ok, false);
});

test("依赖缺失时拒绝，满足后通过", () => {
  assert.equal(validateCombo(["villainess"]).ok, false);
  assert.equal(validateCombo(["villainess", "rebirth"]).ok, true);
});

test("改写舞台资源的机制最多一个", () => {
  const replacements = MECHANIC_PACKS.filter((p) => p.klass === "replacement").map((p) => p.id);
  assert.ok(replacements.length >= 1);
  if (replacements.length > 1) {
    assert.equal(validateCombo(replacements.slice(0, 2)).ok, false);
  }
});

test("敌意过低的组合被拒绝（全护着主角）", () => {
  const friendly = MECHANIC_PACKS.filter((p) => p.worldHostility < 0).map((p) => p.id);
  if (friendly.length > 1) {
    assert.equal(validateCombo(friendly.slice(0, 2)).ok, false);
  }
});

test("快穿不与其它机制叠加", () => {
  assert.equal(validateCombo(["quickwear", "system"]).ok, false);
  assert.equal(validateCombo(["quickwear"]).ok, true);
});

test("机制摘要只输出标题与规则", () => {
  const brief = composeMechanicBrief(["system", "debt"]);
  assert.match(brief, /系统/);
  assert.match(brief, /债务关系/);
  assert.equal(composeMechanicBrief([]), "");
});

test("修仙资本流只出现在有修炼体系的舞台", () => {
  assert.ok(isMechanicCompatible("cultivation", "capitalcultivation"));
  assert.ok(isMechanicCompatible("cyber", "capitalcultivation"));
  assert.ok(!isMechanicCompatible("esports", "capitalcultivation"));
  assert.ok(!isMechanicCompatible("palace", "capitalcultivation"));
});

test("机制措辞不含绝对化强指令词、性别代词或内部术语", () => {
  const banned = ["必须", "一定", "绝对", "永远", "绝不", "从不", "彻底", "完全", "不允许", "不得", "严禁", "不许", "被迫", "不得不", "无条件", "硬约束", "原叙事", "舞台主轴", "他", "她"];
  for (const pack of MECHANIC_PACKS) {
    for (const word of banned) {
      assert.ok(!pack.effect.includes(word), `${pack.id} 措辞含禁用词「${word}」：${pack.effect}`);
    }
  }
});

test("跨底座配角套系会过滤不适配机制，且情感/日常舞台不含违和机制", () => {
  const zhaidouRom = compatibleMechanics("zhaidou", "female", "romance").map((p) => p.id);
  assert.ok(!zhaidouRom.includes("mastermind"), "古言婚恋不应抽到幕后流");
  assert.ok(!zhaidouRom.includes("oldgrudge"), "古言婚恋不应抽到旧怨未清");
  assert.ok(zhaidouRom.includes("contract") && zhaidouRom.includes("reunion"));

  const cultRom = compatibleMechanics("cultivation", "female", "romance").map((p) => p.id);
  assert.ok(!cultRom.includes("system"), "仙侠情感不应抽到系统");
  assert.ok(cultRom.length >= 3);

  const modernLife = compatibleMechanics("modern", "all", "life").map((p) => p.id);
  assert.ok(!modernLife.includes("spiritualrevival"), "现代日常不应抽到灵异复苏");
  assert.ok(!modernLife.includes("capitalcultivation"), "现代日常不应抽到修仙资本流");

  const ruralLife = compatibleMechanics("rural", "all", "life").map((p) => p.id);
  assert.ok(!ruralLife.includes("spiritualrevival"), "乡土市井不应抽到灵异复苏");

  const esportsLife = compatibleMechanics("esports", "all", "life").map((p) => p.id);
  assert.ok(!esportsLife.includes("mastermind"), "电竞不应抽到幕后流");
});
