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
