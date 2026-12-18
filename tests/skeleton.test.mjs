import { test } from "node:test";
import assert from "node:assert/strict";
import { SKELETONS, ANOMALIES, PACK_ANOMALIES, renderSkeleton, renderSketch } from "../src/lib/randomness/skeleton.ts";
import { drawSession, selectStageFocus } from "../src/lib/randomness/draw.ts";

test("骨架数据完整：id 唯一、类型合法、占位符可识别", () => {
  const ids = new Set();
  const kinds = ["opening", "secret", "world", "event"];
  for (const item of SKELETONS) {
    assert.ok(!ids.has(item.id), `模板 id 重复：${item.id}`);
    ids.add(item.id);
    assert.ok(kinds.includes(item.kind), `未知类型：${item.kind}`);
    assert.ok(/[{}]/.test(item.text), `${item.id} 没有占位符，等于写死剧本`);
  }
  assert.ok(ANOMALIES.length >= 6);
});

test("四类模板都能渲染，且不残留占位符", () => {
  for (let i = 0; i < 40; i++) {
    const draw = drawSession({ seed: `sk-${i}` });
    for (const kind of ["opening", "secret", "world", "event"]) {
      const rendered = renderSkeleton(draw, kind, `sk-${i}`);
      assert.ok(rendered.text.length > 10);
      assert.ok(!/[{}]/.test(rendered.text), `${rendered.id} 残留占位符`);
      assert.ok(draw.cast.some((m) => m.persona.id === rendered.refs.a), "引用角色不在 cast 里");
    }
  }
});

test("暗线与事件引用的两个角色必须不同", () => {
  for (let i = 0; i < 40; i++) {
    const draw = drawSession({ seed: `pair-${i}` });
    for (const kind of ["secret", "event"]) {
      const rendered = renderSkeleton(draw, kind, `pair-${i}`);
      assert.notEqual(rendered.refs.a, rendered.refs.b, `${rendered.id} 引用了同一个人`);
    }
  }
});

test("同一模板配不同基因，产出必须不同", () => {
  const byTemplate = new Map();
  for (let i = 0; i < 120; i++) {
    const draw = drawSession({ seed: `vary-${i}` });
    const rendered = renderSkeleton(draw, "opening", `vary-${i}`);
    const list = byTemplate.get(rendered.id) ?? [];
    list.push(rendered.text);
    byTemplate.set(rendered.id, list);
  }
  let checked = 0;
  for (const [id, texts] of byTemplate) {
    if (texts.length < 2) continue;
    checked++;
    assert.ok(new Set(texts).size >= 2, `${id} 在不同开局下产出了完全相同的文本`);
  }
  assert.ok(checked >= 4, `只覆盖到 ${checked} 个模板`);
});

test("同 seed 渲染结果一致", () => {
  const draw = drawSession({ seed: "det-1" });
  assert.equal(renderSkeleton(draw, "opening", "det-1").text, renderSkeleton(draw, "opening", "det-1").text);
  assert.deepEqual(renderSketch(draw, "det-1"), renderSketch(draw, "det-1"));
});

test("整份手稿字段齐全，暗线按概率留白，事件两条且不重复", () => {
  let withSecret = 0;
  let blankSecret = 0;
  for (let i = 0; i < 40; i++) {
    const draw = drawSession({ seed: `sketch-${i}` });
    const sketch = renderSketch(draw);
    assert.ok(sketch.opening.length > 10);
    if (sketch.secret) {
      assert.ok(sketch.secret.length > 10);
      withSecret++;
    } else {
      assert.equal(sketch.ids.secret, "");
      blankSecret++;
    }
    assert.ok(sketch.worldState.length > 10);
    assert.equal(sketch.events.length, 2);
    assert.notEqual(sketch.events[0], sketch.events[1]);
    for (const text of [sketch.opening, sketch.secret, sketch.worldState, ...sketch.events]) {
      assert.ok(!/[{}]/.test(text), `残留占位符：${text}`);
    }
  }
  assert.ok(withSecret > 10 && blankSecret > 5, `暗线应兼顾参考与留白：有暗线 ${withSecret} / 留白 ${blankSecret}`);
});

test("机制模板只会在有机制的局里出现", () => {
  const mechTemplateIds = new Set(SKELETONS.filter((s) => s.needsMechanic).map((s) => s.id));
  const withMechanic = new Set();
  for (let i = 0; i < 160; i++) {
    const draw = drawSession({ seed: `mech-sk-${i}` });
    const rendered = renderSkeleton(draw, "opening", `mech-sk-${i}`);
    if (mechTemplateIds.has(rendered.id)) withMechanic.add(draw.mechanics.length);
  }
  for (const count of withMechanic) assert.ok(count > 0, "无机制的局出现了机制模板");
});

test("模块3分层：情感与日常套系不命中谍战/黑帮/违禁骨架与异常词（含跨底座覆写）", () => {
  const spyWords = ["消息渠道", "谁先暴露", "一条命", "救命人情", "被人做局", "划成违禁", "翻不了身", "暗道"];
  const cases = [
    { stageId: "romance" },
    { stageId: "zhaidou", castPack: "romance" },
    { stageId: "school" },
    { stageId: "modern" },
    { stageId: "zhaidou", castPack: "life" },
  ];
  for (const cfg of cases) {
    for (let i = 0; i < 20; i++) {
      const draw = drawSession({ seed: `m3-sk-${cfg.stageId}-${cfg.castPack ?? "d"}-${i}`, ...cfg });
      const sketch = renderSketch(draw);
      const blob = [sketch.opening, sketch.secret, sketch.worldState, ...sketch.events].join("\n");
      for (const word of spyWords) {
        assert.ok(!blob.includes(word), `${draw.castPack}/${draw.stage.id} 骨架误含高危词「${word}」：${blob}`);
      }
    }
  }
});

test("骨架支持跨局随机冷却：近期高频抽到的暗线权重显著下降", () => {
  const countHits = (counts) => {
    let hits = 0;
    for (let i = 0; i < 300; i++) {
      const draw = drawSession({ seed: `sk-cool-${i}`, stageId: "romance" });
      if (renderSkeleton(draw, "secret", `sk-cool-${i}`, counts).id === "sec-r01") hits++;
    }
    return hits;
  };
  const base = countHits({});
  const cooled = countHits({ "sec-r01": 5 });
  assert.ok(base > 25, `基线命中偏低：${base}`);
  assert.ok(cooled < base * 0.5, `骨架冷却未生效：无冷却 ${base} 次，冷却后 ${cooled} 次`);
});

test("情感骨架与异常词不含绝对化措辞，且引用焦点与本局 selectStageFocus 一致", () => {
  const banned = ["彻底", "完全", "绝不", "永远", "不得不"];
  for (const item of SKELETONS.filter((s) => s.packs?.includes("romance"))) {
    for (const w of banned) {
      assert.ok(!item.text.includes(w), `情感骨架 ${item.id} 含绝对词「${w}」：${item.text}`);
    }
  }
  for (const anomaly of PACK_ANOMALIES.romance) {
    for (const w of banned) {
      assert.ok(!anomaly.includes(w), `情感异常词含绝对词「${w}」：${anomaly}`);
    }
  }

  for (let i = 0; i < 30; i++) {
    const draw = drawSession({ seed: `focus-chip-${i}`, stageId: "romance", channel: "female" });
    const focus = selectStageFocus(draw);
    const outOfFocus = draw.stage.chips.filter((c) => !focus.chips.includes(c));
    const sketch = renderSketch(draw);
    const blob = [sketch.opening, sketch.secret, sketch.worldState, ...sketch.events].join("\n");
    for (const chip of outOfFocus) {
      assert.ok(!blob.includes(chip), `骨架引用了不在本局焦点里的条目「${chip}」`);
    }
  }
});
