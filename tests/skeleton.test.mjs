import { test } from "node:test";
import assert from "node:assert/strict";
import { SKELETONS, ANOMALIES, renderSkeleton, renderSketch } from "../src/lib/randomness/skeleton.ts";
import { drawSession } from "../src/lib/randomness/draw.ts";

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

test("整份手稿字段齐全，事件两条且不重复", () => {
  for (let i = 0; i < 30; i++) {
    const draw = drawSession({ seed: `sketch-${i}` });
    const sketch = renderSketch(draw);
    assert.ok(sketch.opening.length > 10);
    assert.ok(sketch.secret.length > 10);
    assert.ok(sketch.worldState.length > 10);
    assert.equal(sketch.events.length, 2);
    assert.notEqual(sketch.events[0], sketch.events[1]);
    for (const text of [sketch.opening, sketch.secret, sketch.worldState, ...sketch.events]) {
      assert.ok(!/[{}]/.test(text), `残留占位符：${text}`);
    }
  }
});

test("机制模板只会在有机制的局里出现", () => {
  const withMechanic = new Set();
  for (let i = 0; i < 120; i++) {
    const draw = drawSession({ seed: `mech-sk-${i}` });
    const rendered = renderSkeleton(draw, "opening", `mech-sk-${i}`);
    if (rendered.id === "open-07") withMechanic.add(draw.mechanics.length);
  }
  for (const count of withMechanic) assert.ok(count > 0, "无机制的局出现了机制模板");
});
