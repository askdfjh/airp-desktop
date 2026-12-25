import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyMindFill,
  cleanGenericPeople,
  collectPeople,
  dropPerson,
  emptyPeople,
  makePerson,
  migrateCharacterStates,
  normalizePeople,
  parseMindFill,
  promoteWatchedExtras,
  setPersonIdentity,
  setPersonTier,
  tierFromScore,
  tierOf,
  trackExtras,
  unlockPersonField,
} from "../src/lib/people.ts";
import { splitCastPersons, isGenericName } from "../src/lib/castWatch.ts";

// D2（情感婚恋现代，R8）前 9 轮的 cast 原样（docs/enhance/eval-n1/开-情感婚恋现代-R8.json）
const D2_CAST_9 = [
  ["沈砚舟", "翻手机的男人"],
  ["工作人员", "牛仔外套男人"],
  ["拎保温杯的大姐"],
  ["大姐", "沈砚舟", "牛仔外套男人"],
  ["沈砚舟", "志愿者", "牛仔外套男人"],
  ["沈砚舟", "抱孩子的大姐", "牛仔外套男人"],
  ["抱孩子的大姐", "沈砚舟"],
  ["沈砚舟", "抱孩子的大姐", "闻人鹤"],
  ["闻人鹤"],
];

test("第 0 节：D2 的 9 轮 cast 喂进去，只收沈砚舟 / 闻人鹤", () => {
  let people = emptyPeople().people;
  const allExtras = [];
  D2_CAST_9.forEach((names, i) => {
    const split = splitCastPersons(names, []);
    allExtras.push(...split.extras);
    people = collectPeople(people, split.names, i + 1).people;
  });
  assert.deepEqual(people.map((p) => p.name), ["沈砚舟", "闻人鹤"]);
  // 路人都进了 extras，且至少认出了这几类泛称
  for (const name of ["翻手机的男人", "工作人员", "拎保温杯的大姐", "大姐", "志愿者", "抱孩子的大姐", "牛仔外套男人"]) {
    assert.ok(allExtras.includes(name), `应当进 extras：${name}`);
  }
});

test("第 0 节：泛称规则 + 白名单不误伤", () => {
  assert.equal(isGenericName("翻手机的男人"), true);
  assert.equal(isGenericName("窗口工作人员"), true);
  assert.equal(isGenericName("赵师兄"), false);
  assert.equal(isGenericName("沈嬷嬷"), false);
  // R13：「姓 + 称呼」是固定称呼，算人名
  assert.equal(isGenericName("孙婆子"), false);
  assert.equal(isGenericName("王掌柜"), false);
  assert.equal(isGenericName("李大夫"), false);
  assert.equal(isGenericName("刘姑姑"), false);
  assert.equal(isGenericName("欧阳先生"), false);
  assert.equal(isGenericName("欧阳掌柜"), false);
  assert.equal(isGenericName("老王头"), false);
  // 纯称呼 / 「的」字描述 / 非姓氏修饰 → 路人
  assert.equal(isGenericName("掌柜"), true);
  assert.equal(isGenericName("掌事姑姑"), true);
  assert.equal(isGenericName("提灯宫女"), true);
  assert.equal(isGenericName("引路的宫女"), true);
  assert.equal(isGenericName("拎保温杯的大姐"), true);
  // 已经在人物表里的人名带泛称尾巴也不过滤
  assert.equal(isGenericName("守寡多年的人"), true);
  assert.equal(isGenericName("守寡多年的人", ["守寡多年的人"]), false);
  assert.equal(isGenericName("路人甲", ["路人甲"]), false);
  // 孙婆子进 cast 后不会被移进 extras
  const split = splitCastPersons(["孙婆子", "王掌柜", "掌事姑姑"], [], { whitelist: [] });
  assert.deepEqual(split.names, ["孙婆子", "王掌柜"]);
  assert.deepEqual(split.extras, ["掌事姑姑"]);
  // extras 最多 4 个
  assert.equal(splitCastPersons([], ["甲的人", "乙的人", "丙的人", "丁的人", "戊的人"]).extras.length, 4);
});

test("第 1 节：从 cast 收人，别称合并，最近出场更新", () => {
  const step1 = collectPeople([], ["沈嬷嬷", "柳三"], 1);
  assert.deepEqual(step1.people.map((p) => p.name), ["沈嬷嬷", "柳三"]);
  assert.deepEqual(step1.added.map((p) => p.name), ["沈嬷嬷", "柳三"]);
  // 「嬷嬷」是「沈嬷嬷」的子串：并到沈嬷嬷，不新增
  const step2 = collectPeople(step1.people, ["嬷嬷", "柳三"], 5);
  assert.deepEqual(step2.people.map((p) => p.name), ["沈嬷嬷", "柳三"]);
  assert.equal(step2.added.length, 0);
  assert.equal(step2.people.find((p) => p.name === "沈嬷嬷").lastSeenTurn, 5);
  // 主角 / 你 / 我 不收
  const step3 = collectPeople(step2.people, ["你", "我", "主角"], 6);
  assert.equal(step3.people.length, 2);
  // 已有角色卡：身份从卡里取
  const withCard = collectPeople([], ["闻人鹤"], 2, { cards: [{ name: "闻人鹤", identity: "沈家旧部" }] });
  assert.equal(withCard.people[0].identity, "沈家旧部");
});

test("第 1 节：删除后不再自动收（含别称）", () => {
  const base = collectPeople([], ["沈嬷嬷"], 1).people;
  const dropped = dropPerson(base, [], "沈嬷嬷");
  assert.equal(dropped.people.length, 0);
  assert.deepEqual(dropped.dropped, ["沈嬷嬷"]);
  const again = collectPeople(dropped.people, ["沈嬷嬷"], 2, { dropped: dropped.dropped });
  assert.equal(again.people.length, 0);
  // 别称也一起记进删除名单
  const withAlias = [{ ...makePerson("沈嬷嬷", 1), aliases: ["嬷嬷"] }];
  assert.deepEqual(dropPerson(withAlias, [], "沈嬷嬷").dropped.sort(), ["嬷嬷", "沈嬷嬷"].sort());
});

test("第 1 节：心思补全只在首次，锁住的身份不改", () => {
  const people = [makePerson("沈嬷嬷", 1), makePerson("柳三", 1)];
  const first = applyMindFill(people, [
    { name: "沈嬷嬷", identity: "府里掌事嬷嬷", want: "保住位置", refusal: "提条件", temper: "hard" },
  ], 2);
  const shen = first.people.find((p) => p.name === "沈嬷嬷");
  assert.equal(shen.identity, "府里掌事嬷嬷");
  assert.equal(shen.want, "保住位置");
  assert.equal(shen.temper, "hard");
  assert.deepEqual(first.filled, ["沈嬷嬷"]);
  // 第二次再来一套不同的心思：已有的不覆盖
  const second = applyMindFill(first.people, [
    { name: "沈嬷嬷", identity: "另一套说法", want: "另一套愿望", temper: "easy" },
  ], 5);
  const shen2 = second.people.find((p) => p.name === "沈嬷嬷");
  assert.equal(shen2.identity, "府里掌事嬷嬷");
  assert.equal(shen2.want, "保住位置");
  assert.equal(shen2.temper, "hard");
  // 玩家锁住身份后，模型提议不生效
  const locked = setPersonIdentity(first.people, "柳三", "账房先生的女儿");
  assert.equal(locked.find((p) => p.name === "柳三").identity, "账房先生的女儿");
  const afterLock = applyMindFill(locked, [{ name: "柳三", identity: "模型想改" }], 6);
  assert.equal(afterLock.people.find((p) => p.name === "柳三").identity, "账房先生的女儿");
});

test("第 1 节：泛称升格成人，原描述记成别称", () => {
  const people = [makePerson("沈砚舟", 1)];
  const res = applyMindFill(people, [
    { name: "刘姐", from: "保温杯大姐", identity: "便利店老板", want: "把店撑到女儿高考", refusal: "冷处理" },
  ], 4);
  assert.deepEqual(res.promoted, ["保温杯大姐"]);
  const liu = res.people.find((p) => p.name === "刘姐");
  assert.ok(liu);
  assert.deepEqual(liu.aliases, ["保温杯大姐"]);
  assert.equal(liu.firstTurn, 4);
});

test("第 1 节：同一个泛称 3 轮里反复出现才进升格候选", () => {
  let watch;
  let promote = [];
  for (const turn of [1, 2, 3, 4]) {
    const res = trackExtras(watch, ["保温杯大姐"], turn);
    watch = res.watch;
    promote = res.promote;
  }
  assert.ok(promote.includes("保温杯大姐"));
  // 只出现一次的不算
  const once = trackExtras(undefined, ["举灯的老人"], 1);
  assert.deepEqual(once.promote, []);
});

test("第 1 节：旧 character_states 迁移（stance 丢掉，称呼/已知/未决保留）", () => {
  const states = [
    { name: "沈砚舟", address: "老板", known: ["他在找妹妹"], pending: ["婚礼还办不办"], stance: "戒备" },
    { name: "闻人鹤", address: "你", known: [], pending: [], stance: "初次见面" },
  ];
  const res = migrateCharacterStates([], states, 1);
  assert.deepEqual(res.added, ["沈砚舟", "闻人鹤"]);
  const shen = res.people[0];
  assert.equal(shen.address, "老板");
  assert.deepEqual(shen.known, ["他在找妹妹"]);
  assert.deepEqual(shen.pending, ["婚礼还办不办"]);
  assert.equal(tierOf(shen), "客套");
  assert.equal("stance" in shen, false);
  // 已在人物表里的只补附加字段，心思不覆盖
  const existing = [{ ...makePerson("沈砚舟", 1), want: "找回妹妹" }];
  const merged = migrateCharacterStates(existing, states, 2);
  assert.equal(merged.added.length, 1);
  assert.equal(merged.people.find((p) => p.name === "沈砚舟").want, "找回妹妹");
  assert.equal(merged.people.find((p) => p.name === "沈砚舟").address, "老板");
});

test("第 1 节：交流意愿 5 档（0～100）与旧存档平滑迁移", () => {
  assert.equal(tierFromScore(10), "回避");
  assert.equal(tierFromScore(25), "客套");
  assert.equal(tierFromScore(45), "接话");
  assert.equal(tierFromScore(65), "上心");
  assert.equal(tierFromScore(85), "主动");

  // 旧存档迁移：老的「敌对 / 信任」自动转为独立 hostility + 新交流意愿
  const migrated = normalizePeople({
    people: [
      { name: "旧敌", manualTier: "敌对", mods: [{ turn: 1, delta: -70, reason: "当众决裂", quote: "滚" }] },
      { name: "旧友", manualTier: "信任", mods: [{ turn: 2, delta: 35, reason: "雨夜同行", quote: "伞给你" }] },
    ],
  });
  const enemy = migrated.people.find((p) => p.name === "旧敌");
  const friend = migrated.people.find((p) => p.name === "旧友");
  assert.equal(enemy.hostility, "hostile");
  assert.equal(tierOf(enemy), "回避");
  assert.equal(friend.hostility, "none");
  assert.equal(tierOf(friend), "上心");
  assert.equal(friend.events[0].fact, "雨夜同行");

  const base = [makePerson("沈嬷嬷", 1)];
  const changed = setPersonTier(base, "沈嬷嬷", "上心", 8);
  assert.equal(tierOf(changed[0]), "上心");
  const unlocked = unlockPersonField(changed, "沈嬷嬷", "tier");
  assert.equal(tierOf(unlocked[0]), "上心");
  assert.equal(unlocked[0].locked, undefined);
});

test("第 1 节：解析容错 + 持久化清洗", () => {
  const raw = '```json\n{"people":[{"name":"沈嬷嬷","want":"保住位置"},{"name":"不存在的人","want":"x"}]}\n```';
  const parsed = parseMindFill(raw, ["沈嬷嬷"]);
  assert.equal(parsed.fills.length, 1);
  assert.equal(parsed.fills[0].name, "沈嬷嬷");
  assert.ok(parsed.errors.some((e) => e.includes("未知人物")));
  // 坏 JSON 不炸
  assert.deepEqual(parseMindFill("不是 JSON", ["沈嬷嬷"]).fills, []);
  // 落库数据清洗：坏人 / 重名丢掉，未知档位回落
  const norm = normalizePeople({
    people: [{ name: "沈嬷嬷", temper: "暴躁", aliases: ["嬷嬷", "嬷嬷"] }, { name: "沈嬷嬷" }, { nope: 1 }],
    edges: [],
  });
  assert.equal(norm.people.length, 1);
  assert.equal(norm.people[0].temper, "normal");
  assert.deepEqual(norm.people[0].aliases, ["嬷嬷"]);
  assert.deepEqual(normalizePeople(undefined).people, []);
});

// ===== 阶段 B 卡点①：泛称即时升格 =====

test("泛称出场满 2 次这一轮同步升格进 people，并从 extraWatch 移除", () => {
  // 第 1 轮：便利店老板只出现一次 → 不升格
  const t1 = trackExtras(undefined, ["便利店老板"], 2);
  const p1 = promoteWatchedExtras({ ...emptyPeople(), extraWatch: t1.watch }, 2);
  assert.deepEqual(p1.promoted, []);
  assert.equal(p1.people.length, 0);

  // 第 2 轮：同一泛称再出现一次 → 这一轮场景分析后就升格
  const t2 = trackExtras(p1.extraWatch, ["便利店老板"], 3);
  const p2 = promoteWatchedExtras({ ...emptyPeople(), extraWatch: t2.watch }, 3);
  assert.deepEqual(p2.promoted, ["便利店老板"]);
  const person = p2.people.find((p) => p.name === "便利店老板");
  assert.ok(person, "升格后必须进人物表");
  assert.equal(person.lastSeenTurn, 3);
  assert.equal(person.firstTurn, 3);
  assert.equal(person.promoted, true, "打上程序升格标记");
  assert.equal(tierOf(person), "客套", "默认客套档（25 分）");
  assert.equal("便利店老板" in p2.extraWatch, false, "升格后应从 extraWatch 移除");
  // 升格后不算路人：载入清洗（cleanGenericPeople）不会把它改记为路人
  const kept = cleanGenericPeople(normalizePeople({ people: p2.people }));
  assert.equal(kept.removed.length, 0, "升格占位人不该被当成路人清掉");
  assert.equal(kept.state.people.length, 1);
});

test("泛称升格：每轮最多 1 人、已删/已在表内/主角类名字不再升格", () => {
  const watch = { 便利店老板: [1, 2], 中年老板: [1, 2], 七中校服的学生: [1, 2], 你: [1, 2] };
  const res = promoteWatchedExtras({ ...emptyPeople(), extraWatch: watch }, 3, { max: 1 });
  assert.equal(res.promoted.length, 1, "每轮最多升格 1 人，防止路人刷屏");
  assert.ok(["便利店老板", "中年老板", "七中校服的学生"].includes(res.promoted[0]));
  assert.ok(!res.promoted.includes("你"), "主角类名字不升格");
  assert.equal("你" in res.extraWatch, false, "主角类名字的泛称记账顺手清掉");

  const dropped = promoteWatchedExtras(
    { ...emptyPeople(), extraWatch: { 中年老板: [1, 2] }, dropped: ["中年老板"] },
    3,
  );
  assert.deepEqual(dropped.promoted, [], "玩家删掉的名字不再自动收");

  const existing = promoteWatchedExtras(
    { ...emptyPeople(), people: [makePerson("中年老板", 1)], extraWatch: { 中年老板: [1, 2] } },
    3,
  );
  assert.deepEqual(existing.promoted, [], "已在人物表里的不重复升格");
  assert.ok(!("中年老板" in existing.extraWatch), "已在表内的泛称顺手清出 extraWatch");
});

