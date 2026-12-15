import { test } from "node:test";
import assert from "node:assert/strict";
import { pickProbeModel, reconcileFetchedModels } from "../src/lib/smartDefaults.ts";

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

test("reconcileFetchedModels：拉取后移除已失效模型及其标记并切回有效模型", () => {
  const provider = {
    id: "p1",
    name: "测试",
    type: "custom",
    apiKey: "k",
    baseUrl: "https://example.com/v1",
    models: ["old-dead-pro", "gemini-2.5-pro", "old-dead-flash"],
    thinkingModels: ["old-dead-pro", "gemini-2.5-pro"],
    visionModels: ["old-dead-pro", "gemini-2.5-pro"],
    toolsUnsupportedModels: ["old-dead-pro"],
    modelOverrides: {
      "old-dead-pro": { thinking: true },
      "gemini-2.5-pro": { vision: true },
    },
    fastModel: "old-dead-flash",
  };
  const fetched = ["gemini-2.5-pro", "gemini-2.5-flash"];
  const res = reconcileFetchedModels(provider, fetched, "old-dead-pro");

  assert.deepEqual(res.removedModels, ["old-dead-pro", "old-dead-flash"]);
  assert.deepEqual(res.patch.models, ["gemini-2.5-pro"]);
  assert.equal(res.nextActiveModel, "gemini-2.5-pro");
  assert.deepEqual(res.patch.thinkingModels, ["gemini-2.5-pro"]);
  assert.deepEqual(res.patch.visionModels, ["gemini-2.5-pro"]);
  assert.deepEqual(res.patch.toolsUnsupportedModels, []);
  assert.deepEqual(res.patch.modelOverrides, { "gemini-2.5-pro": { vision: true } });
  assert.equal(res.patch.fastModel, "gemini-2.5-flash");
});

test("reconcileFetchedModels：原模型全部失效时自动用推荐模型回填", () => {
  const provider = {
    id: "p1",
    name: "测试",
    type: "openai",
    apiKey: "k",
    baseUrl: "https://api.openai.com/v1",
    models: ["gpt-3.5-dead"],
    fastModel: "gpt-3.5-dead",
  };
  const fetched = ["gpt-4o", "gpt-4o-mini"];
  const res = reconcileFetchedModels(provider, fetched, "gpt-3.5-dead");

  assert.deepEqual(res.removedModels, ["gpt-3.5-dead"]);
  assert.equal(res.nextActiveModel, "gpt-4o");
  assert.deepEqual(res.patch.models, ["gpt-4o", "gpt-4o-mini"]);
  assert.equal(res.patch.fastModel, "gpt-4o-mini");
});

test("reconcileFetchedModels：拉取返回空数组时不删减现有模型", () => {
  const provider = {
    id: "p1",
    name: "测试",
    type: "custom",
    apiKey: "k",
    baseUrl: "https://example.com/v1",
    models: ["custom-model"],
  };
  const res = reconcileFetchedModels(provider, [], "custom-model");
  assert.deepEqual(res.patch, {});
  assert.deepEqual(res.removedModels, []);
  assert.deepEqual(res.nextModels, ["custom-model"]);
});
