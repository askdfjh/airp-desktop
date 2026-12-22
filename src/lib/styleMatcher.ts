import type { CastPackId } from "./randomness/castPacks";
import { getStage } from "./randomness/stagePool";

/**
 * “自动匹配”不是随机抽文风：按题材 / 世界底座 / 套系匹配明确的输出预设与笔触指引。
 * 视角（玩家视角 / 小说视角）已独立由叙事规则承担，不再覆盖文风预设。
 */

export type MatchedStyleId = "balanced" | "stable" | "creative" | "longform" | "roleplay" | "player-control";

/** 题材卡 id 的精确映射（优先于关键词） */
export const TOPIC_STYLE_MAP: Record<string, MatchedStyleId> = {
  "all-rebirth": "longform",
  "all-transmigration": "longform",
  "all-system": "creative",
  "all-apocalypse": "longform",
  "all-infinite": "stable",
  "all-rules": "stable",
  "all-business": "balanced",
  "all-folklore": "stable",
  "male-upgrade": "creative",
  "male-invincible": "creative",
  "male-cautious": "stable",
  "male-behind": "longform",
  "male-power": "longform",
  "male-career": "longform",
  "female-entertainment": "longform",
  "female-palace": "roleplay",
  "female-romance": "roleplay",
  "female-era": "longform",
  "female-career": "longform",
  "female-daily": "balanced",
  "female-change": "longform",
};

/** 热梗 id 兜底映射（没有题材卡时使用） */
const TROPE_STYLE_MAP: Record<string, MatchedStyleId> = {
  system: "creative",
  upgrade: "creative",
  infinite: "stable",
  rules: "stable",
  apocalypse: "longform",
  reincarnation: "longform",
  transmigration: "longform",
  business: "longform",
  power: "longform",
  career: "longform",
  era: "longform",
  palace: "roleplay",
  romance: "roleplay",
  marriage: "roleplay",
  sweet: "balanced",
  entertainment: "roleplay",
};

const GENRE_RULES: Array<{ re: RegExp; style: MatchedStyleId }> = [
  // 先判重逻辑/规则，避免“无限+言情”被后面的关系词截走
  { re: /规则怪谈|民俗|悬疑|无限|副本|苟道|克制|推理|克苏鲁/, style: "stable" },
  { re: /系统|升级|无敌|高武|逆袭|脑洞|反套路|修仙|玄幻|西幻/, style: "creative" },
  { re: /末世|灾变|废土|科幻|赛博|重生|穿越|穿书|经营|种田|基建|争霸|权谋|年代|事业|职场|商业|幕后|历史/, style: "longform" },
  { re: /宫斗|宅斗|宫廷|情感|婚恋|先婚后爱|契约|闪婚|和离|破镜|重逢|恋爱|甜宠|娱乐圈|反内耗|改命/, style: "roleplay" },
  { re: /日常|治愈|退休|市井|乡土/, style: "balanced" },
];

export interface AutoStyleInput {
  topicSchemeId?: string | null;
  tropeId?: string | null;
  /** 会话里保存的题材名（中文标签），用于旧会话/没有题材 id 时兜底 */
  genre?: string | null;
  worldId?: string | null;
  worldBaseId?: string | null;
  stageId?: string | null;
  castPack?: CastPackId | null;
  /** 频道标识（男频 / 女频 / 全频道），用于启用女频专属氛围感写作层 */
  audience?: "all" | "male" | "female" | null;
  mode?: "player" | "novel" | "custom" | null;
  /** 保留向后兼容字段，不再因第二人称强制切到 player-control */
  systemPrompt?: string | null;
}

export interface AutoProseCraft {
  id: string;
  label: string;
  presetId: MatchedStyleId;
  craft: string;
}

const PROSE_PROFILES = {
  romanceModern: {
    id: "romance-modern",
    label: "细腻拉扯",
    presetId: "roleplay" as MatchedStyleId,
    craft:
      "笔触细腻克制，重在日常光影、视线停顿、细微动作与潜台词；对话贴近真实生活口吻，少用夸张宣言和旁白总结，让心动、试探与分寸感在具体小事里自然流动。",
  },
  ancientRefined: {
    id: "ancient-refined",
    label: "雅致分寸",
    presetId: "roleplay" as MatchedStyleId,
    craft:
      "行文带克制的古意而不堆砌辞藻，注重礼数、称谓与话里有话的分寸；借器物、茶盏、衣饰与进退神态映出人物心思，节奏从容有留白。",
  },
  lifeWarm: {
    id: "life-warm",
    label: "烟火轻快",
    presetId: "balanced" as MatchedStyleId,
    craft:
      "文风松弛明快，多写气味、声音、手头活计与邻里人情等生活实感；幽默自然不刻意玩梗，情绪温暖克制，少用大起大落的戏剧腔。",
  },
  eraGrounded: {
    id: "era-grounded",
    label: "年代实感",
    presetId: "longform" as MatchedStyleId,
    craft:
      "语言朴实接地气，贴合时代口吻与日常物料细节（票证、作息、院落与人情往来），避免混入现代网络热词；以琐碎生计里的韧劲与温情托起故事。",
  },
  suspenseRestraint: {
    id: "suspense-restraint",
    label: "留白渗意",
    presetId: "stable" as MatchedStyleId,
    craft:
      "叙事冷静克制、节奏张弛有度，先立住日常实感再从细微违和处渗出寒意；善用感官错位与信息留白，不提前点破谜底，少用直白形容去替读者说害怕。",
  },
  fantasyBrisk: {
    id: "fantasy-brisk",
    label: "画面干脆",
    presetId: "creative" as MatchedStyleId,
    craft:
      "动作与场景落笔利落、画面开阔有层次，实力与气场多借周围人的反应和环境细节衬托；推进爽快而不空洞，避免堆砌无意义的数值报幕。",
  },
  dramaSharp: {
    id: "drama-sharp",
    label: "凝练见锋",
    presetId: "longform" as MatchedStyleId,
    craft:
      "行文干练有分量，对话暗含立场交换与利害权衡，动作与节奏利落不拖沓；把行业或局势的真实规则落到具体细节上，不空谈宏大格局。",
  },
  scifiGrit: {
    id: "scifi-grit",
    label: "冷峻硬朗",
    presetId: "longform" as MatchedStyleId,
    craft:
      "句子利落冷峻，注重环境实感、物资稀缺与器物技术的真实触感；节奏讲究张弛有度，激烈遭遇后允许落定休整、营地日常与克制实在的人际互动，不必每段末尾强行空降新危机或伏击。",
  },
  balancedNarrative: {
    id: "balanced-narrative",
    label: "平衡叙事",
    presetId: "balanced" as MatchedStyleId,
    craft:
      "场景、动作与对话均衡展开，对话口语自然、各有声口；用具体细节和行为呈现人物情绪，少用抽象旁白做结论。",
  },
} as const;

export const AUTO_PROSE_PROFILES: readonly AutoProseCraft[] = Object.values(PROSE_PROFILES);

/**
 * 按题材 / 底座 / 舞台 / 套系解析最贴合的自动文风气质与基础预设。
 * 优先级：明确悬疑怪谈 > 年代 > 末世科幻 > 古风言情宅门 > 现代情感 > 烟火生活 > 权谋事业 > 玄幻热血 > 兜底。
 */
export function resolveAutoProseCraft(input: AutoStyleInput): AutoProseCraft {
  const topic = input.topicSchemeId ?? "";
  const stage = input.stageId ?? "";
  const base = input.worldBaseId || getStage(stage)?.base || input.worldId || "";
  const pack = input.castPack ?? null;
  const trope = input.tropeId ?? "";
  const genre = (input.genre ?? "").trim();

  // 1. 悬疑 / 规则怪谈 / 民俗 / 无限 / 克苏鲁
  if (
    topic === "all-rules" ||
    topic === "all-folklore" ||
    topic === "all-infinite" ||
    stage === "rulehorror" ||
    stage === "folklore" ||
    stage === "mystery" ||
    stage === "mythos" ||
    stage === "infinite" ||
    base === "mythos" ||
    base === "infinite" ||
    pack === "thriller" ||
    /规则怪谈|民俗|悬疑|无限|副本|推理|克苏鲁/.test(genre)
  ) {
    return PROSE_PROFILES.suspenseRestraint;
  }

  // 2. 年代生活
  if (topic === "female-era" || base === "era" || stage === "retro" || trope === "era" || /年代/.test(genre)) {
    return PROSE_PROFILES.eraGrounded;
  }

  // 3. 末世 / 废土 / 科幻 / 赛博
  if (
    topic === "all-apocalypse" ||
    base === "apocalypse" ||
    base === "future" ||
    stage === "apocalypse" ||
    stage === "cyber" ||
    stage === "scifi" ||
    stage === "steampunk" ||
    trope === "apocalypse" ||
    /末世|废土|灾变|科幻|赛博|星际/.test(genre)
  ) {
    return PROSE_PROFILES.scifiGrit;
  }

  // 4. 古风言情 / 仙侠情感 / 宫廷 / 宅斗（轻松日常保留烟火轻快，不强塞礼数宫斗感）
  if (
    topic === "female-palace" ||
    stage === "palace" ||
    stage === "zhaidou" ||
    ((base === "ancient" || base === "cultivation") && (topic === "female-romance" || pack === "romance")) ||
    (base === "ancient" && topic === "female-change") ||
    /宫斗|宅斗|宫廷|古言/.test(genre)
  ) {
    return PROSE_PROFILES.ancientRefined;
  }

  // 5. 现代情感 / 校园心动 / 婚恋
  if (
    topic === "female-romance" ||
    stage === "romance" ||
    stage === "school" ||
    pack === "romance" ||
    trope === "romance" ||
    trope === "marriage" ||
    /情感|婚恋|先婚后爱|契约|闪婚|破镜|重逢|恋爱|甜宠|校园/.test(genre)
  ) {
    return PROSE_PROFILES.romanceModern;
  }

  // 6. 显式生活日常 / 退休 / 乡土 / 经营种田
  if (
    topic === "female-daily" ||
    topic === "all-business" ||
    stage === "silver" ||
    stage === "rural" ||
    trope === "sweet" ||
    trope === "business" ||
    /日常|治愈|退休|市井|乡土|小院|经营|种田/.test(genre)
  ) {
    return PROSE_PROFILES.lifeWarm;
  }

  // 7. 权谋 / 事业 / 职场 / 娱乐圈 / 历史 / 电竞（放在泛 pack=life 之前，避免职场/娱乐圈/女事业被吞进生活日常）
  if (
    topic === "male-power" ||
    topic === "male-behind" ||
    topic === "male-career" ||
    topic === "female-career" ||
    topic === "female-entertainment" ||
    topic === "female-change" ||
    stage === "workplace" ||
    stage === "entertainment" ||
    stage === "history" ||
    stage === "esports" ||
    trope === "power" ||
    trope === "career" ||
    trope === "entertainment" ||
    /争霸|权谋|朝堂|职场|事业|商业|娱乐圈|历史|电竞/.test(genre)
  ) {
    return PROSE_PROFILES.dramaSharp;
  }

  // 7b. 其余生活套系兜底（未命中职场/娱乐等强冲突题材时）
  if (pack === "life") {
    return PROSE_PROFILES.lifeWarm;
  }

  // 8. 修仙 / 玄幻 / 西幻 / 升级 / 系统 / 武侠
  if (
    topic === "male-upgrade" ||
    topic === "male-invincible" ||
    topic === "male-cautious" ||
    topic === "all-system" ||
    base === "cultivation" ||
    base === "otherworld" ||
    stage === "cultivation" ||
    stage === "fantasy" ||
    stage === "western" ||
    stage === "wuxia" ||
    trope === "upgrade" ||
    trope === "system" ||
    /修仙|玄幻|仙侠|西幻|异世|武侠|升级|无敌|系统|高武/.test(genre)
  ) {
    return PROSE_PROFILES.fantasyBrisk;
  }

  // 9. 重生 / 穿越等跨底座题材按预设兜底
  const presetId = resolveAutoStylePresetId(input);
  if (presetId === "longform") return PROSE_PROFILES.dramaSharp;
  if (presetId === "creative") return PROSE_PROFILES.fantasyBrisk;
  if (presetId === "stable") return PROSE_PROFILES.suspenseRestraint;
  if (presetId === "roleplay") return PROSE_PROFILES.romanceModern;
  return PROSE_PROFILES.balancedNarrative;
}

/** 自动匹配唯一入口；显式预设由调用方优先处理，不经过这里 */
export function resolveAutoStylePresetId(input: AutoStyleInput): MatchedStyleId {
  if (input.topicSchemeId && TOPIC_STYLE_MAP[input.topicSchemeId]) {
    return TOPIC_STYLE_MAP[input.topicSchemeId];
  }
  if (input.tropeId && TROPE_STYLE_MAP[input.tropeId]) {
    return TROPE_STYLE_MAP[input.tropeId];
  }
  const genre = (input.genre ?? "").trim();
  for (const rule of GENRE_RULES) if (rule.re.test(genre)) return rule.style;
  if (input.stageId || input.worldBaseId || input.castPack) {
    const stage = input.stageId ?? "";
    if (["rulehorror", "folklore", "mystery", "mythos", "infinite"].includes(stage) || input.castPack === "thriller") {
      return "stable";
    }
    if (["romance", "school", "palace", "zhaidou", "entertainment"].includes(stage) || input.castPack === "romance") {
      return "roleplay";
    }
    if (["cultivation", "fantasy", "western", "wuxia"].includes(stage)) {
      return "creative";
    }
    if (["workplace", "history", "retro", "apocalypse", "cyber", "scifi", "steampunk"].includes(stage)) {
      return "longform";
    }
  }
  return "balanced";
}

export function resolveAutoStyleForSession(session: {
  genre?: string | null;
  systemPrompt?: string | null;
} | null | undefined): MatchedStyleId {
  if (!session) return "balanced";
  return resolveAutoStylePresetId({
    genre: session.genre,
    systemPrompt: session.systemPrompt,
  });
}

const FEMALE_GENRE_RE = /情感|婚恋|宫斗|宅斗|宫廷|娱乐圈|年代|反内耗|改命|女频|古言|甜宠|先婚后爱|破镜/;
const FEMALE_PROMPT_RE = /【感情线规划】|【开局规划】|主角性别：女|女主角/;

/** 判断当前故事是否处于女频语境（显式男频/男频题材始终返回 false；旧存档支持按 systemPrompt 轻兜底） */
export function isFemaleChannelContext(input: AutoStyleInput): boolean {
  const topic = input.topicSchemeId ?? "";
  if (input.audience === "male" || topic.startsWith("male-")) return false;
  if (input.audience === "female" || topic.startsWith("female-")) return true;
  if (input.castPack === "romance") return true;
  const genre = (input.genre ?? "").trim();
  if (FEMALE_GENRE_RE.test(genre)) return true;
  if (!input.audience && input.systemPrompt && FEMALE_PROMPT_RE.test(input.systemPrompt)) return true;
  return false;
}

/** 判断当前故事是否处于显式男频语境 */
export function isMaleChannelContext(input: AutoStyleInput): boolean {
  const topic = input.topicSchemeId ?? "";
  if (input.audience === "female" || topic.startsWith("female-")) return false;
  return input.audience === "male" || topic.startsWith("male-");
}

/**
 * 女频专属氛围感写作层（独立于主文风之外轻量叠加，有约束力但不写死）：
 * 引导模型按情节轻重灵活取用感官切面、材质微镜头、空间分寸与以物载情，
 * 同时避开廉价 AI 套话，不拖慢原题材主线推进。
 */
export function resolveFemaleAtmosphereCraft(input: AutoStyleInput): string | null {
  if (!isFemaleChannelContext(input)) return null;
  const stage = input.stageId ?? "";
  const base = input.worldBaseId || getStage(stage)?.base || input.worldId || "";
  const topic = input.topicSchemeId ?? "";
  const genre = (input.genre ?? "").trim();

  let baseTint = "现代语境可多借光影明暗、织物香氛、私密边界与日常里的微妙停顿立住场子。";
  if (base === "ancient" || stage === "palace" || stage === "zhaidou" || topic === "female-palace" || /宫斗|宅斗|古言|古代/.test(genre)) {
    baseTint = "古代语境可多借器物茶烟、熏香织绣、檐下风物与礼制进退的分寸感立住场子，古意克制而不堆砌辞藻。";
  } else if (base === "cultivation" || stage === "cultivation" || /修仙|仙侠/.test(genre)) {
    baseTint = "仙侠语境可多借灵气冷暖、云雾山风、衣袂器纹与道心克制立住场子，清逸疏离中带出温度。";
  } else if (base === "era" || stage === "retro" || topic === "female-era" || /年代/.test(genre)) {
    baseTint = "年代语境可多借旧衣粗布、院落烟火、票证茶缸等质朴物料里的温热反差立住场子。";
  } else if (base === "apocalypse" || base === "future" || topic === "all-apocalypse" || /末世|废土|科幻|赛博/.test(genre)) {
    baseTint = "末世或近未来语境可多借冷硬环境里的微弱光源、衣料风尘与紧绷间隙的片刻松弛立住反差感。";
  }

  return [
    "以下氛围技法随情节轻重灵活取用（每幕自然落一两处即可，不必段段堆砌，也不要拖慢主线推进）：",
    "1. 感官切面入场：转场或起笔优先抓 1-2 个带温度、湿度、光线明暗或环境低噪的微观锚点，让空间气场先于对话立住，避免干巴巴报地点。",
    "2. 质感与微镜头立人：写人物避开空泛外貌夸赞，多借衣料垂坠与袖口领口细节、随身器物、目光停顿、指节动作与说话气口映出气质和心境。",
    "3. 距离与分寸拉扯：人物相处善用站位远近、视线交错后移开的半拍、将触未触的停顿与安静留白，让张力在克制试探里自然流动。",
    "4. 以物载情与留白：用具体物件承接情绪余韵，关键情绪处放慢镜头、切短句留白，用动作与停顿替代旁白下结论。",
    `5. 底座风物侧重：${baseTint}`,
  ].join("\n");
}

/**
 * 男频轻量叙事技法层（不加任何开局选项，只做写作质感校准且不写死）：
 * 压住数值报幕与空洞口号，把爽感与压迫感落到具体代价、博弈与旁观者反应上。
 */
export function resolveMaleCraftGuide(input: AutoStyleInput): string | null {
  if (!isMaleChannelContext(input)) return null;
  return [
    "以下叙事技法随情节自然取用（保持高自由度与随机爽感，不必每段硬套）：",
    "1. 节奏利落不水字：动作、交锋与局势推进干脆直接，少写空洞战力旁白与重复心理铺垫。",
    "2. 侧面立住气场与爽感：实力、布局或破局的分量多借对手误判、旁观者反应和具体代价来衬托，避免直接报数值或喊口号。",
    "3. 筹码与博弈落到实处：人物交锋围绕真实利益、信息差与退路展开，对手保有自己的算盘和底线，不降智送人头。",
    "4. 情感自然作点缀：若有异性互动，保持克制分寸、顺着主线节奏自然带过，不喧宾夺主拖慢推进。",
  ].join("\n");
}

/**
 * 全频道通用表达层去 AI 味底线（仅在非「文风空白」且未使用自定义 promptBlocks 时轻注入）：
 * 聚焦最常见且不影响剧情/人设的结构性 AI 腔，保留人物内心念头与正常标点节奏，不搞机械禁词替换。
 */
export const NATURAL_PROSE_BASELINE = [
  "以下为表达层自然感底线（仅约束句式与声口，不限制剧情推进与人物内心戏）：",
  "1. 禁翻案腔与机械排比：少用「不是……而是……」「与其说……不如说……」「看似……实则……」等先立靶再推翻的句式，判断直接正面写出；并列句两项为限，避免三项以上工整排比。",
  "2. 禁万能安抚腔与说教腔：人物对话按各自立场、脾气与利益说话，避免动辄出现「我理解你」「我陪你」「你有权决定」等客服/心理咨询式模板安慰。",
  "3. 写完即停、不强行升华：动作与对白已经透出情绪时，可以写人物当下具体的念头与犹豫，但不在句尾用旁白下结论，更不以伪文学金句或空泛抒情强行收尾。",
  "4. 每段推进新变化：新段落应带来新动作、新信息、新抉择或关系微变，不把同一情绪或事实换词原地复述两遍。",
  "5. 避开高频套话与滥用破折号：少用「空气凝固」「心跳漏拍」「眸色暗了暗」「勾起玩味一笑」等廉价套话及抽象名词配具体动词的硬抒情；破折号仅用于话锋打断或真实停顿，不作万能连接符。",
].join("\n");
