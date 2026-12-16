import { test } from "node:test";
import assert from "node:assert/strict";
import { drawSession, formatDrawBrief, selectStageFocus, CAST_PACKS, SLOT_LABELS } from "../src/lib/randomness/draw.ts";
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

test("角色 4~5 人，必含所属套系核心岗位，性格基因不重复", () => {
  for (let i = 0; i < 20; i++) {
    const draw = drawSession({ seed: `cast-${i}` });
    assert.ok(draw.cast.length >= 4 && draw.cast.length <= 5, `人数 ${draw.cast.length}`);
    const pack = CAST_PACKS[draw.castPack];
    assert.ok(pack, `未知套系 ${draw.castPack}`);
    const slots = draw.cast.map((c) => c.slot);
    for (const req of pack.required) {
      assert.ok(slots.includes(req), `${draw.castPack} 缺必出岗位 ${req}`);
    }
    const allowed = new Set([...pack.required, ...pack.optional]);
    for (const s of slots) assert.ok(allowed.has(s), `${s} 不属于 ${draw.castPack}`);
    assert.equal(new Set(draw.cast.map((c) => c.persona.id)).size, draw.cast.length, "性格基因重复");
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

test("简报可直接进提示词：无占位符、含舞台与角色，且聚焦本局洗牌子集而非全量倾倒", () => {
  const draw = drawSession({ seed: "brief-1", stageId: "cyber" });
  const brief = formatDrawBrief(draw);
  assert.ok(!/[{}]/.test(brief), "简报里残留占位符");
  assert.ok(brief.includes("赛博都市"));
  assert.ok(brief.includes("核心资源"));
  for (const member of draw.cast) assert.ok(brief.includes(member.persona.flavor));

  const rom = drawSession({ seed: "brief-rom-1", stageId: "romance", channel: "female" });
  const focus = selectStageFocus(rom);
  const romBrief = formatDrawBrief(rom);
  const pressureLine = romBrief.split("\n").find((l) => l.startsWith("现实顾虑：")) ?? "";
  const chipLine = romBrief.split("\n").find((l) => l.startsWith("关系焦点：")) ?? "";
  assert.equal(pressureLine.replace("现实顾虑：", "").split("；").length, 2, "简报应聚焦 2 条现实顾虑而非全量 5 条");
  assert.equal(chipLine.replace("关系焦点：", "").split("；").length, 2, "简报应聚焦 2 条关系焦点而非全量 5 条");
  assert.ok(pressureLine.includes(focus.pressures[0]), "简报首条顾虑应与本局主顾虑一致");
  for (const chip of focus.chips) assert.ok(chipLine.includes(chip), `简报缺少本局焦点：${chip}`);
});

test("disableMechanics 为真时不抽随机机制，且跨底座 romance 套系不抽幕后/系统机制", () => {
  for (let i = 0; i < 30; i++) {
    const clean = drawSession({ seed: `nomech-${i}`, stageId: "romance", disableMechanics: true });
    assert.equal(clean.mechanics.length, 0);
    assert.ok(!formatDrawBrief(clean).includes("【机制】"));

    const zhaidouRom = drawSession({ seed: `zrom-${i}`, stageId: "zhaidou", channel: "female", castPack: "romance" });
    for (const m of zhaidouRom.mechanics) {
      assert.notEqual(m.id, "mastermind");
      assert.notEqual(m.id, "oldgrudge");
    }
  }
});
