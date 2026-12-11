// 模型能力识别：看图 / 思考 / 上下文窗口（纯逻辑，不碰 DOM/网络）
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSync } from "esbuild";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = buildSync({
  stdin: {
    contents: `
      export * from "./src/lib/modelRegistry.ts";
      export * from "./src/lib/modelCaps.ts";
      export { isThinkingModel, buildOpenAICompatThinking } from "./src/lib/thinkingParams.ts";
      export { guessContextWindow } from "./src/lib/smartDefaults.ts";
      export { modelSupportsImages, visionModelsOf } from "./src/lib/vision.ts";
    `,
    resolveDir: root,
    sourcefile: "entry.ts",
    loader: "ts",
  },
  bundle: true,
  format: "esm",
  write: false,
  platform: "neutral",
  target: "es2022",
});
const code = out.outputFiles[0].text;
const mod = await import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`);
const {
  lookupModel,
  tokenizeModelId,
  modelCaps,
  withModelOverride,
  isThinkingModel,
  buildOpenAICompatThinking,
  guessContextWindow,
  modelSupportsImages,
  visionModelsOf,
} = mod;

test("分词与 rikkahub 一致", () => {
  assert.deepEqual(tokenizeModelId("Qwen3-235B-A22B"), ["qwen", "3", "-", "235", "b", "-", "a", "22", "b"]);
  assert.deepEqual(tokenizeModelId("gpt-4o"), ["gpt", "-", "4", "o"]);
});

test("快照命中：看图 / 思考 / 窗口", () => {
  const ds = lookupModel("deepseek-chat");
  assert.equal(ds.source, "catalog");
  assert.equal(ds.vision, false);
  assert.equal(ds.reasoning, false);
  assert.equal(ds.contextWindow, 1_000_000);

  assert.equal(lookupModel("deepseek-reasoner").reasoning, true);
  assert.equal(lookupModel("Pro/deepseek-ai/DeepSeek-V3.2").reasoning, true);

  const g = lookupModel("gemini-3-flash-preview");
  assert.equal(g.vision, true);
  assert.equal(g.reasoning, true);
  assert.equal(g.contextWindow, 1_048_576);

  assert.equal(lookupModel("glm-4.5v").vision, true);
  assert.equal(lookupModel("glm-4.6").vision, false);
  assert.equal(lookupModel("kimi-k2.5").vision, true);

  const mini = lookupModel("gpt-4o-mini");
  assert.equal(mini.vision, true);
  assert.equal(mini.reasoning, false);
  assert.equal(lookupModel("claude-sonnet-4-5-20250929").contextWindow, 200_000);
});

test("快照没有的走规则", () => {
  const g = lookupModel("gcli-gemini-2.5-pro");
  assert.equal(g.source, "rules");
  assert.equal(g.vision, true);
  assert.equal(g.reasoning, true);
  assert.equal(g.contextWindow, 1_048_576);

  const c = lookupModel("claude-sonnet-4-5-thinking");
  assert.equal(c.source, "rules");
  assert.equal(c.vision, true);
  assert.equal(c.reasoning, true);
  assert.equal(c.contextWindow, 200_000);
});

test("认不出的模型：不看图、不思考、窗口留空", () => {
  const x = lookupModel("随便写的名字");
  assert.equal(x.source, "none");
  assert.equal(x.vision, false);
  assert.equal(x.reasoning, false);
  assert.equal(x.contextWindow, undefined);
  assert.equal(guessContextWindow("随便写的名字"), 128_000);
  assert.equal(lookupModel("moonshot-v1-32k").contextWindow, 32_000);
});

test("本地 Qwen4（R16）：规则认得出、能思考、窗口按 qwen 族", () => {
  const q = lookupModel("qwen4-35b-a3b");
  assert.equal(q.source, "rules");
  assert.equal(q.reasoning, true);
  assert.equal(q.vision, false, "视觉不自动标，交给用户手动开");
  assert.equal(q.contextWindow, 131_072);
  assert.equal(guessContextWindow("qwen4-35b-a3b"), 131_072);
});

test("modelCaps：手动值 > 自动识别 > 旧数据", () => {
  assert.deepEqual(modelCaps({}, "some-model"), { vision: false, thinking: false, contextWindow: 128_000 });
  // 旧版视觉名单里有的仍算能看图
  assert.equal(modelCaps({ visionModels: ["some-model"] }, "some-model").vision, true);
  // 旧版服务商级窗口只在认不出时兜底
  assert.equal(modelCaps({ contextWindow: 64_000 }, "some-model").contextWindow, 64_000);
  assert.equal(modelCaps({ contextWindow: 64_000 }, "deepseek-chat").contextWindow, 1_000_000);
  const p = { modelOverrides: { "deepseek-chat": { vision: true, contextWindow: 50_000, thinking: true } } };
  assert.deepEqual(modelCaps(p, "deepseek-chat"), { vision: true, thinking: true, contextWindow: 50_000 });
});

test("withModelOverride：和自动一致就删掉", () => {
  assert.deepEqual(withModelOverride({}, "gpt-4o", { vision: true }), {});
  const off = withModelOverride({}, "gpt-4o", { vision: false });
  assert.deepEqual(off, { "gpt-4o": { vision: false } });
  assert.deepEqual(withModelOverride({ modelOverrides: off }, "gpt-4o", { vision: null }), {});
  assert.deepEqual(withModelOverride({}, "deepseek-chat", { contextWindow: 1_000_000 }), {});
  assert.deepEqual(withModelOverride({}, "deepseek-chat", { contextWindow: 64_000 }), { "deepseek-chat": { contextWindow: 64_000 } });
});

test("看图判断跟着模型走，不再依赖服务商名单", () => {
  const p = { models: ["deepseek-chat", "gpt-4o", "glm-4.5v"], visionModels: [] };
  assert.equal(modelSupportsImages(p, "gpt-4o"), true);
  assert.equal(modelSupportsImages(p, "deepseek-chat"), false);
  assert.deepEqual(visionModelsOf(p), ["gpt-4o", "glm-4.5v"]);
  const q = { ...p, modelOverrides: { "deepseek-chat": { vision: true }, "gpt-4o": { vision: false } } };
  assert.deepEqual(visionModelsOf(q), ["deepseek-chat", "glm-4.5v"]);
});

test("思考判断：快照 / 规则优先，手动设置能覆盖", () => {
  assert.equal(isThinkingModel("deepseek-chat"), false);
  assert.equal(isThinkingModel("kimi-k2.5"), true);
  assert.equal(isThinkingModel("gpt-4o-mini"), false);
  // 自动模式：认不出能思考就不发；手动标记能思考就照常发
  const base = { baseUrl: "https://relay.example.com/v1", model: "some-model", level: "high", mode: "auto" };
  assert.deepEqual(buildOpenAICompatThinking(base), {});
  assert.deepEqual(buildOpenAICompatThinking({ ...base, reasoning: true }), { reasoning_effort: "high" });
  assert.deepEqual(buildOpenAICompatThinking({ ...base, model: "o3", reasoning: false }), {});
});
