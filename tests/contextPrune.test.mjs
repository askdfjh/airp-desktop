import { test } from "node:test";
import assert from "node:assert/strict";
import { pickCollapsibleToolIds, toolPlaceholder, textOverlapRatio } from "../src/lib/contextPrune.ts";

const msg = (id, role, content = "", toolName) => ({ id, role, content, toolName });

test("工具结果不超过保留数时不折叠", () => {
  const list = [msg("t1", "tool", "a"), msg("t2", "tool", "b")];
  assert.deepEqual(pickCollapsibleToolIds(list, 2), []);
});

test("只保留最近 N 条工具结果，其余折叠", () => {
  const list = [msg("t1", "tool", "a"), msg("t2", "tool", "b"), msg("t3", "tool", "c")];
  assert.deepEqual(pickCollapsibleToolIds(list, 2), ["t1"]);
  assert.deepEqual(pickCollapsibleToolIds(list, 1), ["t1", "t2"]);
});

test("非 tool 消息不参与折叠", () => {
  const list = [msg("u1", "user", "x"), msg("t1", "tool", "a"), msg("a1", "assistant", "y")];
  assert.deepEqual(pickCollapsibleToolIds(list, 0), ["t1"]);
});

test("占位文本保留工具名与原文长度", () => {
  const text = toolPlaceholder(msg("t1", "tool", "一二三四五", "web_search"));
  assert.match(text, /web_search/);
  assert.match(text, /5 字/);
});

test("重叠率：完全相同为 1", () => {
  const a = "他站在城南的旧桥上，看着河水慢慢涨起来。";
  assert.equal(textOverlapRatio(a, a), 1);
});

test("重叠率：完全不同接近 0", () => {
  const a = "他站在城南的旧桥上，看着河水慢慢涨起来。";
  const b = "星舰引擎熄火之后，整片舷窗外只剩下沉默的黑色。";
  assert.ok(textOverlapRatio(a, b) < 0.1);
});

test("重叠率对短文本不除零", () => {
  assert.equal(textOverlapRatio("", ""), 0);
  assert.equal(textOverlapRatio("abc", ""), 0);
});

test("递归摘要场景：父卷档案已并入当前卷时判定为重复", () => {
  const parent = "沈砚秋在码头遇见旧识，得知货船三日后离港。";
  const current = [
    "【当前局势】码头风声渐紧。",
    `【前情】${parent}`,
    "【未解伏笔】货船为何三日后离港。",
  ].join("\n");
  // 父卷原文被当前卷档案整段包含 → 重叠率高，应跳过注入
  assert.ok(textOverlapRatio(current, parent) >= 0.6);
});

test("首卷世界观与当前卷差异大时不判为重复", () => {
  const first = "北境长年积雪，铁炉城的铸剑师以冷锻闻名，主角出身铁匠铺。";
  const current = "沈砚秋已到江南，正在追查漕运账册的缺口。";
  assert.ok(textOverlapRatio(current, first) < 0.6);
});
