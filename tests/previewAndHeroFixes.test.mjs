// 开局预览文案、主角概念提取与故事面板展示约束单测
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildSync } from "esbuild";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const bundle = (entry) =>
  buildSync({
    entryPoints: [join(root, entry)],
    bundle: true,
    format: "esm",
    write: false,
    platform: "neutral",
    target: "es2022",
  }).outputFiles[0].text;
const load = async (entry) =>
  import(`data:text/javascript;base64,${Buffer.from(bundle(entry)).toString("base64")}`);

const { STAGES } = await load("src/lib/randomness/stagePool.ts");
const { STAGE_PREVIEW_COPY, BASE_WORLD_FLAVOR, getStagePreviewCopy, describeTopicWorld } = await load(
  "src/lib/stagePreviewCopy.ts",
);
const { extractProtagonistFromSession } = await load("src/lib/protagonistInfo.ts");

const FORBIDDEN_PREVIEW_WORDS = [
  "番茄",
  "起点",
  "巨量引擎",
  "通用底座",
  "核心争夺",
  "潜伏危机",
  "可用筹码",
  "秩序掌权者",
  "资源交易枢纽",
  "情报操盘手",
  "39.7%",
];

test("STAGE_PREVIEW_COPY 覆盖 STAGES 全部舞台且不含内部工程词或调研词", () => {
  for (const stage of STAGES) {
    const copy = STAGE_PREVIEW_COPY[stage.id];
    assert.ok(copy, `STAGE_PREVIEW_COPY 缺少舞台：${stage.id}`);
    assert.ok(copy.intro.length >= 16, `${stage.id} intro 过短`);
    assert.ok(copy.tags.length >= 2, `${stage.id} tags 过少`);
    const resolved = getStagePreviewCopy(stage.id);
    assert.equal(resolved.intro, copy.intro);
  }

  const allPreviewTexts = [
    ...Object.values(STAGE_PREVIEW_COPY).flatMap((c) => [c.intro, ...c.tags]),
    ...Object.values(BASE_WORLD_FLAVOR),
    describeTopicWorld("规则、禁忌与生存解谜。", "modern"),
  ];
  for (const txt of allPreviewTexts) {
    for (const bad of FORBIDDEN_PREVIEW_WORDS) {
      assert.ok(!txt.includes(bad), `预览文案仍包含禁用词「${bad}」：${txt}`);
    }
  }

  const cardSrc = readFileSync(join(root, "src/components/Home/OpeningPreviewCard.tsx"), "utf8");
  for (const bad of FORBIDDEN_PREVIEW_WORDS) {
    assert.ok(!cardSrc.includes(bad), `OpeningPreviewCard.tsx 仍包含禁用词「${bad}」`);
  }
  assert.ok(!cardSrc.includes("stage.basis"), "OpeningPreviewCard.tsx 不应再展示 draw.stage.basis");
});

test("extractProtagonistFromSession 准确解析主角名、性别、视角与导语", () => {
  const hero = extractProtagonistFromSession({
    id: "s1",
    title: "暴雨夜行录",
    genre: "末世",
    systemPrompt: [
      "你正在写一部发生在「现代」中的沉浸式故事。题材是「末世」。",
      "本次开局：停电第一夜。城市突然停电，通讯开始中断，主角听见楼道里传来第一声异常动静。",
      "【叙事规则】你用第二人称「你」来描述用户的角色。",
      "【主角设定】玩家当前扮演的主角名为「程野」，主角性别固定为男性，性格：冷静果断；背景：灾变前是夜班货运调度员。",
    ].join("\n"),
  });
  assert.ok(hero);
  assert.equal(hero.name, "程野");
  assert.equal(hero.genderLabel, "男主");
  assert.equal(hero.perspectiveLabel, "亲历视角");
  assert.equal(hero.worldLabel, "现代");
  assert.equal(hero.genreLabel, "末世");
  assert.match(hero.premise, /夜班货运调度员/);

  const fallback = extractProtagonistFromSession(
    { id: "s2", title: "测试", genre: "古代", systemPrompt: "主角性别固定为女性" },
    "沈微",
  );
  assert.ok(fallback);
  assert.equal(fallback.name, "沈微");
  assert.equal(fallback.genderLabel, "女主");
  assert.equal(fallback.perspectiveLabel, "小说视角");
});

test("StoryPanel 过滤未出场与非主要角色、人物面板完全只读且不泄露敌意、排版仅自由聊天保留", () => {
  const src = readFileSync(join(root, "src/components/Chat/StoryPanel.tsx"), "utf8");
  assert.match(src, /isMainPerson\(p\)\s*&&\s*\(p\.lastSeenTurn\s*>\s*0\s*\|\|\s*p\.firstTurn\s*>\s*0\)/, "必须过滤未出场及非主要角色");
  assert.match(src, /\{isChat\s*&&\s*\(\s*<div className="nx-panel-switch-card">/, "排版开关只能留在自由聊天");
  assert.ok(!src.includes("setPersonTier"), "角色面板必须完全只读，不可修改交流意愿");
  assert.ok(!src.includes("dropPerson"), "角色面板必须完全只读，不可删除角色");
  assert.ok(!src.includes("p.hostility"), "角色面板绝不可暴露隐藏敌意列");
  assert.ok(src.includes("交流意愿"), "角色面板应展示表面交流意愿");
  assert.ok(src.includes('{isChat ? "聊天设定" : "故事档案"}'));
});
