// 配角岗位套系：按题材气质分 4 套，全部用中性位置词描述人物所处关系/社会位置，
// 不预设道德立场或"必爱/必敌/必阻"，具体性格张力交给性格基因与世界观去涌现。
// 每套设 7 个岗位（2 必出 + 5 可选），单局抽 2 必出 + 2~3 可选 = 4~5 人；
// 可选岗位与舞台/机制/基因共用同一套 0.55^n 随机冷却。

export type CastPackId = "romance" | "life" | "power" | "thriller";

export type SlotId =
  // 情感关系向
  | "love_lead"
  | "confidant"
  | "love_rival"
  | "family_bar"
  | "matchmaker"
  | "elder_guide"
  | "old_tie"
  // 日常成长向（都市 / 职场 / 校园 / 娱乐 / 乡土 / 退休 / 年代 / 经营）
  | "overseer"
  | "companion"
  | "competitor"
  | "patron"
  | "connector"
  | "mentor"
  | "wild_peer"
  // 权谋超凡向（修仙 / 玄幻 / 西幻 / 蒸汽 / 科幻 / 赛博 / 宫廷 / 宅门 / 历史 / 武侠）
  | "order"
  | "ally_peer"
  | "crisis"
  | "resource"
  | "intel"
  | "anchor"
  | "pawn"
  // 悬疑生存向（悬疑 / 末世 / 副本 / 规则怪谈 / 克苏鲁 / 民俗）
  | "site_order"
  | "partner"
  | "threat"
  | "witness"
  | "supplier"
  | "veteran"
  | "bystander";

export interface SlotDef {
  id: SlotId;
  pack: CastPackId;
  /** 内部中性岗位名：仅用于日志/测试，绝不直接喂给大模型抄写 */
  label: string;
  /** 喂给大模型的中性位置说明：只定社交距离与场景位置，不预设善恶或强套路 */
  hint: string;
}

export interface CastPack {
  id: CastPackId;
  label: string;
  /** 每局必出的 2 个基础锚点岗位（1 纵向/核心 + 1 横向/身边） */
  required: readonly SlotId[];
  /** 可选池（5 个）：按 0.55^n 随机冷却无放回抽 2~3 个 */
  optional: readonly SlotId[];
  /** 预置人物表初始议程时优先挂钩的核心驱动槽位 */
  agendaSlots: readonly SlotId[];
}

export const SLOT_DEFS: Readonly<Record<SlotId, SlotDef>> = {
  // ===== 1. 情感关系向 =====
  love_lead: {
    id: "love_lead",
    pack: "romance",
    label: "核心关系人",
    hint: "与主角产生主要情感交集的人（按当前世界观落成具体身份，如搭档、上司、同窗、青梅竹马或契约对象等；关系走向随相处变化）",
  },
  confidant: {
    id: "confidant",
    pack: "romance",
    label: "身边熟人",
    hint: "与主角生活圈重合、日常经常碰面的近旁熟识（落成具体身份，如室友、闺蜜、发小、同事或贴身随从等）",
  },
  love_rival: {
    id: "love_rival",
    pack: "romance",
    label: "关系变数",
    hint: "与主角或核心人物同处一个圈层、容易引发对比或微妙张力的人（落成具体身份，如同辈熟人、旧相识、联姻人选或同路人等）",
  },
  family_bar: {
    id: "family_bar",
    pack: "romance",
    label: "家门长辈",
    hint: "代表家庭、家族或所处圈层规矩与期待的长辈（落成具体身份，如家人、族中掌事或直属主管等）",
  },
  matchmaker: {
    id: "matchmaker",
    pack: "romance",
    label: "共同交集",
    hint: "同时认识多方、常在日常场合把几拨人连到一起的人（落成具体身份，如共同朋友、邻居、店主或活动组织者等）",
  },
  elder_guide: {
    id: "elder_guide",
    pack: "romance",
    label: "旁观前辈",
    hint: "阅历更深、站在稍远位置看待局中人的兄姐或长辈（落成具体身份）",
  },
  old_tie: {
    id: "old_tie",
    pack: "romance",
    label: "过往旧识",
    hint: "与主角或局中人有早年交集的故人（落成具体身份，如昔日同窗、前同事、旧友等）",
  },

  // ===== 2. 日常成长向 =====
  overseer: {
    id: "overseer",
    pack: "life",
    label: "圈内主事",
    hint: "在当前圈子里负责拍板、管事或定标准的人（按当前世界观落成具体身份，如导师、制片人、主管、教练、村干部、厂长或当家人等）",
  },
  companion: {
    id: "companion",
    pack: "life",
    label: "同圈伙伴",
    hint: "与主角在同一圈层频繁共事或日常来往的人（落成具体身份，如室友、队友、同事、邻居或合伙人等）",
  },
  competitor: {
    id: "competitor",
    pack: "life",
    label: "同行同辈",
    hint: "与主角赛道相近、容易产生比较或分歧的同龄人（落成具体身份，如同业者、同窗、同组同事或同场选手等）",
  },
  patron: {
    id: "patron",
    pack: "life",
    label: "外部往来",
    hint: "掌握外部机会、渠道或项目往来的合作方与客源（落成具体身份，如客户、经纪人、供货商、甲方或投资人等）",
  },
  connector: {
    id: "connector",
    pack: "life",
    label: "熟络邻里",
    hint: "人面广、熟悉圈内人情与日常动向的熟面孔（落成具体身份，如资深助理、老同学、常客、社区熟人或店老板等）",
  },
  mentor: {
    id: "mentor",
    pack: "life",
    label: "资深前辈",
    hint: "在行内资历更深、专业标准高但不轻言示好的老前辈（落成具体身份，如老手艺人、资深教练、老教授或退居二线的名家等）",
  },
  wild_peer: {
    id: "wild_peer",
    pack: "life",
    label: "圈外新客",
    hint: "来自相邻圈子或刚入局、想法与常规不同的人（落成具体身份，如新来成员、跨行合作者、性格直接的熟客等）",
  },

  // ===== 3. 权谋超凡向 =====
  order: {
    id: "order",
    pack: "power",
    label: "高位主事",
    hint: "在当前势力或地界居于高位、握有名位或规矩裁量的人（按当前世界观落成具体身份，如长老、主母、领主、舰长、帮主或官员等）",
  },
  ally_peer: {
    id: "ally_peer",
    pack: "power",
    label: "同辈同行",
    hint: "与主角层级相近、有直接往来且各有打算的同辈（落成具体身份，如同门、同僚、搭档、护卫或世家子弟等）",
  },
  crisis: {
    id: "crisis",
    pack: "power",
    label: "立场分歧者",
    hint: "与主角诉求或立场存在错位、容易在利益或选择上相撞的人（按当前世界观落成具体身份）",
  },
  resource: {
    id: "resource",
    pack: "power",
    label: "渠道经手",
    hint: "经手物资、门路、商道或各类交易的中间人物（落成具体身份，如掌柜、行商、军需官、技术掮客或管事等）",
  },
  intel: {
    id: "intel",
    pack: "power",
    label: "见闻广博者",
    hint: "走动范围广、对各方风声与旧闻颇有耳闻的人（落成具体身份，如茶楼东家、游方行者、幕僚、记者或酒馆老板等）",
  },
  anchor: {
    id: "anchor",
    pack: "power",
    label: "资深名宿",
    hint: "资历、眼界或本事远超常人、态度难测的退隐或老派人物（落成具体身份，如闭关长老、名宿、隐退大人物等）",
  },
  pawn: {
    id: "pawn",
    pack: "power",
    label: "基层熟手",
    hint: "身处基层或边缘位置、熟悉实际门道却常被忽略的人（落成具体身份，如外门弟子、管事、失势旧族、基层技术员等）",
  },

  // ===== 4. 悬疑生存向 =====
  site_order: {
    id: "site_order",
    pack: "thriller",
    label: "当值主事",
    hint: "在当前现场负责维持秩序、安排行动或把关流程的人（按当前世界观落成具体身份，如带队负责人、避难所管事、值守主管、村中主事等）",
  },
  partner: {
    id: "partner",
    pack: "thriller",
    label: "同行伙伴",
    hint: "与主角身处同一局面、需要彼此照应又各有顾虑的同路人（落成具体身份，如新入队成员、同车乘客、搭档或幸存同伴等）",
  },
  threat: {
    id: "threat",
    pack: "thriller",
    label: "异常变数",
    hint: "言行与常理略有偏差、可能打破现有平衡的局中人（按当前世界观落成具体身份）",
  },
  witness: {
    id: "witness",
    pack: "thriller",
    label: "旧事见证",
    hint: "目睹过部分经过或了解本地旧事、但有所保留的人（落成具体身份，如目击者、本地老人、前任值班人或调查员等）",
  },
  supplier: {
    id: "supplier",
    pack: "thriller",
    label: "物资经手",
    hint: "经手补给、工具、药品或落脚处的人（落成具体身份，如库管、医生、换物商贩或站点管理员等）",
  },
  veteran: {
    id: "veteran",
    pack: "thriller",
    label: "老练同行",
    hint: "经历过类似场面、行事谨慎且熟知代价的过来人（落成具体身份）",
  },
  bystander: {
    id: "bystander",
    pack: "thriller",
    label: "本地常人",
    hint: "原本只是过普通日子的当地居民或旁观者，却意外被卷入其中（落成具体身份，如店员、住户、守夜人或村民等）",
  },
};

export const CAST_PACKS: Readonly<Record<CastPackId, CastPack>> = {
  romance: {
    id: "romance",
    label: "情感关系",
    required: ["love_lead", "confidant"],
    optional: ["love_rival", "family_bar", "matchmaker", "elder_guide", "old_tie"],
    agendaSlots: ["love_lead", "love_rival", "family_bar"],
  },
  life: {
    id: "life",
    label: "日常成长",
    required: ["overseer", "companion"],
    optional: ["competitor", "patron", "connector", "mentor", "wild_peer"],
    agendaSlots: ["overseer", "competitor", "patron"],
  },
  power: {
    id: "power",
    label: "权谋超凡",
    required: ["order", "ally_peer"],
    optional: ["crisis", "resource", "intel", "anchor", "pawn"],
    agendaSlots: ["order", "crisis", "resource"],
  },
  thriller: {
    id: "thriller",
    label: "悬疑生存",
    required: ["site_order", "partner"],
    optional: ["threat", "witness", "supplier", "veteran", "bystander"],
    agendaSlots: ["site_order", "threat", "witness"],
  },
};

export const SLOT_LABELS: Readonly<Record<SlotId, string>> = Object.fromEntries(
  (Object.values(SLOT_DEFS) as SlotDef[]).map((s) => [s.id, s.label]),
) as Readonly<Record<SlotId, string>>;

export const SLOT_PROMPT_HINTS: Readonly<Record<SlotId, string>> = Object.fromEntries(
  (Object.values(SLOT_DEFS) as SlotDef[]).map((s) => [s.id, s.hint]),
) as Readonly<Record<SlotId, string>>;

export function slotsForPack(packId: CastPackId): readonly SlotId[] {
  const pack = CAST_PACKS[packId];
  return [...pack.required, ...pack.optional];
}

const CORE_AGENDA_SET = new Set<string>(
  Object.values(CAST_PACKS).flatMap((p) => p.agendaSlots),
);

export function isCoreAgendaSlot(slot: string | undefined): boolean {
  return !!slot && CORE_AGENDA_SET.has(slot);
}

/** 幕后议程的三步推进节奏：按套系分级，避免情感与日常全走「施压逼人 → 收网兑现」 */
export const PACK_AGENDA_STEPS: Readonly<Record<CastPackId, readonly string[]>> = {
  romance: ["留心试探", "主动靠近", "挑明态度"],
  life: ["私下筹备", "着手推进", "见个分晓"],
  power: ["试探口风", "步步施压", "摊牌收口"],
  thriller: ["暗中试探", "步步逼近", "摊牌兑现"],
};

export function agendaStepsForPack(pack?: CastPackId): string[] {
  return [...(pack ? PACK_AGENDA_STEPS[pack] : PACK_AGENDA_STEPS.power)];
}

/** 25 个舞台各自默认的配角套系 */
export const STAGE_DEFAULT_PACK: Readonly<Record<string, CastPackId>> = {
  romance: "romance",

  modern: "life",
  workplace: "life",
  school: "life",
  esports: "life",
  entertainment: "life",
  rural: "life",
  silver: "life",
  retro: "life",

  cultivation: "power",
  fantasy: "power",
  western: "power",
  steampunk: "power",
  scifi: "power",
  cyber: "power",
  palace: "power",
  zhaidou: "power",
  history: "power",
  wuxia: "power",

  mystery: "thriller",
  apocalypse: "thriller",
  infinite: "thriller",
  rulehorror: "thriller",
  mythos: "thriller",
  folklore: "thriller",
};

export function defaultCastPackForStage(stageId: string): CastPackId {
  return STAGE_DEFAULT_PACK[stageId] ?? "life";
}

/**
 * 题材或规则书对配角套系的显式覆写：
 * 当题材的核心气质跨底座时生效（如古言/仙侠的情感婚恋仍用 romance 套系，
 * 古代轻松日常/种田经营用 life 套系，现代幕后流用 power 套系，末世用 thriller 套系）。
 * 未命中返回 undefined，由抽中的舞台按默认映射决定。
 */
const TOPIC_PACK_OVERRIDE: Readonly<Record<string, CastPackId>> = {
  "female-romance": "romance",
  // 女频宅斗/宫廷以人物关系与感情切入为主，不套纯男频势力博弈三步与强制反派规则
  "female-palace": "romance",
  "female-career": "life",
  "female-change": "life",
  "female-daily": "life",
  "female-era": "life",
  "all-business": "life",
  "male-behind": "power",
  "male-power": "power",
  "all-apocalypse": "thriller",
  "all-rules": "thriller",
  "all-folklore": "thriller",
  "all-infinite": "thriller",
};

const BOOK_PACK_OVERRIDE: Readonly<Record<string, CastPackId>> = {
  "wb-builtin-romance": "romance",
  "wb-builtin-retro": "life",
  "wb-builtin-entertainment": "life",
  "wb-builtin-apocalypse": "thriller",
  "wb-builtin-folklore": "thriller",
  "wb-builtin-rulehorror": "thriller",
};

export function resolveCastPackOverride(params: {
  topicId?: string | null;
  bookId?: string | null;
}): CastPackId | undefined {
  if (params.topicId && TOPIC_PACK_OVERRIDE[params.topicId]) {
    return TOPIC_PACK_OVERRIDE[params.topicId];
  }
  if (params.bookId && BOOK_PACK_OVERRIDE[params.bookId]) {
    return BOOK_PACK_OVERRIDE[params.bookId];
  }
  return undefined;
}

export function resolveCastPack(params: {
  stageId: string;
  topicId?: string | null;
  bookId?: string | null;
}): CastPackId {
  return resolveCastPackOverride(params) ?? defaultCastPackForStage(params.stageId);
}
