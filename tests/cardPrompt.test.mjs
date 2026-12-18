import { test } from "node:test";
import assert from "node:assert/strict";
import { drawSession, SLOT_LABELS, SLOT_PROMPT_HINTS } from "../src/lib/randomness/draw.ts";
import { renderSketch } from "../src/lib/randomness/skeleton.ts";
import { buildCardPrompt, parseCardResponse, toCharacterCard, BANNED_PHRASES } from "../src/lib/randomness/cardPrompt.ts";

const OPENING = "这是一段开场白。".repeat(20); // 160 字

function cardOf(index) {
  return {
    name: `角色${index}`,
    identity: "外门执事",
    goal: "在宗门大比前拿到一枚灵石",
    redLine: "不许任何人碰他的账本",
    refusalStyle: "不解释，直接把账本收进袖子",
    examples: ["{{user}}：帮帮忙吧。\n角色：不。", "{{user}}：我们不是朋友吗？\n角色：账本不认朋友。"],
    opening: OPENING,
    triggers: ["账房", "灵石"],
  };
}

test("提示词里带着全部硬参数，模型无需自己编设定", () => {
  const draw = drawSession({ seed: "prompt-1" });
  const sketch = renderSketch(draw);
  const prompt = buildCardPrompt(draw, sketch);
  const all = `${prompt.system}\n${prompt.user}`;

  assert.ok(all.includes(draw.stage.label));
  assert.ok(all.includes(draw.stage.currency));
  assert.ok(all.includes(sketch.worldState));
  if (sketch.secret) assert.ok(all.includes(sketch.secret));
  else assert.ok(all.includes("本局留白"));
  for (const member of draw.cast) assert.ok(all.includes(SLOT_PROMPT_HINTS[member.slot]));
  for (const internalLabel of Object.values(SLOT_LABELS)) {
    assert.ok(!all.includes(internalLabel), `提示词里不应泄露内部槽位词：${internalLabel}`);
  }
  for (const phrase of BANNED_PHRASES) assert.ok(prompt.system.includes(phrase));
  assert.ok(!all.includes("怪癖") && !all.includes('"quirk"'), "提示词不应再强制生成怪癖字段");
  assert.ok(prompt.user.includes(`共 ${draw.cast.length} 个`));
  assert.ok(!prompt.user.includes("{a."), "提示词里不该出现内部占位符");
});

test("正常响应能解析出全部角色", () => {
  const result = parseCardResponse(JSON.stringify([cardOf(1), cardOf(2)]), 2);
  assert.deepEqual(result.errors, []);
  assert.equal(result.cards.length, 2);
  assert.equal(result.cards[0].examples.length, 2);
});

test("带 Markdown 围栏的响应也能解析", () => {
  const raw = "```json\n" + JSON.stringify([cardOf(1)]) + "\n```";
  const result = parseCardResponse(raw, 1);
  assert.equal(result.cards.length, 1);
});

test("缺字段、开场过短、示范不足都会被挡下", () => {
  const noGoal = { ...cardOf(1), goal: "" };
  const shortOpening = { ...cardOf(1), opening: "太短了。" };
  const oneExample = { ...cardOf(1), examples: ["{{user}}：帮帮忙。\n角色：不。"] };

  assert.ok(parseCardResponse(JSON.stringify([noGoal]), 1).errors.some((e) => e.includes("独立目标")));
  assert.ok(parseCardResponse(JSON.stringify([shortOpening]), 1).errors.some((e) => e.includes("过短")));
  assert.ok(parseCardResponse(JSON.stringify([oneExample]), 1).errors.some((e) => e.includes("示范不足")));
});

test("开场白 60~90 字（模型常见输出）不再被判废卡", () => {
  const brief = { ...cardOf(1), opening: "雨点砸在铁皮棚上，他把最后一块干抹布盖住工具箱，转身看见巷口站着三个披旧雨衣的人，谁也没先开口。".slice(0, 62) };
  const result = parseCardResponse(JSON.stringify([brief]), 1);
  assert.equal(result.cards.length, 1);
});

test("开场白超长时截断而不是弃卡", () => {
  const long = { ...cardOf(1), opening: "长".repeat(400) };
  const result = parseCardResponse(JSON.stringify([long]), 1);
  assert.equal(result.cards.length, 1);
  assert.ok(result.cards[0].opening.length <= 321);
});

test("命中套路词或顺从句的角色不产出", () => {
  const sycophant = { ...cardOf(1), examples: ["{{user}}：你说得对。\n角色：你说得对。", cardOf(1).examples[1]] };
  const result = parseCardResponse(JSON.stringify([sycophant]), 1);
  assert.ok(result.errors.some((e) => e.includes("你说得对")));
  assert.equal(result.cards.length, 0);
});

test("数量不符时给出错误，但合格的角色仍保留", () => {
  const result = parseCardResponse(JSON.stringify([cardOf(1)]), 3);
  assert.ok(result.errors.some((e) => e.includes("应有 3 个")));
  assert.equal(result.cards.length, 1);
});

test("坏 JSON 不会抛异常", () => {
  const result = parseCardResponse("模型今天不想输出 JSON", 2);
  assert.equal(result.cards.length, 0);
  assert.ok(result.errors[0].includes("JSON"));
});

test("映射到 CharacterCard 时字段不丢", () => {
  const draw = drawSession({ seed: "map-1" });
  const draft = parseCardResponse(JSON.stringify([cardOf(1)]), 1).cards[0];
  const card = toCharacterCard(draft, draw);

  assert.equal(card.name, draft.name);
  assert.equal(card.firstMes, draft.opening);
  assert.deepEqual(card.triggerWords, draft.triggers);
  assert.ok(card.systemPrompt.includes(draft.redLine));
  assert.ok(card.systemPrompt.includes(draft.refusalStyle));
  assert.ok(card.mesExample.includes("角色：不。"));
  assert.equal(card.isBuiltin, false);
  assert.ok(card.tags.includes(draw.stage.label));
});

test("模块3分级：不同套系使用各自匹配的提示词规则与背景措辞", () => {
  const romDraw = drawSession({ seed: "m3-rom", stageId: "romance", channel: "female" });
  const romPrompt = buildCardPrompt(romDraw, renderSketch(romDraw));
  assert.ok(romPrompt.system.includes("保持自然真实的相处感与人情温度"));
  assert.ok(!romPrompt.system.includes("审讯"));
  assert.ok(!romPrompt.system.includes("不能妥协"));
  assert.ok(romPrompt.user.includes("核心牵绊"));
  assert.ok(romPrompt.user.includes("关系前情（"));
  assert.ok(!romPrompt.user.includes("生存压力："));
  assert.ok(!romPrompt.user.includes("交易筹码："));

  const lifeDraw = drawSession({ seed: "m3-life", stageId: "school" });
  const lifePrompt = buildCardPrompt(lifeDraw, renderSketch(lifeDraw));
  assert.ok(lifePrompt.system.includes("保留现实人情分寸"));
  assert.ok(!lifePrompt.system.includes("不能妥协"));
  assert.ok(lifePrompt.user.includes("核心关注"));
  assert.ok(lifePrompt.user.includes("人物隐线（"));

  const powerDraw = drawSession({ seed: "m3-power", stageId: "cultivation" });
  const powerPrompt = buildCardPrompt(powerDraw, renderSketch(powerDraw));
  assert.ok(powerPrompt.user.includes("核心资源"));
  assert.ok(powerPrompt.user.includes("暗线（"));
  assert.ok(!powerPrompt.system.includes("不能妥协"));

  const draft = parseCardResponse(JSON.stringify([cardOf(1)]), 1).cards[0];
  const romCard = toCharacterCard(draft, romDraw);
  assert.ok(romCard.systemPrompt.includes("生活重心："));
  assert.ok(romCard.systemPrompt.includes("既不盲目附和也不无故敌对"));
});
