// providerStore v0 → v1：persist 传进来的是内层 state，迁移结果也必须保持扁平
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSync } from "esbuild";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = buildSync({
  stdin: {
    contents: `export { migrateProviderState } from "./src/stores/providerMigration.ts";`,
    resolveDir: root,
    sourcefile: "entry.ts",
    loader: "ts",
  },
  bundle: true,
  format: "esm",
  write: false,
  platform: "neutral",
  target: "es2022",
  tsconfig: join(root, "tsconfig.json"),
});
const code = out.outputFiles[0].text;
const mod = await import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`);
const { migrateProviderState } = mod;

test("v0 → v1：保留 providers，移除 supportsImages，按模型名推断 visionModels", () => {
  const v0 = {
    providers: [
      {
        id: "p1",
        name: "GEMINI",
        type: "gemini",
        apiKey: "sk-keep",
        baseUrl: "https://example.com/v1",
        models: ["gemini-2.5-pro", "deepseek-v4-flash"],
        supportsImages: true,
        visionModels: ["deepseek-v4-flash"],
      },
      {
        id: "p2",
        name: "本地",
        type: "openai",
        apiKey: "",
        baseUrl: "http://127.0.0.1:1234/v1",
        models: ["deepseek-v4-flash"],
        supportsImages: true,
      },
    ],
    activeProviderId: "p1",
    activeModel: "gemini-2.5-pro",
    enabledProviders: { p1: true, p2: false },
  };

  const next = migrateProviderState(v0);

  assert.equal(next.providers.length, 2);
  assert.deepEqual(next.providers.map((p) => p.id), ["p1", "p2"]);
  assert.equal(next.providers[0].name, "GEMINI");
  assert.equal(next.providers[0].apiKey, "sk-keep");
  assert.equal(next.providers[0].baseUrl, "https://example.com/v1");
  assert.deepEqual(next.providers[0].models, ["gemini-2.5-pro", "deepseek-v4-flash"]);
  assert.deepEqual(next.providers[0].visionModels, ["gemini-2.5-pro"]);
  assert.equal(next.providers[0].supportsImages, undefined);
  assert.deepEqual(next.providers[1].visionModels, []);
  assert.equal(next.providers[1].supportsImages, undefined);
  assert.equal(next.activeProviderId, "p1");
  assert.equal(next.activeModel, "gemini-2.5-pro");
  assert.deepEqual(next.enabledProviders, { p1: true, p2: false });
  assert.equal(next.state, undefined);
  assert.equal(next.version, undefined);
});

test("空值 / 非数组 providers 不抛错，回退为空数组", () => {
  assert.deepEqual(migrateProviderState(undefined).providers, []);
  assert.deepEqual(migrateProviderState({ providers: "bad" }).providers, []);
});
