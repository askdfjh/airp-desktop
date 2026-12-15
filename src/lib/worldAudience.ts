import type { WorldBook } from "@/types";

export type WorldAudience = "male" | "female";
export type WorldAudienceFilter = "all" | WorldAudience;

const FEMALE_RE = /女频|女主|女性|言情|甜宠|宫廷|宫斗|宅斗|后宫|古言|现言|娱乐圈|恋爱|婚恋|重生年代|破镜重圆|先婚后爱|快穿|穿书|年代文|重生年代|契约婚姻/;
const MALE_RE = /男频|男主|男性|修仙|仙侠|玄幻|东方玄幻|都市异能|无限流|科幻|星际|民俗|悬疑|规则怪谈|冒险|战斗|争霸|升级|系统流|签到流|任务系统|高武|灵气复苏|末世|赘婿|退婚流/;

export function inferWorldBookAudience(book: WorldBook): WorldAudience | null {
  const text = [book.name, book.theme, book.description, ...book.tags].join(" ");
  if (FEMALE_RE.test(text)) return "female";
  if (MALE_RE.test(text)) return "male";
  return null;
}

export function audienceLabel(audience: WorldAudience) {
  return audience === "female" ? "女频" : "男频";
}

export function defaultPlayerNameForAudience(audience: WorldAudience | null | undefined) {
  if (audience === "female") return "女主";
  if (audience === "male") return "男主";
  return "主角";
}

/**
 * 开局有效频道：用户明确选择 > 题材专属频道 > 世界/规则书推断。
 * 快速开始“全部”不参与；随机开局会先把抽中的频道写进 uiAudience。
 */
export function resolveEffectiveAudience(params: {
  uiAudience?: "all" | WorldAudience | null;
  topicAudience?: "all" | WorldAudience | null;
  worldAudience?: WorldAudience | null;
}): WorldAudience | null {
  if (params.uiAudience === "male" || params.uiAudience === "female") return params.uiAudience;
  if (params.topicAudience === "male" || params.topicAudience === "female") return params.topicAudience;
  return params.worldAudience ?? null;
}

export interface ProtagonistProfileInput {
  name: string;
  appearance?: string;
  personality?: string;
  background?: string;
  tags?: string[];
}

export function buildProtagonistPrompt(params: {
  playerName: string;
  typedName: boolean;
  audience: WorldAudience | null | undefined;
  /** 用户主动选了自定义角色卡：角色卡设定优先，频道只做默认 */
  characterBound?: boolean;
  /** 选中角色卡的完整信息（外貌/性格/背景/标签） */
  characterProfile?: ProtagonistProfileInput | null;
  /** 名字是系统随机生成，不是用户起的：不能反过来让 AI 按名字猜性别 */
  generatedName?: boolean;
}) {
  const gender =
    params.audience === "female"
      ? "女性（女主）"
      : params.audience === "male"
        ? "男性（男主）"
        : null;

  if (params.characterBound) {
    const base =
      `【主角设定】主角名为「${params.playerName}」，以用户所选角色卡为准。` +
      "性别、身份、外貌与背景遵循角色卡；不要因为频道标签或名字气质改写角色卡的设定。";
    const profile = params.characterProfile;
    if (!profile) return base;
    const details = [
      profile.appearance?.trim() ? `- 外貌：${profile.appearance.trim().slice(0, 140)}` : "",
      profile.personality?.trim() ? `- 性格：${profile.personality.trim().slice(0, 140)}` : "",
      profile.background?.trim() ? `- 背景：${profile.background.trim().slice(0, 220)}` : "",
      profile.tags && profile.tags.length > 0 ? `- 标签：${profile.tags.slice(0, 6).join("、")}` : "",
    ].filter(Boolean);
    if (details.length === 0) return base;
    return `${base}\n${details.join("\n")}\n开局处境、世界反馈与周围人物的态度请自然贴合上述主角设定。`;
  }
  if (gender) {
    if (params.generatedName) {
      return (
        `【主角设定】主角名为「${params.playerName}」（由系统随机生成，只作为称呼）。` +
        `本次为${params.audience === "female" ? "女频" : "男频"}开局，主角性别固定为${gender}，` +
        "禁止因为名字中性或偏另一性别而改写性别、称谓和身体描写。身份与处境围绕这个性别自然展开。"
      );
    }
    if (params.typedName) {
      return (
        `【主角设定】主角名为「${params.playerName}」。` +
        `本次为${params.audience === "female" ? "女频" : "男频"}开局，主角性别固定为${gender}；` +
        "名字只作为称呼，不得根据名字气质猜测或反转性别。" +
        "请据此自然生成身份、称谓、处境与关系。"
      );
    }
    return (
      `【主角设定】用户没有起名。本次为${params.audience === "female" ? "女频" : "男频"}开局，` +
      `主角性别固定为${gender}，可用「${params.audience === "female" ? "女主" : "男主"}」代称；` +
      "请围绕这个性别展开身份、处境与关系，不要把主角性别写反。"
    );
  }
  if (params.typedName) {
    return `【主角设定】主角名为「${params.playerName}」。请根据名字气质、时代语境与世界设定，自然生成相对应的身份与称谓，不要把主角性别写反。`;
  }
  return "【主角设定】用户没有起名，主角可用「主角」代称，并根据当前世界自然设定身份。";
}
