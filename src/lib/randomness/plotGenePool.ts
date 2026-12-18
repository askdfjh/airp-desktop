// 剧本基因池（28 条 / 4 大池）：参照 personaPool 的「切口 + 力学」双层结构。
// 核心原则：
// 1. 只出题、不答题：只搭客观局面与有限视角 NPC，把破局与信息差 100% 留给玩家；
// 2. 单幕可闭环：不写长线严密推理与嵌套局中局，绝不给 NPC 上帝视角；
// 3. 跨底座复用：不写死具体物件、职业或世界观，配合物理场景 scene 与 0.55^n 冷却降权组合。

import type { CastPackId } from "./castPacks.ts";
import {
  pickWeightedWithCooldown,
  secureFloat,
  type StoredOpeningCooldown,
} from "./openingCooldown.ts";

export type PlotGenePoolId = "general" | "male" | "female" | "suspense";

export interface PlotGene {
  /** 稳定 id：g01 / m01 / f01 / s01，用于持久化冷却降权 */
  id: string;
  pool: PlotGenePoolId;
  /** 简短基因名（内部调试与测试识别用） */
  label: string;
  /** 局面切口（只出题，不写死后续剧情） */
  hook: string;
  /** 发酵力学（为什么不会三句聊散，且不给 NPC 上帝视角） */
  drive: string;
  /** 带明显情感拉扯底色：无感情线时排除 */
  romantic?: boolean;
  /** 带旁人示好/暗暗较劲气息：勾选避雷多人修罗场时排除 */
  multiSpark?: boolean;
  /** 强对抗/施压基调：轻松日常/经营种田等低烈度场景时排除 */
  highConflict?: boolean;
}

export const PLOT_GENE_POOL: readonly PlotGene[] = [
  // ===== 一、通用·出题与破局池（6 条） =====
  {
    id: "g01",
    pool: "general",
    label: "老办法卡死",
    hook: "眼前一桩常规事务按旧规矩已经走不通，在场众人都习以为常地接受了这个僵局。",
    drive: "旁人都不信还有别的解法，只要有人拿出不一样的做法，立刻会引来质疑或围观。",
  },
  {
    id: "g02",
    pool: "general",
    label: "错位顶场",
    hook: "主角被临时推到一个本不该由自己坐的位置上，外人却默认主角理应接得住。",
    drive: "场上几方人马都在盯着主角第一句话怎么定调，退一步会露怯，进一步就有主动权。",
  },
  {
    id: "g03",
    pool: "general",
    label: "微小征兆",
    hook: "表面一切照常，只有一两个不起眼的细节隐约透出不对劲，旁人大多没放在心上。",
    drive: "在场人物活在各自有限认知里不会主动点破，留给主角决定要不要提醒、布局或顺水推舟。",
  },
  {
    id: "g04",
    pool: "general",
    label: "冷灶起火",
    hook: "手头接下一摊无人看好的冷清摊子或冷门差事，第一批真正挑剔的来客或考核就在眼前。",
    drive: "只要能稳住第一波口碑或交出一份像样的成品，周围观望的眼神就会明显松动。",
  },
  {
    id: "g05",
    pool: "general",
    label: "外力同框",
    hook: "原本各不相干、甚至略带戒心的几拨人，被一场突发变动暂时绑进了同一处空间或同一件事。",
    drive: "谁都没法立刻抽身，各自的小算盘会在有限空间里自然碰出火花。",
  },
  {
    id: "g06",
    pool: "general",
    label: "奇特限制",
    hook: "眼前的机会或手段自带一条古怪的条件或代价，按常规理解几乎像鸡肋。",
    drive: "规则摆在明面上，旁人只会按字面嫌弃或绕开，怎么卡空子或反其道而用全看主角临场发挥。",
  },

  // ===== 二、男频·局部博弈与爽感池（7 条） =====
  {
    id: "m01",
    pool: "male",
    label: "表面低估",
    hook: "在场有人只按表层身份、年纪或外貌打量主角，随口定下了偏低的份量或待遇。",
    drive: "对方并非无脑反派，只是按经验惯性轻视；主角藏拙还是当场露一手，会立刻扭转全场态度。",
  },
  {
    id: "m02",
    pool: "male",
    label: "实绩验货",
    hook: "空口说服无效，场上只认拿得出手的真本事、硬门路或当场能见效的结果。",
    drive: "只要主角拿出具体解法或亮眼表现，周围内行人的反应会从敷衍瞬间转为郑重。",
  },
  {
    id: "m03",
    pool: "male",
    label: "二选一立威",
    hook: "两种立场或两套方案僵持不下，场上把拍板或表态的球抛到了主角脚边。",
    drive: "选哪边都会得罪另一边，怎么借力打力、或者另立规矩，全交主角临场定夺。",
    highConflict: true,
  },
  {
    id: "m04",
    pool: "male",
    label: "低调藏不住",
    hook: "主角原本只想安分旁观或低调办事，麻烦或风头却阴差阳错找上门来。",
    drive: "越想息事宁人，旁人越容易误判或步步试探，怎么藏拙、借势还是干脆接招全看主角反应。",
  },
  {
    id: "m05",
    pool: "male",
    label: "稀缺抢位",
    hook: "一份有限的名额、资源或窗口期即将截止，场上几个各有底牌的竞争者同时到齐。",
    drive: "谁先沉不住气谁就露破绽，给主角留出竞价、结盟或截胡的即时博弈空间。",
  },
  {
    id: "m06",
    pool: "male",
    label: "旧规松动",
    hook: "原本一家独大或铁板一块的旧秩序刚露出一条缝，底下观望的人开始蠢蠢欲动。",
    drive: "还没有人敢当出头鸟，谁先踩准节奏迈出第一步，就能把散沙聚到自己这边。",
    highConflict: true,
  },
  {
    id: "m07",
    pool: "male",
    label: "借势抬价",
    hook: "双方各有所求却都不肯先亮底牌，局面卡在互相试探与压价的拉锯里。",
    drive: "拼的不是长线算计，而是当下谁更沉得住气、谁能摸准对方真正急着要的东西。",
  },

  // ===== 三、女频·氛围拉扯与日常成长池（8 条） =====
  {
    id: "f01",
    pool: "female",
    label: "分寸试探",
    hook: "两人身份或场合都要求保持客气距离，一句平常寒暄里却带着不易察觉的试探与留白。",
    drive: "谁都不肯先破功，靠眼神、停顿、衣着细节和半句未尽的话撑出克制张力。",
    romantic: true,
  },
  {
    id: "f02",
    pool: "female",
    label: "众目借规",
    hook: "场面上有人暗中递软钉子或设下难堪局面，周围人正等着看主角怎么下台。",
    drive: "不靠吵架翻脸，而是留出顺着场上规矩反将一军、体面拿回主动权的切口。",
    highConflict: true,
  },
  {
    id: "f03",
    pool: "female",
    label: "意外同檐",
    hook: "一场天气、行程或安排上的小意外，把原本步调各异的人暂时留在同一处安静角落。",
    drive: "少了外人打扰与客套外壳，对话容易顺着生活细节自然往下沉。",
  },
  {
    id: "f04",
    pool: "female",
    label: "棋逢对手",
    hook: "眼前人既不盲目附和也不刻意刁难，与主角在专业、眼光或处事上势均力敌。",
    drive: "几句交锋就能试出彼此底色，从互相提防到暗生欣赏的过程耐看且不腻。",
  },
  {
    id: "f05",
    pool: "female",
    label: "体面划界",
    hook: "身边有人习惯性地越界索取、画大饼或拿人情施压，默认主角还会像往常一样退让。",
    drive: "冲突不在歇斯底里，而在主角一旦平静算清账、干脆说不，对方瞬间失措的反差。",
  },
  {
    id: "f06",
    pool: "female",
    label: "烟火暖意",
    hook: "柴米油盐、邻里闲话或忙碌收工后的片刻喘息，场中人嘴上互损却藏着实打实的照应。",
    drive: "中和高烈度剧情，靠真实生活质感与不声张的善意拉满代入感。",
  },
  {
    id: "f07",
    pool: "female",
    label: "目光偏斜",
    hook: "场上有旁人示好、挑拨或起哄，某个看似置身事外的人却在不经意间流露出一丝在意。",
    drive: "不写狗血多角纠缠，只留出谁在悄悄护着谁、谁在暗暗较劲的微妙空气。",
    romantic: true,
    multiSpark: true,
  },
  {
    id: "f08",
    pool: "female",
    label: "凭本事立身",
    hook: "旁人质疑主角只是运气好或靠背景，正好撞上一桩需要真眼光、真手艺才能拿下的事。",
    drive: "把情绪拉扯切回现实成长线，靠实实在在做成一件事赢得尊重与底气。",
  },

  // ===== 四、氛围违和与高危抉择池（7 条） =====
  {
    id: "s01",
    pool: "suspense",
    label: "日常违和",
    hook: "周围一切看似风平浪静，但环境里的某个感官细节（声音、光线、人数、时间感）透出说不清的错位。",
    drive: "不急着跳脸吓人，也不用预设答案，靠缓慢渗出的不安感让主角自己试探边界。",
  },
  {
    id: "s02",
    pool: "suspense",
    label: "明面禁忌",
    hook: "眼前摆出几条没人敢轻易触碰的古怪规矩或地方老话，没人说清具体后果，但本地人讳莫如深。",
    drive: "规矩本身制造压迫感，旁人只按敬畏或恐惧行事，遵守、试探还是卡漏洞全交给主角。",
  },
  {
    id: "s03",
    pool: "suspense",
    label: "信息残缺",
    hook: "外界联络中断或环境封闭，几拨人手里各自只掌握一小块真假难辨的见闻。",
    drive: "没人拥有上帝视角，彼此说法互相矛盾很正常，张力来自到底该信谁、怎么拼凑判断。",
  },
  {
    id: "s04",
    pool: "suspense",
    label: "紧缺取舍",
    hook: "安全区、物资、照明或通行机会明显不够分，眼前的平静只能维持很短一阵。",
    drive: "逼出真实的人性切片：有人想独吞、有人愿合作、有人留后手，站队与分配全看主角抉择。",
  },
  {
    id: "s05",
    pool: "suspense",
    label: "群体猜忌",
    hook: "队伍或人群里刚发生一件无法解释的小异样，大家表面维持秩序，暗地里开始互相打量。",
    drive: "不必预设内鬼，只要气氛绷紧，每个人出于自保都会隐瞒点什么，压迫感自然拉满。",
  },
  {
    id: "s06",
    pool: "suspense",
    label: "门外敲声",
    hook: "相对安全的庇护处之外传来求助、敲门或异动，开门有未知风险，不开门则可能错过关键生机。",
    drive: "即时两难抉择，不需要长线推理，当场就能拉满心跳与戏剧冲突。",
  },
  {
    id: "s07",
    pool: "suspense",
    label: "旧俗回响",
    hook: "一处废弃空间、老物件或传统仪式现场残留着挥之不去的沉重气息，似乎牵连着一段被刻意遗忘的旧事。",
    drive: "靠场景描写和碎片化民俗细节烘托诡谲与唏嘘感，真相留白，随主角的探索与解读自然浮现。",
  },
];

const SUSPENSE_TOPICS = new Set(["all-rules", "all-folklore", "all-apocalypse", "all-infinite"]);
const SUSPENSE_STAGES = new Set(["rulehorror", "folklore", "mythos", "apocalypse", "infinite", "mystery"]);
const SUSPENSE_BASES = new Set(["mythos", "apocalypse", "infinite"]);
const COZY_TOPICS = new Set(["female-daily", "all-business", "female-era"]);

export interface PlotGeneSelectParams {
  audience?: "male" | "female" | "all" | null;
  topicId?: string | null;
  stageId?: string | null;
  worldBaseId?: string | null;
  castPack?: CastPackId | null;
  /** 感情线比重：none 时排除偏暧昧/拉扯向基因 */
  romanceWeight?: "main" | "accent" | "none" | null;
  /** 用户勾选的避雷项：如 no-multi-spark 时排除带旁人示好/较劲的基因 */
  avoidIds?: readonly string[];
}

/** 根据题材、舞台、底座与频道筛出兼容的剧本基因池 */
export function resolvePlotGenePool(params: PlotGeneSelectParams): readonly PlotGene[] {
  const isSuspense =
    params.castPack === "thriller" ||
    (!!params.topicId && SUSPENSE_TOPICS.has(params.topicId)) ||
    (!!params.stageId && SUSPENSE_STAGES.has(params.stageId)) ||
    (!!params.worldBaseId && SUSPENSE_BASES.has(params.worldBaseId));

  const isExplicitMaleTopic = !!params.topicId?.startsWith("male-");
  const isExplicitFemaleTopic = !!params.topicId?.startsWith("female-");
  const isFemale =
    !isExplicitMaleTopic &&
    (isExplicitFemaleTopic || params.castPack === "romance" || params.audience === "female");
  const isMale =
    !isExplicitFemaleTopic &&
    (isExplicitMaleTopic || params.audience === "male");

  let basePool: readonly PlotGene[];
  if (isSuspense) {
    basePool = PLOT_GENE_POOL.filter((g) => g.pool === "suspense" || g.pool === "general");
  } else if (isMale) {
    basePool = PLOT_GENE_POOL.filter((g) => g.pool === "male" || g.pool === "general");
  } else if (isFemale) {
    basePool = PLOT_GENE_POOL.filter((g) => g.pool === "female" || g.pool === "general");
  } else {
    // 通用“全部”入口：不含高危惊悚基因，避免日常/现代平白串进怪谈门外敲声
    basePool = PLOT_GENE_POOL.filter((g) => g.pool !== "suspense");
  }

  const noRomance = params.romanceWeight === "none";
  const avoidMultiSpark = !!params.avoidIds?.includes("no-multi-spark");
  const isCozy = params.castPack === "life" || (!!params.topicId && COZY_TOPICS.has(params.topicId));

  const filtered = basePool.filter((g) => {
    if (noRomance && g.romantic) return false;
    if (avoidMultiSpark && g.multiSpark) return false;
    if (isCozy && g.highConflict) return false;
    return true;
  });
  return filtered.length > 0 ? filtered : basePool;
}

/** 抽取一条剧本基因（优先走持久化冷却降权，测试或无冷却时按 recentIds 避重） */
export function pickPlotGene(
  params: PlotGeneSelectParams & {
    cooldown?: StoredOpeningCooldown;
    rng?: (max: number) => number;
    recentIds?: readonly string[];
  },
): PlotGene {
  const pool = resolvePlotGenePool(params);
  if (params.cooldown && !params.rng) {
    const picked = pickWeightedWithCooldown(pool, (g) => g.id, "plotGene", params.cooldown);
    if (picked) return picked;
  }
  const recent = params.recentIds ?? [];
  const fresh = pool.filter((g) => !recent.includes(g.id));
  const candidates = fresh.length > 0 ? fresh : pool;
  const idx = params.rng
    ? Math.max(0, Math.min(candidates.length - 1, Math.floor(params.rng(candidates.length))))
    : Math.floor(secureFloat() * candidates.length);
  return candidates[idx] ?? pool[0];
}

/** 格式化为开局简报里的局面起势行（不暴露内部 id 或标签） */
export function formatPlotGeneLine(gene: PlotGene): string {
  return `${gene.hook}${gene.drive}`;
}
