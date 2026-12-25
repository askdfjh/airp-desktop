import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const read = (rel) => readFileSync(resolve(process.cwd(), rel), "utf8");

test("SimpleSettings 与 ReadingSheet 共用主题/字号/阅读字体数据源与标签", () => {
  const simple = read("src/components/Settings/SimpleSettings.tsx");
  const reading = read("src/components/Chat/ReadingSheet.tsx");

  for (const src of [simple, reading]) {
    assert.match(src, /\bTHEME_OPTIONS\b/);
    assert.match(src, /\bFONT_OPTIONS\b/);
    assert.match(src, /\bREADER_FONT_OPTIONS\b/);
    assert.match(src, /\bREPLY_OPTIONS\b/);
    assert.match(src, />主题</);
    assert.match(src, />正文字号</);
    assert.match(src, />阅读字体</);
    assert.match(src, />回复长度</);
  }
  assert.doesNotMatch(reading, />字体</);
  assert.doesNotMatch(reading, />外观</);
  assert.match(reading, /更多设置/);
});

test("GenerationPanel 与 SimpleSettings 统一区分「创作自由度」与「文风预设」", () => {
  const gen = read("src/components/Settings/GenerationPanel.tsx");
  const simple = read("src/components/Settings/SimpleSettings.tsx");
  const help = read("src/components/Settings/HelpPage.tsx");
  assert.doesNotMatch(gen, /READER_FONT_OPTIONS|setReaderFont|正文字体/);
  assert.doesNotMatch(gen, /创作风格/);
  assert.doesNotMatch(simple, /创作风格/);
  assert.doesNotMatch(help, /创作风格/);
  assert.match(gen, /创作自由度/);
  assert.match(gen, /文风预设/);
  assert.match(gen, /文风指令/);
  assert.match(simple, /创作自由度/);
  assert.match(gen, /\bREPLY_OPTIONS\b/);
  assert.match(gen, /\bSTYLE_OPTIONS\b/);
  assert.match(gen, /\bTHINKING_LEVEL_OPTIONS\b/);
  assert.match(gen, /replyLength/);
  assert.match(gen, /creativity/);
  assert.match(gen, /defaultThinkingLevel/);
  assert.match(simple, /defaultThinkingLevel/);
  assert.match(simple, /默认思考档位/);
});

test("PluginsPanel 移除随机世界事件，只保留 3 个核心剧情增强开关与整理提示", () => {
  const plugins = read("src/components/Settings/PluginsPanel.tsx");
  assert.match(plugins, /pacingOn/);
  assert.match(plugins, /peopleOn/);
  assert.match(plugins, /hiddenProgressOn/);
  assert.doesNotMatch(plugins, /randomWorldEventOn|随机世界事件/);
  assert.match(plugins, /场景暗线/);
  assert.match(plugins, /人物与关系/);
});

test("AdvancedSettings 搜索索引与真实面板对齐", () => {
  const adv = read("src/components/Settings/AdvancedSettings.tsx");
  assert.doesNotMatch(adv, /叙事防护|剧情推进|长故事自动整理|"正文字体"|随机世界事件/);
  assert.match(adv, /回复长度 \/ 创作自由度/);
  assert.match(adv, /文风预设 \/ 新建文风预设/);
  assert.match(adv, /叙事节奏 \/ 人物与关系 \/ 场景暗线/);
  assert.match(adv, /整理提示（长故事提醒整理成新卷）/);
  assert.match(adv, /label:\s*"运行日志",\s*tab:\s*"about"/);
  assert.match(adv, /label:\s*"导出诊断信息",\s*tab:\s*"data"/);
});

test("拉取模型列表两个入口均调用 reconcileFetchedModels 清理失效模型", () => {
  const providerCfg = read("src/components/Settings/ProviderConfig.tsx");
  const connect = read("src/services/connectProvider.ts");
  assert.match(providerCfg, /\breconcileFetchedModels\b/);
  assert.match(connect, /\breconcileFetchedModels\b/);
  assert.match(providerCfg, /syncRemovedModelReferences/);
});

test("ReadingSheet 使用单卡布局且 SimpleSettings 使用清晰 5 分组", () => {
  const reading = read("src/components/Chat/ReadingSheet.tsx");
  const simple = read("src/components/Settings/SimpleSettings.tsx");
  assert.match(reading, /nx-readsheet-card/);
  for (const title of ["阅读与外观", "故事体验", "AI 服务", "数据与同步", "动效与更多"]) {
    assert.match(simple, new RegExp(`<h4>${title}</h4>`));
  }
});
