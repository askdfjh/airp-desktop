export type WorldBaseId =
  | "modern"
  | "era"
  | "ancient"
  | "cultivation"
  | "future"
  | "otherworld"
  | "infinite"
  | "apocalypse"
  | "mythos"
  | "custom";

export interface WorldFoundation {
  id: WorldBaseId;
  label: string;
  description: string;
  builtinBookId?: string;
  aliases: string[];
}

export const WORLD_FOUNDATIONS: WorldFoundation[] = [
  {
    id: "modern",
    label: "现代",
    description: "现实社会、都市生活、行业与家庭关系的通用底座。",
    builtinBookId: "wb-builtin-modern",
    aliases: ["现代", "现实", "都市", "城市"],
  },
  {
    id: "era",
    label: "年代",
    description: "七八十年代：票证、供销社、知青、招工与个体户。",
    builtinBookId: "wb-builtin-retro",
    aliases: ["年代", "七十年代", "八十年代", "知青", "供销社"],
  },
  {
    id: "ancient",
    label: "古代",
    description: "王朝、礼制、身份、家族与江湖秩序的通用底座。",
    builtinBookId: "wb-builtin-ancient",
    aliases: ["古代", "宫廷", "宅斗", "古言"],
  },
  {
    id: "cultivation",
    label: "仙侠",
    description: "灵气、境界、宗门、法宝与超凡因果的通用底座。",
    builtinBookId: "wb-builtin-xianxia",
    aliases: ["修仙", "仙侠", "玄幻", "修炼"],
  },
  {
    id: "future",
    label: "未来",
    description: "科技文明、星际社会、人工智能与未来生存的通用底座。",
    builtinBookId: "wb-builtin-scifi",
    aliases: ["未来", "科幻", "星际", "赛博"],
  },
  {
    id: "otherworld",
    label: "玄幻",
    description: "魔法、种族、王国、冒险与异文明的通用底座。",
    builtinBookId: "wb-builtin-otherworld",
    aliases: ["异世界", "奇幻", "魔法", "西幻"],
  },
  {
    id: "infinite",
    label: "副本",
    description: "副本、任务、轮回、倒计时与通关规则的通用底座。",
    builtinBookId: "wb-builtin-infinite",
    aliases: ["无限", "副本", "轮回", "任务"],
  },
  {
    id: "apocalypse",
    label: "废土",
    description: "灾变之后的地表：资源枯竭、秩序崩塌、聚居地与拾荒。",
    builtinBookId: "wb-builtin-apocalypse",
    aliases: ["末世", "废土", "灾变", "末日", "丧尸"],
  },
  {
    id: "mythos",
    label: "怪谈",
    description: "不可名状之物、规则禁忌、民俗禁忌与认知崩坏的通用底座。",
    aliases: ["怪谈", "克苏鲁", "灵异", "超自然", "禁忌"],
  },
  {
    id: "custom",
    label: "自定义",
    description: "由用户创建的独立世界底座。",
    aliases: ["自定义"],
  },
];

const FOUNDATION_MAP = new Map(WORLD_FOUNDATIONS.map((foundation) => [foundation.id, foundation]));

export function getWorldFoundation(id: string | null | undefined) {
  return FOUNDATION_MAP.get(id as WorldBaseId) || WORLD_FOUNDATIONS.find((foundation) => foundation.aliases.includes(id || "")) || FOUNDATION_MAP.get("custom")!;
}

export function worldFoundationLabel(id: string | null | undefined): string {
  return getWorldFoundation(id).label;
}

const LEGACY_BOOK_BASE_MAP: Record<string, WorldBaseId> = {
  "wb-builtin-palace": "ancient",
  "wb-builtin-zhaidou": "ancient",
  "wb-builtin-fantasy": "otherworld",
  "wb-builtin-urban": "modern",
  "wb-builtin-romance": "modern",
  "wb-builtin-entertainment": "modern",
  "wb-builtin-rulehorror": "modern",
  "wb-builtin-folklore": "modern",
};

/**
 * 把「书身上记的底座引用」归一成底座 id。
 * 自定义书存的是内置书 id（如 wb-builtin-xianxia），不是 foundation id（cultivation）。
 */
export function resolveWorldBaseId(ref: string | null | undefined): string {
  const value = (ref ?? "").trim();
  if (!value) return "";
  const byBook = WORLD_FOUNDATIONS.find((f) => f.builtinBookId === value);
  if (byBook) return byBook.id;
  if (LEGACY_BOOK_BASE_MAP[value]) return LEGACY_BOOK_BASE_MAP[value];
  return getWorldFoundation(value).id;
}

