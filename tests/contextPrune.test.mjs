import { test } from "node:test";
import assert from "node:assert/strict";
import { pickCollapsibleToolIds, toolPlaceholder, textOverlapRatio, dedupeParagraphs } from "../src/lib/contextPrune.ts";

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

test("段落去重：已并入当前卷的段落丢弃，只补新段落", () => {
  const first = [
    "【世界设定】北境长年积雪，铁炉城的铸剑师以冷锻闻名。",
    "【主角出身】沈砚秋是铁匠铺学徒，靠替人修剑糊口。",
    "【未解伏笔】冷锻秘法最后一页被人撕走，去向不明。",
  ].join("\n");
  const current = [
    "【当前局势】沈砚秋已抵达江南，追查漕运账册。",
    "【世界设定】北境长年积雪，铁炉城的铸剑师以冷锻闻名。",
  ].join("\n");
  const extra = dedupeParagraphs(first, current);
  assert.ok(!extra.includes("【世界设定】"));
  assert.ok(extra.includes("【主角出身】"));
  assert.ok(extra.includes("【未解伏笔】"));
});

test("段落去重：全部已被覆盖时返回空串（调用方据此跳过注入）", () => {
  const first = "【世界设定】北境长年积雪。\n【主角出身】沈砚秋是铁匠铺学徒。";
  const current = "【当前局势】已到江南。\n【世界设定】北境长年积雪。\n【主角出身】沈砚秋是铁匠铺学徒。";
  assert.equal(dedupeParagraphs(first, current).trim(), "");
});

test("段落去重：完全不同时原样保留", () => {
  const first = "【世界设定】星舰引擎靠冷聚变驱动。\n【主角出身】黎舟是维修舱技工。";
  const current = "【当前局势】船坞里有人暗中改动导航记录。";
  const extra = dedupeParagraphs(first, current);
  assert.equal(extra.split("\n").length, 2);
});

test("段落去重：重合度高但明显更长时保留（被摘要磨掉的细节是增量）", () => {
  // 重叠率约 0.75（≥0.6），但首卷 28 字 vs 当前卷 18 字，超过 1.2 倍余量
  const first = "【规则】夜间宵禁，擅闯者按盗匪论处，除非持有巡夜的铜牌。";
  const current = "【规则】夜间宵禁，擅闯者按盗匪论处。";
  const extra = dedupeParagraphs(first, current);
  assert.ok(extra.includes("巡夜的铜牌"));
});

test("段落去重：空输入不抛错", () => {
  assert.equal(dedupeParagraphs("", "任意内容"), "");
  assert.equal(dedupeParagraphs("   \n  ", "任意内容"), "");
});

test("段落去重：多卷场景下首卷设定只保留当前卷缺失部分", () => {
  const first = [
    "【世界设定】铁炉城靠冷锻立城，冬季长达七个月。",
    "【开局人物】守巷人老槐负责传递消息，只认铜钱不认人。",
    "【未解伏笔】地窖里的旧账本记着一笔无人认领的军械。",
  ].join("\n");
  // 第 3 卷的档案：世界设定已被逐层摘要保留，开局人物被磨掉，伏笔仍在
  const current = [
    "【当前局势】漕运案牵出军械走私。",
    "【世界设定】铁炉城靠冷锻立城，冬季长达七个月。",
    "【未解伏笔】地窖里的旧账本记着一笔无人认领的军械。",
  ].join("\n");
  const extra = dedupeParagraphs(first, current);
  assert.ok(extra.includes("守巷人老槐"));
  assert.ok(!extra.includes("冬季长达七个月"));
  assert.ok(!extra.includes("军械")); // 伏笔段落已被覆盖
});
