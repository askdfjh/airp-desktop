import type { WorldAudience } from "./worldAudience.ts";
import { pickRandom, type Rng } from "./openingRandomizer.ts";

export type WorldviewId =
  | "modern"
  | "ancient"
  | "otherworld"
  | "cultivation"
  | "fantasy"
  | "urban"
  | "infinite"
  | "scifi"
  | "apocalypse"
  | "folklore"
  | "rulehorror"
  | "palace"
  | "zhaidou"
  | "retro"
  | "romance"
  | "entertainment"
  | "custom";

export type TropeCategory = "通用热门" | "男频高频" | "女频高频";

export type HotTropeId =
  | "none"
  | "system"
  | "reincarnation"
  | "transmigration"
  | "upgrade"
  | "infinite"
  | "apocalypse"
  | "rules"
  | "comeback"
  | "power"
  | "career"
  | "romance"
  | "marriage"
  | "business"
  | "entertainment"
  | "palace"
  | "era"
  | "sweet";

export interface HotTrope {
  id: HotTropeId;
  label: string;
  category: TropeCategory;
  hook: string;
  rule: string;
  audiences: Array<WorldAudience | "all">;
  compatibleWorldviews: WorldviewId[];
  keywords: RegExp[];
}

export const WORLDVIEW_LABELS: Record<WorldviewId, string> = {
  modern: "现代都市",
  ancient: "古代架空",
  otherworld: "异世西幻",
  cultivation: "修炼体系",
  fantasy: "玄幻大陆",
  urban: "现代都市",
  infinite: "副本空间",
  scifi: "科幻星际",
  apocalypse: "末世求生",
  folklore: "民俗悬疑",
  rulehorror: "规则怪谈",
  palace: "古代宫廷",
  zhaidou: "古代宅门",
  retro: "年代生活",
  romance: "现代情感",
  entertainment: "现代娱乐",
  custom: "自定义",
};

export const HOT_TROPES: HotTrope[] = [
  {
    id: "system",
    label: "系统流",
    category: "通用热门",
    hook: "第一章出现系统面板、任务、奖励与代价。",
    rule: "系统只能作为推进剧情的工具，不要替代世界原本的力量体系；奖励要有代价或限制。",
    audiences: ["all"],
    compatibleWorldviews: ["modern", "ancient", "otherworld", "cultivation", "fantasy", "urban", "infinite", "scifi", "apocalypse", "folklore", "palace", "zhaidou", "retro", "entertainment", "custom"],
    keywords: [/系统流|签到流|任务系统|系统提示|开局系统|打卡系统|成就面板|面板/],
  },
  {
    id: "reincarnation",
    label: "重生 / 回档",
    category: "通用热门",
    hook: "主角回到命运转折点，带着记忆抢先改命。",
    rule: "前世记忆只提供信息差，不直接破坏世界规则；第一章要给出明确的改命目标。",
    audiences: ["all"],
    compatibleWorldviews: ["modern", "ancient", "otherworld", "cultivation", "fantasy", "urban", "apocalypse", "folklore", "palace", "zhaidou", "retro", "romance", "entertainment", "custom"],
    keywords: [/重生|回档|回到.*年|再活一次|逆转人生|改命/],
  },
  {
    id: "transmigration",
    label: "穿越 / 穿书",
    category: "通用热门",
    hook: "主角醒来进入新身份，立刻面对身份危机或原剧情节点。",
    rule: "重点写出错位身份与剧情节点压力；若用户或规则书指定了具体作品世界观则遵循设定，否则保持结构自洽。",
    audiences: ["all"],
    compatibleWorldviews: ["modern", "ancient", "otherworld", "cultivation", "fantasy", "urban", "scifi", "apocalypse", "palace", "zhaidou", "retro", "romance", "entertainment", "custom"],
    keywords: [/穿书|穿越|穿到|穿成|路人甲|炮灰|反派自救|新身份/],
  },
  {
    id: "infinite",
    label: "无限 / 副本",
    category: "通用热门",
    hook: "副本、任务、倒计时和陌生队友同时出现。",
    rule: "副本规则与通关条件必须清晰可验证；副本世界可以是经典影视、动漫、游戏、小说或历史神话等大众熟知的世界观，也可以是原创副本，但须在主神空间/副本规则的大框架内推进，不脱离任务、代价与轮回逻辑。",
    audiences: ["all"],
    compatibleWorldviews: ["modern", "infinite", "urban", "apocalypse", "folklore", "rulehorror", "scifi", "custom"],
    keywords: [/无限流|副本|轮回者|通关|任务面板|倒计时/],
  },
  {
    id: "apocalypse",
    label: "末世求生",
    category: "通用热门",
    hook: "秩序松动后的生存处境、单一核心灾变、稀缺资源权衡或陌生人之间的试探与互助。",
    rule: "单局只围绕一种核心灾变展开（如丧尸危机、极端天灾、致命瘟疫或能源停摆中的一种），不叠加多种末世灾种；人物来历与落脚点随场景自然落定，不预设固定职业或脸谱化反派，并在危机间隙保留休整、日常与喘息节奏。",
    audiences: ["all"],
    compatibleWorldviews: ["modern", "urban", "cultivation", "scifi", "apocalypse", "infinite", "rulehorror", "custom"],
    keywords: [/末世|丧尸|天灾|瘟疫|停电|求生|避难所|灾变|物资/],
  },
  {
    id: "rules",
    label: "规则怪谈",
    category: "通用热门",
    hook: "纸条、禁忌、异常现象与第一次试探。",
    rule: "规则与异常须在当前世界观内自洽落地，以可观察的线索、禁忌和违规代价推动悬疑解谜。",
    audiences: ["all"],
    compatibleWorldviews: ["modern", "rulehorror", "folklore", "urban", "infinite", "apocalypse", "custom"],
    keywords: [/规则怪谈|规则|禁忌|纸条|怪谈|诡异守则/],
  },
  {
    id: "upgrade",
    label: "升级流 / 高武",
    category: "男频高频",
    hook: "资质测试、武道切磋、灵气复苏、战力面板或第一场越级挑战。",
    rule: "升级路径要和世界力量体系一致，第一章只给短期目标，不要一步封顶。",
    audiences: ["male"],
    compatibleWorldviews: ["modern", "ancient", "otherworld", "cultivation", "fantasy", "urban", "infinite", "scifi", "apocalypse", "custom"],
    keywords: [/高武|武道|灵气复苏|升级流|战力|觉醒|资质测试|修炼等级/],
  },
  {
    id: "comeback",
    label: "退婚 / 逆袭",
    category: "男频高频",
    hook: "被轻视、被退婚、被逐出或被当众羞辱后，第一步反击。",
    rule: "重点写压迫、目标和反击节奏，人物关系与恩怨自然服务于当前世界观。",
    audiences: ["male"],
    compatibleWorldviews: ["modern", "ancient", "otherworld", "cultivation", "fantasy", "urban", "palace", "custom"],
    keywords: [/退婚流|退婚|逆袭|废柴|被逐出|当众羞辱|赘婿|战神回归/],
  },
  {
    id: "power",
    label: "争霸 / 权谋",
    category: "男频高频",
    hook: "朝堂站队、兵权调度、宗门夺权、王位纷争或第一场阵营博弈。",
    rule: "权谋冲突必须落在利益、筹码、情报与站队上，各方都有各自的算盘与退路，不要写成无脑降智。",
    audiences: ["male", "female"],
    compatibleWorldviews: ["ancient", "palace", "zhaidou", "cultivation", "fantasy", "otherworld", "modern", "scifi", "custom"],
    keywords: [/争霸|权谋|朝堂|兵权|夺嫡|幕后|布局|操盘/],
  },
  {
    id: "career",
    label: "职场 / 事业",
    category: "通用热门",
    hook: "项目危机、关键面试、合同陷阱、行业竞标、被抢功或证明专业能力的第一战。",
    rule: "事业线爽点来自专业判断、人脉博弈与破局能力，行业细节与现实筹码要具体，不要用金手指一键碾压。",
    audiences: ["all"],
    compatibleWorldviews: ["modern", "urban", "retro", "ancient", "zhaidou", "entertainment", "custom"],
    keywords: [/职场|事业|创业|面试|合同|商业|行业|翻盘|掌柜/],
  },
  {
    id: "business",
    label: "经营 / 基建",
    category: "男频高频",
    hook: "开局一间店、一块地、一座领地或一个濒危组织。",
    rule: "经营目标要具体，第一位客人、第一笔订单或第一场危机要马上出现。",
    audiences: ["male", "female"],
    compatibleWorldviews: ["modern", "ancient", "otherworld", "cultivation", "fantasy", "urban", "scifi", "apocalypse", "retro", "palace", "zhaidou", "custom"],
    keywords: [/经营|基建|开店|店铺|领地|工坊|种田|发家致富/],
  },
  {
    id: "romance",
    label: "情感 / 婚恋",
    category: "女频高频",
    hook: "旧人重逢、契约关系、身份悬殊、误会拉扯或命运羁绊中的情感试探。",
    rule: "感情推进必须依托具体事件、立场冲突与相处细节，贴合当前世界观的婚恋与人际伦理（古代/仙侠不写现代领证同居），避免无铺垫的单向宠爱。",
    audiences: ["female"],
    compatibleWorldviews: ["modern", "romance", "ancient", "palace", "zhaidou", "cultivation", "fantasy", "otherworld", "urban", "retro", "custom"],
    keywords: [/情感|婚恋|破镜重圆|救赎|契约关系|师徒|联姻|和离|久别重逢/],
  },
  {
    id: "marriage",
    label: "先婚后爱",
    category: "女频高频",
    hook: "协议、领证、同居、公开场合和关系误判。",
    rule: "感情推进要靠冲突和相处，不要直接跳到无条件宠爱。",
    audiences: ["female"],
    compatibleWorldviews: ["modern", "romance", "urban", "ancient", "palace", "zhaidou", "cultivation", "custom"],
    keywords: [/先婚后爱|契约婚姻|协议婚姻|闪婚|婚后|联姻/],
  },
  {
    id: "palace",
    label: "宫斗 / 宅斗",
    category: "女频高频",
    hook: "入宫入府、请安、掌家、选秀或第一场礼貌试探。",
    rule: "冲突来自制度、身份和利益，不要把宅斗写成单纯吵架。",
    audiences: ["female"],
    compatibleWorldviews: ["ancient", "palace", "zhaidou", "cultivation", "fantasy", "custom"],
    keywords: [/宫斗|宅斗|古言|选秀|后宅|入宫|请安|掌家/],
  },
  {
    id: "era",
    label: "年代 / 种田",
    category: "女频高频",
    hook: "身处七八十年代，家庭风波、生计门路与时代变迁同时展开。",
    rule: "时代细节要具体，爽点来自选择、手艺、资源调配和关系修复。",
    audiences: ["female", "male"],
    compatibleWorldviews: ["modern", "retro", "urban", "custom"],
    keywords: [/年代文|重生年代|八零|七零|六零|下乡|赶山|赶海/],
  },
  {
    id: "entertainment",
    label: "热搜 / 娱乐圈",
    category: "女频高频",
    hook: "热搜、片场、选秀、经纪人、公关危机或翻红机会。",
    rule: "行业事件要具体，主角要有可展示的能力或选择，而不只是被动挨骂。",
    audiences: ["female"],
    compatibleWorldviews: ["modern", "entertainment", "romance", "urban", "custom"],
    keywords: [/娱乐圈|选秀|热搜|片场|经纪人|明星|公关危机/],
  },
  {
    id: "sweet",
    label: "甜宠 / 治愈",
    category: "女频高频",
    hook: "温暖相遇、误会解除、共同生活或互相救场。",
    rule: "甜感来自行动细节和关系递进，避免无缘由的单向宠溺。",
    audiences: ["female"],
    compatibleWorldviews: ["modern", "ancient", "romance", "retro", "zhaidou", "palace", "custom"],
    keywords: [/甜宠|治愈|双向奔赴|破镜重圆|久别重逢|日常/],
  },
];

export function resolveWorldviewId(id: string | null | undefined): WorldviewId {
  if (!id) return "custom";
  const alias: Record<string, WorldviewId> = {
    "修仙/仙侠": "cultivation",
    仙侠: "cultivation",
    修仙: "cultivation",
    玄幻: "fantasy",
    东方玄幻: "fantasy",
     都市: "urban",
     现代都市: "modern",
     "现代都市·异能": "urban",
    无限流: "infinite",
    副本: "infinite",
    科幻: "scifi",
    星际: "scifi",
    末日求生: "apocalypse",
    末世求生: "apocalypse",
    民俗悬疑: "folklore",
    规则怪谈: "rulehorror",
    "古代·宫廷": "palace",
    宫廷: "palace",
    古言宅斗: "zhaidou",
    宅斗: "zhaidou",
    重生年代: "retro",
    年代: "retro",
    现代言情: "romance",
    "现代都市·甜宠": "romance",
    "现代都市·娱乐圈": "entertainment",
    娱乐圈: "entertainment",
    古代: "ancient",
    古代架空: "ancient",
    异世界: "otherworld",
    西幻: "otherworld",
    异世西幻: "otherworld",
    "异世·西幻魔法": "otherworld",
  };
  if (alias[id]) return alias[id];
  return (Object.prototype.hasOwnProperty.call(WORLDVIEW_LABELS, id) ? id : "custom") as WorldviewId;
}

export function worldviewLabelForId(id: string | null | undefined) {
  return WORLDVIEW_LABELS[resolveWorldviewId(id)];
}

export const TROPE_DEFAULT_WORLDVIEW: Record<Exclude<HotTropeId, "none">, WorldviewId> = {
  system: "cultivation",
  reincarnation: "retro",
  transmigration: "palace",
  upgrade: "cultivation",
  infinite: "infinite",
  apocalypse: "apocalypse",
  rules: "rulehorror",
  comeback: "cultivation",
  power: "ancient",
  career: "modern",
  romance: "romance",
  business: "urban",
  marriage: "romance",
  palace: "palace",
  era: "retro",
  entertainment: "entertainment",
  sweet: "romance",
};

export function defaultWorldviewForTrope(id: HotTropeId | string | null | undefined): WorldviewId {
  const trope = getTropeById(id);
  if (!trope || trope.id === "none") return "custom";
  return TROPE_DEFAULT_WORLDVIEW[trope.id as Exclude<HotTropeId, "none">] || trope.compatibleWorldviews[0] || "custom";
}

export interface StarterTopicOption {
  id: string;
  label: string;
  tropeId: Exclude<HotTropeId, "none">;
  worldviewId: WorldviewId;
  description: string;
}

export const STARTER_TOPIC_OPTIONS: StarterTopicOption[] = [
  {
    id: "cultivation-system",
    label: "系统修仙",
    tropeId: "system",
    worldviewId: "cultivation",
    description: "修仙世界为底座，系统只负责推动任务、奖励和代价。",
  },
  {
    id: "cultivation-comeback",
    label: "退婚逆袭",
    tropeId: "comeback",
    worldviewId: "cultivation",
    description: "修仙/玄幻底座下的羞辱、退婚、反击和成长线。",
  },
  {
    id: "urban-apocalypse",
    label: "现实末世求生",
    tropeId: "apocalypse",
    worldviewId: "apocalypse",
    description: "现实城市或近未来社会崩塌后的物资、避难与队伍选择。",
  },
  {
    id: "cultivation-apocalypse",
    label: "修仙末世求生",
    tropeId: "apocalypse",
    worldviewId: "cultivation",
    description: "修仙世界遭遇灵气灾变、魔潮或宗门秩序崩塌后的求生。",
  },
  {
    id: "retro-rebirth",
    label: "重生年代",
    tropeId: "reincarnation",
    worldviewId: "retro",
    description: "重生到七八十年代，围绕家庭、资源和命运改写展开。",
  },
  {
    id: "palace-rebirth",
    label: "重生古代",
    tropeId: "reincarnation",
    worldviewId: "palace",
    description: "重生到古代宫廷/权力结构中，用记忆差改写命运。",
  },
  {
    id: "infinite-instance",
    label: "无限副本",
    tropeId: "infinite",
    worldviewId: "infinite",
    description: "副本、任务、倒计时和通关规则共同推动第一幕。",
  },
  {
    id: "rule-horror",
    label: "规则怪谈",
    tropeId: "rules",
    worldviewId: "rulehorror",
    description: "围绕禁忌、纸条、异常规则和第一次试探开局。",
  },
  {
    id: "entertainment-hotsearch",
    label: "娱乐圈热搜",
    tropeId: "entertainment",
    worldviewId: "entertainment",
    description: "娱乐圈行业规则下的热搜、片场、选秀或公关危机。",
  },
  {
    id: "romance-marriage",
    label: "现代先婚后爱",
    tropeId: "marriage",
    worldviewId: "romance",
    description: "现代情感底座下的协议、误会、相处和关系推进。",
  },
  {
    id: "palace-intrigue",
    label: "宫廷宅斗",
    tropeId: "palace",
    worldviewId: "palace",
    description: "古代制度、身份与利益结构下的权谋和生存。",
  },
  {
    id: "urban-business",
    label: "经营基建",
    tropeId: "business",
    worldviewId: "urban",
    description: "现实/都市底座下，从店铺、组织或据点经营切入。",
  },
];

function matchAudience(trope: HotTrope, audience: WorldAudience | null | undefined) {
  return trope.audiences.includes("all") || (audience ? trope.audiences.includes(audience) : true);
}

function uniqueTropes(tropes: HotTrope[]) {
  const seen = new Set<string>();
  return tropes.filter((trope) => {
    if (seen.has(trope.id)) return false;
    seen.add(trope.id);
    return true;
  });
}

export function getHotTropes(audience: WorldAudience | null | undefined) {
  return HOT_TROPES.filter((trope) => matchAudience(trope, audience));
}

export function getTropeById(id: HotTropeId | string | null | undefined) {
  return HOT_TROPES.find((trope) => trope.id === id) || null;
}

export function detectHotTropes(text: string, audience: WorldAudience | null | undefined) {
  const target = text.replace(/\s+/g, "");
  return getHotTropes(audience).filter((trope) => trope.keywords.some((re) => re.test(target)));
}

export function isTropeCompatibleWithWorldview(
  trope: HotTrope,
  worldviewId: string | null | undefined,
) {
  return trope.compatibleWorldviews.includes(resolveWorldviewId(worldviewId));
}

export function getCompatibleTropes(params: {
  worldviewId?: string | null;
  audience?: WorldAudience | null;
  worldText?: string;
}) {
  const worldviewId = resolveWorldviewId(params.worldviewId);
  const compatible = getHotTropes(params.audience).filter((trope) => trope.compatibleWorldviews.includes(worldviewId));
  const detected = params.worldText
    ? detectHotTropes(params.worldText, params.audience).filter((trope) => trope.compatibleWorldviews.includes(worldviewId))
    : [];
  const pool = uniqueTropes([...detected, ...compatible]);
  return pool;
}

export function pickDeterministicTrope(params: {
  worldviewId?: string | null;
  audience?: WorldAudience | null;
  worldName: string;
  worldText?: string;
}) {
  const pool = getCompatibleTropes(params);
  if (pool.length === 0) return null;
  const signature = params.worldName
    .split("")
    .reduce((sum, ch) => sum + ch.charCodeAt(0), 0);
  return pool[signature % pool.length];
}

/** AI 即兴：从完整兼容池随机抽一个叙事引擎，不再固定前三项 */
export function pickRandomCompatibleTrope(
  params: {
    worldviewId?: string | null;
    audience?: WorldAudience | null;
    worldText?: string;
  },
  rng?: Rng,
) {
  return pickRandom(getCompatibleTropes(params), rng) ?? null;
}

export function buildTropeSystemPrompt(params: {
  tropeId: HotTropeId | string | null | undefined;
  worldviewId?: string | null;
}) {
  const trope = getTropeById(params.tropeId);
  if (!trope) return "";
  const worldview = worldviewLabelForId(params.worldviewId);
  const workPolicy =
    trope.id === "infinite"
      ? "副本世界可直接采用大众熟知的经典影视、动漫、小说、游戏或神话历史世界观（可出现原著背景、势力与人物），也可采用原创副本；请围绕任务目标、倒计时与生存代价展开，不要把原著当流水账照搬。"
      : "若用户或当前规则书指定了特定作品世界观，遵循该设定；否则优先以原创人物与桥段展开。";
  return (
    `【题材方向】本次采用「${trope.label}」作为叙事引擎。规则书负责守住世界大框架（世界名为「${worldview}」）不跑偏，题材引擎在规则书大框架内驱动第一幕与叙事冲突。\n` +
    `第一钩子：${trope.hook}\n` +
    `执行规则：${trope.rule}\n` +
    workPolicy
  );
}

export function buildTropeOpeningDirective(params: {
  tropeId: HotTropeId | string | null | undefined;
  worldviewId?: string | null;
}) {
  const trope = getTropeById(params.tropeId);
  if (!trope) return "";
  const worldview = worldviewLabelForId(params.worldviewId);
  const workPolicy =
    trope.id === "infinite"
      ? "副本世界可进入大众熟知的影视、动漫、小说、游戏世界观（保留任务与生存代价），也可原创。"
      : "如无指定作品设定，优先用原创人物与冲突展开。";
  return (
    `\n\n【开局题材校准】本次开局不要只按世界观随机出场景，而要把「${trope.label}」作为叙事引擎嵌入第一幕；` +
    `规则书（世界名「${worldview}」）守住大框架，题材规则在其内推动冲突。第一处事件钩子请围绕：${trope.hook}` +
    workPolicy
  );
}

export function buildHotTropeHint(params: {
  audience: WorldAudience | null | undefined;
  worldName: string;
  worldviewId?: string | null;
  tropeId?: HotTropeId | string | null;
  rng?: Rng;
}) {
  const selected = getTropeById(params.tropeId);
  if (selected) {
    return buildTropeSystemPrompt({ tropeId: selected.id, worldviewId: params.worldviewId });
  }

  // 没有显式题材时，从完整兼容池随机选一个叙事引擎并直接采用；
  // 之前这里取前 3 个让模型“自己选”，实际导致每次开局都落回同样三条。
  const picked = pickRandomCompatibleTrope(
    { worldviewId: params.worldviewId, audience: params.audience },
    params.rng,
  );
  if (picked) {
    return buildTropeSystemPrompt({ tropeId: picked.id, worldviewId: params.worldviewId });
  }
  return "【题材方向】本次不绑定固定热门题材，请遵循当前规则书大框架，从世界规则与主角处境中自然生长出第一处冲突。";
}
