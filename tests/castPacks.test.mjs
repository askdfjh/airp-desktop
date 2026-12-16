import { test } from "node:test";
import assert from "node:assert/strict";
import { STAGES } from "../src/lib/randomness/stagePool.ts";
import {
  CAST_PACKS,
  SLOT_DEFS,
  SLOT_LABELS,
  SLOT_PROMPT_HINTS,
  STAGE_DEFAULT_PACK,
  resolveCastPack,
  resolveCastPackOverride,
  slotsForPack,
} from "../src/lib/randomness/castPacks.ts";
import { ROLE_RULES } from "../src/lib/randomness/affinity.ts";
import { drawSession } from "../src/lib/randomness/draw.ts";
import { toDrawHistory, recordFromDraw, appendRecord, emptyStoredHistory } from "../src/lib/randomness/drawHistory.ts";
import { buildCardPrompt } from "../src/lib/randomness/cardPrompt.ts";
import { renderSketch } from "../src/lib/randomness/skeleton.ts";
import { sanitizeNpcIdentity } from "../src/lib/identitySanitizer.ts";
import { normalizePeople, seedPeopleFromCast } from "../src/lib/people.ts";

test("25 个舞台全部映射到合法的配角套系，4 套各 2 必出 + 5 可选且亲和规则齐全", () => {
  for (const stage of STAGES) {
    const packId = STAGE_DEFAULT_PACK[stage.id];
    assert.ok(packId && CAST_PACKS[packId], `舞台 ${stage.id} 缺少默认配角套系`);
  }
  const allLabels = Object.values(SLOT_LABELS);
  assert.equal(new Set(allLabels).size, allLabels.length, "存在重复的岗位名");
  for (const pack of Object.values(CAST_PACKS)) {
    assert.equal(pack.required.length, 2, `${pack.id} 必出岗位数应为 2`);
    assert.equal(pack.optional.length, 5, `${pack.id} 可选岗位数应为 5`);
    const all = slotsForPack(pack.id);
    assert.equal(new Set(all).size, 7, `${pack.id} 存在重复岗位`);
    for (const slot of all) {
      assert.equal(SLOT_DEFS[slot].pack, pack.id);
      assert.ok(ROLE_RULES[slot], `${slot} 缺少亲和规则`);
    }
  }
});

test("内部岗位名绝不出现在任何提示词说明中（零泄露）", () => {
  const labels = Object.values(SLOT_LABELS);
  for (const [slotId, hint] of Object.entries(SLOT_PROMPT_HINTS)) {
    for (const label of labels) {
      assert.ok(!hint.includes(label), `${slotId} 的 hint 泄露了内部岗位名「${label}」`);
    }
  }
});

test("岗位名与提示保持中性，不含绝对化标签或跨题材污染词", () => {
  const absoluteLabels = ["心动对象", "情敌", "阻力方", "危险源", "话事人", "对立者", "竞逐者", "操盘手", "掌权者"];
  for (const [slotId, label] of Object.entries(SLOT_LABELS)) {
    for (const bad of absoluteLabels) {
      assert.ok(!label.includes(bad), `${slotId} 的岗位名「${label}」过于绝对（含「${bad}」）`);
    }
  }
  const bannedHints = ["警官", "堂主", "街道办", "黑市", "线人", "隐世", "隐秘线索", "审批权", "情报"];
  for (const packId of ["romance", "life"]) {
    for (const slot of slotsForPack(packId)) {
      const hint = SLOT_PROMPT_HINTS[slot];
      for (const word of bannedHints) {
        assert.ok(!hint.includes(word), `${packId}/${slot} 仍含跨题材污染词「${word}」`);
      }
    }
  }
});

test("角色卡提示词中每个角色的岗位说明只注入一次（不再重复双写）", () => {
  for (const stageId of ["romance", "school", "cultivation", "mystery"]) {
    const draw = drawSession({ seed: `once-${stageId}`, stageId });
    const prompt = buildCardPrompt(draw, renderSketch(draw));
    for (const member of draw.cast) {
      const occurrences = prompt.user.split(member.slotHint).length - 1;
      assert.equal(occurrences, 1, `${stageId}/${member.slot} 提示词出现 ${occurrences} 次，应为 1 次`);
    }
  }
});

test("情感题材跨底座（古代/仙侠）也能走 romance 套系，且连抽多局可选岗位会轮换", () => {
  assert.equal(resolveCastPack({ stageId: "zhaidou", topicId: "female-romance" }), "romance");
  assert.equal(resolveCastPack({ stageId: "cultivation", topicId: "female-romance" }), "romance");
  assert.equal(resolveCastPack({ stageId: "modern", bookId: "wb-builtin-romance" }), "romance");
  assert.equal(resolveCastPack({ stageId: "zhaidou", topicId: "female-daily" }), "life");
  assert.equal(resolveCastPack({ stageId: "modern", topicId: "male-behind" }), "power");
  assert.equal(resolveCastPack({ stageId: "cultivation", topicId: "all-apocalypse" }), "thriller");
  assert.equal(resolveCastPackOverride({ topicId: "all-rebirth" }), undefined);

  const combos = new Set();
  for (let i = 0; i < 40; i++) {
    const draw = drawSession({ seed: `rom-${i}`, stageId: "romance", channel: "female" });
    assert.equal(draw.castPack, "romance");
    assert.ok(draw.cast.length === 4 || draw.cast.length === 5);
    const ids = draw.cast.map((m) => m.slot);
    assert.deepEqual(ids.slice(0, 2), ["love_lead", "confidant"]);
    combos.add(ids.slice(2).sort().join(","));
  }
  assert.ok(combos.size >= 8, `恋爱套系可选岗位轮换过少：${combos.size}`);
});

test("可选岗位加入随机冷却：近期高频抽到的可选岗位权重显著下降，且写入历史窗口", () => {
  const first = drawSession({ seed: "slot-hist-1", stageId: "romance" });
  const slotLayers = first.layers.filter((l) => l.startsWith("slot:"));
  assert.equal(slotLayers.length, first.cast.length - 2, "layers 只记录可选岗位，不把必出位算进重复度");

  const stored = appendRecord(emptyStoredHistory(), recordFromDraw(first, 1));
  const hist = toDrawHistory(stored);
  for (const layer of slotLayers) {
    const id = layer.slice(5);
    assert.equal(hist.slotCounts[id], 1);
  }

  const countHits = (history) => {
    let hits = 0;
    for (let i = 0; i < 300; i++) {
      const d = drawSession({ seed: `slot-cool-${i}`, stageId: "romance", history });
      if (d.cast.some((m) => m.slot === "love_rival")) hits++;
    }
    return hits;
  };
  const baseHits = countHits(undefined);
  const cooledHits = countHits({ slotCounts: { love_rival: 5 } });
  assert.ok(baseHits > 80, `基线命中偏低：${baseHits}`);
  assert.ok(cooledHits < baseHits * 0.5, `岗位冷却未生效：无冷却 ${baseHits} 次，冷却后 ${cooledHits} 次`);
});

test("identitySanitizer 清洗旧版与新版抽象岗位标签及出身层标签，不误伤正常中性职业", () => {
  assert.equal(sanitizeNpcIdentity("秩序掌权者"), "");
  assert.equal(sanitizeNpcIdentity("巷口旧货铺老板兼资源交易枢纽"), "巷口旧货铺老板");
  assert.equal(sanitizeNpcIdentity("咖啡店主兼核心关系人"), "咖啡店主");
  assert.equal(sanitizeNpcIdentity("建筑师（关系变数）"), "建筑师");
  assert.equal(sanitizeNpcIdentity("项目总监兼立场分歧者"), "项目总监");
  assert.equal(sanitizeNpcIdentity("夜班保安（异常变数）"), "夜班保安");
  assert.equal(sanitizeNpcIdentity("当铺掌柜兼渠道经手"), "当铺掌柜");
  assert.equal(sanitizeNpcIdentity("乐队资深前辈"), "乐队资深前辈");
  assert.equal(sanitizeNpcIdentity("商业竞争对手"), "商业竞争对手");
  assert.equal(sanitizeNpcIdentity("刑侦支队长"), "刑侦支队长");
});

test("seedPeopleFromCast 识别 4 套核心驱动槽位并预置初始议程", () => {
  const seeded = seedPeopleFromCast(normalizePeople(null), [
    { name: "沈知行", identity: "建筑师", goal: "完成老城改造方案", redLine: "不妥协设计底线", refusalStyle: "冷处理", slot: "love_lead" },
    { name: "林嘉", identity: "插画师闺蜜", goal: "赶完绘本截稿", redLine: "不熬夜改稿", refusalStyle: "直接吐槽", slot: "confidant" },
    { name: "周予安", identity: "前任学长", goal: "重回同一项目组", redLine: "不提当年分手原因", refusalStyle: "岔开话题", slot: "love_rival" },
  ]);
  assert.ok(seeded.people.find((p) => p.name === "沈知行")?.agenda);
  assert.equal(seeded.people.find((p) => p.name === "林嘉")?.agenda, undefined);
  assert.ok(seeded.people.find((p) => p.name === "周予安")?.agenda);
});
