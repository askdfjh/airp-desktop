/**
 * “自动匹配”不是随机抽文风：按题材/频道匹配一个明确的输出预设。
 * 这里只做 id 解析，不依赖 store，方便单测与两套界面共用。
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
  "all-business": "longform",
  "all-folklore": "stable",
  "male-upgrade": "creative",
  "male-invincible": "creative",
  "male-cautious": "stable",
  "male-behind": "longform",
  "male-power": "longform",
  "male-career": "longform",
  "female-entertainment": "roleplay",
  "female-palace": "roleplay",
  "female-romance": "roleplay",
  "female-era": "longform",
  "female-career": "longform",
  "female-daily": "roleplay",
  "female-change": "roleplay",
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
  sweet: "roleplay",
  entertainment: "roleplay",
};

const GENRE_RULES: Array<{ re: RegExp; style: MatchedStyleId }> = [
  // 先判重逻辑/规则，避免“无限+言情”被后面的关系词截走
  { re: /规则怪谈|民俗|悬疑|无限|副本|苟道|克制|推理/, style: "stable" },
  { re: /系统|升级|无敌|末世|灾变|高武|逆袭|脑洞|反套路/, style: "creative" },
  { re: /重生|穿越|穿书|经营|种田|基建|争霸|权谋|年代|事业|职场|商业|幕后/, style: "longform" },
  { re: /宫斗|宅斗|宫廷|情感|婚恋|先婚后爱|契约|闪婚|和离|破镜|重逢|恋爱|甜宠|娱乐圈|日常|治愈|反内耗|改命/, style: "roleplay" },
];

export interface AutoStyleInput {
  topicSchemeId?: string | null;
  tropeId?: string | null;
  /** 会话里保存的题材名（中文标签），用于旧会话/没有题材 id 时兜底 */
  genre?: string | null;
  worldId?: string | null;
  mode?: "player" | "novel" | "custom" | null;
  /** 旧会话没有 stylePresetId 时，从系统提示识别玩家视角 */
  systemPrompt?: string | null;
}

/** 自动匹配唯一入口；显式预设由调用方优先处理，不经过这里 */
export function resolveAutoStylePresetId(input: AutoStyleInput): MatchedStyleId {
  if (input.mode === "player") return "player-control";
  // 旧会话自动匹配时没有 mode 字段，但玩家视角的系统提示里有这两句特征
  if (input.systemPrompt && /玩家视角执行准则|第二人称「你」/.test(input.systemPrompt)) {
    return "player-control";
  }
  if (input.topicSchemeId && TOPIC_STYLE_MAP[input.topicSchemeId]) {
    return TOPIC_STYLE_MAP[input.topicSchemeId];
  }
  if (input.tropeId && TROPE_STYLE_MAP[input.tropeId]) {
    return TROPE_STYLE_MAP[input.tropeId];
  }
  const genre = (input.genre ?? "").trim();
  for (const rule of GENRE_RULES) if (rule.re.test(genre)) return rule.style;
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
