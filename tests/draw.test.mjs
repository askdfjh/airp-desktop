import { test } from "node:test";
import assert from "node:assert/strict";
import { drawSession, formatDrawBrief, SLOT_LABELS } from "../src/lib/randomness/draw.ts";
import { validateCombo, compatibleMechanics } from "../src/lib/randomness/mechanicPacks.ts";
import { stageAudience } from "../src/lib/randomness/audience.ts";
import { jaccard } from "../src/lib/randomness/sampler.ts";

test("同一个 seed 抽两次结果完全一致", () => {
  const a = drawSession({ seed: "repro-001" });
  const b = drawSession({ seed: "repro-001" });
  assert.equal(a.stage.id, b.stage.id);
  assert.deepEqual(a.mechanics.map((m) => m.id), b.mechanics.map((m) => m.id));
  assert.deepEqual(a.cast.map((c) => c.persona.id), b.cast.map((c) => c.persona.id));
  assert.equal(a.signature, b.signature);
});

test("角色 4~6 人，必含秩序与危机位，性格/怪癖不重复", () => {
  for (let i = 0; i < 20; i++) {
    const draw = drawSession({ seed: `cast-${i}` });
    assert.ok(draw.cast.length >= 4 && draw.cast.length <= 6, `人数 ${draw.cast.length}`);
    const slots = draw.cast.map((c) => c.slot);
    assert.ok(slots.includes("order"), "缺秩序掌权者");
    assert.ok(slots.includes("crisis"), "缺危机制造者");
    assert.equal(new Set(draw.cast.map((c) => c.persona.id)).size, draw.cast.length, "性格基因重复");
    assert.equal(new Set(draw.cast.map((c) => c.quirk.id)).size, draw.cast.length, "怪癖重复");
    for (const member of draw.cast) {
      assert.equal(member.slotLabel, SLOT_LABELS[member.slot]);
    }
  }
});

test("抽出的机制组合永远合法，且都在舞台白名单内", () => {
  for (let i = 0; i < 40; i++) {
    const draw = drawSession({ seed: `mech-${i}` });
    assert.ok(validateCombo(draw.mechanics.map((m) => m.id)).ok, `非法组合：${draw.mechanics.map((m) => m.id)}`);
    const allowed = compatibleMechanics(draw.stage.id, stageAudience(draw.stage.id)).map((p) => p.id);
    for (const pack of draw.mechanics) {
      assert.ok(allowed.includes(pack.id), `${pack.id} 不属于 ${draw.stage.id}`);
    }
  }
});

test("剂量有效：多数开局不带机制", () => {
  let zero = 0;
  for (let i = 0; i < 40; i++) {
    if (drawSession({ seed: `dose-${i}` }).mechanics.length === 0) zero++;
  }
  assert.ok(zero >= 12, `无机制只有 ${zero}/40，剂量可能失效`);
});

test("女频舞台默认女主角，自定义性别优先", () => {
  const female = drawSession({ seed: "gender-1", stageId: "romance" });
  assert.equal(female.protagonistGender, "female");
  const custom = drawSession({ seed: "gender-1", stageId: "romance", customGender: "male" });
  assert.equal(custom.protagonistGender, "male");
  const male = drawSession({ seed: "gender-2", stageId: "cultivation" });
  assert.equal(male.protagonistGender, "male");
});

test("指定舞台生效，未知舞台报错", () => {
  const draw = drawSession({ seed: "fixed-1", stageId: "steampunk" });
  assert.equal(draw.stage.id, "steampunk");
  assert.throws(() => drawSession({ seed: "fixed-2", stageId: "nope" }), /未知舞台/);
});

test("连续 20 次抽取签名不重复，且与近期组合相似度低于阈值", () => {
  const recent = [];
  const seen = new Set();
  for (let i = 0; i < 20; i++) {
    const draw = drawSession({ seed: `series-${i}`, history: { recentLayers: recent.slice(-5) } });
    assert.ok(!seen.has(draw.signature), `签名重复：${draw.signature}`);
    seen.add(draw.signature);
    if (recent.length > 0) {
      const worst = recent.reduce((max, layers) => Math.max(max, jaccard(draw.layers, layers)), 0);
      assert.ok(worst < 0.6, `第 ${i} 次与近期相似度 ${worst.toFixed(2)}`);
    }
    recent.push(draw.layers);
  }
});

test("历史冷却会压低重复舞台的权重", () => {
  const history = { stageCounts: { modern: 5 } };
  let modernCount = 0;
  for (let i = 0; i < 40; i++) {
    if (drawSession({ seed: `cool-${i}`, history }).stage.id === "modern") modernCount++;
  }
  assert.ok(modernCount <= 12, `modern 仍被抽中 ${modernCount}/40 次`);
});

test("简报可直接进提示词：无占位符、含舞台与角色", () => {
  const draw = drawSession({ seed: "brief-1", stageId: "cyber" });
  const brief = formatDrawBrief(draw);
  assert.ok(!/[{}]/.test(brief), "简报里残留占位符");
  assert.ok(brief.includes("赛博都市"));
  assert.ok(brief.includes("核心资源"));
  for (const member of draw.cast) assert.ok(brief.includes(member.persona.flavor));
});
