import { test } from "node:test";
import assert from "node:assert/strict";
import { buildFor, HISTORY } from "./helpers/builderFixture.mjs";

/** 「本轮设定」或「本轮提示」这类每轮都可能变的块：从这里开始就不属于稳定前缀 */
const TAIL_MARKS = [
  "本轮相关",
  "【会话临时设定】",
  "【提取角色卡",
  "【局势",
  "【角色状态",
  "【当前场景】",
  "【本段节拍】",
  "【世界事件】",
];

const tailStart = (list) =>
  list.findIndex((m) => m.role === "system" && TAIL_MARKS.some((k) => String(m.content).includes(k)));

const prefixOf = (list) => {
  const i = tailStart(list);
  assert.ok(i >= 0, "应该能找到「本轮设定」或「本轮提示」块");
  return list.slice(0, i).map((m) => ({ role: m.role, content: m.content }));
};

test("前缀逐字稳定：第 N 轮与第 N+1 轮，本轮设定之前的所有消息完全一致", async () => {
  const a = await buildFor("adventure", {});
  const nextHistory = [
    ...HISTORY,
    { id: "m4", sessionId: "sess", role: "assistant", content: "云海翻涌，石阶尽处是一道朱门。", createdAt: 13 },
  ];
  const b = await buildFor("adventure", { history: nextHistory, lastUserContent: "我推门进去。" });
  const pa = prefixOf(a);
  const pb = prefixOf(b);
  // 第 N+1 轮只在前缀后面追加了新的历史消息，前面每一条逐字相同
  assert.ok(pb.length > pa.length, "下一轮前缀应包含新增的历史消息");
  assert.deepEqual(pb.slice(0, pa.length), pa);
});

test("本轮设定：关键词命中的世界条目、临时设定、角色卡都不再进开头 system", async () => {
  const list = await buildFor("adventure", {});
  const prefix = prefixOf(list).map((m) => String(m.content)).join("\n");
  assert.match(prefix, /世界基本法则/, "常驻条目仍留在前缀");
  assert.doesNotMatch(prefix, /青云山高三千丈/, "关键词命中的条目要挪出前缀");
  assert.doesNotMatch(prefix, /【会话临时设定】/);
  const tail = list.slice(tailStart(list)).map((m) => String(m.content)).join("\n");
  assert.match(tail, /青云山高三千丈/);
  assert.match(tail, /【会话临时设定】/);
});

test("Claude 原生格式：本轮设定与本轮提示都落在最后一条 user，不进开头 system", async () => {
  const { toAnthropicRequest } = await import("../src/providers/anthropicFormat.ts");
  const list = await buildFor("adventure", { pacingHint: "这一段让主角先摸清山门规矩。" });
  const body = toAnthropicRequest({ model: "claude-sonnet-4-5", messages: list, level: "off" });
  const sys = JSON.stringify(body.system ?? []);
  assert.doesNotMatch(sys, /青云山高三千丈/);
  assert.doesNotMatch(sys, /【会话临时设定】/);
  assert.match(sys, /世界基本法则/);
  const last = body.messages[body.messages.length - 1];
  assert.equal(last.role, "user");
  const lastJson = JSON.stringify(last);
  assert.match(lastJson, /青云山高三千丈/);
  assert.match(lastJson, /【会话临时设定】/);
  assert.match(lastJson, /【本段节拍】/);
});

test("Gemini 原生格式：本轮设定同样不并进 systemInstruction", async () => {
  const { toGeminiRequest } = await import("../src/providers/geminiFormat.ts");
  const list = await buildFor("adventure", { pacingHint: "这一段让主角先摸清山门规矩。" });
  const body = toGeminiRequest({ model: "gemini-2.5-pro", messages: list, level: "off" });
  const sys = JSON.stringify(body.systemInstruction ?? {});
  assert.doesNotMatch(sys, /青云山高三千丈/);
  assert.doesNotMatch(sys, /【会话临时设定】/);
  const last = body.contents[body.contents.length - 1];
  assert.equal(last.role, "user");
  assert.match(JSON.stringify(last), /青云山高三千丈/);
});
