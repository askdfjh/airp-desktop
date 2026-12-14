import { test } from "node:test";
import assert from "node:assert/strict";
import { buildFor } from "./helpers/builderFixture.mjs";

const HINT = "这一段让主角在坊市里认识一种这里常用的东西。";
const findHint = (list) => list.findIndex((m) => m.role === "system" && String(m.content).includes("【本段节拍】"));

test("本轮提示：在历史之后、最后一条 user 之前，一个 system 块", async () => {
  const list = await buildFor("adventureBlankStyle", { pacingHint: HINT });
  const last = list[list.length - 1];
  assert.equal(last.role, "user");
  const hintIdx = findHint(list);
  assert.ok(hintIdx >= 0, "应该有带节拍卡的系统块");
  assert.equal(hintIdx, list.length - 2, "本轮提示应紧挨最后一条 user");
  const block = String(list[hintIdx].content);
  assert.match(block, /【当前场景】/);
  assert.match(block, /【本段节拍】/);
  assert.match(block, /【世界事件】/);
  // 开头的 system 里不能再出现当前场景
  assert.doesNotMatch(String(list[0].content), /【当前场景】/);
});

test("本轮提示：内容超上限时按优先级丢（当前场景先丢，节拍卡保留）", async () => {
  // 用一条超长节拍卡把 900 字预算吃满：节拍卡自己就超过 900 时只留它自己
  const longCard = "让这一段发生一件小事。".repeat(120);
  const list = await buildFor("adventureBlankStyle", { pacingHint: longCard });
  const idx = findHint(list);
  assert.ok(idx >= 0);
  const hint = String(list[idx].content);
  assert.match(hint, /【本段节拍】/);
  assert.doesNotMatch(hint, /【当前场景】/, "预算不够时先丢当前场景");
});

test("没有节拍卡时提示块里仍然只有已有内容，不凭空造节拍", async () => {
  const list = await buildFor("adventureBlankStyle", { pacingHint: undefined });
  const idx = list.findIndex((m) => m.role === "system" && String(m.content).includes("【当前场景】"));
  assert.ok(idx >= 0);
  assert.doesNotMatch(String(list[idx].content), /【本段节拍】/);
  assert.equal(idx, list.length - 2);
});

test("Claude 原生格式：本轮提示不并进开头 system，落在最后一条 user 里", async () => {
  const { toAnthropicRequest } = await import("../src/providers/anthropicFormat.ts");
  const list = await buildFor("adventureBlankStyle", { pacingHint: HINT });
  const body = toAnthropicRequest({ model: "claude-sonnet-4-5", messages: list, level: "off" });
  const sys = JSON.stringify(body.system ?? []);
  assert.doesNotMatch(sys, /【本段节拍】/, "开头 system 里不能有本轮提示");
  const messages = body.messages;
  const lastMsg = messages[messages.length - 1];
  assert.equal(lastMsg.role, "user");
  assert.match(JSON.stringify(lastMsg), /【本段节拍】/);
  assert.match(JSON.stringify(lastMsg), /这一段让主角在坊市里认识/);
});

test("Gemini 原生格式：本轮提示同样落在最后一条 user", async () => {
  const { toGeminiRequest } = await import("../src/providers/geminiFormat.ts");
  const list = await buildFor("adventureBlankStyle", { pacingHint: HINT });
  const body = toGeminiRequest({ model: "gemini-2.5-pro", messages: list, level: "off" });
  const sys = JSON.stringify(body.systemInstruction ?? {});
  assert.doesNotMatch(sys, /【本段节拍】/);
  const contents = body.contents;
  const last = contents[contents.length - 1];
  assert.equal(last.role, "user");
  assert.match(JSON.stringify(last), /【本段节拍】/);
});
