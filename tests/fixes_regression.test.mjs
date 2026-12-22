import { test } from "node:test";
import assert from "node:assert/strict";
import { adjustMaxTokensForThinking } from "../src/lib/thinkingParams.ts";
import { formatLogLine, parseLogLine, parseLogText } from "../src/lib/appLog.ts";
import { decideOnArc, placeKeywords } from "../src/lib/arcWatch.ts";
import { defaultPacing, nextPhase } from "../src/lib/pacing.ts";
import { beginTurn, finishTurn, isFlat } from "../src/lib/director.ts";
import { fallbackExtractBySceneFields } from "../src/lib/characterExtract.ts";
import { buildReplyAnchors, extractShortPreview, scrubIndexForRatio } from "../src/lib/replyIndex.ts";
import { PRESET_WORLD_BOOKS } from "../src/lib/preset_worldbooks.ts";
import { buildApiMessageList } from "../src/services/apiMessageBuilder.ts";
import { useSessionStore } from "../src/stores/sessionStore.ts";
import { useProviderStore } from "../src/stores/providerStore.ts";

test("思考模型 max_tokens 补偿：防止短回复 1024 被思考吃光腰斩", () => {
  // Gemini 3.1 Pro + low + 短回复 1024 → 至少 4096
  assert.ok(
    (adjustMaxTokensForThinking({ maxTokens: 1024, level: "low", model: "gemini-3.1-pro-preview", thinkingActive: true }) ?? 0) >= 4096,
  );
  // Gemini 3.1 Pro + auto + 短回复 1024 → 4096
  assert.equal(
    adjustMaxTokensForThinking({ maxTokens: 1024, level: "auto", model: "gemini-3.1-pro-preview", thinkingActive: true }),
    4096,
  );
  // 显式大预算（auto + 2048）保持原值
  assert.equal(
    adjustMaxTokensForThinking({ maxTokens: 2048, level: "auto", model: "gemini-2.5-flash", thinkingActive: true }),
    2048,
  );
  // 强制思考模型（Gemini 3 Pro）关思考试写/JSON 时仍预留 1024 缓冲
  assert.ok(
    (adjustMaxTokensForThinking({ maxTokens: 64, level: "off", model: "gemini-3.1-pro-preview", thinkingActive: false }) ?? 0) >= 1088,
  );
  // 非思考模型不变
  assert.equal(
    adjustMaxTokensForThinking({ maxTokens: 1024, level: "off", model: "gpt-4o", thinkingActive: false }),
    1024,
  );
});

test("运行日志：格式化去掉重复方括号，解析兼容历史双括号与多行栈", () => {
  const line = formatLogLine({
    ts: new Date("2026-12-23T02:38:04.171").getTime(),
    level: "info",
    tag: "[motion-2b]",
    msg: "启动",
    meta: { platform: "android" },
  });
  assert.match(line, /\[INFO\] \[motion-2b\] 启动/);
  assert.doesNotMatch(line, /\[\[motion-2b\]\]/);

  const legacy =
    `[2026-12-23 02:38:04.171] [INFO] [[motion-2b]] 启动 | {"platform":"android"}\n` +
    `[2026-12-23 02:39:10.005] [ERROR] [useChat.startStream] 正文流请求失败 | {"reason":"429"}\n` +
    `    at stackLine:12\n`;
  const parsed = parseLogText(legacy);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].tag, "motion-2b");
  assert.equal(parsed[0].meta.platform, "android");
  assert.equal(parsed[1].level, "error");
  assert.equal(parsed[1].meta.reason, "429");
  assert.match(parsed[1].msg, /stackLine:12/);
  assert.equal(parseLogLine("not a log"), null);
});

test("arcWatch：剥离泛城市前缀与括号说明，不再因为共享「云城」误判到场", () => {
  const arc = {
    goal: "护送林晓前往民间幸存者据点",
    newPlace: "云城青藤私立中学（已改造成的民间避难所）",
    antagonist: { name: "陈广生", goal: "", steps: [] },
  };
  const kws = placeKeywords(arc.newPlace);
  assert.ok(!kws.includes("云城"), `不应含泛城市前缀：${kws.join(",")}`);
  assert.ok(!kws.includes("避难"), `不应含括号内泛词：${kws.join(",")}`);
  assert.ok(kws.includes("青藤"), `应保留核心专名：${kws.join(",")}`);

  const falseHit = decideOnArc({
    modelOnArc: true,
    location: "云城老城区后巷",
    playerInput: "往巷子深处躲一躲",
    castNames: ["林晓"],
    arc,
  });
  assert.equal(falseHit.hits.location, false);
  assert.equal(falseHit.onArc, false);

  const realHit = decideOnArc({
    modelOnArc: true,
    location: "青藤私立中学大门前",
    playerInput: "看看操场里有多少人",
    castNames: ["陈广生"],
    arc,
  });
  assert.equal(realHit.hits.location, true);
  assert.equal(realHit.onArc, true);
});

test("节奏与喘息：丧尸开局不秒进高潮；高潮 7-8 分不判平淡；连续 3 轮高压强制喘息；高潮初轮不秒收束", () => {
  // 第 7 轮（上行才第 4 轮，p=0.015，节拍 0）不因高压 onArc 秒进高潮
  const earlyRise = { ...defaultPacing(1), phase: "rise", phaseStartTurn: 3, riseBeatsUsed: 0, tensions: [7, 8] };
  assert.equal(
    nextPhase(earlyRise, { p: 0.015, turn: 7, hasPlan: true, onArc: true, actual: 7.5 }),
    "rise",
  );

  // 高潮里 7~8 分绝不是「太平淡」
  assert.equal(isFlat(7, 8.5), false);
  assert.equal(isFlat(8, 9), false);

  // 连续 3 轮 ≥7，哪怕在高潮期也强制出喘息收口卡
  const hotClimax = { ...defaultPacing(1), phase: "climax", phaseStartTurn: 10, tensions: [8, 7, 8] };
  const turnRes = beginTurn(hotClimax, { p: 0.5, turn: 15, budget: 300_000 });
  assert.equal(turnRes.reason, "太激烈");
  assert.match(turnRes.card ?? "", /收个尾/);
  assert.match(turnRes.card ?? "", /喘口气/);

  // 刚进高潮第 1 轮收到误判 arcResolved=true 不立刻切 resolve
  const freshClimax = {
    ...defaultPacing(1),
    phase: "climax",
    phaseStartTurn: 14,
    rounds: [{ turn: 15, phase: "climax", target: 7.5, actual: 8, reason: "合适" }],
  };
  const stayed = finishTurn(freshClimax, { tension: 8, arcResolved: true });
  assert.equal(stayed.phase, "climax");
});

test("角色提取兜底：能从现代 sceneAnalysis JSON 的 cast 统计高频角色", () => {
  const mk = (id, names) => ({
    id,
    sessionId: "s1",
    role: "assistant",
    content: "正文",
    sceneAnalysis: JSON.stringify({ cast: names.map((name) => ({ name, toward: "none" })) }),
    createdAt: 1,
  });
  const got = fallbackExtractBySceneFields([
    mk("1", ["林晓", "陈广生"]),
    mk("2", ["林晓", "陈广生"]),
    mk("3", ["林晓"]),
  ]);
  assert.deepEqual(got.map((c) => c.name), ["林晓"]);
});

test("旧卷衔接正序输出 + 无 contextIndex 时仍保留卷末进展 + 上下文硬溢出安全裁剪", () => {
  const parent = {
    id: "p1",
    title: "第一卷",
    chainId: "p1",
    chainIndex: 1,
    archive: "第一卷档案",
    contextIndex: JSON.stringify({ 林晓: ["pm1"] }),
    createdAt: 1,
    updatedAt: 1,
    systemPrompt: "",
    providerId: "",
    model: "",
    thinkingEnabled: false,
  };
  const child = {
    id: "c2",
    title: "第一卷",
    chainId: "p1",
    chainIndex: 2,
    parentId: "p1",
    archive: "第一卷总结档案",
    kind: "adventure",
    createdAt: 2,
    updatedAt: 2,
    systemPrompt: "",
    providerId: "",
    model: "",
    thinkingEnabled: false,
  };
  useSessionStore.setState({ sessions: [child, parent], activeId: "c2" });
  const parentMessages = [
    { id: "pm1", sessionId: "p1", role: "assistant", content: "林晓递来冷藏箱。", createdAt: 1 },
    { id: "pm2", sessionId: "p1", role: "user", content: "第一句结尾行动", createdAt: 2 },
    { id: "pm3", sessionId: "p1", role: "assistant", content: "第二句结尾回应", createdAt: 3 },
    { id: "pm4", sessionId: "p1", role: "user", content: "第三句最新行动", createdAt: 4 },
    { id: "pm5", sessionId: "p1", role: "assistant", content: "第四句最新回应", createdAt: 5 },
  ];
  const built = buildApiMessageList({
    sessionId: "c2",
    history: [],
    lastUserContent: "我问林晓药箱怎么样了",
    fallbackSession: child,
    activeWorldBook: null,
    activeGenPreset: undefined,
    activeInjections: [],
    sessionCards: [],
    sessionStates: [],
    parentMessages,
  });
  const archiveSys = built.find((m) => m.role === "system" && typeof m.content === "string" && m.content.includes("【旧卷片段·最近进展】"));
  assert.ok(archiveSys, "应注入旧卷最近进展");
  const text = String(archiveSys.content);
  assert.ok(text.includes("【旧卷片段·相关回忆】"), "应命中父卷 contextIndex");
  assert.ok(text.indexOf("第一句结尾行动") < text.indexOf("第四句最新回应"), "最近进展应保持时间正序");

  // 硬溢出安全裁剪：设 16k 小窗口，塞 20k token 历史
  useProviderStore.setState({
    providers: [{ id: "p-small", name: "small", baseUrl: "http://x", apiKey: "k", modelOverrides: { m1: { contextWindow: 16_000 } } }],
    activeProviderId: "p-small",
    activeModel: "m1",
  });
  const hugeHist = Array.from({ length: 16 }, (_, i) => ({
    id: `h${i}`,
    sessionId: "c2",
    role: i % 2 === 0 ? "user" : "assistant",
    content: "字".repeat(1200),
    createdAt: i + 10,
  }));
  const trimmed = buildApiMessageList({
    sessionId: "c2",
    history: hugeHist,
    lastUserContent: "继续",
    fallbackSession: child,
    activeWorldBook: null,
    activeGenPreset: undefined,
    activeInjections: [],
    sessionCards: [],
    sessionStates: [],
    parentMessages: [],
  });
  assert.ok(
    trimmed.some((m) => m.role === "system" && typeof m.content === "string" && m.content.includes("【上下文安全裁剪】")),
    "超窗时应自动安全裁剪最早的历史消息",
  );
  assert.ok(trimmed.filter((m) => m.role !== "system").length < hugeHist.length + 1);
  // 还原 providerStore
  useProviderStore.setState({ providers: [], activeProviderId: "", activeModel: "" });
});

test("末日世界书与随机开局池：去掉固定职业清单、固定战力品阶与固定丧尸分级，保留开放力学与喘息导向", async () => {
  const apoc = PRESET_WORLD_BOOKS.find((b) => b.id === "wb-builtin-apocalypse");
  assert.ok(apoc);
  const allWorldText = apoc.entries.map((e) => e.content).join("\n");
  const constantText = apoc.entries.filter((e) => e.constant).map((e) => e.content).join("\n");
  assert.doesNotMatch(allWorldText, /火力手|医疗兵|侦察兵|一阶到九阶|晶核|普通丧尸|巨型丧尸|尸王|货车司机|退休电工|兽医/);
  assert.doesNotMatch(constantText, /信任是最大的奢侈品/);
  assert.match(constantText, /休整/);

  const { WORLD_BRIEF_POOLS, TOPIC_BRIEF_POOLS } = await import("../src/lib/openingRandomizer.ts");
  const apocRelations = [
    ...WORLD_BRIEF_POOLS.apocalypse.relation,
    ...TOPIC_BRIEF_POOLS["all-apocalypse:modern"].relation,
  ].join("\n");
  assert.doesNotMatch(apocRelations, /安保队长|医生|调度员|物业主管|护卫|老技工|货车司机|兽医|外卖骑手|农技员|管事/);
});

test("边缘滑动预览索引：过滤开局/错误消息、提取章节与截断短摘录、比例映射准确", () => {
  const msgs = [
    { id: "o1", sessionId: "s", role: "user", content: "开局指令", opening: true, createdAt: 1 },
    { id: "a1", sessionId: "s", role: "assistant", content: "### 第一幕\n暴雨敲打着铁皮屋顶。", sceneAnalysis: JSON.stringify({ chapterTitle: "雨夜孤屋" }), createdAt: 2 },
    { id: "u2", sessionId: "s", role: "user", content: "你们这……有多少人……", createdAt: 3 },
    { id: "e1", sessionId: "s", role: "assistant", content: "", error: { kind: "network", title: "x", detail: "x", actions: [], raw: "" }, createdAt: 4 },
    { id: "a2", sessionId: "s", role: "assistant", content: "【场景信息】\n地点：操场\n【正文】\n操场后方的教学楼亮着烛光。", createdAt: 5 },
  ];
  const anchors = buildReplyAnchors(msgs, { hasFormat: true });
  assert.equal(anchors.length, 2);
  assert.equal(anchors[0].turnNo, 1);
  assert.equal(anchors[0].chapter, "雨夜孤屋");
  assert.equal(anchors[0].userHint, "");
  assert.match(anchors[0].replyPreview, /暴雨敲打着铁皮屋顶/);
  assert.equal(anchors[1].turnNo, 2);
  assert.equal(anchors[1].chapter, "雨夜孤屋");
  assert.equal(anchors[1].userHint, "你们这……有多少人……");
  assert.equal(anchors[1].replyPreview, "操场后方的教学楼亮着烛光。");

  assert.ok(extractShortPreview("字".repeat(500), 40).length <= 41);
  assert.equal(scrubIndexForRatio(0, 10), 0);
  assert.equal(scrubIndexForRatio(0.5, 11), 5);
  assert.equal(scrubIndexForRatio(1, 10), 9);
  assert.equal(scrubIndexForRatio(1.5, 10), 9);
  assert.equal(scrubIndexForRatio(0.5, 0), -1);
});

test("单一灾变互斥激活：锁定一种灾变后彻底屏蔽其余灾种（含无字段 SQLite 形态、负向排除句、跨卷继承与未锁兜底）", async () => {
  const {
    buildWorldContextSplit,
    filterEntriesByWorldScopes,
    resolveActiveWorldScopes,
  } = await import("../src/lib/worldBookEngine.ts");
  const {
    formatOpeningPlanPrompt,
    getOpeningPlanConfig,
    getOpeningScenePlan,
    getRomanceWeightOption,
  } = await import("../src/lib/openingPlans.ts");

  const presetApoc = PRESET_WORLD_BOOKS.find((b) => b.id === "wb-builtin-apocalypse");
  assert.ok(presetApoc);
  // 模拟从 SQLite 读出的规则书（不带 exclusiveGroup / exclusiveTag 列）
  const sqliteApoc = {
    ...presetApoc,
    entries: presetApoc.entries.map((e, idx) => {
      const { exclusiveGroup: _g, exclusiveTag: _t, ...rest } = e;
      return { ...rest, id: `e-${idx}`, uid: idx + 1, createdAt: 1, updatedAt: 1 };
    }),
  };

  // 1. 开局规划生成显式单灾变指令（且含“不再叠加极端天灾、致命瘟疫、能源停摆”）
  const zombieScene = getOpeningScenePlan("all-apocalypse", "modern", "apoc-zombie", "male");
  assert.ok(zombieScene);
  const zombiePlanPrompt = formatOpeningPlanPrompt(zombieScene, [], null);
  assert.match(zombiePlanPrompt, /唯一灾变：丧尸危机/);
  assert.doesNotMatch(zombiePlanPrompt, /一对一专一发展/, "男频末世不应误注入情感归宿句");

  const scopesZombie = resolveActiveWorldScopes(sqliteApoc, {
    systemPrompt: zombiePlanPrompt,
    recentText: "外面忽然下起极寒暴雪、有人高烧疑是瘟疫、全城还大停电了",
  });
  assert.deepEqual(scopesZombie, { disaster: "zombie" });

  const splitZombie = buildWorldContextSplit(
    sqliteApoc,
    "外面极寒暴雪还下酸雨，疫情扩散，全城大停电断电断网",
    { activeScopes: scopesZombie },
  );
  assert.match(splitZombie.constantText, /【核心灾变·丧尸异变】/);
  assert.doesNotMatch(splitZombie.text, /【核心灾变·极端天灾】/);
  assert.doesNotMatch(splitZombie.text, /【核心灾变·致命瘟疫】/);
  assert.doesNotMatch(splitZombie.text, /【核心灾变·能源停摆】/);

  // 2. 负向措辞不误触发：“不要极端天灾，只要致命瘟疫”
  const negScopes = resolveActiveWorldScopes(sqliteApoc, {
    systemPrompt: "本局不要极端天灾，也不要丧尸，核心设定是致命瘟疫封控。",
  });
  assert.deepEqual(negScopes, { disaster: "virus" });

  // 3. 自由聊天无显式声明：按历史中最早确立的灾变锁定，后续提及他种灾变不串台
  const histScopes = resolveActiveWorldScopes(sqliteApoc, {
    historyTexts: ["第一天凌晨，极寒暴雪把整条公路冰封了。", "第三天大家闲聊提起老电影里的丧尸和电磁脉冲大停电。"],
    recentText: "丧尸潮和大停电",
  });
  assert.deepEqual(histScopes, { disaster: "weather" });
  const splitWeather = buildWorldContextSplit(sqliteApoc, "丧尸潮、瘟疫、大停电", { activeScopes: histScopes });
  assert.match(splitWeather.constantText, /【核心灾变·极端天灾】/);
  assert.doesNotMatch(splitWeather.text, /丧尸异变|致命瘟疫|能源停摆/);

  // 4. 续卷继承：通过 archive/contextSummary 延续上一卷的灾变锁
  const vol2Scopes = resolveActiveWorldScopes(sqliteApoc, {
    archive: "【当前局势】全城电网瘫痪进入第十天，社区依靠手摇收音机和井水维持运转。",
    recentText: "外面下着暴雨，有人咳嗽发烧",
  });
  assert.deepEqual(vol2Scopes, { disaster: "blackout" });

  // 5. 导演 / 世界脉冲过滤：未锁灾变时不随机抽任何互斥灾变；锁定后只留唯一灾变
  const unresolvedFiltered = filterEntriesByWorldScopes(sqliteApoc.entries, {}, { excludeUnresolvedExclusive: true });
  assert.ok(!unresolvedFiltered.some((e) => e.category === "核心灾变"));
  const lockedFiltered = filterEntriesByWorldScopes(sqliteApoc.entries, { disaster: "zombie" }, { excludeUnresolvedExclusive: true });
  assert.deepEqual(
    lockedFiltered.filter((e) => e.category === "核心灾变").map((e) => e.title),
    ["丧尸异变"],
  );

  // 6. 即使直接调用不传 activeScopes，单轮最多只激活 1 个灾变条目
  const directSplit = buildWorldContextSplit(sqliteApoc, "极寒暴雪刚停，街角冲出丧尸，又爆发致命瘟疫和全城大停电");
  const activatedDisasters = ["丧尸异变", "极端天灾", "致命瘟疫", "能源停摆"].filter((t) =>
    directSplit.text.includes(`【核心灾变·${t}】`),
  );
  assert.equal(activatedDisasters.length, 1);

  // 7. 末世开局规划：男女频分流正确、四灾种池完备无禁用词与固定职业
  const BANNED = /必须|一定|绝对|永远|绝不|从不|彻底|完全|不允许|不得|不许|被迫|不得不|无条件|严禁/;
  const PROF = /退伍兵|特种兵|雇佣兵|医疗兵|火力手|侦察兵|法医|科学家|教授|警察|特警|消防员/;
  const maleCfg = getOpeningPlanConfig("all-apocalypse", "modern", "male");
  assert.ok(maleCfg && maleCfg.sceneLabel === "灾变" && maleCfg.scenes.length === 4 && maleCfg.flavors.length === 0);
  const femCfg = getOpeningPlanConfig("all-apocalypse", "modern", "female");
  assert.ok(femCfg && femCfg.scenes.length === 4 && femCfg.flavors.length === 4 && femCfg.defaultRomanceWeight === "main");
  const femNonePrompt = formatOpeningPlanPrompt(
    femCfg.scenes[0],
    [],
    getRomanceWeightOption("none"),
  );
  assert.match(femNonePrompt, /唯一灾变：丧尸危机/);
  assert.match(femNonePrompt, /无感情线/);
  for (const sc of maleCfg.scenes) {
    assert.ok(sc.briefPool.scene.length >= 8 && sc.briefPool.situation.length >= 6);
    assert.ok(sc.briefPool.incident.length >= 6 && sc.briefPool.relation.length >= 6);
    const blob = [
      sc.hint,
      sc.exclusiveNote ?? "",
      sc.proseTint ?? "",
      ...(sc.stageFocus?.pressures ?? []),
      ...(sc.stageFocus?.chips ?? []),
      ...sc.briefPool.scene,
      ...sc.briefPool.situation,
      ...sc.briefPool.incident,
      ...sc.briefPool.relation,
    ].join("\n");
    assert.doesNotMatch(blob, BANNED, `${sc.id} 不应含高压绝对词`);
    assert.doesNotMatch(blob, /[他她]/, `${sc.id} 不应含性别代词`);
    assert.doesNotMatch(blob, PROF, `${sc.id} 不应含固定职业模板`);
  }
});

test("其余内置规则书排查修复：精简冗余常驻、去误触发日常词与修复单字死键", async () => {
  const { buildWorldContextSplit } = await import("../src/lib/worldBookEngine.ts");
  const toBook = (id) => {
    const b = PRESET_WORLD_BOOKS.find((item) => item.id === id);
    assert.ok(b, `缺少规则书 ${id}`);
    return {
      ...b,
      entries: b.entries.map((e, i) => ({ ...e, id: `${id}-${i}`, uid: i + 1, createdAt: 1, updatedAt: 1 })),
    };
  };

  // 宫廷古装：修错别字“六部尚书”，常驻精简至 ≤3 条
  const palace = toBook("wb-builtin-palace");
  assert.ok(palace.entries.filter((e) => e.constant).length <= 3);
  assert.doesNotMatch(palace.entries.map((e) => e.content).join("\n"), /六院尚书/);
  assert.match(palace.entries.map((e) => e.content).join("\n"), /六部尚书/);

  // 无限流：常驻精简至 ≤3 条，去掉硬塞的“吸血鬼/全队抹杀”常驻
  const inf = toBook("wb-builtin-infinite");
  assert.ok(inf.entries.filter((e) => e.constant).length <= 3);
  const infConst = inf.entries.filter((e) => e.constant).map((e) => e.content).join("\n");
  assert.doesNotMatch(infConst, /吸血鬼|狼人|全队抹杀/);

  // 恋爱模拟：日常词“阳光/温柔/喜欢”不误触发人设条目
  const romance = toBook("wb-builtin-romance");
  const romRes = buildWorldContextSplit(romance, "午后窗外阳光很好，她温柔地笑了笑，说自己喜欢喝美式咖啡。");
  assert.equal(romRes.matchedEntryIds.length, 0, "日常词不应误触发恋爱人设条目");

  // 规则怪谈：日常词“不要/不能/东西”不误触发禁忌或它们条目
  const rule = toBook("wb-builtin-rulehorror");
  const ruleRes = buildWorldContextSplit(rule, "我不要加班了，今天不能走太晚，先收拾好桌上的东西。");
  assert.equal(ruleRes.matchedEntryIds.length, 0, "日常词不应误触发规则怪谈条目");

  // 民俗悬疑：修复单字死键后“渡口/山村/符纸”可正常命中
  const folklore = toBook("wb-builtin-folklore");
  const folkRes = buildWorldContextSplit(folklore, "深夜渡口雾气弥漫，山村口贴着几张发黄的符纸。");
  assert.ok(folkRes.matchedEntryIds.length >= 3, "民俗条目关键场景词应正常命中");

  // 科幻星际：去固定船员职业清单
  const scifi = toBook("wb-builtin-scifi");
  assert.doesNotMatch(scifi.entries.map((e) => e.content).join("\n"), /医护、侦测员/);
});
