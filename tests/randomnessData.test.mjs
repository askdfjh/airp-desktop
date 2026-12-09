import { test } from "node:test";
import assert from "node:assert/strict";
import { STAGES } from "../src/lib/randomness/stagePool.ts";
import {
  MECHANIC_PACKS,
  MECHANIC_BY_ID,
  DOSE_TABLE,
  compatibleMechanics,
  validateCombo,
} from "../src/lib/randomness/mechanicPacks.ts";
import { STAGE_AUDIENCE, stageAudience, audienceFits, resolveProtagonistGender } from "../src/lib/randomness/audience.ts";

test("舞台数据完整：id 唯一、字段齐全、底座合法", () => {
  const ids = STAGES.map((s) => s.id);
  assert.equal(new Set(ids).size, ids.length, "舞台 id 重复");
  const bases = ["modern", "era", "ancient", "cultivation", "future", "otherworld", "infinite", "apocalypse", "mythos", "custom"];
  for (const s of STAGES) {
    assert.ok(bases.includes(s.base), `${s.id} 底座非法：${s.base}`);
    assert.ok(s.currency.length > 0, `${s.id} 缺核心资源`);
    assert.ok(s.pressures.length >= 2, `${s.id} 生存压力少于 2 条`);
    assert.ok(s.chips.length >= 2, `${s.id} 交易筹码少于 2 条`);
    assert.ok(s.basis.length > 0, `${s.id} 缺分类依据`);
  }
  assert.equal(STAGES.length, 25);
});

test("每个舞台都有受众标注，且女频舞台会被正确识别", () => {
  for (const s of STAGES) {
    assert.ok(STAGE_AUDIENCE[s.id], `${s.id} 缺受众`);
  }
  for (const id of ["romance", "palace", "zhaidou"]) {
    assert.equal(stageAudience(id), "female");
    assert.equal(resolveProtagonistGender({ stageId: id }), "female");
  }
});

test("按受众过滤后，每个舞台可选机制仍在 4~9 个", () => {
  for (const s of STAGES) {
    const packs = compatibleMechanics(s.id, stageAudience(s.id));
    assert.ok(packs.length >= 4 && packs.length <= 9, `${s.id} 实际可选 ${packs.length} 个`);
  }
});

test("女频专属机制不会挂在男频专属舞台上（避免死数据）", () => {
  for (const pack of MECHANIC_PACKS) {
    if (pack.audience === "all") continue;
    for (const stageId of pack.allowedStages) {
      const aud = stageAudience(stageId);
      assert.ok(
        audienceFits(pack.audience, aud),
        `${pack.id}(${pack.audience}) 挂在 ${stageId}(${aud}) 上永远不会被抽到`,
      );
    }
  }
});

test("机制引用的 id 都存在，且权重为正", () => {
  for (const pack of MECHANIC_PACKS) {
    assert.ok(pack.weight > 0, `${pack.id} 权重非正`);
    for (const dep of pack.requires ?? []) {
      assert.ok(MECHANIC_BY_ID.has(dep), `${pack.id} 依赖了不存在的 ${dep}`);
    }
    for (const ex of pack.excludes ?? []) {
      assert.ok(MECHANIC_BY_ID.has(ex), `${pack.id} 互斥了不存在的 ${ex}`);
    }
  }
});

test("互斥关系必须双向声明", () => {
  for (const pack of MECHANIC_PACKS) {
    for (const ex of pack.excludes ?? []) {
      const other = MECHANIC_BY_ID.get(ex);
      assert.ok(
        other?.excludes?.includes(pack.id),
        `${pack.id} 排斥 ${ex}，但 ${ex} 没有反向声明`,
      );
    }
  }
});

test("依赖必须能在至少一个舞台上被满足", () => {
  for (const pack of MECHANIC_PACKS) {
    if (!pack.requires?.length) continue;
    const stageIds = pack.allowedStages.filter((s) => audienceFits(pack.audience, stageAudience(s)));
    assert.ok(stageIds.length > 0, `${pack.id} 没有任何可用舞台`);
    const satisfiable = stageIds.some((stageId) =>
      pack.requires.some((dep) => {
        const depPack = MECHANIC_BY_ID.get(dep);
        if (!depPack) return false;
        if (!depPack.allowedStages.includes(stageId)) return false;
        return validateCombo([pack.id, dep]).ok;
      }),
    );
    assert.ok(satisfiable, `${pack.id} 的依赖在任何舞台上都无法成立`);
  }
});

test("依赖必须在该机制的每一个可用舞台上都能满足", () => {
  for (const pack of MECHANIC_PACKS) {
    if (!pack.requires?.length) continue;
    for (const stageId of pack.allowedStages) {
      if (!audienceFits(pack.audience, stageAudience(stageId))) continue;
      const ok = pack.requires.some((dep) => {
        const depPack = MECHANIC_BY_ID.get(dep);
        return !!depPack && depPack.allowedStages.includes(stageId) && validateCombo([pack.id, dep]).ok;
      });
      assert.ok(ok, `${pack.id} 在 ${stageId} 上没有任何可满足的依赖`);
    }
  }
});

test("单个机制不能铺满全部舞台（防止又变成万能卡）", () => {
  for (const pack of MECHANIC_PACKS) {
    const reachable = STAGES.filter((s) => pack.allowedStages.includes(s.id)).length;
    assert.ok(reachable <= 13, `${pack.id} 覆盖了 ${reachable}/25 个舞台`);
  }
});

test("每个机制的描述不空且不与其他机制雷同", () => {
  const seen = new Map();
  for (const pack of MECHANIC_PACKS) {
    assert.ok(pack.effect.length >= 20, `${pack.id} 的叠加规则太短`);
    const prev = seen.get(pack.effect);
    assert.ok(!prev, `${pack.id} 与 ${prev} 的描述完全重复`);
    seen.set(pack.effect, pack.id);
  }
});

test("舞台资源不能被两个替换型机制同时改写", () => {
  const replacements = MECHANIC_PACKS.filter((p) => p.klass === "replacement").map((p) => p.id);
  for (const stage of STAGES) {
    const available = replacements.filter((id) => MECHANIC_BY_ID.get(id)?.allowedStages.includes(stage.id));
    assert.ok(available.length <= 1, `${stage.id} 可同时抽到 ${available.join(" + ")}`);
  }
});

test("每个已启用机制至少在一个舞台可用", () => {
  for (const pack of MECHANIC_PACKS) {
    if (pack.pending) continue;
    const any = STAGES.some((s) => compatibleMechanics(s.id, stageAudience(s.id)).some((p) => p.id === pack.id));
    assert.ok(any, `${pack.id} 在任何舞台上都不会被抽到`);
  }
});

test("未启用的机制（引擎还不支持）不会进入抽取池", () => {
  for (const pack of MECHANIC_PACKS) {
    if (!pack.pending) continue;
    for (const stage of STAGES) {
      const ids = compatibleMechanics(stage.id, stageAudience(stage.id)).map((p) => p.id);
      assert.ok(!ids.includes(pack.id), `${stage.id} 仍可抽到未启用的 ${pack.id}`);
    }
  }
});

test("剂量表概率和为 1，且多数开局不带机制", () => {
  const sum = DOSE_TABLE.reduce((acc, d) => acc + d.p, 0);
  assert.ok(Math.abs(sum - 1) < 1e-9, `概率和 ${sum}`);
  const zero = DOSE_TABLE.find((d) => d.count === 0);
  assert.ok(zero && zero.p >= 0.5, "无机制概率应占多数");
});

test("所有两两组合不产生静默冲突", () => {
  const ids = MECHANIC_PACKS.map((p) => p.id);
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const result = validateCombo([ids[i], ids[j]]);
      if (!result.ok) {
        assert.ok(result.reason, `${ids[i]} + ${ids[j]} 拒绝但没有原因`);
      }
    }
  }
});
