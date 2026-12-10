import { test } from "node:test";
import assert from "node:assert/strict";
import { buildFor } from "./helpers/builderFixture.mjs";
import { generationParamsOf } from "../src/lib/simpleSettingsMap.ts";

const joined = (messages) =>
  messages.filter((m) => m.role === "system").map((m) => String(m.content)).join("\n");

test("文风空白：没有【输出风格】、没有回复长度指令、没有文风预置块", async () => {
  const messages = await buildFor("adventureBlankStyle");
  const systems = joined(messages);
  assert.ok(!systems.includes("【输出风格】"), "不该出现【输出风格】");
  assert.ok(!systems.includes("以本条为准"), "不该追加回复长度");
  assert.ok(!systems.includes("旁白多用环境描写"), "不该注入文风预设的提示块");
  // 排版仍然开（故事）：【输出要求】还在
  assert.ok(systems.includes("【输出要求】"));
});

test("文风空白：底座照旧注入（世界规则 + 临时设定 + 随机事件）", async () => {
  const systems = joined(await buildFor("adventureBlankStyle"));
  assert.ok(systems.includes("【世界规则·测试规则书】"));
});

test("聊天挂上底座：请求里出现规则书，但仍无排版/文风", async () => {
  const messages = await buildFor("chatWithBase");
  const systems = joined(messages);
  assert.ok(systems.includes("【世界规则·测试规则书】"), "聊天挂底座应注入规则书");
  assert.ok(!systems.includes("【输出要求】"), "聊天没开排版，不该有输出要求");
});

test("generationParamsOf：文风空白返回空对象（不发温度/Top P）", () => {
  const p = generationParamsOf({
    uiMode: "simple",
    creativity: "balanced",
    replyLength: "medium",
    preset: { temperature: 0.8, topP: 0.9, topK: 0, minP: 0, presencePenalty: 0, frequencyPenalty: 0, maxTokens: 1024 },
    styleBlank: true,
  });
  assert.deepEqual(p, {});
});
