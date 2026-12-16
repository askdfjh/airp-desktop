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

test("模块2回归：恋爱与日常不抽权谋/多疑/超凡战力基因，跨底座覆写同样生效", () => {
  const spyOrCombatGenes = new Set([
    "p03-02", "p03-10", "p03-11", "p05-01", "p05-03", "p05-04", "p05-05", "p05-09",
    "p01-02", "p01-10", "p01-15", "p02-02", "p02-12", "p07-02", "p07-07",
  ]);

  for (let i = 0; i < 80; i++) {
    const rom = drawSession({ seed: `m2-rom-${i}`, stageId: "romance", channel: "female" });
    for (const m of rom.cast) {
      assert.ok(!spyOrCombatGenes.has(m.persona.id), `现代恋爱抽到高危/权谋基因 ${m.persona.id}`);
    }
    // 古言恋爱（底层舞台 zhaidou 是高危，但 castPack 覆写为 romance 时也必须按日常烈度过滤）
    const ancRom = drawSession({ seed: `m2-anc-${i}`, stageId: "zhaidou", castPack: "romance", channel: "female" });
    for (const m of ancRom.cast) {
      assert.ok(!spyOrCombatGenes.has(m.persona.id), `古言恋爱抽到高危/权谋基因 ${m.persona.id}`);
    }
  }

  // 高危舞台不被 slice_of_life 专属基因稀释
  for (let i = 0; i < 60; i++) {
    const cult = drawSession({ seed: `m2-cult-${i}`, stageId: "cultivation" });
    for (const m of cult.cast) {
      assert.notEqual(getPersonaTag(m.persona.id).tone, "slice_of_life", `修仙抽到日常专属基因 ${m.persona.id}`);
    }
  }
});

test("基因池清洗回归：不含绝对化铁律词与写死的职业身份壳", () => {
  const absRe = /永远|绝不|从不|彻底|完全|极度|毫无|任何|一概|翻脸不认人|不留情面|九头牛|门儿都没有|打死不肯|不容置疑|冷酷无情|血流成河|视众生如草芥|逆心则杀|直接动手/;
  const roleRe = /谋士|护卫|大师|浪客|执法者|管家|老板|滑头|推销员|学霸|书生|大小姐|女王|侠客|杀手|霸主|执剑人|知识分子|冒险家|战士|斗士|贵胄|王者|领袖|同伴|伙伴|前辈|少女|少年|少爷|子弟|高手|精英|赌徒|狂徒|疯子|枭雄|权谋家|打手|痞子|鬼才|闲人|观察者|破局者|叛逆者|实用主义者|理想主义者|现实主义者|学者|见证者|守护者|操控者|布局者|逆袭者|团队核心|行者|追寻者|偏执狂|破坏狂/;
  for (const gene of PERSONA_POOL) {
    const text = `${gene.flavor} ${gene.logic}`;
    assert.ok(!absRe.test(text), `${gene.id} 含绝对化词：${text.match(absRe)?.[0]}`);
    assert.ok(!roleRe.test(gene.flavor), `${gene.id} 的 flavor 写死了职业身份：${gene.flavor.match(roleRe)?.[0]}`);
    assert.ok(!/[他她]/.test(text), `${gene.id} 含性别代词，应保持中性`);
  }
});
