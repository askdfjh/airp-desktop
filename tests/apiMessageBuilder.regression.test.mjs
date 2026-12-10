import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildFor, CASES } from "./helpers/builderFixture.mjs";

const fixturesDir = join(dirname(fileURLToPath(import.meta.url)), "fixtures");

// 每批都跑：五种会话形态的请求组装结果必须一字不差。
// 前三种是 U1 的旧会话（冒险 / 空白 / 空白+排版），后两种是 0.3.5 之后的新形态
// （故事 + 文风空白、聊天 + 挂底座），补自 REWORK 回执里说没覆盖的部分。
for (const name of CASES) {
  test(`buildApiMessageList 回归快照：${name}`, async () => {
    const actual = await buildFor(name);
    const expected = JSON.parse(readFileSync(join(fixturesDir, `builder-${name}.json`), "utf8"));
    assert.deepEqual(actual, expected);
  });
}

const allContent = (list) => list.map((m) => m.content).join("\n");

// 计划第 1 节：故事 + 文风空白 —— 底座与排版都还在，只少了文风与回复长度
test("故事 + 文风空白：有规则书与输出要求，没有文风块和回复长度", async () => {
  const list = await buildFor("adventureBlankStyle");
  const text = allContent(list);
  assert.match(text, /此界修行分炼气、筑基、金丹三层。/, "规则书条目应在请求里");
  assert.match(text, /【输出要求】/, "故事应有输出要求");
  // 0.3.6：叙事防护 / 剧情推进整段删除，只留一条硬规则
  assert.doesNotMatch(text, /【叙事护栏/, "旧叙事防护应已删除");
  assert.doesNotMatch(text, /【剧情推进/, "旧剧情推进应已删除");
  assert.match(text, /不替玩家角色做决定和行动。/, "应保留这一条硬规则");
  assert.doesNotMatch(text, /冷静克制，短句为主。/, "文风空白不应注入文风");
  assert.doesNotMatch(text, /这条是关掉的。/);
  assert.doesNotMatch(text, /旁白多用环境描写。/, "关掉 / 空白的文风块都不该出现");
  assert.doesNotMatch(text, /回复长度/, "文风空白不应追加回复长度指令");
});

// 计划第 1 节：聊天 + 挂底座 —— 只有规则书，没有任何「故事才有的」块
test("聊天 + 挂底座：有规则书，没有输出要求 / 本轮提示", async () => {
  const list = await buildFor("chatWithBase");
  const text = allContent(list);
  assert.match(text, /此界修行分炼气、筑基、金丹三层。/, "挂了底座就该注入规则书");
  assert.doesNotMatch(text, /【输出要求】/);
  assert.doesNotMatch(text, /【叙事护栏/);
  assert.doesNotMatch(text, /【当前场景】/);
  assert.doesNotMatch(text, /【幕后动向/);
});
