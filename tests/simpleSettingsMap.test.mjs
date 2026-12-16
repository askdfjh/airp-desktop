import { test } from "node:test";
import assert from "node:assert/strict";
import {
  styleStateOf, creativityCustomized, fontStateOf, fontSizeOf,
  CREATIVITY_PARAMS, generationParamsOf, maxTokensOfReplyLength, storyAssistStateOf,
  presetForStory, shouldMigrateStyleScope, readerFontStack, THEME_OPTIONS,
  DEFAULT_THINKING_LEVEL, THINKING_LEVEL_OPTIONS, SIMPLE_THINKING_OPTIONS,
  thinkingLevelLabel, thinkingLevelHint, isSimpleThinkingLevel,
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

test("创作风格只看当前档：平衡未改就显示平衡，不受其他档影响", () => {
  assert.equal(styleStateOf("balanced", BUILTINS, BUILTINS), "balanced");
  assert.equal(styleStateOf("stable", BUILTINS, BUILTINS), "stable");
  const stableChanged = [{ ...BUILTINS[0], temperature: 0.2 }, BUILTINS[1], BUILTINS[2]];
  assert.equal(styleStateOf("balanced", stableChanged, BUILTINS), "balanced");
  assert.equal(creativityCustomized("balanced", stableChanged, BUILTINS), false);
});

test("当前档的温度或 Top P 被改过才显示自定义，改回后恢复", () => {
  const changed = [BUILTINS[0], { ...BUILTINS[1], temperature: 0.2 }, BUILTINS[2]];
  assert.equal(creativityCustomized("balanced", changed, BUILTINS), true);
  assert.equal(styleStateOf("balanced", changed, BUILTINS), "custom");
  assert.equal(styleStateOf("balanced", BUILTINS, BUILTINS), "balanced");
});

test("创作风格参数：稳定/平衡/天马行空只覆盖温度与 Top P", () => {
  assert.deepEqual(CREATIVITY_PARAMS.stable, { temperature: 0.6, topP: 0.9 });
  assert.deepEqual(CREATIVITY_PARAMS.balanced, { temperature: 0.9, topP: 0.95 });
  assert.deepEqual(CREATIVITY_PARAMS.creative, { temperature: 1.0, topP: 0.98 });
});

test("发送参数：简洁界面用创作风格覆盖温度/TopP，但保留故事文风的其余参数", () => {
  const storyPreset = preset("player-control", {
    temperature: 0.77,
    topP: 0.88,
    topK: 40,
    presencePenalty: 0.1,
  });
  const params = generationParamsOf({
    uiMode: "simple",
    creativity: "creative",
    replyLength: "medium",
    preset: storyPreset,
    isBlank: false,
  });
  assert.equal(params.temperature, 1.0, "创作风格覆盖温度");
  assert.equal(params.top_p, 0.98, "创作风格覆盖 Top P");
  assert.equal(params.top_k, 40, "文风预设的其他参数保留");
  assert.equal(params.presence_penalty, 0.1);
  assert.equal(params.max_tokens, undefined, "适中不限 token");
});

test("发送参数：只有短文设 1024 上限；经典界面不追加回复长度上限", () => {
  const p = preset("balanced");
  const short = generationParamsOf({ uiMode: "simple", creativity: "balanced", replyLength: "short", preset: p, isBlank: false });
  assert.equal(short.max_tokens, 1024);
  const long = generationParamsOf({ uiMode: "simple", creativity: "balanced", replyLength: "long", preset: p, isBlank: false });
  assert.equal(long.max_tokens, undefined);
  const classic = generationParamsOf({ uiMode: "classic", creativity: "balanced", replyLength: "short", preset: p, isBlank: false });
  assert.equal(classic.max_tokens, undefined);
  assert.equal(classic.temperature, p.temperature, "经典界面沿用预设温度");
});

test("发送参数：经典与简洁同源——故事显式文风优先，未绑定才用全局", () => {
  const story = preset("player-control", { temperature: 0.7, topP: 0.85 });
  const global = preset("balanced", { temperature: 0.95, topP: 0.98 });
  assert.equal(presetForStory(story, global)?.id, "player-control");
  assert.equal(presetForStory(undefined, global)?.id, "balanced");

  const classic = generationParamsOf({
    uiMode: "classic",
    creativity: "balanced",
    replyLength: "medium",
    preset: presetForStory(story, global),
    isBlank: false,
  });
  assert.equal(classic.temperature, 0.7, "经典界面也应使用故事预设的温度");
  assert.equal(classic.top_p, 0.85);
});

test("升级迁移：只在简洁界面执行，经典界面保留用户全局文风", () => {
  assert.equal(shouldMigrateStyleScope("simple"), true);
  assert.equal(shouldMigrateStyleScope("classic"), false);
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

test("剧情助手：全开=开，全关=关，单独关掉一个=部分开启（含 peopleOn）", () => {
  assert.equal(storyAssistStateOf({ storyAssistOn: true, pacingOn: true, hiddenProgressOn: true }), "on");
  assert.equal(storyAssistStateOf({ storyAssistOn: false, pacingOn: false, hiddenProgressOn: false }), "off");
  assert.equal(storyAssistStateOf({ storyAssistOn: true, pacingOn: true, hiddenProgressOn: false }), "partial");
  assert.equal(storyAssistStateOf({ pacingOn: true, peopleOn: true, hiddenProgressOn: true }), "on");
  assert.equal(storyAssistStateOf({ pacingOn: true, peopleOn: false, hiddenProgressOn: true }), "partial");
  assert.equal(storyAssistStateOf({ pacingOn: false, peopleOn: true, hiddenProgressOn: false }), "partial");
  assert.equal(storyAssistStateOf({ pacingOn: false, peopleOn: false, hiddenProgressOn: false }), "off");
});

test("主题选项顺序与字体栈一致", () => {
  assert.deepEqual(
    THEME_OPTIONS.map((o) => o.id),
    ["system", "light", "dark"],
  );
  assert.equal(readerFontStack("system"), "var(--font)");
  assert.match(readerFontStack("serif"), /Songti|Serif|SimSun/);
  assert.match(readerFontStack("kai"), /Kaiti|KaiTi|楷体/);
});

test("发送参数：简洁模式传入 presets 时使用高级设置调过的温度与 Top P", () => {
  const storyPreset = preset("roleplay", { temperature: 1.0, topP: 0.95, topK: 50 });
  const customizedPresets = [
    preset("stable", { temperature: 0.6, topP: 0.9 }),
    preset("balanced", { temperature: 0.42, topP: 0.77 }),
    preset("creative", { temperature: 1.0, topP: 0.98 }),
  ];
  const params = generationParamsOf({
    uiMode: "simple",
    creativity: "balanced",
    replyLength: "medium",
    preset: storyPreset,
    styleBlank: false,
    presets: customizedPresets,
  });
  assert.equal(params.temperature, 0.42);
  assert.equal(params.top_p, 0.77);
  assert.equal(params.top_k, 50);
});

test("默认思考档位：默认值为 low，简洁档位 5 档、全档位 7 档", () => {
  assert.equal(DEFAULT_THINKING_LEVEL, "low");
  assert.equal(THINKING_LEVEL_OPTIONS.length, 7);
  assert.deepEqual(
    SIMPLE_THINKING_OPTIONS.map((o) => o.id),
    ["off", "low", "medium", "high", "auto"],
  );
  assert.equal(thinkingLevelLabel("low"), "低");
  assert.equal(thinkingLevelLabel("xhigh"), "很高");
  assert.match(thinkingLevelHint("low"), /轻度思考/);
  assert.equal(isSimpleThinkingLevel("low"), true);
  assert.equal(isSimpleThinkingLevel("xhigh"), false);
  assert.equal(isSimpleThinkingLevel("max"), false);
});

test("创作风格自动档：沿用故事自身绑定的文风预设温度与 Top P，且不判为自定义", () => {
  const suspense = preset("stable", { temperature: 0.6, topP: 0.9, topK: 20 });
  const params = generationParamsOf({
    uiMode: "simple",
    creativity: "auto",
    replyLength: "medium",
    preset: suspense,
    styleBlank: false,
    presets: BUILTINS,
  });
  assert.equal(params.temperature, 0.6);
  assert.equal(params.top_p, 0.9);
  assert.equal(params.top_k, 20);
  assert.equal(creativityCustomized("auto", BUILTINS, BUILTINS), false);
  assert.equal(styleStateOf("auto", BUILTINS, BUILTINS), "auto");
});
