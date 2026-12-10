import { test } from "node:test";
import assert from "node:assert/strict";
import { drawSession } from "../src/lib/randomness/draw.ts";
import { renderSketch } from "../src/lib/randomness/skeleton.ts";
import { generateCastWithProvider } from "../src/lib/randomness/castService.ts";
import { buildStatePrompt, refreshCharacterStates } from "../src/lib/randomness/stateService.ts";
import { buildAnchorBlock, emptyState } from "../src/lib/randomness/characterState.ts";
import { shouldRewrite } from "../src/lib/randomness/repetition.ts";
import { BASE_STAGES } from "../src/lib/randomness/baseStages.ts";

const OPENING = "夜里风穿过回廊，灯芯晃了一下。".repeat(8);

function cards(n) {
  return JSON.stringify(Array.from({ length: n }, (_, i) => ({
    name: `角色${i + 1}`,
    identity: "守夜人",
    goal: `拿到第 ${i + 1} 份名册`,
    redLine: "名册不外借",
    refusalStyle: "把名册压在手肘下面",
    examples: ["{{user}}：借我看看。\n角色：不行。", "{{user}}：只是看一眼。\n角色：看完就没了。"],
    opening: OPENING,
    quirk: "铜钥匙",
    triggers: ["值房"],
  })));
}

function fakeStream(text) {
  return async function* () {
    yield { content: text.slice(0, Math.floor(text.length / 2)) };
    yield { content: text.slice(Math.floor(text.length / 2)) };
  };
}

test("底座→舞台映射里的每个舞台都能直接开局", () => {
  for (const [base, stages] of Object.entries(BASE_STAGES)) {
    assert.ok(stages.length > 0, `${base} 没有可用舞台`);
    for (const stageId of stages) {
      const draw = drawSession({ stageId, seed: `${base}-${stageId}` });
      assert.equal(draw.stage.id, stageId, `${base} 映射的 ${stageId} 抽签失败`);
      assert.ok(draw.cast.length >= 4 && draw.cast.length <= 6);
      assert.ok(draw.mechanics.length <= 2);
    }
  }
});

test("整条链路：抽签 → 角色卡 → 多轮状态 → 锚点 → 复读判定", async () => {
  const draw = drawSession({ seed: "pipeline-1" });
  assert.ok(draw.cast.length >= 4);

  // 1. 骨架与角色卡
  const sketch = renderSketch(draw);
  assert.ok(sketch.opening.length > 0);
  const cast = await generateCastWithProvider(
    draw,
    { model: "m", baseUrl: "http://x", apiKey: "k" },
    fakeStream(cards(draw.cast.length)),
  );
  assert.equal(cast.cards.length, draw.cast.length);

  // 2. 三轮状态刷新
  let states = cast.cards.map((c) => emptyState(c.id, c.name));
  const turns = [
    { raw: JSON.stringify({ [states[0].cardId]: { stance: "戒备", known: ["{{user}} 夜里来过"] } }), text: "守夜人把灯芯挑亮了一寸。" },
    { raw: JSON.stringify({ [states[0].cardId]: { stance: "试探", pending: ["名册缺了一页"] } }), text: "他没有回答，只把名册翻到最后一页。" },
    { raw: JSON.stringify({ [states[0].cardId]: { address: "小子", known: ["{{user}} 替他说过一次话"] } }), text: "他说了句不该说的话，然后自己愣住了。" },
  ];

  for (const turn of turns) {
    const before = states[0];
    const result = await refreshCharacterStates({
      states,
      recentText: turn.text,
      complete: async () => turn.raw,
      save: async () => {},
    });
    states = result.states;
    assert.ok(result.changed.length <= 1);
    assert.ok(states[0].updatedAt >= before.updatedAt);
  }

  // N2 第 1 节：stance 不再由模型写，说话人的态度交给人物档位（people），这里只看称呼/已知/未决
  assert.equal(states[0].stance, "初次见面");
  assert.equal(states[0].address, "小子");
  assert.ok(states[0].known.includes("{{user}} 夜里来过"));
  assert.ok(states[0].pending.includes("名册缺了一页"));

  // 3. 锚点
  const anchor = buildAnchorBlock(states.slice(0, 2));
  assert.ok(anchor.includes("{{user}}"));
  assert.ok(anchor.includes("小子"));
  assert.ok(anchor.split("\n").length <= 3);

  // 4. 复读判定
  const prev = ["他慢慢把名册推过来，说了一句不相干的话，然后等着我接。"];
  assert.equal(shouldRewrite(prev[0], prev), true);
  assert.equal(shouldRewrite("门外忽然传来三声叩响，节奏完全不同。", prev), false);

  // 5. 状态提示词与锚点不冲突：提示词里禁止口癖，锚点里也没有口癖段
  const prompt = buildStatePrompt(states, turns[2].text);
  assert.ok(prompt.system.includes("禁止记录口癖"));
  assert.ok(!anchor.includes("口癖"));
});
