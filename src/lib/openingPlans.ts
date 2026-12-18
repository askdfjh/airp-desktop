/**
 * 开局规划（场景单选 + 口味多选）：
 * 同一大题材下，不同年龄段与生活阶段的读者偏好差异很大（如青春校园 vs 熟龄人生）。
 * 通过「场景方向（单选，定生活圈与年龄气质）× 口味标签（多选，定关系张力与互动模式）」两层轻选择，
 * 同步驱动 AI 即兴简报池、预设开局筛选、舞台/配角生成与叙事笔触。
 */

import { pickWeightedWithCooldown, type StoredOpeningCooldown } from "./randomness/openingCooldown.ts";

export interface SceneBriefPool {
  readonly scene: readonly string[];
  readonly situation: readonly string[];
  readonly incident: readonly string[];
  readonly relation: readonly string[];
}

/**
 * 场景专属的舞台气质：覆盖联动舞台默认的资源 / 压力 / 筹码。
 * 例如古代市井、书院共用「古代宅门」舞台时，不再被套上嫡庶、名声、把柄这类宅斗压力。
 */
export interface SceneStageFocus {
  label?: string;
  currency: string;
  pressures: readonly string[];
  chips: readonly string[];
}

export interface OpeningScenePlan {
  id: string;
  label: string;
  /** 15~45 字的场景氛围与圈层说明（展示在预览卡并注入开局规划） */
  hint: string;
  /** 可选联动舞台 id（如校园 → school，古代宅门 → zhaidou） */
  stageId?: string;
  /** 场景专属舞台气质（覆盖联动舞台的默认压力与筹码） */
  stageFocus?: SceneStageFocus;
  /** 该场景的细腻笔触补充（不覆盖主文风，只校准年龄感与生活质感） */
  proseTint?: string;
  /** 与该场景明显违和的口味 id（切换场景时自动取消选中并灰显） */
  incompatibleFlavors?: readonly string[];
  /** 关联的预设开局 seedId 列表（用于在「从列表选」时优先归类展示） */
  seedIds?: readonly string[];
  /** 该场景专属的 AI 即兴简报四维池（含生活化触发事件，彻底告别通用谍战异动） */
  briefPool: SceneBriefPool;
}

export interface OpeningFlavorTag {
  id: string;
  label: string;
  /** 写入系统提示与配角上下文的简明关系张力指引 */
  hint: string;
  /** 互斥口味 id（如年上恋人 ↔ 年下恋人，点选后者时自动取消前者） */
  excludes?: readonly string[];
}

export type RomanceWeightId = "main" | "accent" | "none";

export interface RomanceWeightOption {
  id: RomanceWeightId;
  /** 写入系统提示词与配角摘要的语义标签 */
  label: string;
  /** 开局面板展示给用户的按钮文案（默认回落 label） */
  uiLabel?: string;
  hint: string;
}

export const ROMANCE_WEIGHT_OPTIONS: readonly RomanceWeightOption[] = [
  {
    id: "main",
    label: "主线",
    uiLabel: "自动",
    hint: "感情推进与关系拉扯和题材主线紧密交织，作为全篇核心看点展开。",
  },
  {
    id: "accent",
    label: "点缀",
    hint: "以原题材自身节奏为主，感情线作为克制的牵挂与亮点，不抢主线戏份。",
  },
  {
    id: "none",
    label: "无感情线",
    hint: "专注原题材主线与主角自身成长，不安排恋爱线或固定感情绑定。",
  },
];

export function getRomanceWeightOption(id: RomanceWeightId | null | undefined): RomanceWeightOption | null {
  if (!id) return null;
  return ROMANCE_WEIGHT_OPTIONS.find((o) => o.id === id) ?? null;
}

export interface TopicOpeningPlanConfig {
  scenes: readonly OpeningScenePlan[];
  /** 雷点排除项（默认全不选 = 全部留在随机池；选中的项严格避开） */
  flavors: readonly OpeningFlavorTag[];
  maxFlavors: number;
  /** 非纯情感女频题材的感情线比重（默认主线，可选点缀 / 无感情线） */
  romanceWeights?: readonly RomanceWeightOption[];
  /** 该题材默认的感情线比重 */
  defaultRomanceWeight?: RomanceWeightId;
}

export const DEFAULT_MAX_FLAVORS = 5;

/* ===================== 女频共用感情避雷项（多选排除） =====================
 * 尽量保持开局随机性：差异不大的相处动态（如暗恋、冤家等）全部留在随机池自然生长，
 * 只把差异化大、容易踩雷的维度单独做成避雷项；选了就排除，不选就默认进池。
 */

export const ROMANCE_AVOIDS: readonly OpeningFlavorTag[] = [
  {
    id: "no-older",
    label: "年上",
    hint: "避开明显年长、辈分更高或上位者压制定位的感情对象，关系偏向平辈或同龄互动。",
  },
  {
    id: "no-younger",
    label: "年下",
    hint: "避开年纪明显更小或年下弟系定位的感情对象。",
  },
  {
    id: "no-marriage-first",
    label: "先婚后爱",
    hint: "避开婚约、协议婚姻、联姻或先定名分再培养感情的开局与走向。",
  },
  {
    id: "no-reunion",
    label: "破镜重圆",
    hint: "避开前任重逢、旧情复燃或回头草桥段，感情从当下的新关系展开。",
  },
  {
    id: "no-multi-spark",
    label: "多人修罗场",
    hint: "避开多名角色同时倾慕主角或争风吃醋的修罗场拉扯，保持干净的单一感情焦点。",
  },
];

/** 兼容旧引用别名 */
export const ROMANCE_FLAVORS: readonly OpeningFlavorTag[] = ROMANCE_AVOIDS;

/* ===================== 情感 / 婚恋 · 现代（6 个生活圈 / 人生阶段） ===================== */

const ROMANCE_MODERN_SCENES: readonly OpeningScenePlan[] = [
  {
    id: "campus",
    label: "青春校园",
    hint: "大学或毕业季的校园日常，课业、社团、宿舍与操场之间的青涩心动。",
    stageId: "school",
    stageFocus: {
      label: "大学校园",
      currency: "课余时间与心事",
      pressures: [
        "课业、实习与社团把时间切得很碎",
        "室友和同学之间的消息传得很快",
        "毕业去向让很多打算悬而未决",
        "怕一句话说错，连朋友都做不成",
      ],
      chips: ["一张多出来的演出票", "小组作业的分工表", "一本借了没还的笔记", "社团活动的合照"],
    },
    proseTint: "节奏轻快，多写晚风、草稿纸、走廊回声与欲言又止，重在青涩与试探。",
    incompatibleFlavors: ["marriage-first"],
    seedIds: ["campus-rain", "campus-club"],
    briefPool: {
      scene: [
        "刚下过阵雨、弥漫着青草气的大学林荫道与教学楼连廊",
        "期中周临近闭馆、只剩窗边暖灯亮着的图书馆自习区",
        "夏夜微风拂过、飘着塑胶跑道气味的操场看台第三排",
        "社团招新午后热闹却偏安一隅的银杏树下摊位旁",
        "傍晚刚结束公共选修课、夕阳斜照进来的阶梯教室后排",
        "校门外老街角刚出炉烤红薯与热奶茶香交织的便利店门口",
        "周末排练后空荡安静、钢琴盖还半敞着的艺术楼小礼堂",
        "新学期开学前夕飘着桂花香的宿舍楼下快递站长队边",
      ],
      situation: [
        "刚被选修课老师随机分进了同一个双人小组，下周就要上台展示",
        "手机电量只剩最后百分之五，又忘了带雨具和充电宝",
        "替社团整理旧活动照片时，在角落里翻到一张意外入镜的合影",
        "临近考试周，手里的复习资料缺了最关键的一章笔记",
        "和室友约好一会儿碰头，对方临时发消息说要晚到半小时",
        "实习或保研材料刚改完一版，出来透气顺便理清下一步打算",
      ],
      incident: [
        "你借出去的那把伞被人原样送了回来，伞柄上贴着一张字迹工整的便利贴。",
        "小组展示临近，你发现队友交来的部分和你的思路南辕北辙，只好当面把提纲重新过一遍。",
        "两人的耳机线或背包带在慌乱间勾到了一起，同时低头去解，又各自一顿。",
        "你在校园墙上刷到一条匿名留言，描述的细节和昨天的你正好对得上。",
        "你记错了约定的时间早到了一刻钟，撞见对方正对着草稿反复修改。",
        "手机群里弹出新的分组名单，你的名字紧挨着那个平时只在走廊擦肩的人。",
      ],
      relation: [
        "话不多、笔记字迹工整的同系同学",
        "从小一起长大、说话爱抬杠的青梅竹马",
        "刚在社团里熟起来、做事风风火火的学弟或学妹",
        "成绩拔尖、待人有点慢热的选修课搭档",
        "住在校外同一栋老楼、常在晚归路上碰面的邻校学生",
        "负责晚会排练、条理清楚却常忘了吃饭的学生干部",
      ],
    },
  },
  {
    id: "dating-show",
    label: "恋综录制",
    hint: "恋爱观察类节目的录制现场，镜头、流程与真实情绪交错的相处。",
    stageId: "romance",
    stageFocus: {
      label: "恋综录制",
      currency: "镜头内外的真心",
      pressures: [
        "镜头前的一举一动会被剪辑放大",
        "节目流程定好了约会与选择的节点",
        "网友的评论会影响心情与判断",
        "分不清对方的示好是真心还是节目效果",
      ],
      chips: ["一次单独约会的机会", "匿名信箱里的字条", "一段没播出的花絮", "收音麦关掉后的几分钟"],
    },
    proseTint: "注意镜头内外的落差，多写录制间隙、收音麦与真实反应，少写综艺腔。",
    incompatibleFlavors: ["marriage-first"],
    seedIds: ["show-letter", "show-kitchen"],
    briefPool: {
      scene: [
        "海边小屋清晨还没开机、只有灯光组在走动的客厅",
        "录制间隙堆着设备箱、能听见海浪的后院木台",
        "节目组安排的约会路线终点、一家快打烊的旧书店",
        "夜里收音麦全部摘下后安静下来的二楼露台",
        "每周选择环节布置得过分郑重的玻璃花房",
        "嘉宾轮流做饭、调料摆得乱七八糟的开放式厨房",
        "导演组临时改流程后大家等在车边的停车场",
        "录制结束前一晚、灯串还亮着的小屋门廊",
      ],
      situation: [
        "作为中途加入的新嘉宾刚进组不久，别的嘉宾已经相处了一周",
        "今晚就要进行第一次匿名投信，你手里的卡片写了又划掉",
        "导演组刚临时改了双人任务的抽签规则，搭档名单新鲜出炉",
        "连录了大半天，你只想趁转场间隙找个没镜头的角落透口气",
        "网上刚播出的一期剪辑让你和某位嘉宾的互动成了讨论焦点",
        "节目规则要求今晚做出第一次明确选择，你心里还拿不定主意",
      ],
      incident: [
        "节目任务中你出了个小差错，同组嘉宾尝过或看过后没拆穿，直接顺手改了流程圆过去。",
        "工作人员递来一张匿名任务卡，背面的字迹你却认得，像是多年没见的旧识。",
        "主摄像机突然故障停录十分钟，现场第一次出现没人对着镜头说话的安静。",
        "聊到最在意的细节时，你随口说出一个名字，说完才发觉旁边那人顿了一下。",
        "一位嘉宾在镜头前对你很热络，收音麦一关却换了副公事公办的语气。",
        "趁大家还没到齐，你无意间听见有人在小声背明天约会要用的开场白。",
      ],
      relation: [
        "在节目里人气很高、私下却意外笨拙的嘉宾",
        "职业与你相差很远、说话直来直去的素人嘉宾",
        "比你早来一周、已经摸清节目节奏的嘉宾",
        "很少谈起自己、观察力很强的嘉宾",
        "与你在节目外有过一面之缘的旧识",
        "负责跟拍你的年轻摄像或现场导演",
      ],
    },
  },
  {
    id: "city-sweet",
    label: "都市日常",
    hint: "合租、邻里、街角小店与同城通勤，日常烟火里的慢热与心动。",
    stageId: "romance",
    stageFocus: {
      label: "都市日常",
      currency: "日常里的默契",
      pressures: [
        "房租、通勤和加班把日子排得很满",
        "刚搬来的城市里熟人不多",
        "习惯了一个人过，不太会开口求助",
        "朋友和家里时不时问起感情近况",
      ],
      chips: ["一把备用钥匙", "楼道里共用的快递架", "一家常去小店的会员卡", "周末空出来的一个下午"],
    },
    proseTint: "松弛自然，多写外卖、楼道灯、雨天便利店与周末菜市场，节奏慢热。",
    seedIds: ["sweet-neighbor", "sweet-rain", "flashmarriage"],
    briefPool: {
      scene: [
        "晚高峰过后人渐渐少了的地铁换乘通道",
        "老小区楼道里声控灯时亮时灭的五楼拐角",
        "雨天门口挤满躲雨人的二十四小时便利店",
        "周末早上人声嘈杂、摊主熟络吆喝的社区菜市场",
        "合租公寓里两个人共用的狭小厨房",
        "街角开了十几年、墙上贴满便签的糖水铺",
        "夜跑的人三三两两经过的江边步道",
        "下班后还亮着灯、能听见翻书声的社区图书馆",
      ],
      situation: [
        "刚搬进新片区第三天，家里纸箱还没拆完，周边也还不熟",
        "合租室友临时换人，新室友今晚就要搬进来",
        "加班到深夜往回赶，翻遍包才发现门禁卡忘在了公司",
        "周末被朋友拉着出门凑局，一桌人里你只认识一个",
        "家里水管或电路出了点小毛病，约好的师傅临时改期",
        "常去的那家老店贴出了月底搬迁的告示",
      ],
      incident: [
        "你手里拿错了一个外形一模一样的包裹或袋子，抬头正撞见真正的失主也在找。",
        "货架或柜台上只剩最后一样你想要的东西，你和旁边的人同时伸手，又同时缩回。",
        "你顺手替路过的人捡起滚落的物件，对方道谢时抬头一愣，说好像就住在同一片。",
        "手机社区群里刚有人为一件小事争执，私聊突然弹出一条消息：抱歉，刚才是我家。",
        "你随口问路或问价，对方答完后多问了一句，才发现你们竟有共同的熟人。",
        "朋友热心牵线让你见一面，坐下聊了三分钟，两人都看出来对方也是被拉来凑数的。",
      ],
      relation: [
        "住在对门、作息和你刚好错开的上班族",
        "在街角经营小店、记得熟客口味的店主",
        "刚搬来的新室友，生活习惯与你截然不同",
        "每天同一班地铁、常在同一节车厢遇见的通勤者",
        "朋友介绍来帮忙修东西、话不多的手艺人",
        "社区志愿活动里认识、做事细致的邻居",
      ],
    },
  },
  {
    id: "workplace-match",
    label: "职场同行",
    hint: "项目合作、客户对接与行业往来，专业能力与私人情感之间的边界试探。",
    stageId: "romance",
    stageFocus: {
      label: "职场情感",
      currency: "专业信任与私人边界",
      pressures: [
        "同事之间的关系一旦变化，大家都看在眼里",
        "项目节点和业绩考核压着每个人",
        "公私分寸拿捏不好容易惹来议论",
        "跳槽、调岗随时可能把人分开",
      ],
      chips: ["一份需要双方签字的方案", "出差名单上的两个名字", "一次复盘会上的发言机会", "加班后顺路的一程车"],
    },
    proseTint: "成熟利落，多写会议间隙、邮件措辞与加班后的放松，专业感与情感并行。",
    seedIds: ["work-rival", "work-trip"],
    briefPool: {
      scene: [
        "方案评审结束后人走得差不多的玻璃会议室",
        "凌晨还亮着几盏灯的开放办公区",
        "客户公司楼下排着长队的咖啡店",
        "出差城市里航班延误的候机厅",
        "行业展会散场后堆满物料的展台后方",
        "团建晚饭后大家各自散去的商场露台",
        "写字楼地下停车场里电梯口的转角",
        "项目上线当晚大家点了宵夜的茶水间",
      ],
      situation: [
        "刚调到新部门第一周，对接流程和同事都还没认全",
        "一个重要项目临时换了合作方负责人，明天就要重新对齐",
        "方案被客户退回第三次，明早就要交出修改版",
        "临时被安排和不太熟的同事搭档出差三天",
        "年度述职前夕，部门里正悄悄传着组织调整的消息",
        "刚跳槽到新公司，发现重点项目的对接方是以前的竞标对手",
      ],
      incident: [
        "刚才你据理力争推翻了对方的方案，转身对方却走过来，直接问你要原始测算表。",
        "你手滑把一条吐槽发错了工作群，几秒后那位出了名严谨的对接人私信回了两个字：收到。",
        "手机同时弹出行程变更通知，你和只在邮件里交过手的同行被排进了同一组。",
        "你正核对方案里的错漏，对方顺手点了点屏幕一角，指出了一个连你自己都没留意的数。",
        "有人在群里把你的思路说成了自己的，另一位同事紧跟着转发了你昨晚的原始文档。",
        "你临时替同事来跑一趟对接，见面递完名片才认出对方是大学时的校友。",
      ],
      relation: [
        "行事干脆、对细节要求很高的合作方负责人",
        "和你同年入职、一路互相较劲的同事",
        "在行业里小有名气、私下随和的前辈",
        "刚从外地调来、对新环境还不太熟的项目搭档",
        "技术出身、说话直接的产品或研发负责人",
        "曾在别家公司和你竞标过的业内同行",
      ],
    },
  },
  {
    id: "rich-circle",
    label: "豪门圈层",
    hint: "家族聚会、圈层往来与身份落差，体面规矩之下的人情冷暖与心动。",
    stageId: "romance",
    stageFocus: {
      label: "豪门圈层",
      currency: "体面与真心",
      pressures: [
        "家族长辈对婚恋各有安排",
        "圈子里的消息传得快，一点风吹草动都会被议论",
        "身份落差让很多话不好直说",
        "家族生意与人情往来牵扯在一起",
      ],
      chips: ["一份家宴的座次表", "一纸合作协议", "长辈的一句口风", "一张私人展览的邀请函"],
    },
    proseTint: "讲究分寸与仪态，少写炫富，多写礼节之下的停顿、试探与人情往来。",
    seedIds: ["contractyear", "contract", "help"],
    briefPool: {
      scene: [
        "初夏晚风轻拂、远离大厅喧嚣的江景酒店顶层露台",
        "老宅庭院里灯影稀疏、池水映着月色的回廊石阶旁",
        "私人艺术展闭馆前半小时安静空阔的白墙展厅",
        "半山庄园飘着淡淡松木香与茶气的书房落地窗边",
        "细雨敲打车窗、停在礼堂侧门外的黑色轿车旁",
        "慈善拍卖会中场休息时人声低缓的二楼观景长廊",
        "海滨私人会所朝南飘着亚麻帘、海浪声隐约可闻的休息厅",
        "冬夜壁炉微暖、刚散场不久的家族私宴偏厅",
      ],
      situation: [
        "被家里拉来参加一场礼节繁琐的应酬，只想找个安静角落待到散场",
        "双方长辈正热络地撮合，当事人却各自借口透气躲了出来",
        "刚谈妥一份各取所需的协议合作，今晚就要在众人面前自然同行",
        "手里拿着一件对方遗落的私人物品，正找机会物归原主",
        "席间有人借着寒暄暗暗试探你的底气，场面一时有些微妙",
        "一场突如其来的暴雨打乱了散场安排，同行的人都暂时滞留在此",
      ],
      incident: [
        "有人话里带刺地打趣你，你笑着回了一句，场面静了一瞬，旁边有人轻轻笑出声。",
        "你本想找个清静地方歇口气，转角却撞见长辈正撮合的那位也躲在这里。",
        "你和对方同时看中了同一件冷门藏品或摆件，谁也没先松口让步。",
        "协议签完不过半日，对方递来一份整理好的家族成员名单，附言只有三个字：先认人。",
        "座位或同行名单临时调整，你被安排在了一位素未谋面的世交身旁。",
        "你的司机或车辆被堵在外头，对方停下脚步，客气地问要不要搭一段顺路车。",
      ],
      relation: [
        "刚从海外回来接手家族业务、行事谨慎的继承人",
        "看起来随性散漫、对家族事务心里有数的世家子弟",
        "与你签下互助协议、条理分明的联姻对象",
        "在圈子里口碑很好、私下有些疲惫的家族长子或长女",
        "多年前在家族聚会上见过的旧识，如今各有立场",
        "出身显赫却选择做独立策展人的藏家",
      ],
    },
  },
  {
    id: "mature-restart",
    label: "熟龄人生",
    hint: "工作与生活都已成形的阶段，带着阅历、牵挂与现实考量重新面对心动。",
    stageId: "romance",
    stageFocus: {
      label: "熟龄情感",
      currency: "安心与边界",
      pressures: [
        "工作、家庭和自己的时间很难兼顾",
        "过去的经历让人对新关系多几分谨慎",
        "家里人对婚恋有自己的期待",
        "生活已经成形，任何改变都牵一发而动全身",
      ],
      chips: ["一次不赶时间的晚餐", "孩子或长辈那边的安排", "一套想换掉的旧房子", "一份刚开始的新工作"],
    },
    proseTint: "克制清醒，多写现实细节与情绪分寸，心动不靠冲动，靠相处中的安心。",
    seedIds: ["exreturn", "reunion", "flashmarriage"],
    briefPool: {
      scene: [
        "周六上午人不多的社区网球场边",
        "下班后约在公司附近、灯光柔和的小酒馆",
        "孩子补习班外面一排等候的长椅",
        "重新装修到一半、堆着纸箱的旧房子客厅",
        "朋友婚礼散场后只剩几桌熟人的宴会厅",
        "周末早上排队取号的社区医院走廊",
        "出差回程的高铁车厢",
        "一家开了很多年、老板认得你的面馆",
      ],
      situation: [
        "刚从一段长期关系里走出来，正在适应一个人的周末",
        "换了城市和工作，很多生活习惯正一点点重新建立",
        "被朋友安排了一次见面，双方事先都说好只是吃顿饭聊聊",
        "家里长辈身体欠佳，你最近在医院和公司之间来回奔波",
        "终于抽出时间重拾放下多年的爱好，打算给自己换个节奏",
        "刚参加完一场同学聚会，耳边全是关于房子、孩子和体检报告的寒暄",
      ],
      incident: [
        "你正填一份报名表或预约单，旁边的人扫了一眼，笑说自己也是隔了很多年重新开始。",
        "两人正聊到一半，各自的手机同时响起工作电话，挂断后对视一眼都笑了。",
        "你顺手替旁边的人捡起掉落的单据，抬头才发现你们办的竟是同一桩事。",
        "手机突然弹出前任发来的消息，说有一份旧手续需要你抽空签个字。",
        "熟识的店员或朋友顺口问起你怎么一个人，旁边的人替你接了一句不尴不尬的圆场话。",
        "你们为一个很实际的小决定各自算了笔账，发现两个人的行事路数居然差不多。",
      ],
      relation: [
        "离过婚、独自带孩子、做事有条理的同龄人",
        "多年前的同学，如今在另一座城市重新开始",
        "性格温和、生活规律的医生或教师",
        "创业几年起起落落、说话坦诚的小老板",
        "在兴趣班里认识、对生活很有耐心的同好",
        "工作上打过交道、彼此欣赏的合作伙伴",
      ],
    },
  },
];

/* ===================== 情感 / 婚恋 · 古代（5 个生活圈 / 人生阶段） ===================== */

const ROMANCE_ANCIENT_SCENES: readonly OpeningScenePlan[] = [
  {
    id: "academy",
    label: "书院求学",
    hint: "书院同窗、诗会雅集与少年意气，课业与心事交织的含蓄心动。",
    stageId: "zhaidou",
    stageFocus: {
      label: "书院",
      currency: "学业与心事",
      pressures: [
        "课业考评关系到前程与家里的期望",
        "同窗之间的闲话传得很快",
        "礼数之防让许多心意只能借诗文说",
        "家里已经在替自己物色婚事",
      ],
      chips: ["一卷借来的手抄书", "诗会上的一首和诗", "先生的一句评语", "一盏上元节的花灯"],
    },
    proseTint: "清新含蓄，多写书卷、墨香、晨读与诗会，少年意气与情窦初开。",
    incompatibleFlavors: ["marriage-first"],
    seedIds: ["ancient-academy"],
    briefPool: {
      scene: [
        "晨读时分书声琅琅、竹影摇曳的书院回廊",
        "藏书楼二层满是旧纸气味的窗边书案",
        "曲水流觞的诗会上落满桃花的溪畔石阶",
        "放课后夕阳斜照的书院后山小径",
        "上元夜灯火如昼、画舫往来的河岸桥头",
        "书院门外卖笔墨纸砚的小铺檐下",
        "先生出题考校后人声嘈杂的讲堂",
        "雨后青苔湿滑、能听见远处钟声的山门石阶",
      ],
      situation: [
        "刚转入书院不久，课业进度落后同窗一大截",
        "下月诗会抽签，你的题目和一位同窗撞在了一起",
        "先生布置合抄校勘古籍，正好把你分给了不太熟的人",
        "家里来信催你早日回去议亲，你还想再多读一年",
        "急着要用的那卷典籍已被人抢先借走，正打听落在谁手里",
        "同窗相约出游或赴会，你本想推辞却被硬拉了出来",
      ],
      incident: [
        "你作的句被先生点评意境不错、用典却有疏漏，旁边有人没忍住轻笑了一声。",
        "你借来的旧书里夹着一张批注，字迹清隽，见解却与你的截然相反。",
        "众人起哄让你即席对句，你正卡壳，旁边那位同窗把折扇上的两字悄悄亮了半寸。",
        "你替人抄完的笔记送还时，对方翻到末页，指着你随手画的小记号问是什么意思。",
        "你看中了一件笔墨或小物件正要开口，旁边先伸过来一只手，回头竟是平日爱争辩的同窗。",
        "合抄残卷才开个头，你们就为一个字的断句各执一词，争得谁也不肯先落笔。",
      ],
      relation: [
        "读书很用功、出身寒门的同窗",
        "世家出身、爱与人争辩却心地坦荡的同窗",
        "书院先生的子侄，常在藏书楼帮忙整理书目",
        "自小相识、如今同在书院读书的旧邻",
        "诗会上一举成名、性子有些孤傲的才子或才女",
        "在书院外开笔墨铺子、常来送纸的少年掌柜",
      ],
    },
  },
  {
    id: "noble-house",
    label: "世家宅门",
    hint: "世家大宅里的起居日常、亲眷往来与人情礼数，规矩之中慢慢靠近。",
    stageId: "zhaidou",
    stageFocus: {
      label: "世家宅邸",
      currency: "名分与心意",
      pressures: [
        "长辈的意思往往比自己的心意先说出口",
        "亲眷之间礼数周全，心事却不好明说",
        "婚事牵连两家门户与往来",
        "府里人多口杂，一点小事就有人议论",
      ],
      chips: ["一份节礼单子", "长辈房里的一句话", "一封从外地捎来的家书", "后园一处少有人去的亭子"],
    },
    proseTint: "典雅含蓄，多写庭院、四时节令与礼数分寸，宅中人情点到为止。",
    seedIds: ["ancient-arranged", "decree"],
    briefPool: {
      scene: [
        "晨昏定省时檐下站满仆从的正院廊下",
        "后园荷塘边少有人来的六角凉亭",
        "年节前忙着清点节礼的偏厅账房",
        "雨天被困在两个院子之间的游廊",
        "府中设宴待客、丝竹声隐约传来的花厅外",
        "秋日晒书时摊满书卷的东院书房",
        "夜里只剩一盏灯笼的垂花门边",
        "府里请了戏班、众人围坐看戏的戏台下",
      ],
      situation: [
        "刚嫁入或寄居这座大宅不久，各房亲眷还认不全",
        "长辈提起一门亲事，让你找机会先见一见人",
        "府里筹办寿宴，你被安排帮忙核对宾客与礼单",
        "府中来了一位远房亲戚，要在客院借住一段日子",
        "一场秋雨后，府中花木与书画都要趁晴晒理",
        "年节将近，各房之间的节礼往来要经你的手",
      ],
      incident: [
        "你核对节礼单子时发现少了一样，管事支支吾吾，另一位来对账的人替你把话问了下去。",
        "你手里正翻着一卷旧书，对方走近一看，说自己房里正好缺这一册。",
        "你随口评了一句府中琐事或曲目，身后有人接了话，看法和你恰好相反。",
        "一场骤雨把你和一位刚见过一面的亲眷留在同一处檐下，雨声太大，说话得凑近些。",
        "下人送来一碟点心或茶果，对方尝过一口，顺口打听是不是你挑的方子。",
        "你写给家里的信被小厮送错了院子，退回来时信封背面多了一行致歉的小字。",
      ],
      relation: [
        "长居府中、性子安静却很有主意的表亲",
        "来府里借住读书、谈吐有礼的远客",
        "与你定下婚约、行事稳重的世家子弟",
        "掌管府中庶务、心思细密的年轻管事",
        "常来府里走动的世交晚辈",
        "自小在府里长大、与你一同学过规矩的旧识",
      ],
    },
  },
  {
    id: "court",
    label: "王府宫廷",
    hint: "王府宫宴、皇家园林与身份悬殊，在礼制与分寸之间一步步走近。",
    stageId: "palace",
    stageFocus: {
      label: "王府宫廷",
      currency: "身份与心意",
      pressures: [
        "身份悬殊，许多话只能借礼数传递",
        "宫宴与年节规矩繁多，一举一动都有人看着",
        "家族与皇家的往来让婚事不只关乎两个人",
        "传言比事实走得快",
      ],
      chips: ["一张宫宴的请帖", "一盏御赐的宫灯", "一位女官的引荐", "园中一条近路"],
    },
    proseTint: "华丽中带克制，多写礼仪、服饰、宫灯与眼神往来，宫廷气氛作为背景而非主线。",
    seedIds: ["ancient-noble", "villa"],
    briefPool: {
      scene: [
        "宫宴正酣时人声渐远的偏殿回廊",
        "皇家园林里春日赏花、宫人往来的曲桥",
        "王府书房外种着几竿翠竹的小院",
        "秋狝围场边搭起的观猎帐篷旁",
        "上元宫灯下众人猜谜的长廊",
        "王府后园刚修好、还没人来过的水榭",
        "宫门外等候宣召的值房",
        "冬日初雪覆盖的御花园梅林",
      ],
      situation: [
        "第一次随家人入宫赴宴，礼仪规矩背了好几遍",
        "刚被选去王府做伴读或掌书，入府不过三天",
        "宴席上点名献艺在即，你准备的曲目却被人抢了先",
        "随家人去别庄避暑，邻近便是王府的园子",
        "一道赏赐落到家里，阖府上下都在猜其中用意",
        "随行仪仗走散了片刻，你一时找不到领路的人",
      ],
      incident: [
        "转角处有人低声背着等会儿要用的贺词，背错了一个字，听见你的脚步声猛地停住。",
        "你临时改了应付场面的曲目或说辞，话音刚落，旁边有人轻轻击节笑了。",
        "你和一位陌生贵人同时看中了同一盏灯或同一个谜底，礼官一时不知该判给谁。",
        "你走岔了路误闯清静处，里面的人正在翻画卷，头也不抬地让你别挡光。",
        "赏赐单里多出一卷手抄琴谱或诗集，页边批注正好对上你上次出错的地方。",
        "你正对着陌生的方向犯愁，迎面撞见一个同样走散、手里攥着图卷的人。",
      ],
      relation: [
        "不太爱应酬、更爱读书作画的王府中人",
        "在御前当差、言行一丝不苟的年轻侍卫或女官",
        "出身将门、刚回京城不久的世家子弟",
        "性情温和、在宫中人缘很好的皇家宗亲",
        "曾在宫外与你有过一面之缘、身份未明的贵客",
        "从小伴读、如今各有前程的旧日玩伴",
      ],
    },
  },
  {
    id: "town-warm",
    label: "市井烟火",
    hint: "江南小城、茶楼书铺与青石小巷，柴米油盐里的细水长流。",
    stageId: "zhaidou",
    stageFocus: {
      label: "市井小城",
      currency: "生计与人情",
      pressures: [
        "小本生意，一场雨就能少半天进项",
        "街坊邻里热心，也爱打听",
        "外地来的人要花些时日才被接纳",
        "家里人盼着早些安定下来",
      ],
      chips: ["一间临街的小铺面", "一张老主顾的赊账单", "邻居送来的一篮新米", "庙会上的一个摊位"],
    },
    proseTint: "松弛温暖、烟火气足，多写早市蒸气、雨打青瓦、邻里打趣与自然亲近。",
    seedIds: ["ancient-town"],
    briefPool: {
      scene: [
        "江南清晨薄雾氤氲、飘着桂花糕与豆浆香的临河早市石桥头",
        "青石板巷口挂着布幡、院中种着一棵老石榴树的茶食小铺",
        "午后微风穿过竹帘、墨香与旧书味交织的街角书肆",
        "傍晚灯笼初上、画舫轻摇的运河岸边柳荫酒肆",
        "刚落过一阵春雨、屋檐滴水声清脆的城南药庐庭院",
        "集市散场后的夕阳巷弄、飘着刚出炉胡饼香的拐角铺面",
        "冬日暖阳照着青砖院墙、晾满花茶的小院天井",
        "中秋夜市游人如织、糖画与灯谜摊紧挨着的河畔长街",
      ],
      situation: [
        "刚盘下临河一间旧铺面开张营生，街坊邻里正陆续上门认脸",
        "外出采买食材时赶上阵雨，只好先找个屋檐歇脚",
        "小铺账目或修缮遇上点小麻烦，正发愁找谁搭把手",
        "忙完一阵正准备歇口气，撞见一位赶路风尘仆仆的熟客",
        "邻里大娘热心张罗着替你相看，消息很快传遍了整条巷子",
        "手头新试了一道吃食或货样，正想找个嘴刁的人试试口风",
      ],
      incident: [
        "你新试做的吃食或货样卖不动，隔壁年轻掌柜买了两份，尝完认真给你提了三条意见。",
        "天天准点路过的熟客昨天没影，今天再见时手上缠着布条，说是修屋顶滑了一跤。",
        "顽童跑过撞翻了你的竹筐，你刚要追，抱着孩子来赔罪的人已经迎面撞了个正着。",
        "你拿着赊账单找上门，对方正提笔替不识字的街坊写家书，抬头让你先坐。",
        "你的摊位或座位被分到最偏的角落，旁边那人却慢悠悠说这里清净风景好。",
        "忙活快收尾时，对方顺手帮你递了样东西，临走问了一句明天还来不来。",
      ],
      relation: [
        "在隔壁开书肆、做事慢条斯理的年轻掌柜",
        "走南闯北、常在你铺子里歇脚的行商",
        "手艺好、话不多的木匠或画师",
        "从外地来小城养病、言谈雅致的客人",
        "常巡街的年轻捕快或书吏",
        "从小同住一条巷子、学成归来的旧街坊",
      ],
    },
  },
  {
    id: "divorce-new",
    label: "和离之后",
    hint: "递出和离书、告别旧宅后自立门户，在新生活里重新认识自己与身边的人。",
    stageId: "zhaidou",
    stageFocus: {
      label: "和离之后",
      currency: "自立与安心",
      pressures: [
        "和离的事在街坊间难免被议论",
        "一个人撑起营生，事事要亲力亲为",
        "娘家与旧宅那边都还有牵扯",
        "再次托付心意前会多留几分审慎",
      ],
      chips: ["一笔属于自己的嫁妆银子", "新院子的地契", "一桩刚谈下的生意", "旧宅那边送来的一只箱子"],
    },
    proseTint: "清醒舒展，多写新居布置、营生起步与心境变化，感情来得从容。",
    seedIds: ["divorce", "ancient-divorce"],
    briefPool: {
      scene: [
        "刚搬进来、院里杂草还没除尽的新宅小院",
        "新挂上招牌、门口还贴着红纸的铺面",
        "城外山寺里香火清淡的偏殿",
        "赶集日人来人往的县城南门",
        "春日河边众人浣衣说笑的石埠头",
        "娘家旧居后院那棵老槐树下",
        "码头边新开的货栈账房",
        "秋夜点着油灯、算盘声不断的小书房",
      ],
      situation: [
        "和离文书刚办妥，带着嫁妆搬出来自立门户",
        "想盘下一桩营生自己做主，正缺一位懂行的帮手",
        "娘家派人传话，劝你趁着年纪早些再议亲事",
        "旧宅那边托人捎口信，说还有一样旧物要交割清楚",
        "自己谈成的第一笔生意临近交货，半路出了点岔子",
        "初来乍到，街坊和同行对你既好奇又观望",
      ],
      incident: [
        "你亲手打理物件闹了点小笨拙，路过的人停下看了一会儿，笑说这样倒挺有意思。",
        "来打听生意的人只问不买，却把你的货色、账目问得比谁都细。",
        "旧宅派人退回一只旧箱子，你掀开箱底，发现压着一封从未拆开过的信。",
        "你和人争同一批木料或好货，争到最后才知道对方要拿去修城外的义学。",
        "你婉拒了娘家安排的相看，被推掉的那位反而托人捎话：不必为难，生意上照常往来。",
        "核对账目时怎么都差了三两银子，你熬着眼重算三遍，对方却坦白是自己抄错了一行。",
      ],
      relation: [
        "在码头经营货栈、为人爽快的东家",
        "教书为生、清贫却自在的私塾先生",
        "多年前与你有过婚约之议、后来各奔东西的旧识",
        "同样独自经营营生、与你惺惺相惜的邻居",
        "懂医术、常来城里坐诊的游方郎中",
        "性情沉稳、来谈第一桩生意的客商",
      ],
    },
  },
];

/* ===================== 情感 / 婚恋 · 仙侠（4 个生活圈） ===================== */

const ROMANCE_CULTIVATION_SCENES: readonly OpeningScenePlan[] = [
  {
    id: "fellow-youth",
    label: "同门修行",
    hint: "宗门课业、秘境试炼与山门月色，同辈修士并肩成长里的青涩心动。",
    stageId: "cultivation",
    stageFocus: {
      label: "宗门同辈",
      currency: "修为与情谊",
      pressures: [
        "宗门大比在即，人人都在赶修为",
        "同门之间既是伙伴也是对手",
        "长老对弟子之间的往来看得紧",
        "下山历练一走就是数月",
      ],
      chips: ["一枚试炼令牌", "一份大比的签次", "一瓶多炼出来的丹药", "后山一处练剑的空地"],
    },
    proseTint: "明快少年气，多写练剑、晨课、灵兽与山间四季，修行与心事并行。",
    incompatibleFlavors: ["marriage-first"],
    seedIds: ["cult-fellow"],
    briefPool: {
      scene: [
        "晨课钟声刚响、云雾还没散的演武场",
        "宗门藏经阁里落满灰尘的角落书架",
        "秘境入口外排队等候的山崖平台",
        "后山灵泉边弟子们偷懒常去的大石",
        "药园里灵草刚冒芽、需要日日浇灌的田垄",
        "宗门大比前夜灯火通明的弟子居所",
        "下山历练途中借宿的山村客栈",
        "月夜下能望见整座山门的观星台",
      ],
      situation: [
        "刚通过入门考核不久，对宗门里的门道还没摸熟",
        "宗门大比抽签刚出结果，第一轮对手竟是熟人",
        "领了一桩为期一月的宗门差事，同值的是不太熟的同门",
        "下山历练的队伍临时缺一人，你被长老补了进去",
        "修炼遇到瓶颈，卡在当前小境界已经半年",
        "看管的灵兽或法器出了点小差错，你正急着补救",
      ],
      incident: [
        "你试剑或掐诀一招收不住，削断了旁边同门的发带，对方愣了一下，把断发带收进了袖子。",
        "一阵灵雨突降，你和总爱比剑较劲的同门只好同避一处，谁也没先开口说话。",
        "你翻看冷门典籍的借阅簿，上面反反复复只记着另一个同门的名字。",
        "你手头照料的灵草或丹火出了岔子，同值的人二话不说蹲下来陪你一起收拾残局。",
        "传讯玉简亮起，长老临时把大比签次或历练分组贴了出来，你的名字紧挨着对方。",
        "你的灵石或干粮少了一半，同行的人把自己的份分过来，嘴上只说是带多了沉。",
      ],
      relation: [
        "同年入门、一路互相比较修为的同门",
        "天赋平平却很肯下苦功的外门弟子",
        "性子跳脱、常带灵兽闯祸的师兄或师姐",
        "内门出身、待人有些疏淡的天才弟子",
        "负责药园的同门，懂许多冷门灵草",
        "历练途中结识的散修少年",
      ],
    },
  },
  {
    id: "master-peak",
    label: "师门山居",
    hint: "一座山峰、几位师长同门的小师门，朝夕传道与清修日常中的情谊与心动。",
    stageId: "cultivation",
    stageFocus: {
      label: "师门山居",
      currency: "名分与修行",
      pressures: [
        "师徒、同门的名分让许多心意不好明说",
        "师门人丁单薄，一人有事全峰都牵动",
        "宗门别的峰头对这一脉另眼相看",
        "闭关一次就是数年，相处的时日有限",
      ],
      chips: ["一卷师门秘传的手札", "峰顶一间闲置的静室", "一枚传讯玉简", "下山采买的差事"],
    },
    proseTint: "清冷悠远，多写山居四季、传道授业与名分礼数，情愫藏在日常照应里。",
    seedIds: ["masterdisciple"],
    briefPool: {
      scene: [
        "峰顶终年积雪、只住着几个人的清修小院",
        "传道时香烟袅袅的静室蒲团前",
        "山腰竹林里师门自己开的药田",
        "闭关洞府外守关的石台",
        "每月下山采买时经过的山脚小镇",
        "峰头之间只容一人通过的铁索桥",
        "除夕夜师门几人围炉守岁的偏厅",
        "雪后初晴、能望见云海的峰顶崖边",
      ],
      situation: [
        "刚拜入这一脉不久，峰上拢共只住着寥寥几人",
        "师尊闭关未出，峰中大小事务暂时由你打理",
        "别峰递帖来切磋，点名要这一脉的弟子应战",
        "你的修为突破在即，需要信得过的人在一旁护法",
        "师门新收了一位弟子，被安排与你同院起居",
        "月底采买灵材归来，路上遇上一桩不好声张的小麻烦",
      ],
      incident: [
        "你正练着功法，身后传来很轻的一声叹息，有人直接点破你昨天哪一式偷了懒。",
        "新入门的小同门把师门留种的灵草当杂草除了一半，你对着空筐一时说不出话。",
        "狭路相逢谁都不肯先让步，僵持半晌，最后干脆并肩坐下来歇脚看云。",
        "师门闲聊说起各人心愿，还没轮到你开口，旁边有人先替你答了半句。",
        "你翻到一卷师门旧手札，扉页上写着一个你从未听过的名字，墨迹却不算太旧。",
        "清点采买账目时你发现被人多算了灵石，同行的人已经悄悄替你讨了回来，路上只字未提。",
      ],
      relation: [
        "修为深厚、话少却记得每个弟子习惯的师尊",
        "与你同拜一师、性子温和的同门",
        "刚入门不久、对什么都好奇的小师弟或小师妹",
        "常来峰上走动、与师门交好的别峰长老",
        "多年前离开师门、近日回山的旧日同门",
        "替师门打理俗务、常往来山下的外门弟子",
      ],
    },
  },
  {
    id: "clan-circle",
    label: "仙门世家",
    hint: "仙门世家之间的往来、结盟与盛会，门第与修行交织下的相处与心动。",
    stageId: "cultivation",
    stageFocus: {
      label: "仙门世家",
      currency: "门第与真心",
      pressures: [
        "家族长辈对道侣人选有自己的考量",
        "两家往来牵扯着门派之间的关系",
        "盛会上众目睽睽，言行都代表家门",
        "修为高低影响着在家中的话语权",
      ],
      chips: ["一份盛会的请柬", "家族传承的一件法器", "两家互赠的贺礼单", "一处仙府别院"],
    },
    proseTint: "端庄从容，多写仙府礼仪、盛会排场与门第往来，心动藏在场面之下。",
    seedIds: ["sectmatch"],
    briefPool: {
      scene: [
        "百家仙门齐聚的论道大会观礼台",
        "世家仙府里灵鹤成群的白玉长廊",
        "两家结盟宴席后渐渐散去的云台",
        "家族藏宝阁外守着禁制的回廊",
        "仙府别院里种满灵花的庭园",
        "盛会间隙众弟子切磋的擂台边",
        "飞舟停靠的仙门渡口",
        "灵脉温泉旁雾气缭绕的小亭",
      ],
      situation: [
        "代表家族第一次出席百家盛会，一举一动都被长辈盯着",
        "两家商议结盟，你被安排负责接待对方来客",
        "家中长辈有意为你定下道侣人选，近几日就要相见",
        "家族传承的法器在盛会前出了故障，急需找行家修复",
        "你在切磋中意外胜了一场，引来各家不少打量",
        "随家人拜访世交仙府，要在客院小住一段日子",
      ],
      incident: [
        "你接待来客时认错了身份，把对方嫡系子侄当成了随行弟子，对方居然也没纠正。",
        "刚才切磋输给你的人追了上来，不是要再比，而是认真问你那一式怎么想出来的。",
        "修好送回的家族法器竟多了个怪习惯，器灵嗡嗡作响，据说是跟修复者学的。",
        "你身旁的空位一直没人，过了许久才有人匆匆赶来，衣角还沾着没拍净的丹炉灰。",
        "长辈安排的见面刚一落座，对方先开口说：实不相瞒，我也是被家里催来的。",
        "你转过拐角走错了路，撞见有人正蹲在花木旁摆弄一把小灵锄，抬头比你还意外。",
      ],
      relation: [
        "世家嫡系出身、被寄予厚望的继承人",
        "醉心炼器、对家族事务不太上心的世家子弟",
        "代表另一家前来结盟的使者",
        "出身旁支、凭修为一步步走到台前的弟子",
        "多年前在盛会上与你交过手的旧识",
        "在仙府中长大、熟悉各家往来的管事弟子",
      ],
    },
  },
  {
    id: "frontier",
    label: "仙魔边境",
    hint: "正邪交界的边城与荒原，立场不同的人在乱局里相遇、相助与试探。",
    stageId: "cultivation",
    stageFocus: {
      label: "仙魔边境",
      currency: "立场与信任",
      pressures: [
        "正道与魔修之间的旧怨还未平息",
        "边城鱼龙混杂，一个人的来历不好分辨",
        "门派规矩对两方往来看得很重",
        "妖兽潮来时，大家只能先放下成见",
      ],
      chips: ["一张通行边关的路引", "一处只有本地人知道的避难洞窟", "一瓶解毒的丹药", "边城客栈的一间上房"],
    },
    proseTint: "苍茫中带温度，多写边城风沙、客栈灯火与立场分歧下的照应。",
    seedIds: ["dujie"],
    briefPool: {
      scene: [
        "风沙中只剩一盏灯笼摇晃的边城客栈",
        "正邪两方划界而治的古战场石碑旁",
        "边关集市上各色修士混杂的街口",
        "荒原上一处废弃的驿站",
        "妖兽过境后残破的山村",
        "界河上往来的渡船",
        "边城城墙上能望见魔域的哨塔",
        "深夜仍有人疗伤的城中医馆",
      ],
      situation: [
        "奉门派之命前往边城驻守，刚接手防务没几天",
        "历练途中误入边境地界，传讯符在这里不太灵光",
        "边城外妖兽异动，各方修士暂时聚在一处戒备",
        "受了点轻伤，正找地方包扎休整",
        "来边城打听一位失散多年的同门下落",
        "想在边关换一味内地少见的稀有灵药",
      ],
      incident: [
        "你推开落脚处的门，才发现角落里已经坐着一个正在自行包扎伤口的人。",
        "有人认出了你的门派徽记，周围顿时安静下来，只有一个人面色如常地挪了挪位置。",
        "一阵异动袭来，一位明显不是正道出身的修士顺手替你挡下余波，收招便要离开。",
        "你和对方同时看中了一味稀罕灵药，争到一半才知道对方要拿去救边村的凡人。",
        "夜里你分出去半份干粮，天快亮时手边多了一壶温热的灵茶，送茶的人已经走远。",
        "对方替你处理伤势时手法颇为熟练，用的却是你门派典籍里记为禁术的法门。",
      ],
      relation: [
        "来历成谜、在边城开客栈的修士",
        "出身魔道、行事有自己一套规矩的散修",
        "与你门派素有旧怨的另一派弟子",
        "昔日同门、后来离开正道的旧识",
        "在边城行医多年、不问来历的医修",
        "奉命巡查边境、恪守门规的执法弟子",
      ],
    },
  },
];

/* ===================== 题材 × 底座 → 开局规划总表（可扩展至全部题材） ===================== */

const TOPIC_OPENING_PLANS: Readonly<Record<string, Readonly<Partial<Record<string, TopicOpeningPlanConfig>>>>> = {
  "female-romance": {
    modern: {
      scenes: ROMANCE_MODERN_SCENES,
      flavors: ROMANCE_AVOIDS,
      maxFlavors: ROMANCE_AVOIDS.length,
    },
    ancient: {
      scenes: ROMANCE_ANCIENT_SCENES,
      flavors: ROMANCE_AVOIDS,
      maxFlavors: ROMANCE_AVOIDS.length,
    },
    cultivation: {
      scenes: ROMANCE_CULTIVATION_SCENES,
      flavors: ROMANCE_AVOIDS,
      maxFlavors: ROMANCE_AVOIDS.length,
    },
  },
};

/* ===================== 女频共用感情线层（默认主线 + 复用 ROMANCE_AVOIDS 避雷池） ===================== */

interface FemaleRomanceLayerRule {
  defaultWeight: RomanceWeightId;
  flavorIds?: readonly string[];
  excludeFlavorIds?: readonly string[];
}

const FEMALE_TOPIC_ROMANCE_RULES: Readonly<Record<string, FemaleRomanceLayerRule>> = {
  "female-palace": { defaultWeight: "main" },
  "female-era": { defaultWeight: "main" },
  "female-entertainment": { defaultWeight: "main" },
  "female-career": { defaultWeight: "main" },
  "female-daily": { defaultWeight: "main" },
  "female-change": { defaultWeight: "main" },
  // 通用题材（从女频入口进入时生效，默认感情为主线，可切点缀或无感情线）
  "all-rebirth": { defaultWeight: "main" },
  "all-transmigration": { defaultWeight: "main" },
  "all-system": { defaultWeight: "main" },
  "all-business": { defaultWeight: "main" },
  "all-folklore": { defaultWeight: "main" },
  "all-apocalypse": { defaultWeight: "main", excludeFlavorIds: ["no-marriage-first"] },
  "all-infinite": { defaultWeight: "main", excludeFlavorIds: ["no-marriage-first"] },
  "all-rules": { defaultWeight: "main", excludeFlavorIds: ["no-marriage-first"] },
};

function buildFemaleRomanceLayerConfig(rule: FemaleRomanceLayerRule): TopicOpeningPlanConfig {
  let flavors: readonly OpeningFlavorTag[] = ROMANCE_AVOIDS;
  if (rule.flavorIds?.length) {
    const allowed = new Set(rule.flavorIds);
    flavors = ROMANCE_AVOIDS.filter((f) => allowed.has(f.id));
  } else if (rule.excludeFlavorIds?.length) {
    const blocked = new Set(rule.excludeFlavorIds);
    flavors = ROMANCE_AVOIDS.filter((f) => !blocked.has(f.id));
  }
  return {
    scenes: [],
    flavors,
    maxFlavors: flavors.length,
    romanceWeights: ROMANCE_WEIGHT_OPTIONS,
    defaultRomanceWeight: rule.defaultWeight,
  };
}

export function getOpeningPlanConfig(
  topicId: string | null | undefined,
  baseId: string | null | undefined,
  audience?: "all" | "male" | "female" | null,
): TopicOpeningPlanConfig | null {
  if (!topicId || !baseId) return null;
  const direct = TOPIC_OPENING_PLANS[topicId]?.[baseId];
  if (direct) return direct;
  // 非纯情感女频题材，或从女频入口进入的通用题材，统一接入共用感情线层
  const isFemaleOwned = topicId.startsWith("female-") && topicId !== "female-romance";
  const isGeneralInFemale = topicId.startsWith("all-") && audience === "female";
  if (isFemaleOwned || isGeneralInFemale) {
    const rule = FEMALE_TOPIC_ROMANCE_RULES[topicId] ?? { defaultWeight: "main" as const };
    return buildFemaleRomanceLayerConfig(rule);
  }
  return null;
}

export function getOpeningScenePlan(
  topicId: string | null | undefined,
  baseId: string | null | undefined,
  sceneId: string | null | undefined,
  audience?: "all" | "male" | "female" | null,
): OpeningScenePlan | null {
  if (!sceneId) return null;
  const cfg = getOpeningPlanConfig(topicId, baseId, audience);
  return cfg?.scenes.find((s) => s.id === sceneId) ?? null;
}

export function getOpeningFlavorTags(
  topicId: string | null | undefined,
  baseId: string | null | undefined,
  flavorIds: readonly string[] | null | undefined,
  audience?: "all" | "male" | "female" | null,
): OpeningFlavorTag[] {
  if (!flavorIds || flavorIds.length === 0) return [];
  const cfg = getOpeningPlanConfig(topicId, baseId, audience);
  if (!cfg) return [];
  return flavorIds
    .map((id) => cfg.flavors.find((f) => f.id === id))
    .filter((f): f is OpeningFlavorTag => !!f);
}

/** 切换单个口味标签（支持多选、互斥自动替选、兼容检查与数量上限） */
export function toggleOpeningFlavor(
  currentIds: readonly string[],
  targetId: string,
  flavors: readonly OpeningFlavorTag[],
  scenePlan?: OpeningScenePlan | null,
  maxFlavors = DEFAULT_MAX_FLAVORS,
): string[] {
  if (currentIds.includes(targetId)) {
    return currentIds.filter((id) => id !== targetId);
  }
  const tag = flavors.find((f) => f.id === targetId);
  if (!tag) return [...currentIds];
  if (scenePlan?.incompatibleFlavors?.includes(targetId)) {
    return [...currentIds];
  }
  const excluded = new Set(tag.excludes ?? []);
  const next = currentIds.filter((id) => {
    if (excluded.has(id)) return false;
    const other = flavors.find((f) => f.id === id);
    if (other?.excludes?.includes(targetId)) return false;
    return true;
  });
  if (next.length >= maxFlavors) {
    // 超出上限时挤掉最早选的一条，点选更顺手不卡住
    return [...next.slice(next.length - maxFlavors + 1), targetId];
  }
  return [...next, targetId];
}

/** 切换场景后自动清理与新场景不兼容的口味标签 */
export function sanitizeFlavorsForScene(
  flavorIds: readonly string[],
  scenePlan: OpeningScenePlan | null | undefined,
  flavors: readonly OpeningFlavorTag[],
): string[] {
  const validIds = new Set(flavors.map((f) => f.id));
  const blocked = new Set(scenePlan?.incompatibleFlavors ?? []);
  return flavorIds.filter((id) => validIds.has(id) && !blocked.has(id));
}

/** 用户留「随机」时，用 0.55^n 冷却从兼容场景里抽一个（确保不同年龄层与圈层均匀轮换） */
export function pickScenePlanWithCooldown(
  config: TopicOpeningPlanConfig,
  flavorIds: readonly string[],
  cooldown?: StoredOpeningCooldown,
): OpeningScenePlan | null {
  if (config.scenes.length === 0) return null;
  const compatible = config.scenes.filter(
    (scene) => !flavorIds.some((fid) => scene.incompatibleFlavors?.includes(fid)),
  );
  const pool = compatible.length > 0 ? compatible : config.scenes;
  if (cooldown) {
    return pickWeightedWithCooldown(pool, (s) => `plan:${s.id}`, "sub", cooldown) ?? pool[0];
  }
  return pool[Math.floor(Math.random() * pool.length)] ?? pool[0];
}

/** 拼出写入系统提示的【开局规划】/【感情线规划】块 */
export function formatOpeningPlanPrompt(
  scenePlan: OpeningScenePlan | null | undefined,
  avoidTags: readonly OpeningFlavorTag[],
  romanceWeight?: RomanceWeightOption | null,
): string {
  const lines: string[] = [];
  if (scenePlan) {
    lines.push(`- 场景方向：${scenePlan.label}（${scenePlan.hint}）`);
    if (scenePlan.proseTint) {
      lines.push(`- 质感侧重：${scenePlan.proseTint}`);
    }
  }
  if (romanceWeight?.id === "none") {
    lines.push(`- 感情线比重：${romanceWeight.label}（${romanceWeight.hint}）`);
    return `【感情线规划】\n${lines.join("\n")}`;
  }
  if (romanceWeight) {
    lines.push(`- 感情线比重：${romanceWeight.label}（${romanceWeight.hint}）`);
  }
  const hasRomanceContext = Boolean(scenePlan || romanceWeight || avoidTags.length > 0);
  if (hasRomanceContext) {
    const avoidsMultiSpark = avoidTags.some((f) => f.id === "no-multi-spark");
    if (!avoidsMultiSpark) {
      lines.push(
        "- 情感归宿：主角的最终感情归宿偏向一对一专一发展；剧情中仍可自然出现他人倾慕或轻微修罗场张力，但情感落点清晰。",
      );
    }
    if (avoidTags.length > 0) {
      lines.push(`- 避雷排除（以下设定请全程避开，不要在剧情或人物关系中安排）：${avoidTags.map((f) => f.label).join("、")}`);
      for (const f of avoidTags) {
        lines.push(`  · 避开「${f.label}」：${f.hint}`);
      }
    } else {
      lines.push("- 关系走向：未设特别避雷，年龄差、初遇或旧识等互动张力随人物性格与处境自然生长，保持随机新鲜感。");
    }
  }
  if (lines.length === 0) return "";
  const header = scenePlan
    ? "【开局规划】本次故事的场景圈层与情感避雷边界如下，第一幕与人物塑造请自然贴合："
    : "【感情线规划】本故事包含自然生长的感情线，比重与避雷边界如下，请在推进题材主线的同时自然融入人物互动：";
  return `${header}\n${lines.join("\n")}`;
}

/**
 * 把场景专属舞台气质套到本局舞台抽签上（仅当抽中的舞台就是场景联动舞台时生效），
 * 让后续 stageState / 舞台简报 / 配角生成都使用场景自己的压力与筹码。
 */
export function applySceneStageFocus<
  T extends { stage: { id: string; label: string; currency: string; pressures: string[]; chips: string[] } },
>(draw: T, scenePlan: OpeningScenePlan | null | undefined): T {
  const focus = scenePlan?.stageFocus;
  if (!focus || !scenePlan?.stageId || draw.stage.id !== scenePlan.stageId) return draw;
  return {
    ...draw,
    stage: {
      ...draw.stage,
      label: focus.label ?? draw.stage.label,
      currency: focus.currency,
      pressures: [...focus.pressures],
      chips: [...focus.chips],
    },
  };
}

const ANCIENT_EVERYDAY_STAGE_FOCUS: SceneStageFocus = {
  label: "古代市井小城",
  currency: "生计与邻里人情",
  pressures: [
    "时令收成与货源行情随节气起伏",
    "街坊邻里口碑传得快，做事讲究实在",
    "手头银钱与人手总要精打细算",
    "小本营生经不起大意，凡事得稳着来",
  ],
  chips: ["一处临街铺面或清静小院", "一套拿手的手艺或方子", "几位信得过的老主顾与乡邻"],
};

/** 古代轻松日常 / 古代经营落到 zhaidou 舞台时，覆盖为中性市井烟火气质，避免带出宅斗压力词 */
export function applyNeutralStageFocusForTopic<
  T extends { stage: { id: string; label: string; currency: string; pressures: string[]; chips: string[] } },
>(draw: T, topicId: string | null | undefined): T {
  if (draw.stage.id !== "zhaidou") return draw;
  if (topicId !== "female-daily" && topicId !== "all-business") return draw;
  return {
    ...draw,
    stage: {
      ...draw.stage,
      label: ANCIENT_EVERYDAY_STAGE_FOCUS.label ?? draw.stage.label,
      currency: ANCIENT_EVERYDAY_STAGE_FOCUS.currency,
      pressures: [...ANCIENT_EVERYDAY_STAGE_FOCUS.pressures],
      chips: [...ANCIENT_EVERYDAY_STAGE_FOCUS.chips],
    },
  };
}

/** 给配角合成器（StoryCardContext）用的简洁摘要，确保配角年龄感与避雷边界贴合所选规划 */
export function summarizeOpeningPlanForCast(
  scenePlan: OpeningScenePlan | null | undefined,
  avoidTags: readonly OpeningFlavorTag[],
  romanceWeight?: RomanceWeightOption | null,
): string {
  const parts: string[] = [];
  if (scenePlan) parts.push(`场景方向「${scenePlan.label}」：${scenePlan.hint}`);
  if (romanceWeight) parts.push(`感情线比重「${romanceWeight.label}」：${romanceWeight.hint}`);
  if (romanceWeight?.id !== "none" && avoidTags.length > 0) {
    parts.push(`避雷排除「${avoidTags.map((f) => f.label).join("、")}」：${avoidTags.map((f) => f.hint).join(" ")}`);
  }
  return parts.join("；");
}
