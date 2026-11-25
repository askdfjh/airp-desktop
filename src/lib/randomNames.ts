import { pickRandomDifferent, type Rng } from "./openingRandomizer.ts";

/**
 * 开局随机名字池（规范 UI3-5）：快速开始页打开时自动填一个，点骰子换下一个。
 * 按频道分组，避免女频 tab 抽到明显男性名、男频 tab 抽到明显女性名；性别最终仍由主角提示词锁定。
 */
export type NameAudience = "all" | "male" | "female";

/** 偏男性 / 中性偏男 */
export const MALE_NAME_POOL: string[] = [
  "沈砚", "谢时屿", "顾辞舟", "裴无咎", "陆昭", "萧承影", "楚河", "温故",
  "叶知白", "宋再明", "元野", "卫长风", "季云开", "邢彻", "陈默", "周予安",
  "许知远", "方屿", "何洲", "郑北", "魏星河", "顾南川", "梁一鸣", "段清和",
  "夏屿", "贺临", "季禺", "秦野", "林简", "吴见山", "沈星野", "顾时",
  "程未", "宋亦然", "陆零", "白衡", "罗刹", "苏醒", "黎昼", "裴星",
  "岑夜", "韩彻", "纪川", "池野", "余笙", "傅青时",
];

/** 偏女性 */
export const FEMALE_NAME_POOL: string[] = [
  "林晚秋", "江照雪", "云栖", "许听澜", "姜疏影", "苏三两", "沈青梧", "宁素问",
  "白悠然", "温书瑶", "柳孤鸿", "曲阿鸾", "晏红绡", "殷玉铭", "洛清欢", "秦照月",
  "阮清词", "江无霜", "唐棠", "苏晚", "乔一诺", "米可", "赵今夏", "陈知夏",
  "何听白", "时雨", "叶栖", "温以宁", "顾明珠", "宋知微", "裴照", "谢蘅",
  "沈如意", "陆清和", "周令仪", "许南枝", "程雪见", "叶晚", "白露", "苏青禾",
];

/** 中性 / 时代或题材感较强，只在“全部”里用 */
export const NEUTRAL_NAME_POOL: string[] = [
  "零号", "无名", "阿七", "小满", "长夜", "冬至", "青鸟", "远山",
  "不归", "听风", "初见", "三七",
];

export const PLAYER_NAME_POOL: string[] = [
  ...MALE_NAME_POOL,
  ...FEMALE_NAME_POOL,
  ...NEUTRAL_NAME_POOL,
];

function poolFor(audience: NameAudience = "all") {
  if (audience === "male") return MALE_NAME_POOL;
  if (audience === "female") return FEMALE_NAME_POOL;
  return PLAYER_NAME_POOL;
}

/** 随机取一个名字（避免与当前值相同；rng 仅用于测试） */
export function pickRandomName(current?: string, audience: NameAudience = "all", rng?: Rng): string {
  const source = poolFor(audience);
  return pickRandomDifferent(source, current, rng) ?? source[0];
}
