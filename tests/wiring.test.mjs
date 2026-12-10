import { test } from "node:test";
import assert from "node:assert/strict";
import { generateCastWithProvider } from "../src/lib/randomness/castService.ts";
import { drawSession } from "../src/lib/randomness/draw.ts";
import { buildStatePrompt, refreshCharacterStates } from "../src/lib/randomness/stateService.ts";
import { emptyState } from "../src/lib/randomness/characterState.ts";
import { makePerson } from "../src/lib/people.ts";

const OPENING = "这是一段开场白。".repeat(20);

function cardJson(i) {
  return {
    name: `角色${i}`,
    identity: "外门执事",
    goal: "拿到一枚灵石",
    redLine: "账本不外借",
    refusalStyle: "直接把账本收进袖子",
    examples: ["{{user}}：帮帮忙。\n角色：不。", "{{user}}：我们不是朋友吗？\n角色：账本不认朋友。"],
    opening: OPENING,
    quirk: "旧算盘",
    triggers: ["账房"],
  };
}

function fakeStream(payload, { fail = false } = {}) {
  return async function* () {
    if (fail) throw new Error("network down");
    for (const piece of [payload.slice(0, 20), payload.slice(20)]) {
      yield { content: piece };
    }
  };
}

test("接真实流式接口：分段输出也能拼成完整角色卡", async () => {
  const draw = drawSession({ seed: "svc-1" });
  const n = draw.cast.length;
  const payload = JSON.stringify(Array.from({ length: n }, (_, i) => cardJson(i + 1)));
  const result = await generateCastWithProvider(
    draw,
    { model: "test", baseUrl: "http://x", apiKey: "k" },
    fakeStream(payload),
  );
  assert.equal(result.cards.length, n);
  assert.ok(result.cards.every((c) => c.origin === "synthesized"));
});

test("流式接口报错时不抛异常，返回错误信息", async () => {
  const draw = drawSession({ seed: "svc-2" });
  const result = await generateCastWithProvider(
    draw,
    { model: "test", baseUrl: "http://x", apiKey: "k" },
    fakeStream("", { fail: true }),
  );
  assert.equal(result.cards.length, 0);
  assert.ok(result.errors.length > 0);
});

test("状态提示词带角色 id 且明确禁止记录口癖", () => {
  const prompt = buildStatePrompt([emptyState("c1", "老陈")], "老陈把账本合上了。");
  assert.ok(prompt.user.includes("id=c1"));
  assert.ok(prompt.user.includes("老陈把账本合上了"));
  assert.ok(prompt.system.includes("口癖"));
});

test("状态刷新：只保存有变化的角色（stance 不再写）", async () => {
  const states = [emptyState("c1", "老陈"), emptyState("c2", "阿七")];
  let saved = null;
  const result = await refreshCharacterStates({
    states,
    recentText: "老陈把账本合上了。",
    complete: async () => JSON.stringify({ c1: { stance: "松动", known: ["账本被合上"] } }),
    save: async (changed) => { saved = changed; },
  });

  assert.equal(result.changed.length, 1);
  assert.equal(result.changed[0].cardId, "c1");
  assert.equal(result.states.find((s) => s.cardId === "c1").stance, "初次见面");
  assert.ok(result.states.find((s) => s.cardId === "c1").known.includes("账本被合上"));
  assert.equal(result.states.find((s) => s.cardId === "c2").stance, "初次见面");
  assert.equal(saved.length, 1);
});

test("状态刷新：同一份回复里顺带补全人物心思（只补缺的）", async () => {
  const people = { people: [makePerson("沈嬷嬷", 1)], edges: [], log: [] };
  let savedPeople = null;
  const result = await refreshCharacterStates({
    states: [],
    recentText: "沈嬷嬷把茶盏推过来，说这事她做不了主。",
    people,
    turn: 3,
    complete: async () => JSON.stringify({
      people: [{ name: "沈嬷嬷", identity: "府里掌事嬷嬷", want: "保住位置", refusal: "提条件", alias: "嬷嬷" }],
    }),
    save: async () => {},
    savePeople: async (next) => { savedPeople = next; },
  });
  assert.deepEqual(result.filled, ["沈嬷嬷"]);
  assert.ok(savedPeople);
  const shen = savedPeople.people.find((p) => p.name === "沈嬷嬷");
  assert.equal(shen.identity, "府里掌事嬷嬷");
  assert.equal(shen.want, "保住位置");
  assert.deepEqual(shen.aliases, ["嬷嬷"]);
});

test("状态刷新：未知 id 被忽略且不落库", async () => {  let saved = false;
  const result = await refreshCharacterStates({
    states: [emptyState("c1", "老陈")],
    recentText: "…",
    complete: async () => JSON.stringify({ c9: { stance: "敌对" } }),
    save: async () => { saved = true; },
  });

  assert.equal(result.changed.length, 0);
  assert.equal(saved, false);
  assert.ok(result.errors.some((e) => e.includes("c9")));
});

test("状态刷新：调用失败时保留原状态", async () => {
  const states = [emptyState("c1", "老陈")];
  const result = await refreshCharacterStates({
    states,
    recentText: "…",
    complete: async () => { throw new Error("boom"); },
    save: async () => { throw new Error("should not save"); },
  });
  assert.equal(result.states[0].stance, "初次见面");
  assert.ok(result.errors.length > 0);
});
