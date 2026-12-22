/**
 * 开局随机核心：统一使用不可预测的随机源，并把每次 AI 开局落成一份可执行的“随机简报”。
 * 这里不依赖 React / store，便于单测覆盖；算法本身不是安全随机，只用于避免固定模板。
 */

export type Rng = (max: number) => number;
import {
  INFINITE_WORLD_ARCHETYPES,
  formatInfiniteWorldDirective,
  type InfiniteWorldArchetype,
} from "./randomness/infiniteWorld.ts";
import {
  pickWeightedWithCooldown,
  secureFloat,
  type StoredOpeningCooldown,
} from "./randomness/openingCooldown.ts";
import type { CastPackId } from "./randomness/castPacks.ts";
import type { SceneBriefPool } from "./openingPlans.ts";
import { formatPlotGeneLine, pickPlotGene, type PlotGene } from "./randomness/plotGenePool.ts";

export { INFINITE_WORLD_ARCHETYPES, formatInfiniteWorldDirective, secureFloat, type InfiniteWorldArchetype, type PlotGene };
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
  /** 剧本基因（局面切口 + 发酵力学：只出题不答题，把破局权留给主角） */
  plotGene?: PlotGene;
  /** 细分方向（内部注入，避免每次都写成同一种套路） */
  sub?: { id: string; label: string; hint: string };
}

export interface BriefPool {
  scene: readonly string[];
  situation: readonly string[];
  relation: readonly string[];
}

/** 通用开局异动池：保持跨题材开放性与自然悬念，不带谍战套路、不写死单线剧情 */
export const COMMON_INCIDENTS = [
  "一个原本不该出现在这里的熟面孔，隔着人群朝你点了点头。",
  "原本定好的安排临时生变，管事的人把头一桩麻烦推到了你面前。",
  "你手头一件不起眼的旧物忽然露出异样，恰好被旁人看在眼里。",
  "一桩原本与你无关的争执波及过来，两边都在等你表态。",
  "本该空着的地方多出一道新留的痕迹，周围却没人说得清来龙去脉。",
  "一笔账目或名册上多出一处对不上的记号，正好落在你经手的这一页。",
  "门外传来一阵仓促的脚步声，来人开口的第一句话就打乱了眼前的平静。",
  "原本没人愿意接的差事当众落到你头上，旁边几道目光各有盘算。",
  "两份说法截然不同的消息先后传到眼前，真假一时难辨。",
  "有人送来一件你并未托付过的物件，转交的人只留下一句含糊的口信。",
  "原本该由大人物出面的场合临时换了生面孔，开场头一句就点到了你的名字。",
  "一桩早就尘埃落定的旧事忽然被人重提，在场几人的神色都变了味。",
  "一场突如其来的变故打断了眼前的日程，原本各不相干的几拨人一时凑到了一处。",
  "你无意间听见半句本不该传到耳边的话，说话的人就在一墙之隔。",
  "一位素昧平生的来客径直走到你面前，问起一件你以为没人记得的旧事。",
  "本该按部就班推进的事务突然卡在了半路，所有人的目光不约而同转向了你。",
] as const;

/** 情感向专属生活化触发事件池：替代通用池里的谍战句，兼顾主角主动、双向乌龙与日常交集 */
export const ROMANCE_INCIDENTS = [
  "你们同时伸手去拿最后一份东西，指尖一顿各自收回，一时谁也没先让步。",
  "你拿错了一件外形相似的随身物件，翻开才发现里面夹着对方的名字。",
  "一阵急雨或大风打乱了原本的行程，两人临时被困在了同一处屋檐或角落。",
  "对方随口指出了你刚记错的一个小细节，语气平淡，却让你一时没法反驳。",
  "原本有些冷场的谈话里，你笑着接了一句反话，对面那人先愣了一下，跟着轻笑出声。",
  "一件你以为早丢了的小物件意外出现在对方手里，引出一段谁都没再提过的旧事。",
  "一条消息或临时通知把原本没交集的两个人排进了同一组，谁都没急着提出调换。",
  "你在人群或琐事里脱口而出一个真话，话音刚落才发现对方正站在一步之外。",
  "各自忙完手头的事准备离开时，对方忽然叫住你，问了一件你没料到会提起的小事。",
  "一场小小的阴差阳错让你俩撞进了同一桩麻烦，只好先联手把眼前应付过去。",
  "聊天聊到一半，两人的手机或传讯同时响起，忙完各自的事再对视，气氛松弛了不少。",
  "你以为对方早已忘了当年那件小事，对方却在闲聊里随口提了一句细节。",
] as const;

/** 日常生活向触发事件池：温暖烟火气，不带悬疑压迫感 */
export const LIFE_INCIDENTS = [
  "门外或邻桌传来一阵熟络的招呼声，有人顺手拎来一袋刚出炉的吃食。",
  "一件原本以为要耽搁半天的小麻烦，恰好遇上顺路的行家主动搭了把手。",
  "一场阵雨把路过的人留在了屋檐下，闲聊几句竟扯出意外的共同熟人。",
  "刚收拾好手头活计，一位意想不到的老街坊或新客人推门走了进来。",
  "窗外忽然热闹起来，街坊们正为一件不大不小的新鲜事各执一词。",
  "你翻出一件搁了许久的旧物件或老手艺，引来旁人兴致勃勃的打听。",
  "原定的一桩小安排临时生了变，反倒空出一个可以另作打算的下午。",
  "对方带来一则关于附近街区或行当的新消息，正好牵动你近来的盘算。",
] as const;

function resolveIncidentPool(params: {
  scenePool?: SceneBriefPool | null;
  castPack?: CastPackId | null;
  topicId?: string | null;
  stageId?: string | null;
}): readonly string[] {
  if (params.scenePool?.incident?.length) return params.scenePool.incident;
  if (
    params.castPack === "romance" ||
    params.topicId === "female-romance" ||
    params.stageId === "romance" ||
    params.stageId === "school"
  ) {
    return ROMANCE_INCIDENTS;
  }
  if (
    params.castPack === "life" ||
    params.topicId === "female-daily" ||
    params.topicId === "all-business" ||
    params.stageId === "silver" ||
    params.stageId === "rural"
  ) {
    return LIFE_INCIDENTS;
  }
  return COMMON_INCIDENTS;
}

export const WORLD_BRIEF_POOLS: Record<string, BriefPool> = {
  modern: {
    scene: [
      "早高峰刚过的地铁站出口",
      "临街写字楼一楼的玻璃咖啡厅",
      "刚落过一阵阵雨的滨江步行道",
      "国际机场国内到达厅的出口栏杆旁",
      "市中心书店二楼靠窗的安静长桌",
      "星级酒店挑高大堂的休息区",
      "会展中心刚散场的主通道外",
      "创意园区砖墙外的小型露天广场",
      "深夜还亮着灯的商业街 24 小时便利店",
      "联合办公空间靠近茶水间的共享长台",
      "临近地铁线的老牌商业广场中庭",
      "傍晚刚亮起路灯的江岸观景台",
    ],
    situation: [
      "刚接手一份别人推脱半天的专项事务",
      "临时被叫来替人顶一小时场，交接只发来两句话",
      "正在等一个约定好却迟迟没现身的对接人",
      "刚把行李拖进新租下的城市公寓，门铃就响了",
      "手里的方案刚定稿准备提交，忽然被通知临时改口风",
      "刚从外地出差落地，还没来得及回住处",
      "正准备结束今天的最后一项日程离开",
      "手头握着一份原本不该由你经手的原始文件",
    ],
    relation: [
      "刚被分进同一个临时小组的新同事",
      "今天第一次对接的项目负责人",
      "刚搬来对门、只在电梯里见过一面的邻居",
      "一位拿着你名片主动找来的陌生来客",
      "同场赶来赴约、却被安排在同一张桌上的同行",
      "负责此次活动外联的场地统筹",
      "坐在斜对面、明显在等同一位负责人的陌生人",
      "临时被指派过来协助你的实习生",
    ],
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
      "刚接到调动风声，去留还没最终落定",
      "手里攥着刚发的票证，还没决定怎么用",
      "被临时派去照看一夜仓库",
      "刚把落脚处安顿下来，周围的规矩还没摸透",
      "正在等一个说好要来接应你的人",
      "刚被分到一个冷门岗位，旁人都在观望",
    ],
    relation: [
      "一个和你争同一个名额的同乡",
      "同一批过来、刚分到同一间宿舍的人",
      "负责盖章的办事员，态度一直不明",
      "管着大队账目和广播的大队会计",
      "突然找上门来的远房亲戚",
      "厂里带你上手的老师傅",
      "在公社或厂里门路很广、说话总留半句的熟面孔",
      "隔壁院住着却一向少有往来的邻居",
    ],
  },
  ancient: {
    scene: [
      "宫宴散场后的偏殿回廊",
      "城门将闭前的长河渡口",
      "朱雀大街清晨刚开市的茶楼二层",
      "官驿马厩旁停着青帷马车的小院",
      "江南画舫靠岸时灯火将熄的码头",
      "府学考棚外贴出榜文的照壁前",
      "商号货栈后院刚卸完箱笼的石阶",
      "边城客栈二楼临街最靠里的雅间",
    ],
    situation: [
      "刚被家里推到一个本不该由你坐的位置",
      "正在等一场避无可避的密谈",
      "被临时派去替长辈送一封不署名的帖",
      "刚接下府里丢来的一桩棘手差事",
      "刚进城落脚，包袱里的路引还没来得及换",
      "手头管着半本刚交割过来的旧账",
      "奉命守在席外候传，席间却突然传出争执",
      "准备天亮前动身离开这座是非之地",
    ],
    relation: [
      "先一步到场候着的陌生来客",
      "负责核验你家文书路引的书吏",
      "突然登门求见主家的远客",
      "神色有异、却按规矩立在廊下的随侍",
      "在门外等候传话的管事",
      "同住一间驿舍、行李却极重的外乡商旅",
      "受主人之托来替你引路的年轻幕僚",
      "茶肆隔壁桌主动替你结了半吊茶钱的陌生客",
    ],
  },
  cultivation: {
    scene: [
      "浮空仙山外接引新人的青玉石阶",
      "灵舟靠港后人声鼎沸的修真坊市",
      "丹阁开炉前药香浮动的前庭",
      "宗门秘境开启前聚满各脉弟子的玉台",
      "灵脉矿区外刚竖起阵旗的营地",
      "散修夜市内挂着青灯的旧器摊前",
      "藏经阁二层无人值守的偏架旁",
      "洞府外刚被剑气震碎半角的石碑前",
    ],
    situation: [
      "刚刚通过内门初试，还没领到正式腰牌",
      "正站在榜文前核对名册，却发现自己名字旁多了道红批",
      "受人所托带一件未鉴定的法器到坊市脱手",
      "刚从一处小秘境边缘脱身，灵力尚未调匀",
      "准备去藏经阁挑一门换下的基础功法",
      "临时被拉去凑数充当某次护送的同行人",
      "刚拍下一枚无人识得的残缺玉简",
      "正打算收拾行装转往下一座仙城",
    ],
    relation: [
      "在坊市摆摊、一眼看出你手中物件不对劲的散修",
      "刚被编入同一支护送队伍的外门同修",
      "负责核对名册的丹阁执事",
      "主动开出高价想买下你手中残片的仙城客卿",
      "在石阶前与你同批候考的陌生弟子",
      "带着护卫突然拦在渡口盘查的执法修士",
      "客栈里坐你隔壁、腰间佩剑却无宗门徽记的剑修",
      "受管事指派带你去领洞府钥匙的引路人",
    ],
  },
  future: {
    scene: [
      "近地轨道空间站换班后的透明连廊",
      "深空飞船停靠港口的旅客候检厅",
      "义体维修工坊最里侧亮着冷光的工位",
      "地下数据中心嗡鸣着的冷却通道",
      "巨型穹顶都市雨夜霓虹下的高架站台",
      "生物实验室刚刚解除隔离锁的缓冲间",
      "星港海关查验未申报货物的分拣大厅",
      "轨道电梯即将启程的底层乘降区",
    ],
    situation: [
      "刚结束一班长达十二小时的夜巡交接",
      "正在等待系统下发迟迟未通过的航线许可",
      "被临时编入一支编号陌生的外勤小组",
      "刚接手一台老旧设备，运行日志里有几段对不上的记录",
      "刚刚降落这座陌生的空间港，通关复核比平时慢了半拍",
      "准备把今天最后一份巡检日志传回主控室",
      "手头多出一份待核验的数据记录，来源一时说不清",
      "原定搭乘的穿梭机临时改签，只能改道底层港",
    ],
    relation: [
      "只通过加密频道联系的远程调度员",
      "刚接手同一台故障设备的技术主管",
      "权限明显高于常人的陌生安全审计员",
      "工坊里刚替你调校过接口的年轻技师",
      "在星港系统里查不到任何过往记录的同行者",
      "负责这一区海关放行复核的执勤官",
      "在候检厅借你终端用了一分钟的陌生旅人",
      "受雇于同家外包公司的另一名外勤人员",
    ],
  },
  otherworld: {
    scene: [
      "王城钟楼下傍晚尚未收摊的石板集市",
      "高塔学院底层散发着羊皮纸味的借阅室",
      "港口城邦刚靠岸一艘远航帆船的木栈桥",
      "冒险者公会大厅壁炉旁空出的橡木长桌",
      "炼金工坊街角飘出淡蓝烟雾的橱窗前",
      "王国边境驿站风雪呼啸的马厩大厅",
      "贵族庄园宴会开始前候客的偏厅回廊",
      "商会拍卖行开场前验货的侧室",
    ],
    situation: [
      "刚被公会执事塞进一支缺了前排的新人小队",
      "正在等公告栏更新新一轮悬赏委托",
      "被临时请来顶替一位突发急症的翻译官",
      "刚接手一份报酬高得反常、却语焉不详的委托书",
      "刚刚穿过城门税关，马鞍袋里带着封待拆的火漆信",
      "准备在太阳落山前离开这座气氛怪异的城邦",
      "刚在集市摊位上用几个银币收下一枚生锈徽记",
      "正守在侧室清点一批即将入库的货物清单",
    ],
    relation: [
      "同桌拼酒、却打听同一处遗迹消息的陌生旅人",
      "对你通行文书反复端详的公会执事",
      "一开口就报出你委托编号的兜帽客",
      "同时伸手按住同一张羊皮委托的竞争者",
      "带着随从突然造访客栈的贵族使者",
      "精通古语、刚接下你翻译委托的学院学徒",
      "船坞上负责核对货单的商会管事",
      "主动提出带路穿过边境林地的本地向导",
    ],
  },
  infinite: {
    scene: [
      "副本加载后的纯白结算广场",
      "主神空间换装台旁闪着倒计时的光幕前",
      "倒计时走廊尽头的临时补给营地",
      "规则公告墙下密密麻麻的人群边缘",
      "一间门牌数字不停跳动的空房间",
      "刚传送进副本初始场景的街角阴影里",
      "任务面板刚在视野里亮起的陌生站台",
      "原著剧情开端即将发生前的热闹人群外侧",
    ],
    situation: [
      "刚进入副本，还没完全摸清这一局的生存规则",
      "正在安全区等一次迟迟不肯弹出结算的判定",
      "被系统临时拼进一支互不相识的四人队伍",
      "刚领到一张写着陌生身份与忌讳事项的牌子",
      "准备用所剩无几的积分换一件保命消耗品",
      "刚认出眼前是某部熟知作品的开端节点，倒计时已经开始",
      "身份被系统强行嵌进剧情关键场面的边缘位置",
      "比同队人早五秒落地，恰好撞见前置异象",
    ],
    relation: [
      "同一局里刚匹配进来的陌生队友",
      "刚看完结算榜、主动靠过来套话的新人",
      "明显经历过多次副本却惜字如金的老手",
      "在兑换台前与你同时选中同一件道具的人",
      "任务名单上标注着异常状态的同伴",
      "熟知该世界剧情、正急着抢占先机的同队轮回者",
      "副本世界里正准备按既定轨迹行动的关键人物",
      "始终站在广场柱后冷眼旁观的独行者",
    ],
  },
  apocalypse: {
    scene: [
      "用旧钢板与沙袋临时拼起围栏的聚落外侧通道口",
      "风声掠过残垣、暂时安静无人的旧城半塌商廊夹层",
      "入夜后靠暗淡油灯与蓄电池照明的露天换物摊点",
      "荒废公路旁由遗弃车辆围出的一小片背风营地",
      "干涸河道边搭起防风布、炉火刚熄不久的临时歇脚点",
      "旧建筑高处视野开阔、正适合观察周边动静的半封闭露台",
      "城郊荒废园地里仍能遮挡风雨的破损玻璃棚下",
      "地下掩体换气口外侧挂着布条记号的狭窄坡道",
      "山脚旧蓄水设施旁少有人至的安静院落一角",
      "停运铁道旁门窗紧闭、内里收拾得还算整洁的空车厢内",
    ],
    situation: [
      "刚避开外围一阵异动，暂时落脚在背风处歇口气并整理随身物品",
      "手里攒下几样眼下紧俏的日常物件，正盘算着去哪里换点实在补给",
      "附近聚落近日收紧了出入与配给规矩，需要决定留下还是另寻去处",
      "趁天气与周边动静难得平稳，打算探查一处传闻尚有余留物资的旧区",
      "刚修补好落脚处漏风的遮蔽，正打算生一点小火把干粮热一下",
      "手里有一份不知真假的旧手绘路线，标出了一处据称仍能落脚的地方",
      "原定同行的一段路程临时生变，剩下的补给只够支撑有限天数",
      "听说邻近区域最近换了规矩，正想先打听清楚再决定是否靠近",
    ],
    relation: [
      "从邻近区域独自赶来、衣袖沾着尘土却不愿细说来路的过客",
      "经手今夜落脚点配给与换物账目、算盘打得极精的当值者",
      "因同一段路程临时搭伴、彼此还没摸清底细的陌生同路人",
      "蹲在角落默默修整随身旧物件、手艺出奇稳当的沉默寡言者",
      "始终戴着防风面巾、只肯用实物交换消息而不肯报出真名的来客",
      "在废墟侧门前与你同时摸到门把手、各自停住脚步的陌生人",
      "熟悉这片荒区地形与藏身缝隙、却开价苛刻的本地引路者",
      "隔着铁网悄悄拿半块干粮与你换取日常小物件的陌生邻户",
      "在营地一角照料几株勉强活下来的绿苗、性子温和却极有原则的留守者",
      "带着半截旧接收设备四处搜寻外界信号的年轻独行者",
    ],
  },
  custom: {
    scene: [
      "一处刚刚抵达、招牌已经褪色的陌生路口",
      "人群来往却各怀心事的驿站大厅",
      "一间临时借来落脚、窗外正下着细雨的房间",
      "一场临时改期到今晚的小型会面现场",
      "刚完成换防、秩序尚不稳当的边界哨口",
      "夜里仍亮着几盏灯的旧档室走廊",
      "摆满未拆箱货物的仓库过道",
      "钟声刚响过的老街十字口",
    ],
    situation: [
      "刚接手一件别人避之不及的事务",
      "正在等一封早就该送达的消息",
      "被临时叫去顶替缺席的经手人",
      "刚抵达这里，还没来得及打听当地规矩",
      "准备把眼前这笔糊涂账理清楚就离开",
      "刚收到一则语焉不详的传讯，来意一时难辨",
      "正守在现场清点交接物件",
      "临时替人出席一场名不副实的会面",
    ],
    relation: [
      "刚搬来对门、还没互通姓名的邻居",
      "突然拿着凭证找上门的陌生人",
      "临时与你共事、却处处提防的同伴",
      "似乎一眼就认出你出身来历的在场者",
      "本不该出现在这个场合的人",
      "负责主持这场交接的中间人",
      "同时收到另一份命令前来核查的来客",
      "主动递来一杯热茶却不肯多说的守门人",
    ],
  },
};

const MODERN_CAREER_POOL: BriefPool = {
  scene: [
    "写字楼 32 层面向江景的路演厅外走廊",
    "CBD 核心区商务咖啡厅靠里的谈判卡座",
    "科技园区招商中心二楼的签约休息室",
    "产业峰会散场后的茶歇交流区",
    "联合办公空间玻璃隔断里的独立会议室",
    "品牌快闪店开业前两小时的布展中庭",
    "港口贸易大厦刚清完场地的竞标准备室",
    "设计工作室深夜依然亮灯的打样操作台旁",
  ],
  situation: [
    "距离正式上台路演还有半小时，主讲人却临时失联",
    "刚刚接手一个连续亏损三个季度的核心项目",
    "正拿着重新核算过的报价单等待对方最后拍板",
    "刚把辞呈放进文件夹，大老板却突然提前约谈",
    "竞争对手比原定时间早一天拿出了几乎相同的方案",
    "投资人临时改变行程，顺路来现场突击考察",
  ],
  relation: [
    "主动递来名片的天使投资人助理",
    "刚刚空降接管预算审批的新任总监",
    "坐在对面审核你方案的甲方项目负责人",
    "同场竞标、礼貌却暗中打探底价的对手团队主创",
    "临时被指派给你做财务复核的年轻顾问",
    "掌握核心供应链资源的供应商老板",
  ],
};

const MODERN_ENTERTAINMENT_POOL: BriefPool = {
  scene: [
    "影视城棚拍基地刚搭好布景的古装片场一角",
    "综艺录制棚后台堆满灯架的通道拐角",
    "大型颁奖礼开场前半小时的艺人候场走廊",
    "唱片公司隔音门紧闭的深夜录音棚控制室",
    "剧组开机仪式前刚架好机位的酒店宴会厅",
    "剧本围读会结束后的二楼小休息间",
    "品牌直播间开播倒计时十秒的副控台旁",
    "电影节展映影厅外刚刚熄灯的红毯侧廊",
  ],
  situation: [
    "距离直播/录制开始只剩十分钟，原定搭档临时换人",
    "刚刚拿到一页临时改过三遍的新剧本飞页",
    "热搜词条忽然冲上前三，手机却在化妆间里连着震动",
    "试镜名额原本已经定了别人，制片人突然通知再加试一场",
    "刚签下解约补充条款，门口就堵上了媒体长焦镜头",
    "被临时拉去给一档口碑节目救场充当观察嘉宾",
  ],
  relation: [
    "刚空降进组的同剧组人气主演",
    "盯着对讲机催流程的综艺总导演",
    "手里握着两个S级项目选角权的制片人",
    "刚刚接手你宣传事务的新任经纪人",
    "在候场区坐你旁边、态度微妙的同期艺人",
    "带着助理来谈商务置换的品牌方负责人",
  ],
};

const MODERN_RULES_POOL: BriefPool = {
  scene: [
    "过了末班车时间却依然亮着灯的地下地铁换乘通道",
    "凌晨两点只剩三盏台灯亮着的 24 小时付费自习室",
    "突然全面断电的大型商圈地下二层电梯厅",
    "贴着手写闭馆通知的市图书馆四楼阅览室",
    "浓雾锁死出口的高速公路深夜服务区便利店",
    "刚入住就发现楼层数字少了两层的连锁公寓走廊",
    "暴雨停摆的跨江大桥下临时避雨站台",
    "打烊后自动落锁的无人超市收银通道口",
  ],
  situation: [
    "手机信号忽然断了，屏幕上只剩下一段陌生的注意事项",
    "刚刚发现周围的时间刻度似乎和记忆里对不上",
    "墙上那张原本印着营业时间的告示，字迹好像和刚才不大一样",
    "广播刚念完夜班提醒，走廊尽头的灯忽明忽暗起来",
    "同行的人里似乎多了一张生面孔，可一时没人说得清来历",
    "门禁卡刷出的房间号和登记簿上写的对不上号",
  ],
  relation: [
    "攥着半张撕破注意事项的同乘旅客",
    "自称昨晚已经在这片区域过过夜的管理员",
    "总盯着电子表倒计时的陌生值班员",
    "刚从另一扇错误房门推门出来的住客",
    "对所有规则倒背如流、却死活不肯抬头看你的同伴",
    "不断重复同一个问题的新来者",
  ],
};

const MODERN_FOLKLORE_POOL: BriefPool = {
  scene: [
    "老城南古玩旧街雨夜刚亮起黄灯的旧木铺前",
    "被暴雨冲断山路的偏远古镇临水客栈大堂",
    "多年未有人住的江南宗族老宅天井廊下",
    "地方民俗博物馆尚未对外开放的地下库房外",
    "即将拆迁的老戏楼后台挂满戏服的化妆间",
    "大雾弥漫的古渡口停靠旧木船的青石码头",
    "山麓茶寮里摆着一面泛黄铜镜的偏屋",
    "清明前夕飘着细雨的旧祠堂侧院偏门",
  ],
  situation: [
    "刚刚接手清理一件来历不明的老物件委托",
    "进山采风/考察时遇上封路，只能在旧屋借宿一晚",
    "受委托来核对一本年代久远的残缺族谱",
    "刚拆开一只封了数十年的樟木箱，屋里的油灯忽然晃了一下",
    "准备赶在午夜前离开这片地界，渡口却通知今夜不开船",
    "发现照片里原本空着的背景角落多了一张模糊侧影",
  ],
  relation: [
    "守着老宅钥匙、说话总留半句的守屋老人",
    "专收偏门老物件、却一见到此物就变了脸的古玩店主",
    "主动提出陪同进山记录口述史的地方文保员",
    "同被困在古镇客栈避雨的陌生民俗学者",
    "负责操办今晚堂会的老班主",
    "神色慌张跑来请你去看看祖屋情况的远房晚辈",
  ],
};

const MODERN_APOCALYPSE_POOL: BriefPool = {
  scene: [
    "街灯忽明忽暗、行人渐稀的城边老街巷口",
    "窗外风声骤紧、刚拉下卷帘门的临街铺面内",
    "视野开阔却隐约传来远处异响的居民楼顶层平台",
    "信号时断时续、车流停滞不前的城郊公路休息站",
    "雨势未歇、暂时无人经过的地下通道转角避风处",
    "天色反常沉暗、人声渐乱的交通枢纽大厅外侧",
    "门窗反锁后难得安静下来的老旧居民楼楼道平台",
    "水电尚未全断、邻近几户正观望动静的院落走廊",
    "堆着未拆封日用杂物、刚清出一角空地的城郊储藏间",
    "晨雾未散、路面空荡得出奇的河岸步道旁",
  ],
  situation: [
    "刚察觉外界通讯与日常秩序同时出现反常，正在判断先留还是先走",
    "手头只整理出够撑几天的随身物资，正琢磨下一处稳妥的落脚点",
    "熬过一夜喧嚣，趁清晨街面暂时静下来出门探明周边动静",
    "原本寻常的行程被突发封控与环境异变打断，一时滞留在半路",
    "正核对眼下还能用的饮水、药品与电源余量，盘算接下来几天的安排",
    "刚加固好一处勉强能遮风挡雨的落脚角落，外面却传来了不寻常的声响",
    "收到一条断断续续的外界讯息，指向几公里外一处可能仍维持秩序的区域",
    "几条原本熟悉的路线接连受阻，只得重新寻找避开混乱的绕行方向",
  ],
  relation: [
    "与你临时困在同一处避险角落、正默默清点随身行囊的陌生人",
    "对这片街区小路与建筑结构了如指掌、神色沉静的本地常住者",
    "手里握着你眼下正缺的那样补给、但对交换条件格外谨慎的同路人",
    "刚从混乱最重的方向退回来、话里藏着半截实情的过路客",
    "原本各走各路、却因同一处路阻暂时结伴而行的陌生人",
    "先一步占住这处相对安稳的角落、正在权衡要不要放人进来的屋里人",
    "与你同时盯上同一批无主日用品、一时谁也没先退让的陌生人",
    "在慌乱中顺手帮你挡过一次麻烦、自己却不愿多谈来历的同行者",
    "负责登记这处临时落脚点进出与物资分摊、眉眼疲惫的轮值者",
    "隔着半掩的门缝探出头来、试图打听外界最新风声的陌生邻人",
  ],
};

const ZHAIDOU_POOL: BriefPool = {
  scene: [
    "侯府老太太正房外垂花门下的青石阶",
    "清晨刚打开库的百年绸缎庄后院账房",
    "家宴开席前女眷们候茶的暖阁",
    "深宅偏院刚修剪完梅枝的回廊拐角",
    "城南陪嫁田庄交割租契的厅堂",
    "府里大管事每月十五发月例银子的廊庑",
    "太夫人礼佛用的静室门外",
    "入夜后刚落锁的角门值房",
  ],
  situation: [
    "刚被长辈点名接手这半年的内宅中馈对账",
    "核对库房单子时，发现有一项进出账始终对不上",
    "正赶着去正院请安，廊下气氛却比平日凝重许多",
    "刚刚留意到一笔挂在你名下、却从未经过你手的开销",
    "城外庄子忽然派人赶回府里报信，神色透着几分焦急",
    "门第亲事刚传出风声，几房人就已经各有盘算地登门试探",
  ],
  relation: [
    "捧着两本账册在廊下候着的大房管事嬷嬷",
    "笑脸相迎、话里却句句带刺的堂妹/表妹",
    "掌管外院采买、一向只听家主发话的大管事",
    "刚从庄子上赶回来回话的庄头",
    "受府里主母所托前来传口谕的心腹丫鬟",
    "登门商议联姻文书的别府使者",
  ],
};

const CYBER_POOL: BriefPool = {
  scene: [
    "霓虹雨夜下层街区嗡鸣的义体黑市诊所门口",
    "高架单轨列车穿过巨型全息广告幕墙的换乘站",
    "跨国安保公司外围数据清洗室的操作台前",
    "贫民窟天台上架着私接天线的信号中继棚",
    "夜店地下二层用防扫描幕布隔开的交易卡座",
    "废弃地铁隧道里闪着冷光的非法超频测试点",
    "摩天大楼货运电梯刚停稳的无监控楼层",
    "全自动便利店门口闪烁故障雪花的电子屏下",
  ],
  situation: [
    "芯片里刚拷贝进一段来路不明的高加密记忆块",
    "信用评分在五分钟前突然被不明指令压到警戒线以下",
    "刚接下一单要在公司清扫队赶到前取货的地下委托",
    "随身义体的固件突然跳出未授权的后台倒计时",
    "正准备脱手这批货离开下城区，通道闸口却亮起红灯",
    "匿名买家临时要求把交货地点改到公司大厦底层",
  ],
  relation: [
    "嘴里咬着烟卷、手里已经拿起焊枪的义体医生",
    "只露出一半机械下颌、压低声音谈价的情报掮客",
    "被系统派来协助此次行动的临时黑客",
    "盯着通缉终端屏幕、忽然看向你的公司巡逻督察",
    "同样蹲在货梯口等同一名中间人的佣兵",
    "主动发来加密频段暗号的匿名委托人",
  ],
};

const ESPORTS_POOL: BriefPool = {
  scene: [
    "职业俱乐部基地深夜依然亮着灯的训练室",
    "城市赛场馆后台刚调试完外设的选手通道",
    "大型联赛开赛前半小时热闹的备战休息区",
    "直播平台线下嘉年华主舞台侧幕后方",
    "青训营二楼正在复盘录像的分析投影室",
    "战队公寓楼下刚送完夜宵的外卖取餐架旁",
    "季后赛抽签仪式结束后的媒体采访走廊",
    "游戏官方封闭测试服开服前夜的机房大厅",
  ],
  situation: [
    "主力选手突发手伤，教练组临时点名让你上场打这一局",
    "刚刚在排位赛里把对面头号热门打穿，对方俱乐部立刻发来试训邀请",
    "战队正处在保级边缘，下周关键战的战术却疑似泄密",
    "刚被挂上转会名单，最后一次队内训练赛即将开始",
    "新版本在比赛前二十四小时突然上线，旧体系全部作废",
    "直播间弹幕刚刷爆一个意外镜头，俱乐部公关立刻打来电话",
  ],
  relation: [
    "抱着战术本在走廊来回踱步的战队主教练",
    "一向沉默寡言、却在赛前递来一瓶水的队内核心",
    "专门负责对接选手转会合约的俱乐部经理",
    "隔壁强队刚走过来打招呼的首发对手",
    "拿着数据报表追着你复盘细节的新任数据分析师",
    "在通道口举着话筒等赛前快访的官方解说",
  ],
};

const STEAMPUNK_POOL: BriefPool = {
  scene: [
    "雾气弥漫的铜齿轮大钟楼底座机械维修间",
    "空中飞艇停靠塔顶层吹着狂风的登船栈桥",
    "皇家专利局档案室堆满发黄蓝图的橡木长桌旁",
    "燃素锅炉轰鸣的地下冶炼厂二层铁栅栏走廊",
    "浓雾笼罩的泰晤士风旧港口蒸汽货轮甲板",
    "学士院钟表与发条机械陈列馆的偏厅",
    "贵族资助的私人飞艇建造船坞内侧",
    "老城区铺着湿漉漉鹅卵石的煤气路灯十字口",
  ],
  situation: [
    "送审的机械图纸迟迟未批，专利局那边传来的风声却不大对劲",
    "飞艇起航前例行检修时，气压仪表出现了一阵反常波动",
    "受雇照看一台尚未公开登记的新式原型机",
    "工坊近来的燃素配额突然收紧，得尽快另找门路",
    "正拿着一封推荐信去见那位以古怪著称的总工程师",
    "随身带着的老旧精密仪器忽然出现了一丝难以解释的偏差",
  ],
  relation: [
    "戴着双层黄铜护目镜、袖口沾满机油的首席机械师",
    "提着公文箱来下达停产封条的公会稽查官",
    "在飞艇栈桥旁出高价收购违规零件的走私商",
    "奉贵族老爷之命前来验看原型机的年轻女秘书",
    "同在档案室查阅同一份旧矿脉记录的陌生学者",
    "浑身煤灰、匆忙跑来报信的锅炉房学徒",
  ],
};

const WESTERN_POOL: BriefPool = {
  scene: [
    "雄伟圣殿白石阶前正在举行晨祷钟声的广场",
    "横跨大河的自由贸易城邦石拱桥商会驿站",
    "魔法学院高塔下飘着草药味的魔药工坊门廊",
    "冒险者公会墙上钉满火漆悬赏令的橡木栏前",
    "公爵领边境要塞刚升起吊桥的石头城门洞",
    "精灵商队临时驻扎在古橡树林边缘的营地",
    "矮人锻造区火星四溅、锤声震耳的地下石窟集市",
    "海港城市专供远航水手歇脚的「蓝锚」酒馆二楼",
  ],
  situation: [
    "随身携带的旧契约突然亮起微光，指向了城邦禁区",
    "刚刚通过魔力测试或骑士考核，却被分去护送一份不寻常的箱子",
    "在集市上用便宜价买下了一块没人认出材质的暗沉魔晶",
    "边境突然传来兽潮/异动警报，城门即将进入战时戒严",
    "刚刚接下一支贵族护卫队的替补委托，雇主却迟迟未现身",
    "发现自己的名字出现在教会巡礼使带进城的名册边缘",
  ],
  relation: [
    "肩披白袍、神色平静却寸步不让的教会裁判所执事",
    "坐在酒馆角落擦拭长剑的雇佣兵队长",
    "急于甩掉烫手货物、不断压低价码的行商",
    "刚从高塔跑出来寻找试验助手的见习法师",
    "领主府派来核对商路税契的年轻书记官",
    "戴着兜帽、能听懂多种异族语的混血向导",
  ],
};

const MYSTERY_POOL: BriefPool = {
  scene: [
    "暴雨夜刚拉起黄色警戒线的老式公寓顶楼天台",
    "市局物证档案室深夜亮着灯的长桌前",
    "临江而建、正在停业整修的私人美术馆三楼展厅",
    "郊区山庄通往湖心亭的石桥入口处",
    "刑侦支队会议室白板前刚贴满现场照片的墙边",
    "老街尽头刚刚结束例行盘查的通宵修车厂旁",
    "长途夜班火车停靠小站时的空荡站台",
    "市中心高档写字楼发生失窃案后的监控主控室",
  ],
  situation: [
    "刚刚发现两条原本看似无关的时间线在关键节点上对上了",
    "现场留下一处看似不起眼、却与常规逻辑相悖的细节",
    "刚拿到一份时间段略有缺口的监控备份",
    "原定要约谈的关键知情人临时改口，态度前后判若两人",
    "案卷里多出一条指向不明的新线索，一时难辨真假",
    "正准备整理归档，又有人送来一份说法迥异的补充材料",
  ],
  relation: [
    "刚刚从外地调来配合协查的年轻痕迹专家",
    "一直站在警戒线外神色紧绷的目击者",
    "手里压着这份关键记录迟迟不肯签字的负责人",
    "主动打来匿名电话提供线索的知情人",
    "负责这片辖区、消息极灵通的资深探长",
    "刚刚继承涉案场所产权的律师",
  ],
};

const ROMANCE_POOL: BriefPool = {
  scene: [
    "初夏傍晚飘着微风的江景餐厅露台靠栏杆处",
    "朋友婚礼散场后灯影柔和的酒店空中花园",
    "下过细雨后飘着咖啡香的街角独立书吧",
    "刚搬进同一栋公寓楼时的电梯间与大堂信箱旁",
    "艺术展闭馆前人流稀疏的挑高白墙展厅",
    "出差高铁站旁提前半小时到达的商务候车厅",
    "海滨小镇民宿朝南飘着白纱帘的小阳台",
    "深夜加班后两人都没走远的商业街露天糖水摊",
  ],
  situation: [
    "双方熟人阴差阳错把两人的座位或日程排到了一处",
    "因为工作或住房交接，暂时需要合用同一个空间或资源",
    "刚从一场略显尴尬的应酬里脱身，转身遇见另一位也在透气的人",
    "刚结束手头一桩奔波，正好在同一处地方撞见了对方",
    "临时被拉去一场熟人局里撑场面，现场气氛比预想的微妙",
    "原本各走各的路线，一阵急雨让两人暂时停在了同一处檐下",
  ],
  relation: [
    "礼貌保持距离、眼神却极敏锐的相亲/合作对象",
    "刚刚成为同楼层邻居的冷淡设计师",
    "被家里请来替你把关的陌生合伙人",
    "在婚礼现场同桌、同样只想提前溜走的伴郎/伴娘",
    "嘴上说着公事公办、却顺手替你撑伞的甲方代表",
    "刚搬来合租或对门的新房客",
  ],
};

const SILVER_POOL: BriefPool = {
  scene: [
    "清晨阳光正好、老邻居聚着下棋的小区梧桐树下",
    "老城区烟火气最足的早市菜摊与豆浆铺前",
    "社区老年大学刚上完书法课的明亮教室走廊",
    "带小院的老式砖房门口刚浇完花的石阶上",
    "城市湿地公园沿着湖边铺开的健步木栈道",
    "子女刚接手、自己退下来当闲人的街角老茶馆",
    "重阳节前夕正在布置舞台的社区活动礼堂",
    "刚订好避暑长租房的南方海滨小镇长廊",
  ],
  situation: [
    "刚刚领完最后一本退休证件，还没想好明天早上要干嘛",
    "儿女忽然打电话说家里出了点急事，需要你出面拿主意",
    "在整理一辈子攒下的旧箱子时，翻出一张早年存单或旧信",
    "小区物业和业委会正为改造方案吵得不可开交，推你当代表",
    "原本打算清闲养老，老单位却派人上门请教一件陈年旧案",
    "刚花积蓄盘下/收拾出一间小院，门口就来了不速之客",
  ],
  relation: [
    "每天同一时间在公园遛鸟、什么消息都灵通的老棋友",
    "刚从外地回来、打算在家门口创业的年轻晚辈",
    "当年在同一家厂共事过、如今突然找上门的老同事",
    "热心张罗整个小区事务的居委会大姐",
    "手握房产或拆迁新消息的远房亲戚",
    "刚搬到隔壁、独自带着孩子的年轻租客",
  ],
};

const MYTHOS_POOL: BriefPool = {
  scene: [
    "大雾久久不散的新英格兰风旧港口灯塔底层",
    "大学博物馆地下从未编目、散发霉味的特藏书库",
    "风暴切断所有对外联络的孤岛气象观测站客厅",
    "古老天文台里齿轮已锈死却仍在微弱转动的穹顶下",
    "建在沼泽边缘、地图上已经抹去名字的矿业小镇旅馆",
    "午夜停靠在荒废月台、车厢灯光泛青的专列包厢",
    "陈列着不明深海标本的私人博物室玻璃柜前",
    "暴雨夜钟表全停在同一个刻度的老式教会钟楼下",
  ],
  situation: [
    "整理遗留手稿时，撞见一段难以用常理解释的古老符号",
    "察觉镇上众人对近几天发生的事说法前后矛盾",
    "受雇来核查一位失踪学者留下的田野笔记",
    "入夜后窗外隐约传出难以辨明来源的低沉声响",
    "刚接触到一件打捞上来的旧物，表面纹路透着说不出的异样",
    "随身带着的罗盘或仪器在这片区域里始终偏转不定",
  ],
  relation: [
    "眼神始终避开窗户、只肯在屋里点蜡烛的守夜人",
    "执意要随队前往禁地取证的年轻调查记者",
    "拿着失踪者委托信找上你的律师",
    "刚从海上漂流回来、却对那夜遭遇只字不提的船员",
    "掌管旧书库钥匙、行为古怪的档案管理员",
    "同样盯上这批手稿、不知属于哪方势力的陌生收藏家",
  ],
};

/** 时代 × 细分 开局池（覆盖 BASE_SUBS 全部 15 个细分） */
export const SUB_BRIEF_POOLS: Readonly<Record<string, BriefPool>> = {
  "modern:city": {
    scene: [
      "早高峰刚散去的人流十字路口咖啡窗前",
      "市中心新开业的精品生活书店二楼",
      "傍晚亮起串灯的商业街露天餐饮区",
      "跨江大桥旁飘着江风的城市绿道平台",
      "精品连锁酒店刚办理完入住的大堂吧",
      "地铁商业连廊里香气扑鼻的手作烘焙店前",
      "周末热闹却各行其是的文创市集长廊",
      "高层公寓朝南能看见整片城市天际线的公共露台",
    ],
    situation: WORLD_BRIEF_POOLS.modern.situation,
    relation: WORLD_BRIEF_POOLS.modern.relation,
  },
  "modern:work": {
    scene: [
      "CBD 写字楼 28 层面向落地窗的茶水间",
      "刚开完复盘会、投影幕还没收起的多媒体会议室",
      "商务区一楼排着队等拿手冲咖啡的快取台前",
      "机场贵宾休息室候机时的角落工作台",
      "客户公司门口刚领完临时访客证的大厅",
      "产业峰会主会场外的签约洽谈长廊",
      "凌晨一点只有半层亮着灯的联合办公区",
      "企业总部底楼刚停稳商务车的雨棚下",
    ],
    situation: MODERN_CAREER_POOL.situation,
    relation: MODERN_CAREER_POOL.relation,
  },
  "modern:campus": {
    scene: [
      "教学楼三楼飘着桂花香的走廊窗台边",
      "大学图书馆四楼靠窗的自习长桌",
      "操场看台傍晚刚结束社团招新的塑料跑道旁",
      "林荫道尽头挂着竞赛公示榜的公告栏前",
      "学生会活动室刚散场后的会议桌旁",
      "校门口飘着奶茶甜味的梧桐树荫下",
      "实验楼一楼刚贴出新学期分组名单的电子屏前",
      "秋风里落满银杏叶的文学院小礼堂石阶",
    ],
    situation: [
      "新学期竞赛或选拔分组刚刚公布，你的名字边上多了个陌生组员",
      "距离社团联合汇报只剩三天，原本借好的场地临时出了变动",
      "刚抱完一摞资料从教务处出来，迎面遇上正四处找你的人",
      "新一次排名刚贴出来，榜单前列的变动引来一阵议论",
      "在图书馆借阅参考书时，发现同本热门资料早已被另一人预约",
      "被导师或老师临时点名去带一位刚转来的同学熟悉校园",
    ],
    relation: [
      "刚转学/跨系调进同一个课题组的新面孔",
      "总在图书馆坐在斜对面的高冷年级榜首",
      "风风火火跑来拉你救场的社团骨干",
      "负责此次活动审核的学生会干部",
      "刚被分到同一组做实验、却一言不发的搭档",
      "在校门口奶茶店打零工、消息比校报还灵通的学弟/学妹",
    ],
  },
  "modern:rich": {
    scene: [
      "半山私人庄园宴会厅外对着喷泉的汉白玉露台",
      "私人艺术品慈善拍卖会开场前的 VIP 鉴赏室",
      "高尔夫球场会所二楼静谧的雪茄与茶饮包厢",
      "老牌家族集团总部顶层直通董事长的私密电梯厅",
      "滨海游艇俱乐部刚降下舷梯的私人泊位甲板",
      "百年品牌高定沙龙不对外开放的二楼试衣间外",
      "律师事务所挂着真皮装帧法典的遗嘱宣读小会议室",
      "私人马术俱乐部傍晚刚刚收工的马厩观景廊",
    ],
    situation: [
      "家族年度家宴开场前，偏厅里正悄悄传开一份新动议",
      "刚刚从外地被召回本宅出席董事会预备会",
      "刚接手长辈托付的一摊核心事务，几方人马都在暗自观望",
      "一场备受瞩目的圈内茶会即将开场，场中暗流已先一步涌动",
      "刚刚接管家族旗下一直亏损的子公司，各部门的汇报口径不一",
      "家族资产与人事安排刚进入议程，门外便迎来了一位意料之外的来客",
    ],
    relation: [
      "西装革履、手里拎着密封文件袋的家族首席律师",
      "表面温顺有礼、眼光却一直停在你袖扣上的旁支表亲",
      "刚在拍卖会上与你举牌争同一件拍品的陌生继承人",
      "被老爷子亲自安排坐在你身边的新任私人特助",
      "端着香槟主动走过来试探你口风的世家千金/公子",
      "守在老宅三十年的家族大管家",
    ],
  },
  "modern:village": {
    scene: [
      "青石板刚被晨露打湿的江南水乡古村廊桥",
      "挂着「特色民宿」木牌的农家小院竹篱笆外",
      "村口百年大樟树下摆着石桌石凳的闲话凉亭",
      "刚通了快递进村的乡镇电商助农站门口",
      "山脚下连片果园刚架起直播灯架的采摘棚前",
      "傍晚炊烟刚起的县城郊外温泉山庄石阶",
      "农忙时节响着农机声的村合作社晒场",
      "周末刚迎来一批城市自驾游客的古镇集市牌坊下",
    ],
    situation: [
      "刚刚返乡接手家里快冷清下来的老果园或民宿",
      "第一批助农产品刚备好样，外头联系的渠道却临时生了变",
      "村里正商量着把荒坡承包给外头来的旅游公司，意见分成两派",
      "刚把老屋翻修出一半，左邻右舍对这片院子的打算议论纷纷",
      "城里来的摄影或考察团队临时落脚在你院子里避雨歇脚",
      "邻村或外地客商忽然登门，打听你手里那片果林或地块的租约",
    ],
    relation: [
      "扛着相机、主动提出帮你拍宣传片的城里来客",
      "管着村合作社账本、说话慢条斯理的老支书",
      "刚毕业回乡折腾电商的隔壁村同龄人",
      "开着越野车来考察农旅项目的投资代表",
      "在村口摆摊卖山货、什么陈年旧事都知道的老阿婆",
      "刚租下隔壁院子打算长住避静的年轻画师",
    ],
  },
  "modern:awaken": {
    scene: [
      "半夜突然刮起异常蓝雾的高层公寓楼顶天台",
      "刚拉起临时管控警戒线的大学物理实验楼外广场",
      "地铁停运疏散后人去楼空的地下换乘大厅",
      "城郊无人公路旁停着三辆黑色无牌越野车的岔路口",
      "凌晨依然灯火通明的市立特殊事务备案大厅一楼",
      "天降微光后所有金属同时发颤的城市植物园温室",
      "刚被官方划为「临时异常观察区」的老公园北门",
      "深夜便利店外墙玻璃突然结出一层奇异霜花的街角",
    ],
    situation: [
      "手背或视野边缘刚刚浮现一道旁人看不见的异常纹路",
      "官方灵气/超凡普查通知一小时前刚刚发到每个人终端",
      "你随身带着的一件平常物件突然开始自主吞吐周围灵气",
      "刚发现自己能听见普通人完全察觉不到的低频共鸣",
      "所住楼栋忽然被临时通知所有人原地等待异常排查",
      "一条非公开渠道流传的超凡测试坐标正好指向你此刻位置",
    ],
    relation: [
      "身穿深色风衣、拿着检测仪从封锁线走过来的巡查员",
      "在电梯里忽然盯着你手指看了一眼又移开视线的邻居",
      "暗网/地下圈子里主动私聊约你碰头的民间觉醒者",
      "同样刚经历异象、却强装镇定在收银台买水的陌生人",
      "负责登记这片街区异常波动的基层办事员",
      "在天台边沿背对着你打电话的神秘来客",
    ],
  },
  "ancient:court": {
    scene: [
      "御花园太液池畔刚散了赏花宴的白玉曲桥",
      "太后宫外冬日燃着银丝炭的偏殿候见廊",
      "御书房外等候圣上宣召的小内侍值房前",
      "宫宴开始前各品诰命与嫔妃歇脚的暖阁",
      "掖庭局傍晚清点各宫份例丝绸的石阶庭院",
      "冷宫外墙下开得正盛的一株老海棠旁",
      "长秋门内刚交接完宫禁腰牌的仪卫通道",
      "行宫依山而建的温泉别院木廊拐角",
    ],
    situation: [
      "刚领完分位仪制，便有人以贺喜之名递来一道耐人寻味的话头",
      "今夜宫宴座次刚定，原定在你前面的人却临时告病",
      "内务府送来的份例单上多出一项出人意料的变动",
      "正赴正宫请安，半路却被内侍引去了另一处偏殿候着",
      "行经御道转角时，撞见几位平日并无往来的人正低声交谈",
      "例行请脉或问安过后，殿中几人的神色透出几分不易察觉的试探",
    ],
    relation: [
      "掌管内廷用度的尚宫局女官",
      "刚入宫不久、眼底却极清明的同批秀女/宗室女",
      "御前最得脸的大太监身边那个年轻小徒弟",
      "态度冷淡却忽然替你解了一句围的高阶嫔妃",
      "奉旨前来传话的御前侍卫",
      "太医院里一向不愿多话的年轻御医",
    ],
  },
  "ancient:farm": ZHAIDOU_POOL,
  "ancient:power": {
    scene: [
      "京城朱雀门外上朝前文武百官候班的朝房长廊",
      "兵部衙门后院堆满边关军报与舆图的议事厅",
      "江南漕运总督府码头停泊官船的青石驳岸",
      "国子监放榜前围满各地举子的红墙照壁下",
      "北境大营沙盘前挑着牛油大烛的中军帐",
      "京郊皇庄秋狝行辕外刚架起篝火的校场",
      "丞相府书房外飘着墨香与雪气的竹林回廊",
      "运河咽喉重镇深夜仍灯火通明的巡防司官署",
    ],
    situation: [
      "边关八百里加急刚刚送入京中，满朝官员都在打听主将人选",
      "一封没有署名却盖着半枚兵符印泥的密函送到案头",
      "刚刚在朝堂/试场险胜一筹，却立刻迎来了更高层的拉拢与试探",
      "漕运账目查到关键一环，原本的押运官昨夜突然失踪",
      "奉命前往邻州巡查粮草与乡勇名册，刚进城门就被请去赴鸿门宴",
      "手里攥着一份足以令半数朝臣变色的未呈奏疏草稿",
    ],
    relation: [
      "掌管京畿防务、行事深不可测的年轻世子/都尉",
      "奉旨协理此次案卷的翰林院修撰",
      "地方豪族推出来与你谈判的账房大先生",
      "久经沙场却被调回京城闲置的边关老将",
      "在朝房主动替你拂去肩头雪花的政敌幕僚",
      "拿着驿站金牌连夜赶来送信的信使",
    ],
  },
  "ancient:jianghu": {
    scene: [
      "烟雨迷蒙的江南「听雨轩」茶楼二层临江雅座",
      "五年一度的天下论剑大会山门前的青石广场",
      "大漠边缘黄沙漫卷的「龙门客栈」大堂酒柜前",
      "剑冢山谷入口插满历代残剑的荒凉石碑旁",
      "江南漕帮总舵夜里挂满红灯笼的水寨码头",
      "百年铸剑山庄刚刚开炉淬火的后山工坊",
      "关外雪山脚下各派高手避风雪的古刹大殿",
      "热闹夜市里专门交易地下消息的「鬼市」长巷",
    ],
    situation: [
      "一封落款陌生的江湖请帖刚送到案前，席间几桌人已悄悄投来目光",
      "刚在客栈落脚，门外便接连来了几拨气势不凡的江湖客",
      "茶楼里正传着一桩新的江湖风波，几方门派的说法大相径庭",
      "受人所托前来递一封口信，到了地界才发觉此间局势比传闻复杂",
      "比武或会盟临近，各路人马齐聚此地，暗地里早已较上了劲",
      "刚跨进客栈门槛，店里熟客便低声提醒今夜楼上住着几路大人物",
    ],
    relation: [
      "坐在角落独自擦剑、腰间却悬着失传名门玉佩的冷面剑客",
      "消息比风还快、袖子里总揣着几枚铜钱的百晓门传人",
      "带着一队镖师押送秘箱进店的镖局少东家",
      "看似笑眯眯算账、手指却布满老茧的客栈掌柜",
      "拿着半幅残图来找你比对下落的江湖游侠",
      "名门大派派来追查失窃秘籍的年轻巡山弟子",
    ],
  },
  "ancient:mystery": {
    scene: [
      "刚贴上封条的京城某王府偏院雨夜长廊",
      "大理寺停尸房外点着两盏白纱灯笼的青石天井",
      "连降三日暴雨的江南县衙二堂卷宗库",
      "城郊香火鼎盛却刚发现异常的古寺后院藏经塔下",
      "当铺深夜刚关大门、柜台后却传出异响的账房",
      "运河清晨浮出一只沉重朱漆箱笼的芦苇渡口",
      "名士雅集发生突发变故后的湖心画舫二楼",
      "府衙大牢最深处潮湿阴冷的提审走廊",
    ],
    situation: [
      "刚核完几份口供，却发觉关键时辰上各家说法对不上榫",
      "翻检旧档时，留意到几年前一桩似曾相识的悬案记录",
      "上峰催着三日内给出交代，眼前的关键线索却突然断了线",
      "一名路过报官的更夫带来了案发当夜的一段反常见闻",
      "衙门案头多出一份来路不明的补充线索，真假一时难辨",
      "勘验现场时，发觉涉案物件的来历隐约牵连到城中体面人家",
    ],
    relation: [
      "提着油纸伞赶来协助勘验的老仵作",
      "表面配合查案、眼神却一直瞟向卷宗盒的地方县丞",
      "受托前来替涉案主家递话的大宅管事",
      "站在警戒线外不肯散去的神秘目击书生",
      "大理寺临时空降下来督办此案的年轻少卿",
      "嘴严得像石头、却愿意收银子开口的驿站车夫",
    ],
  },
  "cultivation:sect": {
    scene: [
      "云海翻涌的宗门山门九千九百级登天玉阶",
      "内门大比抽签前聚满各峰弟子的演武大殿",
      "宗门藏经阁三层飘浮着玉简灵光的静室",
      "执事殿外排着长队等待领取月度灵石的石廊",
      "后山灵泉边云雾缭绕、长满灵草的试剑台",
      "剑峰峰主传道完毕后的青松观景崖",
      "宗门炼丹房外炉火正旺、药香四溢的院落",
      "宗门禁地边缘立着「擅入者废」界碑的古林口",
    ],
    situation: [
      "内门大比分组刚刚张贴，你的签位引来周围一阵低声议论",
      "刚刚结束一轮闭关出关，宗门里正好传出新的召集钟声",
      "在藏经阁挑选功法时，被架上一枚少人问津的旧玉简吸引了目光",
      "峰里临时把一处偏僻灵园的照看差事交到了你手里",
      "外派试炼的同门传回消息，说前方秘境的动静比预想复杂",
      "执事殿分发下月任务时，多出一份报酬丰厚却无人先接的差事",
    ],
    relation: [
      "平日寡言少语、刚才却在签筒前站了半晌的剑峰首席",
      "负责此次弟子试炼登记的执事长老弟子",
      "同样被分去偏僻山头共事的外门师弟/师妹",
      "在藏经阁默默擦拭书架、气息却深不可测的扫地老修",
      "刚从下界新晋升上来、对宗门规矩一知半解的新弟子",
      "带着丹药主动找上门来谈合作的炼丹峰师姐",
    ],
  },
  "cultivation:rogue": {
    scene: [
      "三不管散修聚集的「万宝黑市」挂满红灯笼的地下巷道",
      "灵舟靠港后交易兽骨与灵矿的仙城东码头",
      "荒野古传送阵遗址旁散修们临时搭起的篝火营地",
      "专收无主奇珍的「百宝阁」二楼私密鉴宝室",
      "雷雨前乌云压顶的妖兽山脉外围采药坡",
      "散修客栈「悦来仙居」一楼混杂各地口音的大厅",
      "仙城城门口刚贴出重金悬赏的猎妖告示牌下",
      "灵脉枯竭后废弃多年的古宗门山脚集市",
    ],
    situation: [
      "刚在坊市旧摊上相中一件不起眼的旧器，旁边也恰好有人伸手问价",
      "进山采药或探宝的队伍临时缺一名帮手，正在坊市现场招人",
      "刚在百宝阁寄卖一件旧物，便引来几位客卿私下打听来路",
      "身上灵石所剩无几，客栈房租和城防税眼看就要一起到期",
      "听说附近山脉近期有古修遗迹现世的风声，坊市里暗流涌动",
      "仙城近来加强了城门盘查，客栈大堂里的散修们都在各自打听风声",
    ],
    relation: [
      "裹着灰色斗篷、在角落专卖真假难辨消息的散修老油条",
      "受重伤却仍死死抱着一只灵兽袋的陌生女修",
      "同样看中那枚残片、开价却比你高一倍的仙城客卿",
      "正在招募护卫进山的商队年轻管事",
      "刚在黑市与你拼桌喝灵茶的豪爽体修",
      "受雇主所托来鉴宝楼查验货物来历的阵法师",
    ],
  },
  "cultivation:clan": {
    scene: [
      "修仙世家祖祠内供奉历代先祖灵位的青玉大殿",
      "家族灵药园外设有聚灵阵的回廊石亭",
      "每年一次家族子弟测灵根的广场高台前",
      "世家府邸后院存放家族传承法器的静心阁",
      "家族与其他世家商议灵矿分成的主客议事堂",
      "族中子弟领用本季修炼资源的藏宝库石阶下",
      "族老们平日静修喝茶的竹林水榭",
      "家族外驻坊市商铺「灵渊斋」二楼雅室",
    ],
    situation: [
      "家族年度资源分配刚刚结束，几房之间的配额变动引来不少暗潮",
      "族中祭祀或清点祖产时，一件搁置多年的旧法器忽然有了些微动静",
      "邻近世家借拜会之名登门，话里话外都在试探灵矿划分",
      "族里临时把一处生意冷清的坊市铺面交给你去打理",
      "外派历练的族人带回一则紧要消息，族中长老们意见不一",
      "邻城世家派人送来一份联姻或合作的试探帖，族内正议论纷纷",
    ],
    relation: [
      "掌管族库账目、眼神精明的三房长老",
      "天赋极高却因出身旁系而被冷落的同族兄弟/姐妹",
      "代表邻族前来交涉矿脉划分的年轻使者",
      "一直照看祖祠与旧物的族中老仆",
      "奉命带队护送这批灵药进城的族中护卫统领",
      "在家族商铺里当大掌柜的外姓客卿",
    ],
  },
  "cultivation:primal": {
    scene: [
      "天地灵气尚未分化、混沌雾气缭绕的不周山残崖",
      "太古神树垂落万千青丝灵光的先天灵泉畔",
      "洪荒万族林立的星辰海滨刚现世的仙岛礁石上",
      "先天大阵隐隐封锁的一方无名洞天福地谷口",
      "九霄云层之上星辉垂落成河的古神祭坛",
      "蛮荒丛林深处白骨与仙芝并存的古战遗址",
      "东海归墟边缘潮汐退去后露出的青铜巨门前",
      "大能讲道前夕万灵朝拜的紫霄灵崖脚下",
    ],
    situation: [
      "刚刚化形或苏醒于天地初开不久的荒僻灵脉深处",
      "一道先天灵宝即将出世的霞光就在千里之外冲天而起",
      "四周数个太古大族正为争夺这片新现世的灵山划界立威",
      "你伴生的一件无名小物件忽然颤鸣，感应到了同源气息",
      "正赶往传闻中圣人/大能讲道之地，途中却被一座先天大阵挡路",
      "天劫余韵未散，方圆百里的异兽同时向你的方向望了过来",
    ],
    relation: [
      "同被先天宝光吸引至此的异兽化形道友",
      "手持古朴拂尘、正在阵外推演天机的神秘散人",
      "大族派来清场的巡山神将",
      "刚逃出战火、浑身灵光黯淡的小族灵修",
      "自称看守此处灵泉三千年的古树灵",
      "路过此地、随口点破你功法瑕疵的游方大能",
    ],
  },
};

/** 题材 × 世界底座 专属开局池（优先级最高） */
export const TOPIC_BRIEF_POOLS: Readonly<Record<string, BriefPool>> = {
  "female-entertainment:modern": MODERN_ENTERTAINMENT_POOL,
  "all-rules:modern": MODERN_RULES_POOL,
  "all-folklore:modern": MODERN_FOLKLORE_POOL,
  "all-apocalypse:modern": MODERN_APOCALYPSE_POOL,
  "male-career:modern": MODERN_CAREER_POOL,
  "female-career:modern": MODERN_CAREER_POOL,
};

/** 舞台专属开局池（服务「随便来一个」带有明确 stageId 的抽签） */
export const STAGE_BRIEF_POOLS: Readonly<Record<string, BriefPool>> = {
  modern: SUB_BRIEF_POOLS["modern:city"],
  workplace: SUB_BRIEF_POOLS["modern:work"],
  school: SUB_BRIEF_POOLS["modern:campus"],
  rural: SUB_BRIEF_POOLS["modern:village"],
  entertainment: MODERN_ENTERTAINMENT_POOL,
  esports: ESPORTS_POOL,
  mystery: MYSTERY_POOL,
  romance: ROMANCE_POOL,
  silver: SILVER_POOL,
  cyber: CYBER_POOL,
  steampunk: STEAMPUNK_POOL,
  western: WESTERN_POOL,
  palace: SUB_BRIEF_POOLS["ancient:court"],
  zhaidou: ZHAIDOU_POOL,
  history: SUB_BRIEF_POOLS["ancient:power"],
  wuxia: SUB_BRIEF_POOLS["ancient:jianghu"],
  rulehorror: MODERN_RULES_POOL,
  folklore: MODERN_FOLKLORE_POOL,
  mythos: MYTHOS_POOL,
  retro: WORLD_BRIEF_POOLS.era,
  cultivation: WORLD_BRIEF_POOLS.cultivation,
  fantasy: WORLD_BRIEF_POOLS.otherworld,
  scifi: WORLD_BRIEF_POOLS.future,
  infinite: WORLD_BRIEF_POOLS.infinite,
  apocalypse: WORLD_BRIEF_POOLS.apocalypse,
};

/**
 * 解析开局简报池（四层优先级）：
 * 1. 题材 × 底座专属（如 娱乐圈 / 规则怪谈 / 民俗悬疑 / 现代末世 / 都市事业）
 * 2. 底座 × 细分（如 都市生活 / 职场 / 校园 / 豪门 / 宫廷 / 江湖 / 宗门 / 家族等）
 * 3. 随机舞台专属（如 电竞 / 赛博都市 / 蒸汽朋克 / 西幻 / 银发等）
 * 4. 时代底座通用池 → custom 兜底
 */
export function resolveOpeningBriefPool(params: {
  worldBaseId?: string | null;
  subId?: string | null;
  topicId?: string | null;
  stageId?: string | null;
}): BriefPool {
  const base = params.worldBaseId || "custom";
  if (params.topicId) {
    const topicPool = TOPIC_BRIEF_POOLS[`${params.topicId}:${base}`];
    if (topicPool) return topicPool;
  }
  if (params.subId) {
    const subPool = SUB_BRIEF_POOLS[`${base}:${params.subId}`];
    if (subPool) return subPool;
  }
  if (params.stageId) {
    const stagePool = STAGE_BRIEF_POOLS[params.stageId];
    if (stagePool) return stagePool;
  }
  return WORLD_BRIEF_POOLS[base] ?? WORLD_BRIEF_POOLS.custom;
}

const recentSignatures: string[] = [];
const RECENT_LIMIT = 8;
/** 单条异动 / 场景 / 处境 / 关系的内存去重记忆：避免连续几次开局都撞同一条 */
const recentIncidents: string[] = [];
const RECENT_INCIDENT_LIMIT = 6;
const recentScenes: string[] = [];
const RECENT_SCENE_LIMIT = 6;
const recentSituations: string[] = [];
const RECENT_SITUATION_LIMIT = 6;
const recentRelations: string[] = [];
const RECENT_RELATION_LIMIT = 6;
const recentPlotGenes: string[] = [];
const RECENT_PLOT_GENE_LIMIT = 6;
const recentArchetypes: string[] = [];
const RECENT_ARCHETYPE_LIMIT = 6;

export function pickInfiniteWorldArchetype(rng: Rng = secureRng): InfiniteWorldArchetype {
  const fresh = INFINITE_WORLD_ARCHETYPES.filter((item) => !recentArchetypes.includes(item.id));
  const pool = fresh.length > 0 ? fresh : INFINITE_WORLD_ARCHETYPES;
  const picked = pickRandom(pool, rng) ?? INFINITE_WORLD_ARCHETYPES[0];
  rememberRecent(recentArchetypes, picked.id, RECENT_ARCHETYPE_LIMIT);
  return picked;
}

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
  if (brief.situation) rememberRecent(recentSituations, brief.situation, RECENT_SITUATION_LIMIT);
  if (brief.relation) rememberRecent(recentRelations, brief.relation, RECENT_RELATION_LIMIT);
  if (brief.plotGene?.id) rememberRecent(recentPlotGenes, brief.plotGene.id, RECENT_PLOT_GENE_LIMIT);
}

export function resetRecentOpeningsForTests() {
  recentSignatures.length = 0;
  recentIncidents.length = 0;
  recentScenes.length = 0;
  recentSituations.length = 0;
  recentRelations.length = 0;
  recentPlotGenes.length = 0;
  recentArchetypes.length = 0;
}

/**
 * 生成一份不重复的随机开局简报。
 * 按「题材 × 底座 → 底座 × 细分 → 舞台 → 底座通用」选取精准开局池；
 * 传入持久化冷却记录时，场景/处境/异动/关系四维全部走真随机 + 衰减抽样，避免连续开局撞车。
 */
export function buildOpeningBrief(params: {
  worldBaseId?: string | null;
  audience?: OpeningAudience | "all" | null;
  rng?: Rng;
  /** 持久化冷却历史：传入且未传测试 rng 时，用真随机衰减抽样避开近期四维条目 */
  cooldown?: StoredOpeningCooldown;
  /** 细分方向：给了就写进简报并优先切到该细分专属场景池 */
  sub?: { id: string; label: string; hint: string };
  /** 题材 id：命中题材专属池（如 娱乐圈 / 规则怪谈 / 民俗悬疑 / 现代末世等） */
  topicId?: string | null;
  /** 舞台 id（"随便来一个"预览抽签传入，用于匹配电竞/赛博等细分舞台池） */
  stageId?: string | null;
  /** 开局规划场景专属四维池（命中时优先于通用池，且使用生活化/专属异动） */
  scenePool?: SceneBriefPool | null;
  /** 配角/题材套系：用于把情感/生活类开局从通用谍战异动池拆出 */
  castPack?: CastPackId | null;
  /** 感情线比重：透传给剧本基因池避免无感情线抽到暧昧向基因 */
  romanceWeight?: "main" | "accent" | "none" | null;
  /** 避雷项：透传给剧本基因池过滤冲突条目 */
  avoidIds?: readonly string[];
}): OpeningBrief {
  const useCooldown = !!params.cooldown && !params.rng;
  const rng = params.rng ?? secureRng;
  const pool: BriefPool = params.scenePool
    ? params.scenePool
    : resolveOpeningBriefPool({
        worldBaseId: params.worldBaseId,
        subId: params.sub?.id,
        topicId: params.topicId,
        stageId: params.stageId,
      });
  const incidentPool = resolveIncidentPool({
    scenePool: params.scenePool,
    castPack: params.castPack,
    topicId: params.topicId,
    stageId: params.stageId,
  });
  const withSub = (brief: OpeningBrief): OpeningBrief => (params.sub ? { ...brief, sub: params.sub } : brief);
  const pickScene = () =>
    (useCooldown
      ? pickWeightedWithCooldown(pool.scene, (s) => s, "scene", params.cooldown as StoredOpeningCooldown)
      : pickAvoiding(pool.scene, recentScenes, rng)) ?? "一处陌生地方";
  const pickSituation = () =>
    (useCooldown
      ? pickWeightedWithCooldown(pool.situation, (s) => s, "situation", params.cooldown as StoredOpeningCooldown)
      : pickAvoiding(pool.situation, recentSituations, rng)) ?? "刚抵达这里";
  const pickIncident = () =>
    (useCooldown
      ? pickWeightedWithCooldown(incidentPool, (s) => s, "incident", params.cooldown as StoredOpeningCooldown)
      : pickAvoiding(incidentPool, recentIncidents, rng)) ?? incidentPool[0];
  const pickRelation = () =>
    (useCooldown
      ? pickWeightedWithCooldown(pool.relation, (s) => s, "relation", params.cooldown as StoredOpeningCooldown)
      : pickAvoiding(pool.relation, recentRelations, rng)) ?? "一个陌生人";
  const plotGene = pickPlotGene({
    audience: params.audience,
    topicId: params.topicId,
    stageId: params.stageId,
    worldBaseId: params.worldBaseId,
    castPack: params.castPack,
    romanceWeight: params.romanceWeight,
    avoidIds: params.avoidIds,
    cooldown: useCooldown ? params.cooldown : undefined,
    rng: useCooldown ? undefined : rng,
    recentIds: recentPlotGenes,
  });
  for (let attempt = 0; attempt < 10; attempt++) {
    const brief: OpeningBrief = {
      seed: randomSeed(6, rng),
      scene: pickScene(),
      situation: pickSituation(),
      incident: pickIncident(),
      relation: pickRelation(),
      plotGene,
    };
    if (!recentSignatures.includes(openingSignature(brief))) return withSub(brief);
  }
  return withSub({
    seed: randomSeed(6, rng),
    scene: pickScene(),
    situation: pickSituation(),
    incident: pickIncident(),
    relation: pickRelation(),
    plotGene,
  });
}

export interface OpeningBriefOptions {
  /** 允许退婚/退亲桥段（升级逆袭 / 退婚 / 宅斗等） */
  allowBreakoff?: boolean;
  /** 题材本身自带既有关系（情感重逢、宅斗家族、年代亲友、权谋朝局等） */
  allowExistingRelations?: boolean;
}

/** 写进系统提示的开局约束；不展示 seed，避免玩家看到技术字段 */
export function formatOpeningBrief(
  brief: OpeningBrief,
  allow: readonly ("rebirth" | "transmigration" | "system")[] = [],
  options?: OpeningBriefOptions,
) {
  // 与叠加设定冲突时放开对应项：选了重生/穿越就不能再禁止「醒来」
  const allHooksOn = allow.includes("rebirth") && allow.includes("transmigration") && allow.includes("system");
  const allowWake = allow.includes("rebirth") || allow.includes("transmigration");
  const allowBreakoff = allHooksOn || !!options?.allowBreakoff;
  const forbidden = [
    allowWake ? null : "醒来",
    allow.includes("transmigration") ? null : "穿越",
    allow.includes("system") ? null : "系统提示",
    allowBreakoff ? null : "被退婚",
  ].filter((item): item is string => !!item);
  const forbidClause = forbidden.length > 0 ? `不得改写成常见的“${forbidden.join("/")}”等模板开局，` : "";
  // 叙事节奏 N1（熟悉阶段）：无既定渊源的人按初次见面写；重生、穿越（原身关系）与强关系题材各有对应护栏
  const strangerClause = allow.includes("rebirth")
    ? ""
    : allow.includes("transmigration")
      ? "原身已有的人际关系（亲友、同门、债主等）可自然认识「这具身体」，但主角本人对未了解的细节仍需试探应对；除此之外的新登场路人按初次见面写。"
      : options?.allowExistingRelations
        ? "与开局身份直接相关的固有关系（如家人、同门、旧识、上下级等）可自然展开，但无铺垫的新登场路人仍按初次见面写。"
        : "第一幕里出现的人，主角之前都不认识的话，就按初次见面写，不要安排和主角有旧怨或旧情。";
  return (
    "【本次随机开局起势·参考】\n" +
    `- 时间与场所：${brief.scene}\n` +
    (brief.plotGene ? `- 局面张力（只出题、不替主角答题）：${formatPlotGeneLine(brief.plotGene)}\n` : "") +
    `- 主角此刻：${brief.situation}\n` +
    `- 第一处异动：${brief.incident}\n` +
    `- 牵涉关系：${brief.relation}\n` +
    (brief.sub ? `- 细分方向：${brief.sub.label}（${brief.sub.hint}）\n` : "") +
    "要求：第一幕以具体场景和第一处异动为实际画面起笔，局面张力仅作为底层互动氛围自然化用（不硬塞与场景不符的外部冲突），只呈现有限视角下的客观局面，把破局与抉择留给主角（不必照字面写死后续走向）；" +
    forbidClause +
    strangerClause +
    "也不得把这份简报当成选项列表。" +
    "如果题材或世界规则与细节有出入，以世界规则为准自然化用。"
  );
}

/** 给开局用户消息用的短指令，避免重复整份简报 */
export function openingBriefDirective(brief: OpeningBrief) {
  return (
    `\n\n【开局起势】已生成开局参考（见系统提示）。` +
    `从${brief.scene}起笔，自然带出眼下处境与一点波澜，顺着世界观自由展开；不要提问，不要列选项。`
  );
}
