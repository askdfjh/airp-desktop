/**
 * 开局随机核心：统一使用不可预测的随机源，并把每次 AI 开局落成一份可执行的“随机简报”。
 * 这里不依赖 React / store，便于单测覆盖；算法本身不是安全随机，只用于避免固定模板。
 */

export type Rng = (max: number) => number;
export type OpeningAudience = "male" | "female";

/** 默认随机源：浏览器/Node 有 crypto 时用 crypto，避免 Math.random 在连续点击下过于规整 */
export const secureRng: Rng = (max: number) => {
  if (max <= 1) return 0;
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    const buf = new Uint32Array(1);
    crypto.getRandomValues(buf);
    return buf[0] % max;
  }
  return Math.floor(Math.random() * max);
};

export function pickRandom<T>(pool: readonly T[], rng: Rng = secureRng): T | undefined {
  if (pool.length === 0) return undefined;
  return pool[rng(pool.length) % pool.length];
}

/** 随机取一个不等于 current 的项；池子只有一个时原样返回 */
export function pickRandomDifferent<T>(
  pool: readonly T[],
  current: T | undefined,
  rng: Rng = secureRng,
): T | undefined {
  const candidates = current === undefined ? pool : pool.filter((item) => item !== current);
  return pickRandom(candidates.length > 0 ? candidates : pool, rng);
}

export function shuffle<T>(pool: readonly T[], rng: Rng = secureRng): T[] {
  const out = [...pool];
  for (let i = out.length - 1; i > 0; i--) {
    const j = rng(i + 1) % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export function randomAudience(rng: Rng = secureRng): OpeningAudience {
  return rng(2) === 0 ? "male" : "female";
}

const SEED_CHARS = "abcdefghjkmnpqrstuvwxyz23456789";

/** 仅用于区分本次开局，不向玩家展示 */
export function randomSeed(length = 6, rng: Rng = secureRng): string {
  let out = "";
  for (let i = 0; i < length; i++) out += SEED_CHARS[rng(SEED_CHARS.length) % SEED_CHARS.length];
  return out;
}

export interface OpeningBrief {
  seed: string;
  /** 时间与具体场所 */
  scene: string;
  /** 主角此刻的处境 */
  situation: string;
  /** 一开篇就发生的异动 */
  incident: string;
  /** 这次异动牵涉的关系 */
  relation: string;
  /** 细分方向（内部注入，避免每次都写成同一种套路） */
  sub?: { id: string; label: string; hint: string };
}

export interface BriefPool {
  scene: readonly string[];
  situation: readonly string[];
  relation: readonly string[];
}

const COMMON_INCIDENTS = [
  "一个不该出现在这里的人，准确叫出了你的名字。",
  "你随身带着的一件旧物突然给出了回应，而周围人似乎都看见了。",
  "一封落款是你自己的信被递到手里，字迹却不像你写的。",
  "有人当众认错了人，却说出一件只有你知道的私事。",
  "本该锁着的门从里面被推开，里面的人比你更惊讶。",
  "一件没人愿意接的差事被当众点名，落到了你头上。",
  "你听见有人在背后讨论一件尚未发生的事，细节准确得反常。",
  "一个陌生人拦住你，只说了一句：时间不多了。",
  "所有人都停下手里的事看向你，等着你先表态。",
  "你发现了一份本不该存在的第二份名单，上面有你的名字。",
  "有人送来一件你从未订过、却恰好合用的东西。",
  "一场原本与你无关的争执突然把你卷了进去，对方笃定你会站在某一边。",
] as const;

export const WORLD_BRIEF_POOLS: Record<string, BriefPool> = {
  modern: {
    scene: ["早高峰刚过的地铁口", "加班到深夜的写字楼", "城中村巷口的旧便利店", "医院走廊尽头的长椅", "雨刚停的老小区楼下"],
    situation: ["刚接手一份没人愿意接的工作", "被临时叫去顶班，连交接都没做完", "正在等一个已经迟到很久的人", "刚搬进新住处，行李还没拆", "准备结束今天的最后一件事"],
    relation: ["刚被安排在同一张工位的同事", "刚换到同一个项目组的同事", "住对门却从没说过几句话的邻居", "一个自称认识你家里人的陌生人", "接手同一份交付、和你分左右班的搭档"],
  },
  era: {
    scene: [
      "公社大院的晒谷场",
      "供销社门前的石阶",
      "厂区宿舍楼下的公共水龙头旁",
      "县城长途汽车站的候车室",
      "知青点灶房外的柴垛边",
      "街道居委会的办公室",
      "粮站门口排着的长队里",
      "大队部广播喇叭下的墙根",
    ],
    situation: [
      "刚被叫去顶一个请假的人上工",
      "正在等一张迟迟批不下来的条子",
      "刚接到通知，明天就得去外地报到",
      "手里攥着刚发的票证，还没决定怎么用",
      "被临时派去守一夜仓库",
      "刚把户口从乡下迁回城里",
      "正在等一个说好要来接你的人",
      "刚被分到谁也不愿意去的岗位",
    ],
    relation: [
      "一个和你争同一个名额的同乡",
      "同一批下乡、刚分到同一间宿舍的人",
      "负责盖章的办事员，态度一直不明",
      "总在广播里念你名字的大队会计",
      "突然找上门来的远房亲戚",
      "厂里带你上手的老师傅",
      "一个自称能帮你把档案改一改的人",
      "隔壁院住了十年却从没打过交道的邻居",
    ],
  },
  ancient: {
    scene: ["宫宴散场后的偏殿回廊", "城门将闭前的渡口", "世家祠堂外的雨檐下", "客栈二楼最靠里的雅间", "清晨尚未开市的东市"],
    situation: ["刚被家里推到一个不该你坐的位置", "正在等一场避不开的会面", "被临时叫去替长辈传话", "刚接下长辈丢来的一桩差事", "准备出门赴一场并不情愿的约"],
    relation: ["同一场会面前先到一步的陌生客人", "负责核验你家文书的书吏", "突然登门的长辈门客", "一个不该知道内情的仆从", "在门外等候传话的管事"],
  },
  cultivation: {
    scene: ["外门晨钟刚响的杂役院", "坊市灯会将散的旧巷", "后山禁地边缘的石阶", "宗门演武场散场后的看台", "洞府里一次打坐刚被打断"],
    situation: ["刚接完外门杂役房的晨课点名", "正在等宗门点名，却发现自己不在名册上", "刚被分到最偏、最没人要的差事", "准备去坊市换掉一件旧物", "刚结束一次失败的尝试"],
    relation: ["负责派活、总把重活留给你的执事师兄", "负责分派杂役的管事", "在坊市摆摊、愿意赊你一味药的散修", "被分到同一间通铺的杂役", "在坊市里盯了你很久的陌生人"],
  },
  future: {
    scene: ["空间站换班后的过渡舱", "义体维修间最里侧的工位", "飞船泊位旁的候检区", "地下数据中心的冷却通道", "霓虹街区停电后的安全通道"],
    situation: ["刚结束一班没人愿意换的夜班", "正在等一份迟迟不来的检修许可", "被临时编入一支陌生小组", "刚接手一台来路不明的旧设备", "准备交出今天最后一份报告"],
    relation: ["只通过声音对接的远程调度员", "刚接手同一台设备的项目负责人", "一个权限比你高的陌生审计员", "负责这台义体检修的维修师", "在系统里查不到身份的人"],
  },
  otherworld: {
    scene: ["王城集市收摊前的旧钟楼下", "法师塔底层的借阅室", "边境驿站风雪最大的那一夜", "公会大厅角落的空桌", "贵族晚宴开始前的偏厅"],
    situation: ["刚被安排到一支没人看好的队伍", "正在等公会公布一份名单", "被临时叫去顶替一个缺席的人", "刚接手一份看不懂的委托", "准备离开这座并不欢迎你的城"],
    relation: ["在驿站同住一间通铺的旅人", "对你身份存疑的公会执事", "开口就报出你委托编号的陌生人", "与你争夺同一份委托的对手", "突然来访的贵族使者"],
  },
  infinite: {
    scene: ["副本加载后的白色广场", "安全区结算台旁的等候区", "倒计时走廊尽头的临时营地", "规则公告墙下的人群边缘", "一间还没确认归属的空房间"],
    situation: ["刚进入副本，还没确认这里的规则", "正在安全区等一次迟迟不来的结算", "被临时编入一支彼此不认识的队伍", "刚拿到一张看不懂的身份牌", "准备用最后的积分换一件必需品"],
    relation: ["同一局里刚分到一组的队友", "刚看完公开结算榜、主动贴过来的新人", "掌握关键信息却不肯共享的老手", "在结算台前和你争同一件奖励的人", "系统名单上本该已经死亡的人"],
  },
  apocalypse: {
    scene: [
      "聚居地用废铁围成的东门",
      "旧城废墟里半塌的地下商场地下一层",
      "净水站门口排着的取水队伍",
      "公路旁被洗劫一空的加油站",
      "干涸河床上的商队宿营地",
      "避难所升降梯停运的检修口",
      "辐射尘最厚的旧电厂围墙外",
      "夜里靠柴油机发电的临时集市",
    ],
    situation: [
      "刚接下一趟要穿过掠夺者地盘的护送",
      "正在等一支迟迟没回来的补给队",
      "聚居地的净水存量只剩三天",
      "刚被分到最靠外的那道岗",
      "手里只有半箱罐头，要养活七个人",
      "刚发现仓库里的物资被人动过",
      "准备用最后的弹药换一次通行",
      "刚从一场沙暴里爬出来，方向还不确定",
    ],
    relation: [
      "一个从别的聚居地逃来、身份不明的人",
      "管着净水配额的管事",
      "刚编进同一支护卫队的人",
      "在废料堆里翻东西的老拾荒者",
      "商队里那个从不下车的货主",
      "在废墟里和你同时发现一处物资的人",
      "掌握唯一一张旧地图的向导",
      "铁网另一头正在分水的邻户",
    ],
  },
  custom: {
    scene: ["一处你刚抵达的陌生地方", "一条平时很少有人经过的旧路", "一间临时落脚的屋子", "一场你并不想参加的会面", "一个刚刚恢复秩序的小地方"],
    situation: ["刚接手一件没人愿意接的事", "正在等一个迟迟不来的消息", "被临时叫去顶替缺席的人", "刚抵达这里，还没弄清规矩", "准备结束眼前这件麻烦事"],
    relation: ["一个刚搬来、还没通过姓名的邻居", "一个突然找上门的陌生人", "与你共事却互不信任的人", "一个知道你来历的人", "一个不该出现在这里的人"],
  },
};

const recentSignatures: string[] = [];
const RECENT_LIMIT = 8;
/** 单条异动 / 场景的去重记忆：比整条签名更细，避免连续几次开局都撞同一条异动 */
const recentIncidents: string[] = [];
const RECENT_INCIDENT_LIMIT = 6;
const recentScenes: string[] = [];
const RECENT_SCENE_LIMIT = 3;

export function openingSignature(brief: OpeningBrief) {
  return `${brief.scene}|${brief.situation}|${brief.incident}|${brief.relation}`;
}

/** 抽签时优先避开最近用过的条目；池子被避开光了就回退到原池 */
function pickAvoiding(
  pool: readonly string[],
  recent: readonly string[],
  rng: Rng,
): string | undefined {
  const fresh = pool.filter((item) => !recent.includes(item));
  return pickRandom(fresh.length > 0 ? fresh : pool, rng);
}

function rememberRecent(list: string[], value: string, limit: number) {
  const idx = list.indexOf(value);
  if (idx >= 0) list.splice(idx, 1);
  list.push(value);
  while (list.length > limit) list.shift();
}

export function rememberOpeningBrief(brief: OpeningBrief) {
  const sig = openingSignature(brief);
  const idx = recentSignatures.indexOf(sig);
  if (idx >= 0) recentSignatures.splice(idx, 1);
  recentSignatures.push(sig);
  while (recentSignatures.length > RECENT_LIMIT) recentSignatures.shift();
  if (brief.incident) rememberRecent(recentIncidents, brief.incident, RECENT_INCIDENT_LIMIT);
  if (brief.scene) rememberRecent(recentScenes, brief.scene, RECENT_SCENE_LIMIT);
}

export function resetRecentOpeningsForTests() {
  recentSignatures.length = 0;
  recentIncidents.length = 0;
  recentScenes.length = 0;
}

/**
 * 生成一份不重复的随机开局简报。
 * 同一份简报会连续重试若干次，避免用户连续点“开始”时看到完全相同的约束；
 * 抽签时还会避开最近 6 条异动、最近 3 个场景（池子耗尽才回退），
 * 避免连续几次开局都撞同一条异动（阶段 B 实测：「没人愿意接的差事被当众点名」）。
 */
export function buildOpeningBrief(params: {
  worldBaseId?: string | null;
  audience?: OpeningAudience | null;
  rng?: Rng;
  /** 细分方向：给了就写进简报，让第一幕落在这一细分上 */
  sub?: { id: string; label: string; hint: string };
}): OpeningBrief {
  const rng = params.rng ?? secureRng;
  const pool = WORLD_BRIEF_POOLS[params.worldBaseId ?? "custom"] ?? WORLD_BRIEF_POOLS.custom;
  const withSub = (brief: OpeningBrief): OpeningBrief => (params.sub ? { ...brief, sub: params.sub } : brief);
  for (let attempt = 0; attempt < 10; attempt++) {
    const brief: OpeningBrief = {
      seed: randomSeed(6, rng),
      scene: pickAvoiding(pool.scene, recentScenes, rng) ?? "一处陌生地方",
      situation: pickRandom(pool.situation, rng) ?? "刚抵达这里",
      incident: pickAvoiding(COMMON_INCIDENTS, recentIncidents, rng) ?? COMMON_INCIDENTS[0],
      relation: pickRandom(pool.relation, rng) ?? "一个陌生人",
    };
    if (!recentSignatures.includes(openingSignature(brief))) return withSub(brief);
  }
  return withSub({
    seed: randomSeed(6, rng),
    scene: pickAvoiding(pool.scene, recentScenes, rng) ?? "一处陌生地方",
    situation: pickRandom(pool.situation, rng) ?? "刚抵达这里",
    incident: pickAvoiding(COMMON_INCIDENTS, recentIncidents, rng) ?? COMMON_INCIDENTS[0],
    relation: pickRandom(pool.relation, rng) ?? "一个陌生人",
  });
}

/** 写进系统提示的开局约束；不展示 seed，避免玩家看到技术字段 */
export function formatOpeningBrief(
  brief: OpeningBrief,
  allow: readonly ("rebirth" | "transmigration" | "system")[] = [],
) {
  // 与叠加设定冲突时放开对应项：选了重生就不能再禁止「醒来」
  const allHooksOn = allow.includes("rebirth") && allow.includes("transmigration") && allow.includes("system");
  const forbidden = [
    allow.includes("rebirth") ? null : "醒来",
    allow.includes("transmigration") ? null : "穿越",
    allow.includes("system") ? null : "系统提示",
    allHooksOn ? null : "被退婚",
  ].filter((item): item is string => !!item);
  const forbidClause = forbidden.length > 0 ? `不得改写成常见的“${forbidden.join("/")}”等模板开局，` : "";
  // 叙事节奏 N1（熟悉阶段）：第一幕不安排「陌生人上来就和主角有旧怨 / 旧情」；重生是唯一例外
  const strangerClause = allow.includes("rebirth")
    ? ""
    : "第一幕里出现的人，主角之前都不认识的话，就按初次见面写，不要安排和主角有旧怨或旧情。";
  return (
    "【本次随机开局简报·必须执行】\n" +
    `- 时间与场所：${brief.scene}\n` +
    `- 主角此刻：${brief.situation}\n` +
    `- 第一处异动：${brief.incident}\n` +
    `- 牵涉关系：${brief.relation}\n` +
    (brief.sub ? `- 细分方向：${brief.sub.label}（${brief.sub.hint}）\n` : "") +
    "要求：第一幕必须从这个具体场景、处境和异动开篇，让事件自然发生；" +
    forbidClause +
    strangerClause +
    "也不得把这份简报当成选项列表。" +
    "如果题材或世界规则与简报细节冲突，以世界规则为准微调场景，但保留本次异动和关系。"
  );
}

/** 给开局用户消息用的短指令，避免重复整份简报 */
export function openingBriefDirective(brief: OpeningBrief) {
  return (
    `\n\n【执行本次随机开局】已生成专属开局简报（见系统提示）。` +
    `直接以${brief.scene}为第一幕场景开篇，围绕“${brief.incident}”制造第一处张力；不要提问，不要列选项。`
  );
}
