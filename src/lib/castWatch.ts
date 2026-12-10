/**
 * 人物计数（N1）：从场景分析的「本段出场角色」里取名字，算「新增了几个人」。
 * 只做字符串处理，不碰 store，方便单测。
 */

/** 去掉括号注释、书名号、多余空格；空串返回 "" */
export function cleanPersonName(raw: string): string {
  if (!raw) return "";
  let s = String(raw).trim();
  // 全角 / 半角括号及其内容（「沈嬷嬷（府里老人）」→「沈嬷嬷」）
  s = s.replace(/[（(【\[][^）)】\]]*[）)】\]]/g, "");
  // 「主角」「我」这种不是人名，交给调用方过滤；这里只去空白与首尾标点
  s = s.replace(/\s+/g, "");
  s = s.replace(/^[、，,。.;；:：·]+|[、，,。.;；:：·]+$/g, "");
  return s;
}

/** 名字列表：按「、，,；;/」切分，逐个清洗，去重保序 */
export function splitCastNames(raw: string | string[] | undefined | null): string[] {
  if (!raw) return [];
  const list = Array.isArray(raw) ? raw : String(raw).split(/[、，,;；/]/);
  const out: string[] = [];
  for (const item of list) {
    const name = cleanPersonName(item);
    if (name && !out.includes(name)) out.push(name);
  }
  return out;
}

/** 这一轮新增了几个人（不在已见名单里的） */
export function newCastCount(names: string[], seen: string[]): number {
  const set = new Set(seen);
  return names.filter((n) => !set.has(n)).length;
}

export interface CastVerdict {
  overload: boolean;
  /** 触发原因（调试导出用） */
  reason: "" | "new-per-round" | "too-many-on-screen";
}

/** 泛称结尾（N2 第 0 节）：这些名字指的是「哪一类人」，不是某个人 */
const GENERIC_TAILS = [
  "的人",
  "男人",
  "女人",
  "大姐",
  "大妈",
  "大爷",
  "大娘",
  "老人",
  "老头",
  "老太太",
  "小孩",
  "孩子",
  "男孩",
  "女孩",
  "少年",
  "少女",
  "工作人员",
  "服务员",
  "店员",
  "店家",
  "老板",
  "志愿者",
  "路人",
  "行人",
  "小二",
  "掌柜",
  "伙计",
  "小厮",
  "宫女",
  "太监",
  "侍女",
  "丫鬟",
  "姑姑",
  "婆子",
  "仆役",
  "随从",
  "跟班",
  "船夫",
  "车夫",
  "轿夫",
  "守卫",
  "士兵",
  "侍卫",
  "门房",
  "大夫",
  "郎中",
];

/** 带「的」的职业 / 角色描述：「翻手机的男人」「卖花的姑娘」 */
const GENERIC_DESC = /的(男人|女人|人|大姐|姑娘|小伙|后生|老者|老人|孩子|小孩|家伙|汉子)$/;

/**
 * 是不是泛称（路人描述）。
 * 白名单优先：已经在人物表 / 角色卡里的名字，哪怕名字以「大师」结尾也不动。
 */
export function isGenericName(name: string, whitelist: readonly string[] = []): boolean {
  const n = cleanPersonName(name);
  if (!n) return false;
  if (whitelist.some((w) => cleanPersonName(w) === n)) return false;
  if (GENERIC_DESC.test(n)) return true;
  return GENERIC_TAILS.some((tail) => n.endsWith(tail));
}

export interface SplitCastResult {
  /** 有名字的人（进人物表、参与让步统计） */
  names: string[];
  /** 没名字的路人（最多 4 个，只做展示，不进人物表） */
  extras: string[];
}

/**
 * 把场景分析的 cast 拆成「人」和「路人」（N2 第 0 节）。
 * 模型已经把路人写进 extras 的，直接并进来；cast 里漏网的泛称也移进 extras。
 */
export function splitCastPersons(
  cast: readonly string[],
  extrasInput: readonly string[] = [],
  opts: { whitelist?: readonly string[]; extraLimit?: number } = {},
): SplitCastResult {
  const whitelist = opts.whitelist ?? [];
  const limit = opts.extraLimit ?? 4;
  const names: string[] = [];
  const extras: string[] = [];
  const push = (list: string[], value: string, max: number) => {
    const v = cleanPersonName(value);
    if (!v || v === "你" || v === "我" || v === "主角") return;
    if (list.includes(v) || list.length >= max) return;
    list.push(v);
  };
  for (const item of cast) {
    if (isGenericName(item, whitelist)) push(extras, item, limit);
    else push(names, item, 6);
  }
  for (const item of extrasInput) push(extras, item, limit);
  return { names, extras };
}

/**
 * 人物过多（计划 1.5 最后一行）：
 * - 连续两轮各新增 > 1 人；
 * - 或者同屏 > 4 人。
 */
export function castVerdict(recentNewCast: number[], lastCastCount: number): CastVerdict {
  const lastTwo = recentNewCast.slice(-2);
  if (lastTwo.length === 2 && lastTwo.every((n) => n > 1)) {
    return { overload: true, reason: "new-per-round" };
  }
  if (lastCastCount > 4) return { overload: true, reason: "too-many-on-screen" };
  return { overload: false, reason: "" };
}
