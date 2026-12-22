// 舞台池：世界观随机只从这一层抽。
// 每条 = 底座 + 核心资源 + 外部生存压力 + 交易筹码；分类对齐 2026 平台实际二级分类。
// 依据：番茄 2026 领航计划（悬疑灵异→风水秘术/推理；男频都市→修真/种田/高武/脑洞；历史古代→种田/朝堂/智谋/争霸/科举）、
// 起点奇幻（工业克苏鲁、蒸汽朋克）、巨量引擎 2026 短剧趋势（科幻脑洞/治愈言情/银发生活/乡土方言）。

import type { WorldBaseId } from "../worldFoundations.ts";

export interface Stage {
  id: string;
  label: string;
  /** 物理法则底座 */
  base: WorldBaseId;
  /** 核心资源：全世界都在抢的东西，用于"背景三元"公式 */
  currency: string;
  /** 外部生存压力：世界观法则，写成压力而不是口号 */
  pressures: string[];
  /** 交易筹码：角色能掌握/卡住的具体东西 */
  chips: string[];
  /** 分类依据，便于回溯为什么有这一项 */
  basis: string;
}

export const STAGES: readonly Stage[] = [
  {
    id: "modern",
    label: "现代都市",
    base: "modern",
    currency: "现金流与人情额度",
    pressures: ["房价与贷款按月压下来", "人情往来按次结算", "出了事没人替你兜底"],
    chips: ["一份内推名额", "一张能压事的单据", "某个部门的人脉"],
    basis: "番茄·现代言情/男频都市（都市脑洞）",
  },
  {
    id: "workplace",
    label: "职场商战",
    base: "modern",
    currency: "项目与股权",
    pressures: ["季度考核按结果说话", "站队错了就一起被清", "信息差决定谁先出局"],
    chips: ["一份未公开的财报", "关键客户的私交", "一条能翻盘的录音"],
    basis: "番茄·职场婚恋（现代、无金手指）；巨量引擎·付费潜力赛道",
  },
  {
    id: "mystery",
    label: "悬疑推理",
    base: "modern",
    currency: "证据与口供",
    pressures: ["证据不足就得放人", "每多知道一点就多一分危险", "程序与真相经常对立"],
    chips: ["一份被压下的尸检单", "一个愿意开口的证人", "一段对不上的时间线"],
    basis: "番茄·悬疑灵异→推理（刑侦/破案/犯罪/心理演绎）；用户喜爱度第一（39.7%）",
  },
  {
    id: "rural",
    label: "乡土市井",
    base: "modern",
    currency: "田产与收成",
    pressures: ["一场天灾就能抹掉一年", "宗族人情比合同管用", "外面的人随时来收地"],
    chips: ["一块位置最好的地", "全村的信任", "一条通往外地的渠道"],
    basis: "巨量引擎 2026·乡土方言/市井烟火增长线",
  },
  {
    id: "silver",
    label: "退休生活",
    base: "modern",
    currency: "退休金与体检名额",
    pressures: ["身体一年不如一年", "子女的时间要预约", "积蓄经不起一次大病"],
    chips: ["一套写谁名字的房子", "一份体检报告", "老同事的一通电话"],
    basis: "巨量引擎 2026·银发生活增长线",
  },
  {
    id: "school",
    label: "校园",
    base: "modern",
    currency: "成绩与保送名额",
    pressures: ["排名每周公布", "家长会决定接下来三个月", "一次处分跟一辈子"],
    chips: ["一份保送推荐", "一次考试的阅卷权", "某个老师的一句评价"],
    basis: "番茄·校园/青春分区；Z 世代阅读主力",
  },
  {
    id: "esports",
    label: "电竞",
    base: "modern",
    currency: "首发位置与合约",
    pressures: ["成绩不好就被换下", "训练时长换状态", "舆论比输赢更快毁人"],
    chips: ["一份青训合同", "队内的战术本", "一段训练赛录像"],
    basis: "番茄·现代娱乐细分（电竞/直播）",
  },
  {
    id: "entertainment",
    label: "现代娱乐",
    base: "modern",
    currency: "流量与档期",
    pressures: ["热度只维持两周", "一条剪辑就能改命", "资本随时换人"],
    chips: ["一个未官宣的资源", "一段后台录音", "一位导演的私交"],
    basis: "番茄·现代娱乐分区",
  },
  {
    id: "romance",
    label: "现代情感",
    base: "modern",
    currency: "默契与分寸",
    pressures: [
      "彼此节奏不同步，多迈半步怕越界、退半步又像疏远",
      "身边亲友或圈子里的眼光让关系多出几分顾虑",
      "工作与生活各有安排，很难总按同一套步调走",
      "过往留下的心结还没说开，沉默容易被误读",
      "关系一旦摆到明面上，就得面对更长远的现实考量",
    ],
    chips: [
      "一次没说透的旧日约定",
      "一份需要共同处理的现实事务",
      "一桩只有彼此知情的共同经历",
      "一件不小心勾起回忆的旧物件",
      "一段尚未定性的相处期限",
    ],
    basis: "番茄·现代言情（一级分类）",
  },
  {
    id: "retro",
    label: "年代生活",
    base: "era",
    currency: "票证与指标",
    pressures: ["一个名额几十个人盯", "档案里的一句话决定十年", "政策一变全盘重来"],
    chips: ["一个招工指标", "一张紧俏票证", "一封能改档案的信"],
    basis: "番茄·年代题材（榜单常驻）",
  },
  {
    id: "cultivation",
    label: "修炼体系",
    base: "cultivation",
    currency: "灵石与功法",
    pressures: ["境界差一层就是生死差", "宗门资源按贡献分", "天劫不认人情"],
    chips: ["一份内门推荐", "一炉未开封的丹", "一处灵脉的钥匙"],
    basis: "番茄·新玄幻/仙侠；修仙资本流（2026 主流流派）",
  },
  {
    id: "fantasy",
    label: "东方玄幻",
    base: "otherworld",
    currency: "气运与传承",
    pressures: ["家族兴衰系于一人", "秘境名额有限", "越往上走越没有退路"],
    chips: ["一件残破的本命法器", "一份血脉证明", "一张秘境地图"],
    basis: "番茄·新玄幻（三界幻章赛道）",
  },
  {
    id: "western",
    label: "西幻大陆",
    base: "otherworld",
    currency: "魔晶与爵位",
    pressures: ["教会垄断解释权", "领主按契约抽税", "种族之间不通婚也不通商"],
    chips: ["一纸封地契", "一枚教会印记", "一支雇佣兵的口头承诺"],
    basis: "番茄·西方奇幻（稳定首秀量）；起点奇幻分类",
  },
  {
    id: "steampunk",
    label: "蒸汽朋克",
    base: "otherworld",
    currency: "燃素与专利",
    pressures: ["工厂决定城市作息", "专利被抢就等于白干", "底层靠肺换工钱"],
    chips: ["一张未注册的图纸", "一条走私航线", "一台还能转的旧机器"],
    basis: "起点奇幻·蒸汽朋克/工业克苏鲁（2026 在更作品常见标签）",
  },
  {
    id: "scifi",
    label: "科幻星际",
    base: "future",
    currency: "能源配额与航道",
    pressures: ["氧气和水按秒计费", "舰队命令高于个人判断", "未知信号先当作威胁"],
    chips: ["一段未解码的信号", "一张通行航道许可", "一台还能用的跃迁核心"],
    basis: "番茄·科幻末世/星际；巨量引擎·科幻脑洞增长赛道",
  },
  {
    id: "cyber",
    label: "赛博都市",
    base: "future",
    currency: "信用点与义体授权",
    pressures: ["信用分跌破线就失去居住权", "义体过保等于慢性死亡", "公司拥有你的身体数据"],
    chips: ["一段被删除的记忆备份", "一张黑市义体单", "一个能改记录的接口"],
    basis: "番茄·赛博/都市脑洞；起点科幻 subdivision",
  },
  {
    id: "apocalypse",
    label: "末世求生",
    base: "apocalypse",
    currency: "稀缺补给与安全落脚点",
    pressures: [
      "环境与气候变化随时打乱原定路线",
      "补给与体力消耗总比预期更快",
      "外界通讯断绝，各方传闻真假难辨",
      "落脚点的安稳往往只是暂时的",
      "去留与物资分摊考验着同行者的底线",
    ],
    chips: [
      "一处尚未被人留意的安全落脚点",
      "一份标着近道与水源的旧手绘路线",
      "一批保存完好的紧俏生活补给",
      "一条可能通向外界的微弱讯号线索",
      "一段只有少数人知道的周边地情",
    ],
    basis: "巨量引擎·异能末世觉醒增长赛道；番茄·科幻末世",
  },
  {
    id: "infinite",
    label: "副本空间",
    base: "infinite",
    currency: "积分与复活次数",
    pressures: ["规则每局重写", "队友可能是上一个副本的人", "通关评价决定下一局难度"],
    chips: ["一张稀有道具卡", "一份副本攻略残页", "一次跳过惩罚的机会"],
    basis: "中国作家网 2026 新作·无限流；用户期待 24%~33%",
  },
  {
    id: "rulehorror",
    label: "规则怪谈",
    base: "mythos",
    currency: "规则条目与豁免",
    pressures: ["规则互相矛盾时只能赌一条", "违反规则不会有提示", "越熟悉越容易踩线"],
    chips: ["一条没人验证过的规则", "一份上一轮的记录", "一个可以替你试错的人"],
    basis: "番茄·悬疑灵异；用户期待 24%~33%",
  },
  {
    id: "mythos",
    label: "克苏鲁",
    base: "mythos",
    currency: "理智与禁书",
    pressures: ["看得越多越无法回头", "知情者会被同类排斥", "神祇不在意你是否善良"],
    chips: ["一页抄错的仪式文本", "一枚不属于任何教会的徽记", "一个还清醒的证人"],
    basis: "起点奇幻·工业克苏鲁；Z 世代类型融合（克苏鲁/无限流）",
  },
  {
    id: "folklore",
    label: "民俗悬疑",
    base: "mythos",
    currency: "香火与口传禁忌",
    pressures: ["规矩比人命重要", "外乡人先被当成祭品", "说了不该说的就会应验"],
    chips: ["一本缺页的族谱", "一场没办完的法事", "一个知道旧事的老人的地址"],
    basis: "番茄·悬疑灵异→风水秘术（民俗/风水/道术）",
  },
  {
    id: "palace",
    label: "古代宫廷",
    base: "ancient",
    currency: "圣眷与位份",
    pressures: ["一句话可以定罪", "母族与位份绑在一起", "没有中立可言"],
    chips: ["一道未发出的旨意", "一份起居注抄本", "一位太医的处方"],
    basis: "番茄·古代言情（一级分类）",
  },
  {
    id: "zhaidou",
    label: "古代宅门",
    base: "ancient",
    currency: "嫁妆与名分",
    pressures: ["内宅的事不能见官", "嫡庶决定能拿多少", "名声坏了就嫁不出去"],
    chips: ["一份嫁妆清单", "一份紧要的宗族旧账", "一封外头的信"],
    basis: "番茄·古代言情细分（宅斗）",
  },
  {
    id: "history",
    label: "历史",
    base: "ancient",
    currency: "粮草与官身",
    pressures: ["粮道一断全军皆散", "党争之下没有清白人", "史书由胜者写"],
    chips: ["一份未上的奏疏", "一条运粮路线", "一个能作证的老兵"],
    basis: "番茄·历史古代（种田/朝堂/智谋/争霸/科举）；番茄垂类扩容",
  },
  {
    id: "wuxia",
    label: "武侠江湖",
    base: "ancient",
    currency: "名声与兵器",
    pressures: ["江湖事江湖了，官府不管", "一句承诺比命重", "旧仇会追到下一代"],
    chips: ["一封武林帖", "一本残缺的剑谱", "某个门派的一个人情"],
    basis: "巨量引擎·仙侠/武侠付费潜力赛道",
  },
];

export const STAGE_BY_ID = new Map(STAGES.map((stage) => [stage.id, stage]));

export function getStage(id: string | null | undefined): Stage | undefined {
  return id ? STAGE_BY_ID.get(id) : undefined;
}
