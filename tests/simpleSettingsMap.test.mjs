import { test } from "node:test";
import assert from "node:assert/strict";
import {
  styleStateOf, customizedStyleIds, fontStateOf, fontSizeOf,
  maxTokensOfReplyLength, storyAssistStateOf,
} from "../src/lib/simpleSettingsMap.ts";

function preset(id, over = {}) {
  return {
    id,
    name: id,
    description: "",
    temperature: 0.9,
    topP: 0.95,
    topK: 40,
    minP: 0.05,
    presencePenalty: 0,
    frequencyPenalty: 0.3,
    maxTokens: 0,
    outputStyle: "x",
    isBuiltin: true,
    ...over,
  };
}

const BUILTINS = [preset("stable"), preset("balanced"), preset("creative")];

test("三档预设未改动时，按 activePresetId 显示对应档位", () => {
  assert.equal(styleStateOf("balanced", BUILTINS, BUILTINS), "balanced");
  assert.equal(styleStateOf("stable", BUILTINS, BUILTINS), "stable");
});

test("当前是其他预设（如沉浸扮演）显示自定义", () => {
  assert.equal(styleStateOf("roleplay", BUILTINS, BUILTINS), "custom");
});

test("高级设置改过任一内置参数后显示自定义，改回后恢复", () => {
  const changed = [{ ...BUILTINS[0], temperature: 0.2 }, BUILTINS[1], BUILTINS[2]];
  assert.deepEqual(customizedStyleIds(changed, BUILTINS), ["stable"]);
  assert.equal(styleStateOf("balanced", changed, BUILTINS), "custom");
  assert.equal(styleStateOf("balanced", BUILTINS, BUILTINS), "balanced");
});

test("字号：小/中/大映射到 sm/md/lg，xs/xl 显示自定义", () => {
  assert.equal(fontStateOf("sm"), "small");
  assert.equal(fontStateOf("md"), "medium");
  assert.equal(fontStateOf("lg"), "large");
  assert.equal(fontStateOf("xs"), "custom");
  assert.equal(fontStateOf("xl"), "custom");
  assert.equal(fontSizeOf("large"), "lg");
});

test("回复长度：只在“短”设 1024 上限，适中/长不设上限", () => {
  assert.equal(maxTokensOfReplyLength("short"), 1024);
  assert.equal(maxTokensOfReplyLength("medium"), undefined);
  assert.equal(maxTokensOfReplyLength("long"), undefined);
});

test("剧情助手：全开=开，全关=关，单独关掉一个=部分开启", () => {
  assert.equal(storyAssistStateOf({ storyAssistOn: true, narrativeGuardOn: true, progressionGuardOn: true, hiddenProgressOn: true }), "on");
  assert.equal(storyAssistStateOf({ storyAssistOn: false, narrativeGuardOn: false, progressionGuardOn: false, hiddenProgressOn: false }), "off");
  assert.equal(storyAssistStateOf({ storyAssistOn: true, narrativeGuardOn: true, progressionGuardOn: true, hiddenProgressOn: false }), "partial");
});
