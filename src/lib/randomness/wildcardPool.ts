// 怪癖池：开局/暗线/事件模板用来"绑定变量"的第三个抓取点。
// 每条 = 一件随身物 + 一个与之相关的动作，方便被事件卡摧毁、被暗线利用、被开局撞破。
// era / tone 与基因池同一套标签，避免古代舞台抽到芯片、赛博舞台抽到官印。

import type { Era, Tone } from "./stageProfile.ts";

export interface Quirk {
  id: string;
  /** 随身物 / 执念对象 */
  item: string;
  /** 与它绑定的可见动作 */
  action: string;
  era: Era[];
  tone: Tone;
}

export const QUIRK_POOL: readonly Quirk[] = [
  { id: "q-01", item: "一只停在某个时刻的旧怀表", action: "总在没人时拧开后盖看一眼", era: ["modern", "fantasy"], tone: "all" },
  { id: "q-02", item: "一包用油纸裹着的糖", action: "说完狠话会背过人吃一颗", era: ["universal"], tone: "all" },
  { id: "q-03", item: "一枚刻着别人名字的铜钱", action: "谈事时在指间来回翻", era: ["ancient"], tone: "all" },
  { id: "q-04", item: "一小袋家乡的土", action: "换地方住时先撒一点在门槛", era: ["universal"], tone: "all" },
  { id: "q-05", item: "一把永远在擦的短刀", action: "说话卡住时就低头擦刃", era: ["universal"], tone: "high_stakes" },
  { id: "q-06", item: "一盒别人的纽扣", action: "每收一个就写上日期", era: ["universal"], tone: "all" },
  { id: "q-07", item: "一炷点了一半的香", action: "睡前必须续上，否则整夜不睡", era: ["ancient", "modern"], tone: "all" },
  { id: "q-08", item: "一块洗得发白的旧布", action: "给死者盖脸前一定先抚平", era: ["universal"], tone: "high_stakes" },
  { id: "q-09", item: "一本记满小账的册子", action: "每笔人情都记成银钱数目", era: ["ancient", "modern"], tone: "all" },
  { id: "q-10", item: "一只断翅的鸟", action: "走到哪都揣在怀里", era: ["universal"], tone: "all" },
  { id: "q-11", item: "一个永远多一颗解药的药囊", action: "分药时先留出那一颗", era: ["ancient", "fantasy"], tone: "all" },
  { id: "q-12", item: "一串磨得发亮的旧钥匙", action: "开任何门之前先数一遍", era: ["universal"], tone: "all" },
  { id: "q-13", item: "一枚不属于自己的官印", action: "只在无人时拿出来端详", era: ["ancient"], tone: "all" },
  { id: "q-14", item: "一张折了四折的旧告示", action: "每逢下雨就拿出来看", era: ["ancient", "modern"], tone: "all" },
  { id: "q-15", item: "一小瓶闻着发甜的毒", action: "被逼急了会先闻一闻", era: ["universal"], tone: "high_stakes" },
  { id: "q-16", item: "一副缺了棋子的棋", action: "思考时在桌上摆残局", era: ["ancient", "fantasy"], tone: "all" },
  { id: "q-17", item: "一双不合脚的鞋", action: "走路时总在躲某个姿势", era: ["universal"], tone: "all" },
  { id: "q-18", item: "半截烧过的家书", action: "提到家人就按住袖口", era: ["ancient"], tone: "all" },
  { id: "q-19", item: "一枚哑了的哨子", action: "紧张时含在嘴里不吹", era: ["universal"], tone: "high_stakes" },
  { id: "q-20", item: "一叠当票", action: "每隔几天就赎一样回来", era: ["ancient", "modern"], tone: "all" },
  { id: "q-21", item: "一只空着的鸟笼", action: "出门前对着笼子说一句话", era: ["ancient"], tone: "all" },
  { id: "q-22", item: "一块刻坏了的玉", action: "被人夸手艺时会收进袖子", era: ["ancient", "fantasy"], tone: "all" },
  { id: "q-23", item: "一壶只倒两杯的酒", action: "第三个人坐下就收起来", era: ["universal"], tone: "all" },
  { id: "q-24", item: "一把只剩三根齿的梳子", action: "给人梳头前先磨一遍", era: ["universal"], tone: "all" },

  // 科幻 / 末世专属（原先一条都没有，赛博舞台只能抽到古代物件）
  { id: "q-25", item: "一枚焊死的旧芯片", action: "紧张时用指甲刮接口的划痕", era: ["scifi"], tone: "all" },
  { id: "q-26", item: "一小管义体保养油", action: "每次动手前先给关节上油", era: ["scifi"], tone: "all" },
  { id: "q-27", item: "一截过了保质期的神经接驳线", action: "头疼时捏着接头不插", era: ["scifi"], tone: "all" },
  { id: "q-28", item: "一张手绘的纸质地图", action: "在电子地图失灵时才打开", era: ["scifi", "modern"], tone: "all" },
  { id: "q-29", item: "一枚还没注销的克隆编号牌", action: "被问到名字时先摸一下牌面", era: ["scifi"], tone: "high_stakes" },
  { id: "q-30", item: "半截烧剩的氧烛", action: "密闭空间里会先点着再说话", era: ["scifi"], tone: "high_stakes" },

  // 现代职场 / 都市专属
  { id: "q-31", item: "一张早已过期的地铁卡", action: "加班到末班车时才想起来刷", era: ["modern"], tone: "all" },
  { id: "q-32", item: "一枚前公司发的塑料名牌", action: "谈判前会把它翻到背面", era: ["modern"], tone: "all" },
];
