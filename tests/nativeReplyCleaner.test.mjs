import { test } from "node:test";
import assert from "node:assert/strict";
import { createNativeReplyCleaner, normalizeNativeReply } from "../src/lib/nativeReplyCleaner.ts";

test("剥离 game 标签并保留正文", () => {
  assert.equal(normalizeNativeReply("<game>第一段</game><game>第二段</game>"), "第一段第二段");
});

test("丢弃摘要、选项、留言和思考块", () => {
  const input = "<game>正文<summary>摘要</summary>中段<options>1. A\n2. B</options>后续<comment>留言</comment>结尾<think_nya>思考</think_nya></game>";
  assert.equal(normalizeNativeReply(input), "正文中段后续结尾");
  assert.equal(normalizeNativeReply("<summary>只有摘要</summary><options>只有选项</options>"), "");
});

test("逐字符流式分块与一次性清洗结果一致", () => {
  const input = "开头<game>正文<summary>跨块摘要</summary>后续<think_nya>隐藏</think_nya>结尾</game>";
  const cleaner = createNativeReplyCleaner();
  let output = "";
  for (const char of input) output += cleaner.push(char);
  output += cleaner.finish();
  assert.equal(output, normalizeNativeReply(input));
  assert.equal(output, "开头正文后续结尾");
});

test("普通小于号、Markdown 和未知 HTML 不被破坏", () => {
  const input = "数学 1 < 2，且 3 > 1。<span>保留</span> **加粗** <game>正文</game>";
  assert.equal(normalizeNativeReply(input), "数学 1 < 2，且 3 > 1。<span>保留</span> **加粗** 正文");
});

test("未闭合的丢弃块不会泄漏到正文", () => {
  assert.equal(normalizeNativeReply("<game>可见<summary>未闭合摘要"), "可见");
});

test("截断的 game 开始标签按普通文本处理", () => {
  assert.equal(normalizeNativeReply("正文<gam"), "正文<gam");
});

test("标签大小写不敏感", () => {
  assert.equal(normalizeNativeReply("<GAME>正文<Summary>摘要</SUMMARY>后续</GAME>"), "正文后续");
});

test("reset 清空跨块状态", () => {
  const cleaner = createNativeReplyCleaner();
  assert.equal(cleaner.push("<game>第一段<summary>"), "第一段");
  cleaner.reset();
  assert.equal(cleaner.push("第二段</summary>") + cleaner.finish(), "第二段");
});
