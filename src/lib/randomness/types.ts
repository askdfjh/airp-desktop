/** 角色随机层的公共契约。其他模块只依赖本文件，字段只增不改。 */

export type SlotId = "order" | "resource" | "intel" | "crisis" | "anchor" | "daily";
export type StrategyId = "smile" | "rule" | "pig" | "rebel";
export type Temperament = "cold" | "warm" | "erratic" | "composed";

/** 表层气场：说话方式与微动作 */
export interface AuraGene {
  id: string;
  label: string;
  tell: string;
  temperament: Temperament;
}

/** 核心驱动力：防附和逻辑（底线 + 拒绝方式）必须写在这里，不能是形容词 */
export interface DriveGene {
  id: string;
  label: string;
  redLine: string;
  refusal: string;
  temperament: Temperament;
}

/** 缺陷：敏感点，也是冲突触发器 */
export interface FlawGene {
  id: string;
  label: string;
  trigger: string;
}

/** 微小生活怪癖：随机事件与开局的"抓手" */
export interface QuirkGene {
  id: string;
  item: string;
  action: string;
}

export interface SlotMapping {
  identity: string;
  chip: string;
  strategy: StrategyId;
  triggers: string[];
}

export interface WorldAdapter {
  id: string;
  label: string;
  currency: string;
  pressure: string[];
  anomalies: string[];
  scenes: string[];
  slots: Record<SlotId, SlotMapping[]>;
}

export interface CastCharacter {
  slot: SlotId;
  identity: string;
  chip: string;
  strategy: StrategyId;
  aura: AuraGene;
  drive: DriveGene;
  flaw: FlawGene;
  quirk: QuirkGene;
}

export interface Cast {
  world: WorldAdapter;
  characters: CastCharacter[];
  signature: string;
}

export type SkeletonKind = "opening" | "secret" | "worldState" | "event";

/** 带占位符的骨架：只提供语法，内容全部来自角色池 */
export interface SkeletonTemplate {
  id: string;
  kind: SkeletonKind;
  template: string;
}

export interface Bootstrap {
  cast: Cast;
  scene: string;
  opening: string;
  secret: string;
  worldState: string;
  events: string[];
  signature: string;
}
