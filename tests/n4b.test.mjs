import { test } from "node:test";
import assert from "node:assert/strict";
import {
  appendVolume,
  buildVolumeRecord,
  continuationStoryArc,
  parseArchiveWithVolume,
  readVolumeDraft,
  splitArchiveReply,
  UNFINISHED_ENDING,
} from "../src/lib/storyArc.ts";
import { applyCardThoughts, cleanGenericPeopleWithCards, filterBaselineCards, makePerson } from "../src/lib/people.ts";
import { fallbackExtractBySceneFields } from "../src/lib/characterExtract.ts";
import { defaultPacing } from "../src/lib/pacing.ts";
import * as compressModule from "../src/services/contextCompress.ts";

const { compressHintFor, maybePromptCompress, REMIND_COOLDOWN_MS } = compressModule;
const { useUIStore } = await import("../src/stores/uiStore.ts");
const { useSessionStore } = await import("../src/stores/sessionStore.ts");
const { useProviderStore } = await import("../src/stores/providerStore.ts");

/* ---------- B1：档案输出切分 + 卷记录 ---------- */

const body = "【当前局势】\n山门被围。\n【角色现状】\n谢无咎：守在山门。\n【关键事件】\n1. 夜袭。\n【未解伏笔】\n谁走漏了消息？";

test("B1 档案正文与卷记录 JSON 分开：JSON 不进档案", () => {
  const raw =
    body +
    '\n{"goal":"守住山门","antagonists":["柳含章"],"places":["山门","后山"],"climax":"夜袭山门","ending":"未完","unfinished":"谁走漏了消息"}';
  const { archive, volume, parsed } = parseArchiveWithVolume(raw, { no: 2, resolved: false });
  assert.equal(parsed, true);
  assert.equal(archive, body);
  assert.equal(volume.no, 2);
  assert.equal(volume.goal, "守住山门");
  assert.deepEqual(volume.antagonists, ["柳含章"]);
  assert.deepEqual(volume.places, ["山门", "后山"]);
  assert.equal(volume.climax, "夜袭山门");
  assert.equal(volume.ending, "未完");
  assert.equal(volume.unfinished, "谁走漏了消息");
});

test("B1 中文键名与 markdown 代码块都能解析", () => {
  const raw =
    body +
    '\n```json\n{"本卷目标":"查清身世","对手":["裴照野"],"地点":["药堂"],"高潮":"药堂对峙","结局":"未完","未解决主线":"母亲的死因"}\n```';
  const { archive, volume, parsed } = parseArchiveWithVolume(raw, { no: 3, resolved: false });
  assert.equal(parsed, true);
  assert.equal(archive, body);
  assert.equal(volume.goal, "查清身世");
  assert.deepEqual(volume.antagonists, ["裴照野"]);
  assert.equal(volume.unfinished, "母亲的死因");
});

test("B1 缺字段：空字符串补齐，不抛错", () => {
  const raw = body + '\n{"goal":"活下来"}';
  const { volume, parsed } = parseArchiveWithVolume(raw, { no: 1, resolved: false });
  assert.equal(parsed, true);
  assert.equal(volume.goal, "活下来");
  assert.deepEqual(volume.antagonists, []);
  assert.deepEqual(volume.places, []);
  assert.equal(volume.climax, "");
  assert.equal(volume.ending, UNFINISHED_ENDING);
  assert.equal(typeof volume.unfinished, "string");
  assert.ok(volume.unfinished.length > 0);
});

test("B1 整段解析失败：档案保留全文，卷记录只有 no + 未完，不挡整理", () => {
  const raw = body + "\n{这不是 JSON";
  const { archive, volume, parsed } = parseArchiveWithVolume(raw, { no: 4, resolved: false });
  assert.equal(parsed, false);
  assert.equal(archive, raw.trim()); // 解析失败不改档案
  assert.equal(volume.no, 4);
  assert.equal(volume.ending, "未完");
  assert.equal(volume.goal, "");
  assert.deepEqual(volume.antagonists, []);
  splitArchiveReply(""); // 空输出不抛错
  assert.equal(buildVolumeRecord(null, { no: 9, resolved: false }).ending, "未完");
});

test("B1 收束后才写真实结局，且不带 unfinished", () => {
  const draft = readVolumeDraft({ ending: "柳含章伏诛，山门守住", unfinished: "若有" });
  const vol = buildVolumeRecord(draft, { no: 5, resolved: true });
  assert.equal(vol.ending, "柳含章伏诛，山门守住");
  assert.equal(vol.unfinished, undefined);
});

test("B1 追加卷记录：同卷号覆盖、按卷号排序、保留 current", () => {
  const current = { goal: "下卷", newPlace: "", newPeople: [], antagonist: { name: "", goal: "", steps: [] }, beats: { familiar: "", rise: [], climax: "", resolve: "" }, avoid: [] };
  const arc0 = { volumes: [{ no: 1, goal: "旧", antagonists: [], places: [], climax: "", ending: "完" }], current };
  const arc1 = appendVolume(arc0, { no: 3, goal: "第三卷", antagonists: [], places: [], climax: "", ending: "未完", unfinished: "x" });
  const arc2 = appendVolume(arc1, { no: 2, goal: "第二卷", antagonists: [], places: [], climax: "", ending: "未完", unfinished: "y" });
  assert.deepEqual(arc2.volumes.map((v) => v.no), [1, 2, 3]);
  assert.equal(arc2.current, current);
  const arc3 = appendVolume(arc2, { no: 2, goal: "第二卷（重整理）", antagonists: [], places: [], climax: "", ending: "未完", unfinished: "z" });
  assert.equal(arc3.volumes.length, 3);
  assert.equal(arc3.volumes.find((v) => v.no === 2)?.goal, "第二卷（重整理）");
});

test("B1 续集继承：带上本次新写的卷记录；没有新记录就原样继承", () => {
  const arc0 = { volumes: [{ no: 1, goal: "一", antagonists: [], places: [], climax: "", ending: "完" }] };
  const vol = { no: 1, goal: "一（重写）", antagonists: [], places: [], climax: "", ending: "未完", unfinished: "主线未结" };
  const next = continuationStoryArc(arc0, appendVolume(arc0, vol));
  assert.equal(next.volumes.length, 1);
  assert.equal(next.volumes[0].goal, "一（重写）");
  assert.equal(continuationStoryArc(arc0), arc0);
  assert.equal(continuationStoryArc(undefined), undefined);
});

/* ---------- B2：提取卡心思合并 ---------- */

test("R44 心思并进人物表：同名/别名合并，非空覆盖，空值不覆盖，锁定身份不动", () => {
  const upset = makePerson("阿箬", 1, { identity: "药堂学徒" });
  upset.aliases = ["箬丫头"];
  upset.want = "攒钱赎回药铺";
  upset.redLine = "不害病人";
  const locked = makePerson("谢无咎", 1, { identity: "守门弟子" });
  locked.locked = ["identity"];
  locked.want = "守住山门";
  const lockedEmpty = makePerson("柳含章", 1, { identity: "执事" });
  lockedEmpty.locked = ["identity"];
  const state = { people: [upset, locked, lockedEmpty], edges: [], log: [] };

  const merged = applyCardThoughts(
    state,
    [
      // 用别名命中：非空的 want/redLine 覆盖旧值
      { name: "箬丫头", aliases: [], want: "复仇", redLine: "不杀人", refusal: "" },
      { name: "谢无咎", want: "下山", redLine: "不背叛师门", refusal: "反问" },
      { name: "柳含章", want: "", redLine: "", refusal: "冷处理" },
    ],
    { volume: 2 },
  );

  const a = merged.state.people.find((p) => p.name === "阿箬");
  assert.equal(a.want, "复仇");
  assert.equal(a.redLine, "不杀人");
  assert.equal(a.refusal, "");
  const b = merged.state.people.find((p) => p.name === "谢无咎");
  assert.equal(b.identity, "守门弟子");
  assert.equal(b.want, "下山");
  assert.equal(b.redLine, "不背叛师门");
  assert.equal(b.refusal, "反问");
  // 空值不覆盖：柳含章只有 refusal 被写入
  const c = merged.state.people.find((p) => p.name === "柳含章");
  assert.equal(c.want, "");
  assert.equal(c.redLine, "");
  assert.equal(c.refusal, "冷处理");
  assert.deepEqual(merged.filled, ["阿箬", "谢无咎", "柳含章"]);
  // log 有记录，格式「第 N 卷整理：X 的底线改为……」
  assert.ok(merged.state.log.some((l) => l.what === "第 2 卷整理：阿箬的底线改为「不杀人」"));
  assert.ok(merged.state.log.some((l) => l.what === "第 2 卷整理：谢无咎的想要改为「下山」"));
});

test("R45 续集基线卡过滤：本卷没出场且不在人物表的不复制，出场过的照旧复制", () => {
  const people = [makePerson("何屏山", 1)];
  const cards = [
    { name: "何屏山", triggerWords: ["族议"] },
    { name: "庄砚清", triggerWords: ["调解中心"] },
    { name: "马兆丰", triggerWords: ["路边摊"] },
  ];
  const text = "三叔公何屏山把矿契推到桌上。";
  const { keep, skipped } = filterBaselineCards(cards, text, people);
  assert.deepEqual(keep.map((c) => c.name), ["何屏山"]);
  assert.deepEqual(skipped.map((c) => c.name), ["庄砚清", "马兆丰"]);
});

test("R45 触发词出现也算出场；提取卡永远复制", () => {
  const cards = [
    { name: "贺铮", triggerWords: ["单据交易"] },
    { name: "无名提取卡", origin: "extracted" },
  ];
  const { keep } = filterBaselineCards(cards, "他们在单据交易里碰了面。", []);
  assert.equal(keep.length, 2);
  const p = makePerson("谢无咎", 1, { identity: "守门弟子" });
  p.locked = ["identity"];
  const merged = applyCardThoughts({ people: [p], edges: [], log: [] }, [{ name: "谢无咎", want: "下山" }], { volume: 3 });
  assert.equal(merged.state.people[0].identity, "守门弟子");
  assert.equal(merged.state.people[0].want, "下山");
});

test("B2 提取卡心思：人物表里没有的人不新建人", () => {
  const state = { people: [], edges: [], log: [] };
  const merged = applyCardThoughts(state, [{ name: "陌生人", want: "路过" }]);
  assert.equal(merged.state.people.length, 0);
  assert.deepEqual(merged.filled, []);
});

test("B2 提取时的路人规则：泛称不建卡，已知人物豁免", () => {
  const mk = (cast) => ({
    id: cast,
    role: "assistant",
    content: `【场景信息】\n地点：山门\n出场角色：${cast}\n起因：巡山\n【正文】\n他们站着。`,
  });
  const msgs = [mk("灰袍人、药堂老者、谢无咎"), mk("灰袍人、药堂老者、谢无咎"), mk("灰袍人、药堂老者、谢无咎")];
  const got = fallbackExtractBySceneFields(msgs, undefined, ["谢无咎"]);
  assert.deepEqual(got.map((c) => c.name), ["谢无咎"]);
  const got2 = fallbackExtractBySceneFields(msgs, undefined, ["灰袍人"]);
  assert.ok(got2.map((c) => c.name).includes("灰袍人"));
  assert.ok(!got2.map((c) => c.name).includes("药堂老者"));
});

/* ---------- B0：两处小改 ---------- */

test("B0 冷却中跳过「快满了」，继续判出「可以收尾了」", () => {
  const s = {
    id: "s-b0",
    title: "B0",
    chainIndex: 1,
    pacing: { ...defaultPacing(1), phase: "resolve" },
  };
  const msgs = Array.from({ length: 8 }, (_, i) => [
    { id: `u${i}`, role: "user", content: "字".repeat(300) },
    { id: `a${i}`, role: "assistant", content: "字".repeat(300) },
  ]).flat();
  assert.equal(compressHintFor(s, msgs, 8000), "full");
  assert.equal(compressHintFor(s, msgs, 8000, { fullCooled: true }), "arc");

  // 走完整入口：冷却中点提示条仍能挂出「可以收尾了」
  useProviderStore.setState({
    providers: [{ id: "p-b0", name: "b0", baseUrl: "http://x", apiKey: "k", modelOverrides: { "m-b0": { contextWindow: 8000 } } }],
    activeProviderId: "p-b0",
    activeModel: "m-b0",
  });
  useUIStore.setState({
    compressing: false,
    autoCompress: "hint",
    longStoryHint: null,
    lastCompressDeclineAt: Date.now() - REMIND_COOLDOWN_MS / 2,
  });
  useSessionStore.setState({ sessions: [s], activeId: s.id });
  assert.equal(maybePromptCompress(s.id, msgs), false);
  assert.equal(useUIStore.getState().longStoryHint?.kind, "arc");
});

test("B0 载入清理：有可疑名字才读角色卡名，卡上的名字不被清掉", async () => {
  const state = { people: [makePerson("药堂老者", 1)], edges: [], log: [] };
  let calls = 0;
  const kept = await cleanGenericPeopleWithCards(state, async () => {
    calls += 1;
    return ["药堂老者"];
  });
  assert.equal(calls, 1);
  assert.deepEqual(kept.removed, []);
  assert.equal(kept.state.people.length, 1);

  const removed = await cleanGenericPeopleWithCards(state, async () => []);
  assert.deepEqual(removed.removed, ["药堂老者"]);
  assert.equal(removed.state.people.length, 0);

  // 没有可疑名字：一次 DB 查询都不发
  let calls2 = 0;
  const clean = await cleanGenericPeopleWithCards(
    { people: [makePerson("谢无咎", 1)], edges: [], log: [] },
    async () => {
      calls2 += 1;
      return [];
    },
  );
  assert.equal(calls2, 0);
  assert.equal(clean.state.people.length, 1);
});
