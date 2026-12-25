import type { ChatErrorInfo } from "@/lib/friendlyError";

export type ProviderType =
  | "openai"
  | "deepseek"
  | "siliconflow"
  | "anthropic"
  | "google"
  | "moonshot"
  | "dashscope"
  | "zhipuai"
  | "openrouter"
  | "opencode"
  | "custom";

export type ThinkingLevel = "off" | "auto" | "low" | "medium" | "high" | "xhigh" | "max";
export const THINKING_LEVELS: ThinkingLevel[] = ["off", "auto", "low", "medium", "high", "xhigh", "max"];

export interface ProviderConfig {
  id: string;
  name: string;
  type: ProviderType;
  apiKey: string;
  baseUrl: string;
  models: string[];
  /** 接口协议；缺失 = "openai"（与改动前完全一致） */
  protocol?: "openai" | "anthropic" | "gemini";
  /** 仅 anthropic：是否开启提示词缓存，默认关 */
  promptCaching?: boolean;
  /** 已确认「工具 + 思考」不能同时开启的模型（降级成功后写入） */
  thinkingWithToolsUnsupportedModels?: string[];
  /** @deprecated 旧版「支持图片」名单，只读兼容：里面有的模型算能看图。新的手动设置写在 modelOverrides */
  visionModels?: string[];
  /** @deprecated 旧版服务商级开关，仅用于旧数据兼容，新数据一律用 visionModels */
  supportsImages?: boolean;
  thinkingModels?: string[];
  /** thinking 参数的发送策略：auto=仅思考模型发送（默认），send=总是发送，omit=从不发送 */
  thinkingParam?: "auto" | "send" | "omit";
  /** 已确认不支持 tools/function calling 的模型（降级成功后记录，后续不再发送 tools） */
  toolsUnsupportedModels?: string[];
  /** @deprecated 旧版整个服务商共用的上下文窗口；现在按模型识别（lib/modelCaps），只在模型认不出窗口时兜底 */
  contextWindow?: number;
  /** 后台场景分析用的快速模型（获取模型列表时自动挑选；为空表示跟随正文模型） */
  fastModel?: string;
  /** 按模型手动改过的能力（看图 / 思考 / 上下文窗口）；没写的项按模型名自动识别，见 lib/modelCaps */
  modelOverrides?: Record<string, ModelOverride>;
}

/** 单个模型的手动能力设置；缺的项走自动识别 */
export interface ModelOverride {
  vision?: boolean;
  thinking?: boolean;
  contextWindow?: number;
}

export interface AttachedFile {
  name: string;
  content: string;
}

export type PromptRole = "system" | "user" | "assistant";

export type WorldInjectionAnchor =
  | "before"
  | "after"
  | "author_top"
  | "author_bottom"
  | "examples_top"
  | "examples_bottom"
  | "depth"
  | "outlet";

export interface PromptInjectionConfig {
  position: "relative" | "absolute";
  depth: number;
  order: number;
  role: PromptRole;
  anchor?: WorldInjectionAnchor;
}

export interface PresetPromptBlock {
  id: string;
  name: string;
  content: string;
  enabled: boolean;
  role?: PromptRole;
  injection?: PromptInjectionConfig;
}

export interface GenerationPreset {
  id: string;
  name: string;
  description: string;
  temperature: number;
  topP: number;
  topK: number;
  minP: number;
  presencePenalty: number;
  frequencyPenalty: number;
  maxTokens: number;
  outputStyle: string;
  promptBlocks?: PresetPromptBlock[];
  replyMode?: "native";
  source?: {
    format: "sillytavern-openai";
    name: string;
    version?: string;
    sha256?: string;
    importedAt?: number;
  };
  isBuiltin: boolean;
}

export interface PromptInjection {
  id: string;
  text: string;
  modelIds: string[];
  applied: boolean;
  createdAt: number;
}

export interface SessionEntry {
  id: string;
  title: string;
  key: string[];
  content: string;
  createdAt: number;
}

/* ---------- 叙事导演（0.3.6）：卷纲 / 人物关系 ---------- */

export interface VolumePlan {
  goal: string;
  newPlace: string;
  newPeople: Array<{ name: string; role: string }>;
  antagonist: { name: string; goal: string; steps: string[] };
  beats: { familiar: string; rise: string[]; climax: string; resolve: string };
  avoid: string[];
}

export interface StoryArcVolume {
  no: number;
  goal: string;
  antagonists: string[];
  places: string[];
  climax: string;
  ending: string;
  /** N4b：没到收束就整理时，本卷没解决的主线（一句话） */
  unfinished?: string;
}

export interface StoryArc {
  volumes: StoryArcVolume[];
  current?: VolumePlan;
}

export type WillingnessTier = "回避" | "客套" | "接话" | "上心" | "主动";
/** 人物对外档位（现在代表表面交流意愿，不代表好感或真实立场） */
export type PersonTier = WillingnessTier;
/** 后台隐藏敌意列（绝不展示给玩家）：无 / 戒备 / 暗中敌意（笑面虎）/ 明面敌对（一坏到底） */
export type PersonHostility = "none" | "wary" | "hidden_hostile" | "hostile";
/** 角色定位：main=角色池/卷纲确定的主要角色；minor=模型临场发挥的路人/配角 */
export type PersonRole = "main" | "minor";

export interface PersonEvent {
  turn: number;
  fact: string;
}

export interface PersonEdge {
  a: string;
  b: string;
  label: string;
  note: string;
  turn: number;
}

export interface PersonAgenda {
  goal: string;
  steps: string[];
  filled: number;
  lastMove: string;
  lastMoveTurn: number;
  quiet: boolean;
  surfaced?: boolean;
  /** R32：上一件已经办完的目标（世界事件用掉这条议程时记下） */
  doneGoal?: string;
  /** R32：办完的轮次（12 轮内不再被挑中） */
  doneTurn?: number;
}

import type { NpcOriginLayer } from "@/lib/randomness/npcVoiceLayer";

export interface ProtagonistArchive {
  identity?: string;
  location?: string;
  goal?: string;
}

export interface Person {
  name: string;
  aliases: string[];
  identity: string;
  firstTurn: number;
  lastSeenTurn: number;
  want: string;
  redLine: string;
  refusal: string;
  temper: "easy" | "normal" | "hard";
  /** 主要角色（角色池 / 卷纲）vs 临场发挥的配角/路人 */
  role?: PersonRole;
  /** 角色池槽位（love_lead / confidant / ally 等），用于优先级与开场衔接 */
  slot?: string;
  /** 初始交流意愿基线（0～100，默认 25 客套）；实际意愿分 = clamp(0, 100, baseWillingness + Σmods) */
  baseWillingness?: number;
  /** 独立隐藏敌意列（只给后台提示词与议程使用，界面绝不展示） */
  hostility?: PersonHostility;
  /** 跌入「回避」（<20）后的冷却结束轮次；到期后恢复标准交流意愿，但保留敌意与过往记忆 */
  awayUntilTurn?: number;
  /** 进入回避时的客观缘由（归来后短时注入提示，避免失忆） */
  awayReason?: string;
  /** 从回避状态恢复照面的轮次 */
  returnedAtTurn?: number;
  /** 客观过往记录（仅记事实，不做评价；用于只读角色面板展示） */
  events?: PersonEvent[];
  agenda?: PersonAgenda;
  mods: Array<{ turn: number; delta: number; reason: string; quote: string; expireTurn?: number }>;
  lastRiseTurn: number;
  keyMoments: string[];
  /** 软件层出身与语境分层（仅跨世界/跨认知题材写入） */
  origin?: NpcOriginLayer;
  /** @deprecated 角色面板已改为只读，保留仅作旧存档兼容 */
  locked?: Array<"identity" | "tier" | "edges">;
  /** @deprecated 保留仅作旧存档迁移 */
  manualTier?: PersonTier;
  /** 旧 character_states 迁过来的附加字段（称呼 / 已知 / 未决，照旧注入） */
  address?: string;
  known?: string[];
  pending?: string[];
  /** 最近 5 次出场对主角的姿态（N2 第 3 节让步检测用） */
  recentToward?: Array<"yield" | "hold" | "none">;
  /** 连续被点「按自己打算行事」的次数（概率累加，出中清零） */
  complianceHits?: number;
  /** 上一次出「顺从」节拍卡的轮次（至少隔 5 轮） */
  lastComplyTurn?: number;
  /** @deprecated 旧跨档计数，保留作存档兼容 */
  crossings?: number;
  /** @deprecated 旧泛称升格标记，保留作存档兼容 */
  promoted?: boolean;
}

export interface PeopleState {
  people: Person[];
  edges: PersonEdge[];
  log: Array<{ turn: number; volume: number; who: string; what: string }>;
  /** 泛称（路人描述）→ 出现的轮次；3 轮里反复出现才允许升格成人 */
  extraWatch?: Record<string, number[]>;
  /** 本卷删掉的名字（含其别称），不再自动收人 */
  dropped?: string[];
  /** 被程序拒收的关系提议（调试导出用，界面上不显示） */
  rejected?: Array<{ turn: number; name: string; delta: number; reason: string; why: string }>;
  /** 首幕回填的主角基础档案（身份 / 当前位置 / 眼前目标） */
  protagonist?: ProtagonistArchive;
}

export interface Session {
  id: string;
  title: string;
  systemPrompt: string;
  providerId: string;
  model: string;
  thinkingEnabled: boolean;
  /** 思考档位；旧数据缺失时按 thinkingEnabled 换算（true → auto，false → off） */
  thinkingLevel?: ThinkingLevel;
  createdAt: number;
  updatedAt: number;
  deletedAt?: number;
  kind?: "adventure" | "blank";
  /** 空白会话独立格式开关：仅启用章节/场景/推荐格式分析，不注入世界书/角色卡/文风（内容保持空白） */
  formatEnabled?: boolean;
  // 长对话压缩：故事脉络摘要（增量追加）+ 压缩状态
  contextSummary?: string;
  summaryUpdatedAt?: number;
  summaryCount?: number;
  lastSummarizedMessageId?: string;
  // 故事链（压缩续集体系）：chainId 链标识（首卷=自身 id）、chainIndex 卷号、parentId 上一卷
  chainId?: string;
  chainIndex?: number;
  parentId?: string | null;
  // 压缩后原会话锁定只读（可创建分支）
  locked?: boolean;
  // 剧情档案（结构化：局势/角色现状/关键事件/伏笔）+ 关键词索引（JSON：关键词→消息 id）
  archive?: string;
  contextIndex?: string;
  /** 会话临时世界条目（压缩时从对话提取；仅本会话及续集生效，不写入规则书） */
  sessionEntries?: SessionEntry[];
  /** 联网查资料开关（按会话保存，规范 UI4-1）；undefined 表示未设置，统一默认关闭 */
  webSearchOn?: boolean;
  /** 本会话文风预设 id（规范 UI4-1）；null/undefined 表示"自动匹配"，用全局 preset */
  stylePresetId?: string | null;
  /** 本会话底座规则书 id（0.3.5 会话合一）：null/undefined = 旧数据（冒险跟随全局、空白按 blank）；"blank" = 空白 */
  worldBookId?: string | null;
  /** 开局题材名（规范 UR5：书架显示「题材 · N 卷 · 时间」；旧数据为空） */
  genre?: string | null;
  /** 叙事节奏（0.3.6 N1）：每卷一份，续集新建 */
  pacing?: import("@/lib/pacing").PacingState;
  /** 卷纲（N4）：整条故事链共享，续集继承并追加 */
  storyArc?: StoryArc;
  /** 人物关系（N2）：整条故事链共享，续集继承 */
  people?: PeopleState;
}

export interface Message {
  id: string;
  sessionId: string;
  role: "user" | "assistant" | "system" | "tool";
  content: string;
  thinking?: string;
  images?: string[];
  createdAt: number;
  // 开局消息标记：开局自动发送的指令消息，UI 不展示（已持久化）
  opening?: boolean;
  // 工具调用相关（运行时内存字段，不持久化到 DB）
  toolCalls?: ToolCall[];
  toolStatus?: "running" | "done" | "aborted";
  /** 工具结果消息对应的调用 id（role === "tool" 时使用） */
  toolCallId?: string;
  /** 工具名（role === "tool" 时展示用） */
  toolName?: string;
  // 已调用的工具名（持久化到 DB，用于完成后/刷新后的轻量提示）
  tools?: string[];
  // 格式分析结果（独立 API 请求生成，JSON 文本：章节名/场景信息/对话推荐；持久化到 DB）
  sceneAnalysis?: string | null;
  // token 消耗估算（input=上传/正文+分析输入合计，output=下载/正文+分析输出合计；持久化到 DB）
  tokenUsage?: { input: number; output: number } | null;
  /** 请求失败的结构化错误（只存在内存，不入库；重新加载会话后错误消息自然消失） */
  error?: ChatErrorInfo;
  /** 该错误是否允许自动重试一次（限流类 429 用；只存在内存） */
  errorAutoRetry?: boolean;
}

export interface ChatStreamChunk {
  content: string;
  thinking?: string;
  done: boolean;
  toolCalls?: ToolCall[];
  /** 本次响应累积的完整思考文本（只在带 toolCalls 的 done 分块上出现，供工具轮回传） */
  reasoning?: string;
  /** 原生协议的原样回放数据（工具轮次用，只在带 toolCalls 的 done 分块上出现） */
  replay?: { protocol: "anthropic" | "gemini"; data: unknown };
  /** 服务端返回的真实用量（部分服务商在最后一条 chunk 给出） */
  usage?: { input: number; output: number };
}

export interface PromptTemplate {
  id: string;
  title: string;
  content: string;
  category: string;
  isBuiltin: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface CharacterCard {
  id: string;
  name: string;
  description: string;
  systemPrompt: string;
  emoji: string;
  tags: string[];
  isBuiltin: boolean;
  personality?: string;
  scenario?: string;
  firstMes?: string;
  mesExample?: string;
  worldBookId?: string | null;
  characterBookEntries?: WorldBookEntry[];
  // 长对话压缩提取来源标记 + 出场触发词（角色名/别称）
  isExtracted?: boolean;
  /** 卡的来源：合成卡（底线与拒绝方式不可被压缩流程覆盖）/ 提取卡 */
  origin?: "synthesized" | "extracted";
  triggerWords?: string[];
  // 回收站：软删除时间（仅回收站列表可见）
  deletedAt?: number;
  createdAt: number;
  updatedAt: number;
}

/** 提取角色卡与会话的绑定（压缩时生成，注入时按会话查） */
export interface SessionCharacterCard {
  id: string;
  sessionId: string;
  characterCardId: string;
  worldBookId?: string | null;
  createdAt: number;
}


export interface WorldBookEntry {
  id: string;
  uid: number;
  category: string;
  title: string;
  key: string[];
  keysecondary?: string[];
  content: string;
  constant: boolean;
  selective: boolean;
  order: number;
  position: "system" | "situation" | "last";
  insertionDepth: number;
  disable: boolean;
  injection?: PromptInjectionConfig;
  linkedCharacterIds?: string[];
  /** 互斥分组名（如 "disaster"：同一会话只激活组内一个分支，屏蔽其余分支） */
  exclusiveGroup?: string;
  /** 互斥分支标识（如 "zombie" / "weather" / "virus" / "blackout"） */
  exclusiveTag?: string;
  createdAt: number;
  updatedAt: number;
}

export interface WorldBook {
  id: string;
  name: string;
  theme: string;
  description: string;
  tags: string[];
  isActive: boolean;
  isBuiltin: boolean;
  violationWords: string[];
  /** AI 创建时匹配的世界底座 id（modern/ancient/cultivation/future/otherworld/infinite/custom；兼容旧数据缺省） */
  worldBaseId?: string;
  /** AI 创建时生成的自定义开局种子（保存/读取兼容旧数据缺省） */
  customOpenings?: CustomOpeningSeed[];
  entries: WorldBookEntry[];
  createdAt: number;
  updatedAt: number;
}

export interface CustomOpeningSeed {
  name: string;
  focus: string;
  tags?: string[];
}


export interface Character {
  id: string;
  name: string;
  appearance: string;
  personality: string;
  background: string;
  tags: string[];
  avatar?: string;
  isBuiltin: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface CharacterArc {
  id: string;
  characterId: string;
  sessionId: string;
  worldContext: string;
  event: string;
  description: string;
  turnCount: number;
  createdAt: number;
}

export interface SessionCharacter {
  id: string;
  sessionId: string;
  characterId: string;
  worldContext: string;
  arcClearedAt: number | null;
  createdAt: number;
}

export interface McpServer {
  id: string;
  name: string;
  url: string;
  transportType: "http" | "sse" | "stdio";
  config: Record<string, unknown>;
  status: "connected" | "disconnected" | "error";
  createdAt: number;
  updatedAt: number;
}


export interface WorldRule {
  id: string;
  name: string;
  description: string;
  rules: string;
  isActive: boolean;
  isBuiltin: boolean;
  createdAt: number;
  updatedAt: number;
}

export type ToolDefinition = {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
};

export interface ToolCall {
  id: string;
  type: "function";
  function: {
    name: string;
    arguments: string;
  };
}
export interface McpTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}