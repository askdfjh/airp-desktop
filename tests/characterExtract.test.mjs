import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyCorrectionsToPrompt,
  buildCharacterCardContent,
  buildCharacterContext,
  buildCreateExtractPrompt,
  buildExtractPrompt,
  buildWindowText,
  buildWindowTextChunks,
  CORRECTION_HEADER,
  extractCharacterForCreate,
  extractCharacters,
  extractCorrectionsFromPrompt,
  formatMesExampleForInjection,
  formatQuotesForStorage,
  isCustomUserCard,
  isExtractedStoryCard,
  mergeCharacterInfo,
  mergeWithExistingCard,
  parseCharacterCardContent,
  sliceMessageForExtract,
  stripCorrectionsFromPrompt,
  verifyQuotes,
} from "../src/lib/characterExtract.ts";
import { applyCardThoughts, makePerson } from "../src/lib/people.ts";
import { migrateUIState } from "../src/stores/uiStore.ts";

test("窗口裁剪：1500 字长回复不再被 600 字腰斩；超长消息保首尾不丢后半段台词", () => {
  const padding = "暮色沉沉，青石巷子里飘着潮湿的草药味。".repeat(45); // ~855 字
  const lateDialogue = "林砚冷冷合上账本，抬眼道：「欠账可以缓三天，但你若动了药柜里的冰蚕，谁求情都没用。」";
  const msg1500 = padding + lateDialogue;
  assert.ok(msg1500.length > 850 && msg1500.length < 2400);

  const chunks = buildWindowTextChunks([
    { id: "m1", sessionId: "s1", role: "assistant", content: msg1500, createdAt: 1 },
  ]);
  assert.equal(chunks.length, 1);
  assert.ok(chunks[0].includes("谁求情都没用"), "900+ 字末尾对话必须完整保留");

  // 超过 2400 字单条消息：首段与末尾关键台词同时保留
  const ultraLong = "开场铺垫：药铺门前灯笼摇晃。".repeat(220) + lateDialogue;
  const sliced = sliceMessageForExtract(ultraLong, 2400);
  assert.ok(sliced.includes("开场铺垫"), "应保留首段");
  assert.ok(sliced.includes("谁求情都没用"), "应保留尾段关键台词");
  assert.ok(sliced.length <= 2405);

  // 创建模式：一次性粘贴 1800 字长人设不应在 600 字被截断
  const longBio = "名字叫周明远，".repeat(120) + "底线是绝不出卖徒弟。";
  const createWindow = buildWindowText([
    { id: "c1", sessionId: "cr", role: "user", content: longBio, createdAt: 1 },
  ]);
  assert.ok(createWindow.includes("绝不出卖徒弟"));
});

test("原话校验：放行原文真实台词、剔除模型杜撰台词、去重且上限 3 条", () => {
  const source =
    "沈砚舟把茶杯轻轻一放，笑道：「你今天问得这么细，是替自己问，还是替别人打听？」\n" +
    "他见你不答，语气顿冷：「规矩写在那儿，少一条手续我都不会盖章。」\n" +
    "临出门前又补了一句：「天冷，门口那件旧披风你不拿我就锁库房了。」";

  const verified = verifyQuotes(
    [
      { context: "被试探时", line: "「你今天问得这么细，是替自己问，还是替别人打听？」" },
      { context: "模型编造", line: "我这辈子只相信你一个人，绝不会背叛你。" },
      { context: "拒绝通融", line: "规矩写在那儿，少一条手续我都不会盖章。" },
      { context: "重复同句", line: "规矩写在那儿，少一条手续我都不会盖章" },
      { context: "嘴硬关心", line: "天冷，门口那件旧披风你不拿我就锁库房了。" },
      { context: "超出第4条", line: "沈砚舟把茶杯轻轻一放" },
    ],
    source,
  );

  assert.equal(verified.length, 3);
  assert.deepEqual(
    verified.map((q) => q.context),
    ["被试探时", "拒绝通融", "嘴硬关心"],
  );
  assert.equal(verified[0].line, "你今天问得这么细，是替自己问，还是替别人打听？");
  assert.ok(!verified.some((q) => q.line.includes("只相信你一个人")), "编造台词必须被拦截");
});

test("多块合并：不丢后期关系反转与行为开关，近况与想要取较新块，原话去重互补", () => {
  const chunk1 = {
    name: "谢无咎",
    aliases: ["谢师兄"],
    appearance: "青灰旧袍，左腕缠麻布",
    personality: "对外客气周全但从不松口利害",
    triggers: "被问及家事时立刻把话岔回公事",
    speechStyle: "短句居多，习惯先反问",
    background: "外门药堂管事",
    relationships: "与主角同住东院，曾借过一盏油灯",
    currentStatus: "在药堂核对旧账",
    want: "补齐库房亏空",
    redLine: "不碰来路不明的丹药",
    refusal: "合上账簿反问对方凭什么担保",
    quotes: [{ context: "日常敷衍", line: "账目没清之前，别的免谈。" }],
  };
  const chunk2 = {
    name: "谢无咎",
    aliases: ["无咎"],
    appearance: "",
    personality: "越在意的人越故意把话说得公事公办",
    triggers: "真正动怒前反而收起笑意改称全名",
    speechStyle: "",
    background: "实为当年失踪长老的遗孤",
    relationships: "雨夜替主角挡下暗箭并交出密信",
    currentStatus: "负伤躲入后山破庙",
    want: "查出当年灭门真凶",
    redLine: "绝不让主角卷进内门清算",
    refusal: "直接锁门不见",
    quotes: [{ context: "动怒摊牌", line: "我叫你走，不是在和你商量。" }],
  };

  const merged = mergeCharacterInfo(chunk1, chunk2);
  assert.deepEqual(merged.aliases, ["谢师兄", "无咎"]);
  assert.equal(merged.appearance, "青灰旧袍，左腕缠麻布");
  assert.match(merged.background, /外门药堂管事/);
  assert.match(merged.background, /失踪长老的遗孤/);
  assert.match(merged.relationships, /借过一盏油灯/);
  assert.match(merged.relationships, /雨夜替主角挡下暗箭/);
  assert.match(merged.triggers ?? "", /岔回公事/);
  assert.match(merged.triggers ?? "", /改称全名/);
  assert.equal(merged.currentStatus, "负伤躲入后山破庙");
  assert.equal(merged.want, "查出当年灭门真凶");
  assert.equal(merged.quotes?.length, 2);
});

test("角色卡拼装去重 + 反向解析兼容新旧格式 + 跨卷 Merge 保留旧设定与纠偏规则", () => {
  // 1. 新版拼装不再把 relationships 重复写进「定位」与「关系」
  const cardText = buildCharacterCardContent(
    {
      name: "顾明霜",
      aliases: [],
      appearance: "短发利落，总戴银丝眼镜",
      personality: "习惯把话说满留半寸后路",
      triggers: "被夸奖时会低头推眼镜转移话题",
      speechStyle: "偏书面短句，少用感叹号",
      background: "法医科资深顾问",
      relationships: "与主角共办城南旧案",
      currentStatus: "正在复检物证",
      want: "翻查三年前的结案卷宗",
      redLine: "绝不篡改尸检结论",
      refusal: "直接把检验单推回去",
    },
    ["不要写得油腻", "对主角嘴硬但会暗中留证据"],
  );
  assert.equal(cardText.split("与主角共办城南旧案").length - 1, 1, "关系事实只应出现一次");
  assert.match(cardText, /行为开关：被夸奖时会低头推眼镜转移话题/);
  assert.match(cardText, new RegExp(`${CORRECTION_HEADER}不要写得油腻；对主角嘴硬但会暗中留证据`));

  // 2. 跨卷 Merge：第 2 卷未提外貌与背景 → 保留第 1 卷；纠偏规则原样保留；新原话并入旧原话
  const prevMes = formatQuotesForStorage([{ context: "拒绝通融", line: "证据不够，我不会签字。" }]);
  const next = mergeWithExistingCard(
    { name: "顾明霜", systemPrompt: cardText, mesExample: prevMes },
    {
      name: "顾明霜",
      aliases: ["顾法医"],
      appearance: "",
      personality: "",
      triggers: "情绪紧绷时反复转笔",
      speechStyle: "",
      background: "",
      relationships: "深夜单独把备份录音交给主角",
      currentStatus: "被停职调查",
      want: "保住录音不被销毁",
      redLine: "",
      refusal: "",
      quotes: [{ context: "交付信任", line: "这份备份我只给了你，弄丢了我先送你进去。" }],
    },
  );
  assert.equal(next.merged.appearance, "短发利落，总戴银丝眼镜");
  assert.equal(next.merged.background, "法医科资深顾问");
  assert.match(next.merged.relationships, /城南旧案/);
  assert.match(next.merged.relationships, /备份录音/);
  assert.equal(next.merged.currentStatus, "被停职调查");
  assert.deepEqual(next.corrections, ["不要写得油腻", "对主角嘴硬但会暗中留证据"]);
  assert.match(next.systemPrompt, /【纠偏规则】不要写得油腻；对主角嘴硬但会暗中留证据/);
  assert.match(next.mesExample, /证据不够，我不会签字/);
  assert.match(next.mesExample, /这份备份我只给了你/);

  // 3. 反向解析结构化多行卡片
  const parsed = parseCharacterCardContent(cardText);
  assert.equal(parsed.fields.appearance, "短发利落，总戴银丝眼镜");
  assert.equal(parsed.fields.triggers, "被夸奖时会低头推眼镜转移话题");
  assert.equal(parsed.fields.relationships, "与主角共办城南旧案");
  assert.equal(parsed.fields.refusal, "直接把检验单推回去");
  assert.deepEqual(parsed.corrections, ["不要写得油腻", "对主角嘴硬但会暗中留证据"]);

  // 4. 纠偏工具函数往返
  const edited = applyCorrectionsToPrompt(cardText, "只在必要时开口\n严禁撒娇");
  assert.deepEqual(extractCorrectionsFromPrompt(edited), ["只在必要时开口", "严禁撒娇"]);
  assert.ok(!stripCorrectionsFromPrompt(edited).includes(CORRECTION_HEADER));
});

test("提取全链路：多块渐进透传已知角色 + 原话核验 + 泛称过滤", async () => {
  const seenPrompts = [];
  const filler = "街巷雨声淅沥，茶馆里灯影晃动。".repeat(130); // ~2080 字/条，8 条即超 15000 字分两块
  const messages = [
    {
      id: "1",
      sessionId: "s",
      role: "assistant",
      content: "陆停云把茶盏推过来，眉梢都没抬：「你的事我不拦着，但也别指望我替你善后。」" + filler,
      createdAt: 1,
    },
    ...Array.from({ length: 7 }, (_, i) => ({
      id: `pad-${i}`,
      sessionId: "s",
      role: "assistant",
      content: filler,
      createdAt: i + 2,
    })),
    {
      id: "9",
      sessionId: "s",
      role: "assistant",
      content: "陆停云撑伞站在巷口，声音放低了些：「伞拿走，明早顺路还我，别磨蹭。」" + filler,
      createdAt: 10,
    },
  ];
  const chars = await extractCharacters({
    messages,
    playerCharacterName: "沈知微",
    worldBookName: "民国悬疑",
    existingProfiles: [{ name: "陆停云", aliases: ["陆先生"], summary: "旧书店老板" }],
    provider: { model: "mock", baseUrl: "http://mock", apiKey: "k" },
    complete: async (_sys, user) => {
      seenPrompts.push(user);
      if (seenPrompts.length === 1) {
        return JSON.stringify([
          {
            name: "陆停云",
            aliases: ["陆先生"],
            appearance: "青布长衫",
            personality: "嘴上划清界限却暗中留余地",
            triggers: "被试探来历时把话题转到茶水",
            speechStyle: "语速平缓，少废话",
            background: "旧书店老板",
            relationships: "提醒主角不要轻举妄动",
            currentStatus: "留在茶馆",
            want: "护住阁楼里的账册",
            redLine: "绝不把账册交进警局",
            refusal: "直接收盏送客",
            quotes: [
              { context: "划清界限", line: "你的事我不拦着，但也别指望我替你善后。" },
              { context: "幻觉编造", line: "其实我一直暗恋你很多年了。" },
            ],
          },
          { name: "灰袍人", aliases: [], appearance: "灰袍", personality: "神秘", speechStyle: "", background: "", relationships: "", currentStatus: "", want: "", redLine: "", refusal: "", quotes: [] },
        ]);
      }
      return JSON.stringify([
        {
          name: "陆停云",
          aliases: [],
          appearance: "",
          personality: "",
          triggers: "担心对方时会故意把语气压得不耐烦",
          speechStyle: "",
          background: "",
          relationships: "雨夜把自己的伞借给主角",
          currentStatus: "独自淋雨回书店",
          want: "护住阁楼里的账册",
          redLine: "",
          refusal: "",
          quotes: [{ context: "嘴硬送伞", line: "伞拿走，明早顺路还我，别磨蹭。" }],
        },
      ]);
    },
  });

  assert.equal(seenPrompts.length, 2, "长窗口应分为两块");
  assert.match(seenPrompts[0], /【已知重要角色/, "第 1 块应带上已知角色摘要");
  assert.match(seenPrompts[1], /嘴上划清界限/, "第 2 块应增量带上第 1 块提取出的角色摘要");
  assert.equal(chars.length, 1, "灰袍人应被路人规则滤除");
  assert.equal(chars[0].name, "陆停云");
  assert.match(chars[0].relationships, /雨夜把自己的伞借给主角/);
  assert.equal(chars[0].quotes?.length, 2, "编造原话应被过滤，两块真实原话均保留");
  assert.ok(!chars[0].quotes?.some((q) => q.line.includes("暗恋")));
});

test("角色卡注入：带上原话参考与防复读提示，预算紧时保正文不丢卡", () => {
  const card = {
    characterCardId: "c1",
    name: "陆停云",
    triggerWords: JSON.stringify(["陆停云", "陆先生"]),
    systemPrompt: "【角色卡·陆停云】\n性格：嘴硬心软\n【纠偏规则】不要写得油腻",
    description: "旧书店老板",
    mesExample: formatQuotesForStorage([
      { context: "划清界限", line: "你的事我不拦着，但也别指望我替你善后。" },
      { context: "嘴硬送伞", line: "伞拿走，明早顺路还我，别磨蹭。" },
    ]),
  };

  const ctx = buildCharacterContext([card], "陆先生推门进来。");
  assert.match(ctx, /【角色卡·陆停云】/);
  assert.match(ctx, /【纠偏规则】不要写得油腻/);
  assert.match(ctx, /原话参考：划清界限「你的事我不拦着/);
  assert.match(ctx, /原话参考仅用于把握说话语气与分寸，切勿照抄复读/);

  // 合成卡的双人示范也能压缩注入
  const synthFormatted = formatMesExampleForInjection("{{user}}：借我看看。\n角色：凭什么？");
  assert.match(synthFormatted, /对话示范：\{\{user\}\}：借我看看。 → 角色：凭什么？/);

  // 预算刚好只够正文时：丢原话、保角色卡正文
  const tight = buildCharacterContext([card], "陆先生来了", { maxChars: card.systemPrompt.length + 5 });
  assert.match(tight, /【角色卡·陆停云】/);
  assert.doesNotMatch(tight, /原话参考：/);

  // 在场人物去重：已出现在本轮【在场人物】的角色剥除重复的「想要的/底线/分歧时会」，保留性格/开关/纠偏/原话
  const fullCard = {
    characterCardId: "c2",
    name: "顾明霜",
    triggerWords: JSON.stringify(["顾明霜", "顾主任"]),
    systemPrompt: buildCharacterCardContent(
      {
        name: "顾明霜",
        aliases: [],
        appearance: "短发银丝眼镜",
        personality: "嘴硬守规矩",
        triggers: "听见捧词就转表冠",
        speechStyle: "短句干脆",
        background: "法医",
        relationships: "递交复核摘要",
        currentStatus: "值班",
        want: "查清火灾旧案",
        redLine: "不私借原件",
        refusal: "直接说免谈",
      },
      ["不要写得油腻"],
    ),
    description: "法医",
    mesExample: formatQuotesForStorage([{ context: "拒绝", line: "让我绕过登记簿把原件塞你手里，免谈。" }]),
  };
  const deduped = buildCharacterContext([fullCard], "顾主任刚开完会。", { onstageNames: ["顾明霜"] });
  assert.match(deduped, /行为开关：听见捧词就转表冠/);
  assert.match(deduped, /【纠偏规则】不要写得油腻/);
  assert.match(deduped, /原话参考：/);
  assert.doesNotMatch(deduped, /想要的：查清火灾旧案/);
  assert.doesNotMatch(deduped, /底线：不私借原件/);
  assert.doesNotMatch(deduped, /分歧时会：直接说免谈/);
});

test("合成卡保护与角色卡统一分类 + 升级迁移不再弹旧版界面提示", () => {
  // 1. applyCardThoughts 保护合成卡已有心思，仅补空缺；且按 MAX_MIND 裁剪不半词截断
  const synth = makePerson("顾沉舟", 1, { identity: "资深轮回者" });
  synth.want = "凑齐三千点数";
  synth.redLine = "绝不交出护身符";
  synth.refusal = "";
  const normal = makePerson("周启安", 1, { identity: "档案管理员" });
  normal.want = "旧目标";
  const res = applyCardThoughts(
    { people: [synth, normal], edges: [], log: [] },
    [
      { name: "顾沉舟", want: "被改写的目标", redLine: "被改写的底线", refusal: "直接转身走人" },
      { name: "周启安", want: "护住已退休回乡带孙子的小赵，绝不让他替当年的厂办领导背黑锅，无论谁来追查都不松口" },
    ],
    { volume: 2, protectedNames: ["顾沉舟"] },
  );
  const g = res.state.people.find((p) => p.name === "顾沉舟");
  const z = res.state.people.find((p) => p.name === "周启安");
  assert.equal(g.want, "凑齐三千点数", "合成卡已有 want 不应被覆写");
  assert.equal(g.redLine, "绝不交出护身符", "合成卡已有 redLine 不应被覆写");
  assert.equal(g.refusal, "直接转身走人", "合成卡空缺字段允许补全");
  assert.ok(z.want.length <= 60, "普通人物更新后应裁剪在 MAX_MIND 内");

  // 2. 卡片分类唯一且互斥
  assert.equal(isCustomUserCard({ isBuiltin: false, isExtracted: false, origin: undefined }), true);
  assert.equal(isCustomUserCard({ isBuiltin: false, isExtracted: true, origin: "extracted" }), false);
  assert.equal(isCustomUserCard({ isBuiltin: false, isExtracted: false, origin: "synthesized" }), false);
  assert.equal(isExtractedStoryCard({ isBuiltin: false, isExtracted: true, origin: "extracted" }), true);
  assert.equal(isExtractedStoryCard({ isBuiltin: false, isExtracted: false, origin: undefined }), false);

  // 3. 老版本升级迁移不再弹旧版经典界面提示，且清掉废弃字段
  const migrated = migrateUIState({ autoCompress: "ask", showModeIntro: true }, 1);
  assert.equal(migrated.uiMode, "simple");
  assert.equal("showModeIntro" in migrated, false);
});

test("创建模式提炼：补全 flaws / abilities / triggers / redLine / refusal / quotes / corrections 并支持增量保留", async () => {
  const { user } = buildCreateExtractPrompt(
    [{ id: "1", sessionId: "cr", role: "user", content: "我想建一个嘴毒心软的修表匠陈伯，底线是不修假表。", createdAt: 1 }],
    null,
  );
  assert.match(user, /"flaws"/);
  assert.match(user, /"abilities"/);
  assert.match(user, /"triggers"/);
  assert.match(user, /"redLine"/);
  assert.match(user, /"quotes"/);

  const draft = await extractCharacterForCreate({
    messages: [{ id: "1", sessionId: "cr", role: "user", content: "陈伯修表很厉害，但有老寒腿，别人催他就会把表退回去。", createdAt: 1 }],
    provider: { model: "mock", baseUrl: "http://mock", apiKey: "k" },
    complete: async () =>
      JSON.stringify({
        name: "陈伯",
        aliases: ["老陈"],
        emoji: "⌚",
        tags: ["修表匠", "嘴硬"],
        description: "老街修表匠",
        appearance: "戴单眼放大镜，灰布围裙",
        personality: "嘴上嫌弃客人毛躁，手里却总顺手多上一点表油",
        triggers: "被催工期时直接把表推回柜台边缘",
        speechStyle: "短句带点老派讽刺",
        background: "在老街开了三十年表铺",
        flaws: "有老寒腿，阴雨天脾气更冲",
        abilities: "听摆轮声就能判出游丝毛病",
        relationships: "主角楼下邻居",
        goals: "把徒弟的手艺带出来再关店",
        redLine: "绝不替人拼装假表",
        refusal: "摘下放大镜把表盒合上递回",
        quotes: [{ context: "被催工期", line: "赶时间你去买块电子表，别来糟蹋机芯。" }],
        corrections: "不要写成和蔼老爷爷",
        triggerWords: ["陈伯", "表铺"],
      }),
  });

  assert.ok(draft);
  assert.equal(draft.name, "陈伯");
  assert.equal(draft.flaws, "有老寒腿，阴雨天脾气更冲");
  assert.equal(draft.abilities, "听摆轮声就能判出游丝毛病");
  assert.equal(draft.triggers, "被催工期时直接把表推回柜台边缘");
  assert.equal(draft.redLine, "绝不替人拼装假表");
  assert.equal(draft.refusal, "摘下放大镜把表盒合上递回");
  assert.match(draft.quotes ?? "", /\[被催工期\]「赶时间你去买块电子表/);
  assert.equal(draft.corrections, "不要写成和蔼老爷爷");
  assert.ok(draft.triggerWords.includes("老陈"));
  assert.ok(draft.triggerWords.includes("表铺"));
});

test("buildExtractPrompt 明确禁止空泛形容词与 MBTI 标签并要求原话摘录", () => {
  const { system, user } = buildExtractPrompt({
    windowText: "AI：测试正文",
    playerCharacterName: "主角A",
    worldBookName: "古代悬疑",
    existingProfiles: [{ name: "裴照野", aliases: ["裴大人"], summary: "大理寺少卿" }],
  });
  assert.match(system, /蒸馏/);
  assert.match(user, /严禁堆砌空洞性格形容词/);
  assert.match(user, /严禁出现 MBTI、星座、依恋类型/);
  assert.match(user, /一字不差原样摘录/);
  assert.match(user, /裴照野（别名：裴大人）：大理寺少卿/);
  assert.match(user, /主角「主角A」不提取/);
});
