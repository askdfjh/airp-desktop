import { test } from "node:test";
import assert from "node:assert/strict";
import { drawSession, SLOT_LABELS } from "../src/lib/randomness/draw.ts";
import { STAGES } from "../src/lib/randomness/stagePool.ts";
import { PERSONA_POOL } from "../src/lib/randomness/personaPool.ts";
import { getPersonaTag } from "../src/lib/randomness/personaTags.ts";
import { getStageProfile } from "../src/lib/randomness/stageProfile.ts";
import { ROLE_RULES, affinityAllows, categoryOf } from "../src/lib/randomness/affinity.ts";

function strictOk(stageId, slot, personaId) {
  const profile = getStageProfile(stageId);
  const tag = getPersonaTag(personaId);
  const eraOk = profile.era.includes("universal") || tag.era.includes("universal") || tag.era.some((e) => profile.era.includes(e));
  const toneOk = profile.tone === "all" || tag.tone === "all" || tag.tone === profile.tone;
  return eraOk && toneOk && affinityAllows(slot, personaId);
}

import { PERSONA_TAGS } from "../src/lib/randomness/personaTags.ts";
import { QUIRK_POOL } from "../src/lib/randomness/wildcardPool.ts";

test("标签覆盖全部基因，且没有写错的幽灵 id", () => {
  const ids = new Set(PERSONA_POOL.map((g) => g.id));
  const tagKeys = Object.keys(PERSONA_TAGS);
  assert.equal(tagKeys.length, PERSONA_POOL.length, "标签数量与基因池不一致");
  for (const key of tagKeys) assert.ok(ids.has(key), `标签里有不存在的基因 ${key}`);
  for (const gene of PERSONA_POOL) {
    const tag = PERSONA_TAGS[gene.id];
    assert.ok(tag.era.length > 0, `${gene.id} 缺 era`);
    assert.ok(tag.tone, `${gene.id} 缺 tone`);
  }
});

test("怪癖池每条都有标签，且科幻舞台有足够可选物", () => {
  for (const quirk of QUIRK_POOL) {
    assert.ok(quirk.era.length > 0, `${quirk.id} 缺 era`);
    assert.ok(quirk.tone, `${quirk.id} 缺 tone`);
  }
  const scifi = QUIRK_POOL.filter((q) => q.era.includes("scifi") || q.era.includes("universal"));
  assert.ok(scifi.length >= 8, `科幻可用怪癖只有 ${scifi.length} 条`);
});

test("给赛博舞台抽 60 次，怪癖不会出现纯古代物品", () => {
  const ancientOnly = new Set(QUIRK_POOL.filter((q) => !q.era.includes("universal") && !q.era.includes("modern") && !q.era.includes("scifi")).map((q) => q.id));
  for (let i = 0; i < 60; i++) {
    const draw = drawSession({ seed: `quirk-cyber-${i}`, stageId: "cyber" });
    for (const member of draw.cast) {
      assert.ok(!ancientOnly.has(member.quirk.id), `赛博抽到古代物件 ${member.quirk.id}`);
    }
  }
});

test("严格层抽出的角色不出现时代 / 烈度 / 亲和违规", () => {
  for (let i = 0; i < 150; i++) {
    const draw = drawSession({ seed: `strict-${i}` });
    const relaxed = new Set(draw.log.castFallbacks.map((f) => f.slot));
    for (const member of draw.cast) {
      if (relaxed.has(member.slot)) continue;
      assert.ok(
        strictOk(draw.stage.id, member.slot, member.persona.id),
        `${draw.stage.id}/${member.slot} 抽到不合规的 ${member.persona.id}`,
      );
    }
  }
});

test("任何情况下都不会命中功能位的强制排除项", () => {
  for (let i = 0; i < 150; i++) {
    const draw = drawSession({ seed: `excl-${i}` });
    for (const member of draw.cast) {
      const rule = ROLE_RULES[member.slot];
      assert.ok(!rule.excludeIds.includes(member.persona.id), `${member.slot} 命中排除项 ${member.persona.id}`);
    }
  }
});

test("同一批角色里同类性格不超过 2 个", () => {
  for (let i = 0; i < 100; i++) {
    const draw = drawSession({ seed: `cat-${i}` });
    const counts = new Map();
    for (const member of draw.cast) {
      const category = categoryOf(member.persona.id);
      const next = (counts.get(category) ?? 0) + 1;
      assert.ok(next <= ROLE_RULES[member.slot].maxPerCategory, `${draw.stage.id} 第 ${category} 类出现 ${next} 次`);
      counts.set(category, next);
    }
  }
});

test("每个舞台 × 功能位，严格过滤后至少还有 3 条候选", () => {
  for (const stage of STAGES) {
    for (const slot of Object.keys(SLOT_LABELS)) {
      const candidates = PERSONA_POOL.filter((gene) => strictOk(stage.id, slot, gene.id));
      assert.ok(candidates.length >= 3, `${stage.id}/${slot} 只剩 ${candidates.length} 条`);
    }
  }
});

test("串味回归：日常舞台不出现高危专属条目，赛博不出现古代专属条目", () => {
  const highOnly = PERSONA_POOL.filter((gene) => getPersonaTag(gene.id).tone === "high_stakes").map((g) => g.id);
  const ancientOnly = PERSONA_POOL
    .filter((gene) => {
      const era = getPersonaTag(gene.id).era;
      return !era.includes("universal") && !era.includes("modern") && !era.includes("scifi");
    })
    .map((g) => g.id);

  for (let i = 0; i < 60; i++) {
    const school = drawSession({ seed: `mix-school-${i}`, stageId: "school" });
    const relaxed = new Set(school.log.castFallbacks.map((f) => f.slot));
    for (const member of school.cast) {
      if (relaxed.has(member.slot)) continue;
      assert.ok(!highOnly.includes(member.persona.id), `校园抽到高危条目 ${member.persona.id}`);
    }

    const cyber = drawSession({ seed: `mix-cyber-${i}`, stageId: "cyber" });
    const relaxedCyber = new Set(cyber.log.castFallbacks.map((f) => f.slot));
    for (const member of cyber.cast) {
      if (relaxedCyber.has(member.slot)) continue;
      assert.ok(!ancientOnly.includes(member.persona.id), `赛博抽到古代条目 ${member.persona.id}`);
    }
  }
});

test("降级只发生在兜底层级，且被记录", () => {
  let fallbackSeen = 0;
  for (let i = 0; i < 200; i++) {
    const draw = drawSession({ seed: `fallback-${i}` });
    for (const item of draw.log.castFallbacks) {
      fallbackSeen++;
      assert.ok(item.level >= 1 && item.level <= 4, `异常降级级别 ${item.level}`);
      assert.ok(Object.keys(SLOT_LABELS).includes(item.slot));
    }
    assert.equal(draw.cast.length >= 4, true, "降级后人数不足");
  }
  assert.ok(fallbackSeen < 200 * 6 * 0.2, `降级过于频繁：${fallbackSeen}`);
});
