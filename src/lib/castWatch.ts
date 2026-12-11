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
  // R36：体貌式称呼的尾词（「深灰道袍中年人」「青衫年轻人」）
  "中年人",
  "年轻人",
  "男子",
  "女子",
  "中年汉子",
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
  // R21：仙侠 / 古风常见称呼，上一版漏了这些，导致「女杂役 / 执事」被当成有名字的人
  "杂役",
  "执事",
  "管事",
  "弟子",
  "外门弟子",
  "内门弟子",
  "修士",
  "道人",
  "道士",
  // R42 实测补：鼠须散修（体貌 + 散修，不是名字）
  "散修",
  "散人",
  "和尚",
  "尼姑",
  "书生",
  "商人",
  "货郎",
  "车把式",
  "衙役",
  "捕快",
  "狱卒",
  "乞丐",
  "信使",
  "使者",
  "刺客",
  "黑衣人",
  "蒙面人",
  // R39：职业 / 关系类泛称（「伙夫」「矮个子同门」这类不可能是名字）
  "伙夫",
  "厨子",
  "伙头",
  "帮厨",
  "更夫",
  "马夫",
  "樵夫",
  "脚夫",
  "同门",
  "同伴",
  "师兄弟",
  // R42 实测补：内门师兄 / 双髻小丫头这类描述性称呼也进了人物表
  "师兄",
  "师弟",
  "师姐",
  "师妹",
  "丫头",
  // R42 实测补：青袍青年（衣着 + 青年）
  "青年",
  "壮年",
  // R42 实测补：背柴老汉 / 短褐壮汉
  "老汉",
  "壮汉",
];

/** R39：整个名字以衣物结尾（灰布短褂、青布短打、黑斗篷）——只判人物表里的名字，不碰正文 */
const CLOTHING_TAIL = /(?:褂|短褂|短褐|袄|袍|衫|裙|斗篷|短打|披风)$/;

/** R42 实测补：「矮个守集人」这类「体貌 + 个 + 身份/人」的名字 */
const SHORT_FORM_PERSON = /^.{1,3}个.{0,4}(?:人|汉|子|婆)$/;

/* ---------- N4a/A4：描述词 + 身份尾词的通用规则 ---------- */

/** 体貌 */
const DESC_BODY = [
  "瘦", "高", "矮", "胖", "壮", "魁梧", "佝偻", "驼背", "跛", "独眼", "独臂",
  "刀疤", "疤脸", "麻脸", "光头", "秃", "络腮", "白发", "白须", "花白", "黑脸",
  "红脸", "圆脸", "方脸", "尖脸", "尖嘴", "鼠须", "长须",
];
/** 颜色 */
const DESC_COLOR = ["青", "灰", "黑", "白", "红", "蓝", "紫", "黄", "褐", "绿"];
/** 衣物 */
const DESC_CLOTHING = ["袍", "衫", "衣", "裙", "甲", "褂", "袄", "褐", "斗篷", "斗笠", "短打", "披风", "布", "草鞋"];
/** 年龄 */
const DESC_AGE = ["中年", "年轻", "年迈", "老", "小"];
/** 位置 / 动作 */
const DESC_PLACE_ACTION = [
  "守", "背", "挑", "卖", "扛", "赶车", "摆摊", "送信", "扫地", "看门",
  "街口", "门口", "村口", "隔壁", "对门", "集上", "堂前",
];
const DESCRIPTORS = [
  ...DESC_BODY,
  ...DESC_COLOR,
  ...DESC_CLOTHING,
  ...DESC_AGE,
  ...DESC_PLACE_ACTION,
];

/** 「X堂 / X铺 / X院」这种地点前缀也当描述词 */
const LOCATION_PREFIX = /(堂|铺|院)$/;
/** 「阿 + 一个字」是小名 */
const NICKNAME_PREFIX = /^阿.$/;

/** A4 的身份尾词（在原有泛称表之外，用于「描述 + 身份」的组合判断） */
const ROLE_TAILS = [
  "人", "客", "者", "汉", "子", "婆", "姑", "叟", "翁", "娘", "哥", "弟", "伯",
  "叔", "老", "修", "徒", "丁", "役", "卒", "兵", "匠", "夫", "妪", "兄", "姐", "妹",
];

function hasDescriptor(prefix: string): boolean {
  if (!prefix) return false;
  if (DESCRIPTORS.some((d) => prefix.includes(d))) return true;
  return LOCATION_PREFIX.test(prefix);
}

/** 尾词前面那段是不是「姓 / 复姓 / 老或小 + 姓 / 阿 + 一个字 / 姓 + 老」 */
function isProtectedPrefix(prefix: string): boolean {
  if (!prefix) return false;
  if (isSurnamePrefix(prefix)) return true;
  if (NICKNAME_PREFIX.test(prefix)) return true;
  if ((prefix.endsWith("老") || prefix.endsWith("小")) && isSurnamePrefix(prefix.slice(0, -1))) return true;
  return false;
}

/** 「颜色 / 衣着 + 人」：灰袍人、青衫客、白衣人（R21） */
const COLOR_PERSON = /^.{1,3}(?:袍|衫|衣|裙|甲)(?:人|客|者)$/;

/** R36：衣着描述 + 人称尾词（深灰道袍中年人、青衫年轻人、穿斗篷的男子），不限前缀字数 */
const CLOTHING_PERSON = /(?:袍|衫|衣|裙|甲|斗篷|短打).*(?:中年人|年轻人|老人|男人|女人|男子|女子|汉子|人|客|者)$/;

/** 「男 / 女 / 老 / 小 + 称呼」：女杂役、老执事（R21） */
const SEX_AGE_PREFIX = /^[男女老小]/;

/**
 * R28：体貌 / 地点 + 人形结尾（瘦高个、瘦高汉子、药堂老者、街口妇人）。
 * 结尾是这些词的，前缀不是姓（也不是「老 / 小 + 姓」）就当路人；「老陈」不受影响。
 */
const BODY_TAILS = ["汉子", "老者", "少年", "姑娘", "妇人", "书生", "婆子", "个", "络腮胡"];

/** 带「的」的职业 / 角色描述：「翻手机的男人」「卖花的姑娘」 */
const GENERIC_DESC = /的(男人|女人|人|大姐|姑娘|小伙|后生|老者|老人|孩子|小孩|家伙|汉子)$/;

/** 百家姓前 150（单姓） */
const SURNAMES = new Set(
  ("赵钱孙李周吴郑王冯陈褚卫蒋沈韩杨朱秦尤许何吕施张孔曹严华金魏陶姜戚谢邹喻柏水窦章云苏潘葛奚范彭郎鲁韦昌马苗凤花方俞任袁柳酆鲍史唐费廉岑薛雷贺倪汤滕殷罗毕郝邬安常乐于时傅皮卞齐康伍余元卜顾孟平黄和穆萧尹姚邵湛汪祁毛禹狄米贝明臧计伏成戴谈宋茅庞熊纪舒屈项祝董梁杜阮蓝闵席季麻强贾路娄危江童颜郭梅盛林刁钟徐邱骆高夏蔡田樊胡凌霍虞万支柯昝管卢莫经房裘缪干解应宗丁宣贲邓郁单杭洪包诸左石崔吉钮龚程嵇邢滑裴陆荣翁荀羊於惠甄曲家封芮羿储靳汲邴糜松井段富巫乌焦巴弓牧隗山谷车侯宓蓬全郗班仰秋仲伊宫宁仇栾暴甘钭厉戎祖武符刘景詹束龙叶幸司韶郜黎蓟薄印宿白怀蒲邰从鄂索咸籍赖卓蔺屠蒙池乔阴胥能苍双闻莘党翟谭贡劳逄姬申扶堵冉宰郦雍却璩桑桂濮牛寿通边扈燕冀郏浦尚农温别庄晏柴瞿阎充慕连茹习宦艾鱼容向古易慎戈廖庾终暨居衡步都耿满弘匡国文寇广禄阙东欧殳沃利蔚越夔隆师巩厍聂晁勾敖融冷訾辛阚那简饶空曾毋沙乜养鞠须丰巢关蒯相查后荆红游竺权逯盖益桓公").split(""),
);

/** 复姓（计划第 0 节） */
const COMPOUND_SURNAMES = new Set([
  "欧阳", "司马", "上官", "诸葛", "慕容", "东方", "南宫", "皇甫", "令狐", "独孤",
  "公孙", "长孙", "宇文", "端木", "司徒",
]);

/** 「姓 + 称呼」：孙婆子 / 王掌柜 / 李大夫 / 刘姑姑 / 欧阳掌柜 */
function isSurnamePrefix(prefix: string): boolean {
  if (!prefix) return false;
  if (COMPOUND_SURNAMES.has(prefix)) return true;
  // 老 / 小 + 姓：老王、小李（后面还带称呼尾的也认）
  if (prefix.length === 2 && (prefix[0] === "老" || prefix[0] === "小")) {
    return SURNAMES.has(prefix[1]);
  }
  return prefix.length === 1 && SURNAMES.has(prefix);
}

/**
 * 是不是泛称（路人描述）。
 * 白名单优先：已经在人物表 / 角色卡里的名字，哪怕名字以「大师」结尾也不动。
 * R13：「姓 + 称呼」（孙婆子 / 王掌柜 / 李大夫）是固定称呼，算人名；只有纯称呼
 * （掌柜 / 宫女）、「的」字描述（掌事的姑姑）、非姓氏修饰（掌事姑姑 / 提灯宫女）才算路人。
 */
export function isGenericName(name: string, whitelist: readonly string[] = []): boolean {
  const n = cleanPersonName(name);
  if (!n) return false;
  if (whitelist.some((w) => cleanPersonName(w) === n)) return false;
  // R39：整个名字以衣物结尾（灰布短褂、青布短打）——不可能是人名
  if (CLOTHING_TAIL.test(n)) return true;
  // R42：矮个守集人 / 瘦高个挑夫
  if (SHORT_FORM_PERSON.test(n)) return true;
  // N4a：描述词 + 身份尾词的通用规则（刀疤脸汉子、独眼客、白须老叟、村口老妪、黑脸卒）
  if (isGenericByDescription(n)) return true;
  if (GENERIC_DESC.test(n)) return true;
  // R21：颜色 / 衣着 + 人（灰袍人、青衫客、白衣人）
  if (COLOR_PERSON.test(n)) return true;
  // R36：衣着描述 + 人称尾词（深灰道袍中年人、青衫年轻人）；白名单里已有的名字不受影响
  if (CLOTHING_PERSON.test(n)) return true;
  // R28：体貌 / 地点 + 人形结尾；前缀是姓的（李老者、孙婆子）仍算人
  const bodyTail = BODY_TAILS.find((t) => n.length >= t.length && n.endsWith(t));
  if (bodyTail) {
    const head = n.slice(0, n.length - bodyTail.length);
    return !isSurnamePrefix(head) && !SEX_AGE_PREFIX.test(head);
  }
  // 最长结尾命中：孙婆子 → 婆子，留下「孙」；掌事姑姑 → 姑姑，留下「掌事」
  const tail = GENERIC_TAILS.filter((t) => n.endsWith(t)).sort((a, b) => b.length - a.length)[0];
  if (!tail) return false;
  let prefix = n.slice(0, n.length - tail.length);
  if (!prefix) return true;
  if (prefix.includes("的")) return true;
  if (isSurnamePrefix(prefix)) return false;
  // R21：男 / 女 / 老 / 小 + 称呼 仍是路人（女杂役、老执事）；去掉前缀后再看是不是「姓 + 称呼」
  if (SEX_AGE_PREFIX.test(prefix)) {
    prefix = prefix.slice(1);
    if (!prefix || isSurnamePrefix(prefix)) return !prefix;
  }
  return true;
}

/**
 * N4a/A4：通用的「描述词 + 身份尾词」规则。
 * 名字以身份尾词结尾，尾词前面那段里有描述词，且不是「姓 / 复姓 / 老或小 + 姓 / 阿 + 一个字」→ 路人。
 * 只用于补充原有补丁规则没覆盖的新叫法；白名单仍由调用方先过滤。
 */
export function isGenericByDescription(name: string): boolean {
  const n = cleanPersonName(name);
  if (!n) return false;
  const tail = ROLE_TAILS.filter((t) => n.length > t.length && n.endsWith(t)).sort((a, b) => b.length - a.length)[0];
  if (!tail) return false;
  const prefix = n.slice(0, n.length - tail.length);
  if (isProtectedPrefix(prefix)) return false;
  return hasDescriptor(prefix);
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
