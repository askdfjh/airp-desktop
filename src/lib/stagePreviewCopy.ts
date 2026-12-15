export interface StagePreviewCopy {
  intro: string;
  tags: readonly string[];
}

export const STAGE_PREVIEW_COPY: Readonly<Record<string, StagePreviewCopy>> = {
  modern: {
    intro: "车水马龙与霓虹交错的现代都市。写字楼、老街巷和深夜地铁里，日常烟火之下正悄悄铺开新的变局。",
    tags: ["现代都市", "人情暗涌", "城市夜色"],
  },
  workplace: {
    intro: "节奏紧绷的现代商业职场。项目博弈、明暗站队与临场决策，每一步都在考验眼界与手腕。",
    tags: ["职场商战", "项目博弈", "破局立身"],
  },
  mystery: {
    intro: "刑侦破案、暗线调查与心理博弈交织的都市迷局。被掩盖的线索与步步紧逼的时限正把你卷入其中。",
    tags: ["刑侦破案", "心理博弈", "线索迷局"],
  },
  rural: {
    intro: "宗族人情与田间风物交织的乡土社会。一口老井、一片山林与几代人的旧事，藏着最真实的烟火与暗流。",
    tags: ["乡土烟火", "宗族人情", "市井风云"],
  },
  silver: {
    intro: "历经半生风雨后的从容晚境。老街茶馆、儿女家事与往日故交，在平淡岁月里重新泛起波澜。",
    tags: ["岁月沉淀", "人间冷暖", "老友重逢"],
  },
  school: {
    intro: "铃声、试卷与蝉鸣交织的校园时光。少年的意气、暗藏的心事与即将到来的分岔路口。",
    tags: ["青春校园", "少年意气", "暗流成长"],
  },
  esports: {
    intro: "聚光灯与倒计时交汇的职业赛场。战队磨合、版本更迭与胜负压力，只有实力与配合能留住席位。",
    tags: ["职业赛场", "团队配合", "巅峰对决"],
  },
  entertainment: {
    intro: "镜头、热搜与名利场交错的演艺圈。每一次亮相、片场博弈与舆论反转，都关乎事业起伏。",
    tags: ["演艺名利场", "片场试炼", "口碑反转"],
  },
  romance: {
    intro: "现代都市里不动声色的情感拉扯。重逢、试探、边界与心动，在具体而克制的相处中缓缓靠近。",
    tags: ["都市情感", "关系拉扯", "心意试探"],
  },
  retro: {
    intro: "凭票供应、厂区号子与时代转向并存的七八十年代。在物资紧俏的岁月里抓住风口，改写一家人的出路。",
    tags: ["七八十年代", "人间烟火", "时代风口"],
  },
  cultivation: {
    intro: "灵气运转、宗门林立的修仙大世。道途漫漫，机缘、丹药与因果纠葛之间，每一步都在逆天争命。",
    tags: ["宗门仙途", "秘境机缘", "道途争锋"],
  },
  fantasy: {
    intro: "古老王朝、宗族天骄与远古遗迹并立的玄幻疆域。血脉觉醒与强者争鸣之下，新的传奇正要启幕。",
    tags: ["东方玄幻", "万族争鸣", "传承试炼"],
  },
  western: {
    intro: "魔法塔高耸、骑士团巡行于王国边境的西幻大陆。教会、贵族领地与冒险者酒馆各自守着不言自明的规矩。",
    tags: ["剑与魔法", "王国冒险", "魔导秘辛"],
  },
  steampunk: {
    intro: "黄铜齿轮与煤烟蒸腾的工业都会。飞艇航线、炼金专利与底层暗巷交织出瑰丽又危险的机械秩序。",
    tags: ["齿轮蒸汽", "工业秘辛", "机械发明"],
  },
  scifi: {
    intro: "星舰跃迁于深空航道的星际纪元。殖民星港、未知信号与冰冷的能源配额，构成了人类远航的代价。",
    tags: ["深空星舰", "未知信号", "星际秩序"],
  },
  cyber: {
    intro: "全息广告与义体改造渗透日常的近未来都市。霓虹雨水之下，记忆、身份与算法契约皆可交易。",
    tags: ["赛博霓虹", "义体改造", "暗网潜行"],
  },
  apocalypse: {
    intro: "秩序崩塌后的荒芜废土与灾变长夜。物资紧缺、避难所大门紧闭，比怪物更难测的是人心选择。",
    tags: ["灾变求生", "秩序重建", "废土突围"],
  },
  infinite: {
    intro: "通往诸天未知位面的轮回试炼。每次传送落地都要迅速摸清世界观、任务规则与同队轮回者的底细。",
    tags: ["诸天副本", "轮回试炼", "规则突围"],
  },
  rulehorror: {
    intro: "看似平常的空间里贴着诡异却必须遵守的守则。真假难辨的条目背后，生路往往藏在细节偏差之中。",
    tags: ["规则禁忌", "诡异空间", "悬疑解谜"],
  },
  mythos: {
    intro: "理性边缘之外的低语与不可名状之物。越是逼近被封存的秘史真相，越要守住随时可能崩解的心智。",
    tags: ["秘史调查", "克系诡谲", "理智边缘"],
  },
  folklore: {
    intro: "乡野古镇、祠堂香火与代代口传的民间忌讳。老一辈闭口不谈的旧俗与禁忌，正随着某件怪事重新苏醒。",
    tags: ["乡土民俗", "民间禁忌", "旧事寻踪"],
  },
  palace: {
    intro: "红墙深院、朝局与后宫牵连一体的古代王朝。一句话、一道茶、一次站队，皆可能改写数人命运。",
    tags: ["朝堂后宫", "礼制博弈", "步步为营"],
  },
  zhaidou: {
    intro: "门第森严、长幼嫡庶各有分寸的世家内宅。账册、请安与中馈掌家之间，表面温婉实则处处机锋。",
    tags: ["世家内宅", "嫡庶礼法", "掌家周旋"],
  },
  history: {
    intro: "风云激荡的历史大势与朝野棋局。兵权、粮道、民心与清议彼此牵制，成败只在落子瞬间。",
    tags: ["历史风云", "朝野角力", "兵权谋略"],
  },
  wuxia: {
    intro: "快意恩仇又重诺守规的武侠江湖。客栈风雪、师门旧怨与一纸江湖帖，将各路人物牵入同一场风波。",
    tags: ["武侠江湖", "门派恩怨", "侠义风雪"],
  },
};

export const BASE_WORLD_FLAVOR: Readonly<Record<string, string>> = {
  modern: "现代都市的日常烟火与暗涌交织，现实人情与隐秘变局随时展开。",
  era: "七八十年代的票证、供销社与时代浪潮，市井生计里藏着命运转机。",
  ancient: "王朝礼制、世家门第与市井江湖并存，秩序与暗流交织的古代世界。",
  cultivation: "灵气运转、宗门林立、法宝传承与因果试炼构成的修仙大世。",
  future: "科技跃迁、星际航道、人工智能与近未来社会规则交织的科幻舞台。",
  otherworld: "魔法塔、骑士团、多族疆域与冒险传说交错的异世奇幻大陆。",
  infinite: "穿梭于诸天异界与未知位面，在任务、规则与代价中步步求生。",
  apocalypse: "灾变之后的废土与失序城邦，资源匮乏、人性博弈与重建希望并存。",
  mythos: "规则禁忌、民俗怪谈与不可名状阴影浮现的悬疑诡谲世界。",
  custom: "按你设定的世界观规则与风貌展开属于这个世界的独特故事。",
};

const DEFAULT_STAGE_COPY: StagePreviewCopy = {
  intro: "一个等待展开的沉浸世界，你的选择将推动人物关系与局势缓缓变化。",
  tags: ["沉浸叙事", "未知变局"],
};

export function getStagePreviewCopy(stageId: string): StagePreviewCopy {
  return STAGE_PREVIEW_COPY[stageId] ?? DEFAULT_STAGE_COPY;
}

export function describeTopicWorld(topicDescription: string, baseId: string): string {
  const baseFlavor = BASE_WORLD_FLAVOR[baseId] ?? BASE_WORLD_FLAVOR.custom;
  const cleanTopic = topicDescription.trim().replace(/[。.]$/, "");
  if (!cleanTopic) return baseFlavor;
  return `${cleanTopic}。${baseFlavor}`;
}
