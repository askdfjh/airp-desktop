import { test } from "node:test";
import assert from "node:assert/strict";
import {
  isSystemLine,
  escapeNovelMarkers,
  remarkNovelSystemLines,
  remarkSoftBreaks,
  splitStreamBlocks,
} from "../src/lib/markdown/novelPlugins.ts";

/** 造一个最小 mdast 段落：纯文本 */
const para = (value) => ({ type: "paragraph", children: [{ type: "text", value }] });

test("系统播报行：整行被 [] 包住才算，允许被反引号包着", () => {
  assert.equal(isSystemLine("[距副本开启：00:03:00]"), true);
  assert.equal(isSystemLine("  `[系统播报]`  "), true);
  assert.equal(isSystemLine("[不是整行]后面还有字"), false);
  assert.equal(isSystemLine("[]"), false);
  assert.equal(isSystemLine("普通旁白"), false);
});

test("系统播报行插件：连续多行合成一块，其余仍是段落", () => {
  const tree = {
    type: "root",
    children: [para("天色暗下来。\n[第 2 章 开始]\n[距副本开启：00:03:00]\n他推开门。")],
  };
  remarkNovelSystemLines()(tree);
  assert.equal(tree.children.length, 3);
  assert.equal(tree.children[0].children[0].value, "天色暗下来。");
  const block = tree.children[1];
  assert.equal(block.data.hName, "div");
  assert.deepEqual(block.data.hProperties.className, ["nx-novel-sys"]);
  assert.equal(block.children.length, 2);
  assert.equal(block.children[0].children[0].value, "[第 2 章 开始]");
  assert.equal(block.children[1].data.hName, "span");
  assert.equal(tree.children[2].children[0].value, "他推开门。");
});

test("系统播报行插件：单独一行的播报也成块（没有换行的段落）", () => {
  const tree = { type: "root", children: [para("[系统播报：夜色已深]")] };
  remarkNovelSystemLines()(tree);
  assert.equal(tree.children.length, 1);
  assert.equal(tree.children[0].data.hName, "div");
  assert.equal(tree.children[0].children[0].children[0].value, "[系统播报：夜色已深]");
});

test("系统播报行插件：没有播报行的段落原样不动", () => {
  const tree = { type: "root", children: [para("第一行\n第二行")] };
  remarkNovelSystemLines()(tree);
  assert.equal(tree.children.length, 1);
  assert.equal(tree.children[0].children[0].value, "第一行\n第二行");
});

test("novel 转义：编号行 / 行首 - * / 单独分割线 / 行首 # 都按原文显示", () => {
  const text = ["1. 先去破庙", "2、再找粮站", "- 铜钱三枚", "* 破碗一只", "---", "***", "# 第一章", "*动作*（斜体照常）", "**加粗**照常"].join("\n");
  const out = escapeNovelMarkers(text).split("\n");
  assert.equal(out[0], "1\\. 先去破庙");
  assert.equal(out[1], "2、再找粮站"); // 中文顿号本来就不是列表，不动
  assert.equal(out[2], "\\- 铜钱三枚");
  assert.equal(out[3], "\\* 破碗一只");
  assert.equal(out[4], "\\---");
  assert.equal(out[5], "\\***");
  assert.equal(out[6], "\\# 第一章");
  assert.equal(out[7], "*动作*（斜体照常）");
  assert.equal(out[8], "**加粗**照常");
});

test("novel 转义：代码围栏内部不动", () => {
  const text = ["```md", "# 标题", "1. 一步", "```", "# 正文标题"].join("\n");
  const out = escapeNovelMarkers(text).split("\n");
  assert.equal(out[1], "# 标题");
  assert.equal(out[2], "1. 一步");
  assert.equal(out[4], "\\# 正文标题");
});

test("单换行插件：段落里的换行变成 <br>，代码里的换行不动", () => {
  const tree = {
    type: "root",
    children: [
      para("第一句\n第二句"),
      { type: "code", lang: "js", value: "a\nb" },
    ],
  };
  remarkSoftBreaks()(tree);
  const kids = tree.children[0].children;
  assert.deepEqual(
    kids.map((k) => k.type + (k.value ? `:${k.value}` : "")),
    ["text:第一句", "break", "text:第二句"]
  );
  // code 节点只有 value，没有 children，不受影响
  assert.equal(tree.children[1].children, undefined);
  assert.equal(tree.children[1].value, "a\nb");
});

test("流式切块：按空行切，最后一块算还在写", () => {
  const blocks = splitStreamBlocks("第一段\n第二行\n\n第二段\n\n第三段");
  assert.equal(blocks.length, 3);
  assert.deepEqual(
    blocks.map((b) => b.text),
    ["第一段\n第二行", "第二段", "第三段"]
  );
  assert.deepEqual(
    blocks.map((b) => b.live),
    [false, false, true]
  );
});

test("流式切块：代码围栏里的空行不切块；未闭合的围栏标成纯文本", () => {
  const closed = splitStreamBlocks("说明\n\n```js\nconst a = 1;\n\nconst b = 2;\n```\n\n结尾");
  assert.equal(closed.length, 3);
  assert.equal(closed[1].text.includes("const b = 2;"), true);
  assert.equal(closed[1].unclosedFence, false);

  const open = splitStreamBlocks("说明\n\n```js\nconst a = 1;");
  assert.equal(open.length, 2);
  assert.equal(open[1].unclosedFence, true);
});
