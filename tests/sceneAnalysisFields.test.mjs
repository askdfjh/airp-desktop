import { test } from "node:test";
import assert from "node:assert/strict";
import { buildAnalyzePrompt, parseSceneAnalysis } from "../src/lib/sceneAnalyzer.ts";

const json = (o) => JSON.stringify(o);

test("场景分析新增 tension / cast / arcResolved", () => {
  const a = parseSceneAnalysis(json({
    location: "坊市东口",
    characters: "柳三、沈嬷嬷",
    tension: 3,
    cast: [
      { name: "柳三", toward: "yield" },
      { name: "沈嬷嬷（府里老人）", toward: "hold" },
    ],
    arcResolved: false,
    suggestions: ["去茶棚坐坐"],
  }));
  assert.equal(a.tension, 3);
  assert.deepEqual(a.cast, [
    { name: "柳三", toward: "yield" },
    { name: "沈嬷嬷", toward: "hold" },
  ]);
  assert.equal(a.arcResolved, undefined);
});

test("tension 缺失 / 字符串数字 / 越界", () => {
  assert.equal(parseSceneAnalysis(json({ suggestions: [] })).tension, undefined);
  assert.equal(parseSceneAnalysis(json({ tension: "7" })).tension, 7);
  assert.equal(parseSceneAnalysis(json({ tension: 12 })).tension, 10);
  assert.equal(parseSceneAnalysis(json({ tension: -3 })).tension, 0);
  assert.equal(parseSceneAnalysis(json({ tension: "高" })).tension, undefined);
});

test("cast 容错：toward 非法值按 none，空名字丢掉，最多 6 个", () => {
  const a = parseSceneAnalysis(json({
    cast: [
      { name: "柳三", toward: "发火" },
      { name: "  " },
      { name: "甲" }, { name: "乙" }, { name: "丙" }, { name: "丁" }, { name: "戊" }, { name: "己" },
    ],
  }));
  assert.equal(a.cast.length, 6);
  assert.deepEqual(a.cast[0], { name: "柳三", toward: "none" });
  assert.ok(a.cast.every((c) => c.name));
});

test("arcResolved 只有显式 true 才算", () => {
  assert.equal(parseSceneAnalysis(json({ arcResolved: true })).arcResolved, true);
  assert.equal(parseSceneAnalysis(json({ arcResolved: "true" })).arcResolved, undefined);
  assert.equal(parseSceneAnalysis(json({ arcResolved: false })).arcResolved, undefined);
});

test("R22：cast 写成字符串数组也收（toward 记 none）", () => {
  const a = parseSceneAnalysis(json({ cast: ["岑锐", " 卫昭 ", "岑锐"] }));
  assert.deepEqual(a.cast, [
    { name: "岑锐", toward: "none" },
    { name: "卫昭", toward: "none" },
  ]);
});

test("R22：cast 的键写成中文 / 名字→姿态对象都能读", () => {
  const cn = parseSceneAnalysis(json({
    cast: [
      { 名字: "岑锐", 态度: "让步" },
      { 人物: "卫昭", 对主角: "坚持" },
      { name: "执事", toward: "发火" },
    ],
  }));
  assert.deepEqual(cn.cast, [
    { name: "岑锐", toward: "yield" },
    { name: "卫昭", toward: "hold" },
    { name: "执事", toward: "none" },
  ]);
  const map = parseSceneAnalysis(json({ cast: { 岑锐: "yield", 卫昭: "hold" } }));
  assert.deepEqual(map.cast, [
    { name: "岑锐", toward: "yield" },
    { name: "卫昭", toward: "hold" },
  ]);
});

test("分析提示词里带 tension 刻度、cast 说明与 800 token 上限", () => {
  const p = buildAnalyzePrompt("正文", undefined, true, false);
  assert.match(p, /"tension"/);
  assert.match(p, /0 日常、3 小麻烦、5 明确冲突、7 生死或决裂、10 决战/);
  assert.match(p, /"cast"/);
  assert.match(p, /yield = 顺着主角/);
  assert.match(p, /"arcResolved"/);
  assert.match(p, /800 token/);
});

test("R46 有卷纲时提示词带【本卷主线】目标/对手/地点原文；无卷纲时不出现", () => {
  const arc = { goal: "查清矿山账册被谁抽换", antagonist: "霍长史", place: "青芜城北的旧石桥" };
  const withArc = buildAnalyzePrompt("正文", undefined, true, false, true, arc);
  assert.ok(withArc.includes("【本卷主线】"));
  assert.ok(withArc.includes("查清矿山账册被谁抽换"));
  assert.ok(withArc.includes("霍长史"));
  assert.ok(withArc.includes("青芜城北的旧石桥"));
  assert.ok(withArc.includes("只有主角主动去做跟【本卷主线】有关的事才算 true"));
  assert.ok(withArc.includes("只要主角避开、无视或拒绝，就算 false"));
  assert.ok(withArc.indexOf("【本卷主线】") < withArc.indexOf('"chapterTitle"'));
  const noAntArc = buildAnalyzePrompt("正文", undefined, true, false, true, { goal: "在调动前说清心意", antagonist: "", place: "临江旧书店" });
  assert.ok(noAntArc.includes("【本卷主线】在调动前说清心意；主线地点：临江旧书店"));
  assert.ok(!noAntArc.includes("对手：；"), "无对手时不应拼出空的对手字段");
  const without = buildAnalyzePrompt("正文", undefined, true, false);
  assert.ok(!without.includes("【本卷主线】"));
});
