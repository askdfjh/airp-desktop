import { test } from "node:test";
import assert from "node:assert/strict";

import { drawSession } from "../src/lib/randomness/draw.ts";
import { stageAudience, stageFitsChannel } from "../src/lib/randomness/audience.ts";
import { MECHANIC_PACKS } from "../src/lib/randomness/mechanicPacks.ts";

const ROUNDS = 120;

/** 三个池子必须不同：男频不收女频舞台，女频不收男频舞台，「全部」两边的都能抽到 */
test("男频频道只抽男频/通吃舞台", () => {
  const seen = new Set();
  for (let i = 0; i < ROUNDS; i++) {
    const draw = drawSession({ seed: `ch-male-${i}`, channel: "male" });
    seen.add(draw.stage.id);
    const aud = stageAudience(draw.stage.id);
    assert.notEqual(aud, "female", `男频池抽到了女频舞台 ${draw.stage.id}`);
    assert.equal(draw.protagonistGender, "male");
  }
  assert.ok(seen.size > 3, "男频池舞台过于集中");
});

test("女频频道只抽女频/通吃舞台", () => {
  const seen = new Set();
  for (let i = 0; i < ROUNDS; i++) {
    const draw = drawSession({ seed: `ch-female-${i}`, channel: "female" });
    seen.add(draw.stage.id);
    const aud = stageAudience(draw.stage.id);
    assert.notEqual(aud, "male", `女频池抽到了男频舞台 ${draw.stage.id}`);
    // 女频主角默认女性，哪怕抽到通吃舞台（现代都市等）
    assert.equal(draw.protagonistGender, "female");
  }
  assert.ok(seen.size > 3, "女频池舞台过于集中");
});

test("自定义主角性别优先于频道", () => {
  const draw = drawSession({ seed: "ch-custom-1", channel: "female", customGender: "male" });
  assert.equal(draw.protagonistGender, "male");
});

test("机制按频道过滤：男频不出女频机制，女频不出男频机制", () => {
  for (let i = 0; i < ROUNDS; i++) {
    const male = drawSession({ seed: `ch-mech-m-${i}`, channel: "male" });
    for (const pack of male.mechanics) {
      assert.notEqual(pack.audience, "female", `男频抽到女频机制 ${pack.id}`);
    }
    const female = drawSession({ seed: `ch-mech-f-${i}`, channel: "female" });
    for (const pack of female.mechanics) {
      assert.notEqual(pack.audience, "male", `女频抽到男频机制 ${pack.id}`);
    }
  }
});

test("全部频道是混合池：两类舞台都能抽到", () => {
  const auds = new Set();
  for (let i = 0; i < ROUNDS; i++) {
    auds.add(stageAudience(drawSession({ seed: `ch-all-${i}`, channel: "all" }).stage.id));
  }
  assert.ok(auds.has("male") && auds.has("female"), `全部频道分布异常：${[...auds].join(",")}`);
});

test("指定舞台时舞台不被频道改写，主角性别仍以用户频道为准", () => {
  const draw = drawSession({ seed: "ch-fixed-1", stageId: "palace", channel: "male" });
  assert.equal(draw.stage.id, "palace");
  // 频道是用户意图，优先级高于舞台自身受众
  assert.equal(draw.protagonistGender, "male");
  // 不指定频道时才回落到舞台受众
  assert.equal(drawSession({ seed: "ch-fixed-2", stageId: "palace" }).protagonistGender, "female");
});

test("三池的舞台集合关系：男频⊂全部、女频⊂全部、且互不包含", () => {
  const all = new Set();
  const male = new Set();
  const female = new Set();
  for (let i = 0; i < 400; i++) {
    all.add(drawSession({ seed: `set-a-${i}`, channel: "all" }).stage.id);
    male.add(drawSession({ seed: `set-m-${i}`, channel: "male" }).stage.id);
    female.add(drawSession({ seed: `set-f-${i}`, channel: "female" }).stage.id);
  }
  for (const id of male) assert.ok(all.has(id), `男频独占舞台未出现在全部：${id}`);
  for (const id of female) assert.ok(all.has(id), `女频独占舞台未出现在全部：${id}`);
  const onlyMale = [...male].filter((id) => !female.has(id));
  const onlyFemale = [...female].filter((id) => !male.has(id));
  assert.ok(onlyMale.length > 0, "男频池没有独有舞台，池子没有区分开");
  assert.ok(onlyFemale.length > 0, "女频池没有独有舞台，池子没有区分开");
});

test("stageFitsChannel 覆盖全部 25 个舞台", () => {
  for (const pack of MECHANIC_PACKS) {
    for (const stageId of pack.allowedStages) {
      const aud = stageAudience(stageId);
      if (aud !== "all") {
        assert.equal(stageFitsChannel(stageId, aud), true);
        assert.equal(stageFitsChannel(stageId, aud === "male" ? "female" : "male"), false);
      }
      assert.equal(stageFitsChannel(stageId, "all"), true);
    }
  }
});
