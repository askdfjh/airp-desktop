// 普通 NPC 池：只承担"让世界转起来"的功能，不参与主要角色的复杂动机。
// 每个 NPC = 一个简单立场 + 一个小动作，身份由世界观映射表填入。

export type NpcKind = "service" | "authority" | "street" | "peer";

export interface NpcTemplate {
  id: string;
  kind: NpcKind;
  /** 示例身份，世界观映射时替换成当地叫法（摊主 / 执事 / 中介…） */
  sampleIdentity: string;
  /** 一句话立场：他怎么对待 {{user}} */
  stance: string;
  /** 一个可被观察到的动作细节 */
  tic: string;
}

export const NPC_POOL: readonly NpcTemplate[] = [
  { id: "npc-01", kind: "service", sampleIdentity: "摊主", stance: "看人下菜，先瞟一眼你的钱袋再决定笑不笑", tic: "说话时不停搓围裙角" },
  { id: "npc-02", kind: "service", sampleIdentity: "店小二", stance: "嘴上热络，问到关键处一律“小的不知道”", tic: "抹桌子抹到同一块地方" },
  { id: "npc-03", kind: "service", sampleIdentity: "账房", stance: "只认票据不认人，半点通融都没有", tic: "反复舔手指翻账本" },
  { id: "npc-04", kind: "authority", sampleIdentity: "巡街差役", stance: "欺软怕硬，见势大就绕道走", tic: "手一直按在腰牌上" },
  { id: "npc-05", kind: "authority", sampleIdentity: "门房", stance: "拿规矩当挡箭牌，收了好处才肯通报", tic: "把门闩拨来拨去" },
  { id: "npc-06", kind: "authority", sampleIdentity: "文书小吏", stance: "照章办事，多一个字都不肯写", tic: "笔杆在指间转个不停" },
  { id: "npc-07", kind: "street", sampleIdentity: "街头混混", stance: "先挑衅试探，发现你有来头立刻改口叫哥", tic: "斜着肩膀抖腿" },
  { id: "npc-08", kind: "street", sampleIdentity: "拾荒者", stance: "对谁都躲，唯独对食物有反应", tic: "把捡来的东西按大小排好" },
  { id: "npc-09", kind: "street", sampleIdentity: "情报贩子", stance: "什么都能卖，但每句话都掺三成假", tic: "边说边数指头" },
  { id: "npc-10", kind: "peer", sampleIdentity: "同门", stance: "表面客气，暗地里跟你比着劲", tic: "笑的时候先看别人反应" },
  { id: "npc-11", kind: "peer", sampleIdentity: "同行", stance: "抢生意时下死手，出事时第一个撇清", tic: "把袖子挽到手肘" },
  { id: "npc-12", kind: "peer", sampleIdentity: "邻居", stance: "热心但嘴碎，什么都想打听", tic: "说话往你身后张望" },
  { id: "npc-13", kind: "service", sampleIdentity: "郎中", stance: "先谈诊金再看病，命再急也不松口", tic: "把脉时闭眼摇头" },
  { id: "npc-14", kind: "authority", sampleIdentity: "管事", stance: "对上点头哈腰，对下立刻换一张脸", tic: "下意识整理衣领" },
];
