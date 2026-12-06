import { test } from "node:test";
import assert from "node:assert/strict";
import { applyAbsolutePromptInjections, buildRelativePromptMessages } from "../src/lib/promptInjectionEngine.ts";

const relative = (id, content, role = "system") => ({ id, content, injection: { position: "relative", depth: 0, order: 100, role } });
const absolute = (id, content, depth, order, role = "system") => ({ id, content, injection: { position: "absolute", depth, order, role } });

test("相对提示词按原顺序和角色组装，尾随 system 指令", () => {
  const messages = buildRelativePromptMessages([
    relative("a", "系统一"),
    relative("b", "用户补充", "user"),
    relative("c", "系统二"),
    absolute("deep", "不进相对区", 0, 100),
  ], "基础指令");
  assert.deepEqual(messages, [
    { role: "system", content: "系统一" },
    { role: "user", content: "用户补充" },
    { role: "system", content: "系统二\n\n基础指令" },
  ]);
});

test("深度注入按深度、顺序和角色插入，深度 0 紧贴最新消息", () => {
  const base = [
    { role: "system", content: "系统" },
    { role: "user", content: "第一轮" },
    { role: "assistant", content: "回复" },
    { role: "user", content: "最新" },
  ];
  const result = applyAbsolutePromptInjections(base, [
    absolute("d0-low", "零层低", 0, 10),
    absolute("d0-high", "零层高", 0, 200),
    absolute("d1-user", "一层用户", 1, 100, "user"),
    absolute("d1-system", "一层系统", 1, 100, "system"),
    absolute("d2", "两层", 2, 100),
  ]);
  assert.deepEqual(result.map((message) => message.content), [
    "系统",
    "第一轮",
    "两层",
    "回复",
    "一层系统",
    "一层用户",
    "最新",
    "零层高",
    "零层低",
  ]);
});

test("注入不会拆开 assistant tool_calls 与 tool 结果", () => {
  const base = [
    { role: "user", content: "搜索" },
    { role: "assistant", content: null, tool_calls: [{ id: "1" }] },
    { role: "tool", content: "结果", tool_call_id: "1" },
    { role: "user", content: "继续" },
  ];
  const result = applyAbsolutePromptInjections(base, [absolute("safe", "安全注入", 2, 100)]);
  const toolIndex = result.findIndex((message) => message.role === "tool");
  const injectionIndex = result.findIndex((message) => message.content === "安全注入");
  assert.ok(injectionIndex > toolIndex);
});
