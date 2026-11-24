import { test } from "node:test";
import assert from "node:assert/strict";
import { pickProbeModel } from "../src/lib/smartDefaults.ts";

test("有 flash 时优先用 flash 探测", () => {
  const models = ["deepseek-chat", "gemini-2.5-pro", "gemini-2.5-flash"];
  assert.equal(pickProbeModel(models, "gemini-2.5-pro"), "gemini-2.5-flash");
});

test("没有 flash 时退回 mini / turbo 等快速模型", () => {
  const models = ["gemini-2.5-pro", "gpt-4o-mini"];
  assert.equal(pickProbeModel(models, "gemini-2.5-pro"), "gpt-4o-mini");
});

test("没有快速模型时使用正文模型", () => {
  const models = ["deepseek-chat", "qwen-max"];
  assert.equal(pickProbeModel(models, "deepseek-chat"), "deepseek-chat");
});

test("跳过 embedding 等非对话模型", () => {
  const models = ["text-embedding-3-small", "gemini-2.5-flash"];
  assert.equal(pickProbeModel(models, "gemini-2.5-flash"), "gemini-2.5-flash");
});
