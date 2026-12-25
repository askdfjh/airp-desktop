import type { GenerationPreset, ThinkingLevel } from "@/types";
import type { MessageFontSize, ReaderFont, ReplyLength, ThemeMode } from "@/stores/uiStore";

/** 新建会话默认的思考档位（低档：轻度推理，兼顾响应速度与剧情质量） */
export const DEFAULT_THINKING_LEVEL: ThinkingLevel = "low";

export const THINKING_LEVEL_OPTIONS: Array<{ id: ThinkingLevel; label: string; hint: string }> = [
  { id: "off", label: "关闭", hint: "不启用思考，回复最快" },
  { id: "low", label: "低", hint: "轻度思考，兼顾速度与质量（默认）" },
  { id: "medium", label: "中", hint: "适度思考，适合较复杂剧情" },
  { id: "high", label: "高", hint: "深度思考，耗时较长" },
  { id: "xhigh", label: "很高", hint: "高预算深度思考" },
  { id: "max", label: "最高", hint: "最大思考预算" },
  { id: "auto", label: "自动", hint: "由模型自行决定思考深度" },
];

/** 简洁设置展示的常用 5 档（高级设置可调全部 7 档） */
export const SIMPLE_THINKING_OPTIONS = THINKING_LEVEL_OPTIONS.filter((o) =>
  o.id === "off" || o.id === "low" || o.id === "medium" || o.id === "high" || o.id === "auto",
);

export function thinkingLevelLabel(level: ThinkingLevel): string {
  return THINKING_LEVEL_OPTIONS.find((o) => o.id === level)?.label ?? "低";
}

export function thinkingLevelHint(level: ThinkingLevel): string {
  return THINKING_LEVEL_OPTIONS.find((o) => o.id === level)?.hint ?? "轻度思考，兼顾速度与质量（默认）";
}

export function isSimpleThinkingLevel(level: ThinkingLevel): boolean {
  return SIMPLE_THINKING_OPTIONS.some((o) => o.id === level);
}

/** 主题选项：全应用唯一来源（跟随系统 / 浅色 / 深色） */
export const THEME_OPTIONS: Array<{ id: ThemeMode; label: string }> = [
  { id: "system", label: "跟随系统" },
  { id: "light", label: "浅色" },
  { id: "dark", label: "深色" },
];

/**
 * 简洁设置与底层参数的映射（规范 UI5-2 / 规划 6.5）。
 *
 * 这里只放纯函数，便于单测；读写 store 的动作留在组件里。
 */

export type StyleChoice = "auto" | "stable" | "balanced" | "creative";
/** 创作自由度档位；auto = 跟随故事文风预设自带的温度与 Top P；custom = 当前这一档预设的温度或 Top P 被高级设置改过 */
export type StyleState = StyleChoice | "custom";

export const STYLE_OPTIONS: Array<{ id: StyleChoice; label: string; hint: string }> = [
  { id: "auto", label: "自动", hint: "跟随故事文风自带的温度与 Top P（默认）" },
  { id: "stable", label: "稳定", hint: "更稳重克制，逻辑连贯、少跑偏（仅调温度与 Top P）" },
  { id: "balanced", label: "平衡", hint: "稳定与鲜活兼顾（仅调温度与 Top P）" },
  { id: "creative", label: "天马行空", hint: "更放得开，变数与想象力更足（仅调温度与 Top P）" },
];

export function styleHintOf(choice: StyleChoice): string {
  return STYLE_OPTIONS.find((o) => o.id === choice)?.hint ?? STYLE_OPTIONS[0].hint;
}

/** 固定三档创作风格只覆盖这两个参数，其余仍来自故事绑定的文风预设（V2） */
export const CREATIVITY_PARAMS: Record<Exclude<StyleChoice, "auto">, { temperature: number; topP: number }> = {
  stable: { temperature: 0.6, topP: 0.9 },
  balanced: { temperature: 0.9, topP: 0.95 },
  creative: { temperature: 1.0, topP: 0.98 },
};

/** 当前这一档预设的“放开程度”是否被高级设置改过（只看温度与 Top P；auto 跟随故事预设不判自定义） */
export function creativityCustomized(
  choice: StyleChoice,
  presets: GenerationPreset[],
  builtins: GenerationPreset[],
): boolean {
  if (choice === "auto") return false;
  const cur = presets.find((p) => p.id === choice);
  const base = builtins.find((p) => p.id === choice);
  if (!cur || !base) return false;
  return cur.temperature !== base.temperature || cur.topP !== base.topP;
}

/**
 * 当前创作风格状态：
 * - 当前这一档的温度/Top P 未被改过 → 对应档位
 * - 被高级设置改过 → custom（与视角、其他预设无关）
 */
export function styleStateOf(
  choice: StyleChoice,
  presets: GenerationPreset[],
  builtins: GenerationPreset[],
): StyleState {
  return creativityCustomized(choice, presets, builtins) ? "custom" : choice;
}

/** 字号三档（xs/xl 视为自定义） */
export type FontChoice = "small" | "medium" | "large";
export type FontState = FontChoice | "custom";

export const FONT_OPTIONS: Array<{ id: FontChoice; label: string; size: MessageFontSize }> = [
  { id: "small", label: "小", size: "sm" },
  { id: "medium", label: "中", size: "md" },
  { id: "large", label: "大", size: "lg" },
];

export function fontStateOf(size: MessageFontSize): FontState {
  return FONT_OPTIONS.find((o) => o.size === size)?.id ?? "custom";
}

export function fontSizeOf(choice: FontChoice): MessageFontSize {
  return FONT_OPTIONS.find((o) => o.id === choice)?.size ?? "md";
}

/**
 * 正文字体：默认使用本机系统字体，不强制装任何字体。
 * 只有用户明确选了宋体/楷体才切换到对应字体栈，机器没装时由系统回退。
 */
export const READER_FONT_OPTIONS: Array<{ id: ReaderFont; label: string; hint: string }> = [
  { id: "system", label: "系统默认", hint: "跟随本机字体" },
  { id: "serif", label: "宋体", hint: "更像纸书" },
  { id: "kai", label: "楷体", hint: "偏手写感" },
];

export function readerFontStack(font: ReaderFont): string {
  if (font === "serif") {
    return '"Songti SC","Noto Serif CJK SC","Source Han Serif SC","SimSun",serif';
  }
  if (font === "kai") {
    return '"Kaiti SC","KaiTi","STKaiti","楷体",serif';
  }
  // 与全局 --font 一致：系统 UI 字体，安卓上落到 Roboto / Noto Sans CJK
  return "var(--font)";
}

/** 回复长度三档（UI5-1 的说明文案：每段大约 300 / 沿用文风 / 1500 字） */
export const REPLY_OPTIONS: Array<{ id: ReplyLength; label: string; hint: string }> = [
  { id: "short", label: "短", hint: "每段大约 300 字" },
  { id: "medium", label: "适中", hint: "沿用所选文风" },
  { id: "long", label: "长", hint: "每段大约 1500 字" },
];

/** 回复长度 → max_tokens：只有“短”设 1024；适中/长不设上限，只靠输出字数指令 */
export function maxTokensOfReplyLength(len: ReplyLength): number | undefined {
  if (len === "short") return 1024;
  return undefined;
}

/** 升级迁移只应在简洁界面执行；经典界面的全局文风必须保留用户原设置 */
export function shouldMigrateStyleScope(uiMode: "simple" | "classic"): boolean {
  return uiMode === "simple";
}

/**
 * 生成用的文风预设：故事自己绑定的文风优先，未绑定才回落到全局。
 * 经典与简洁界面必须一致——正文写作要求读故事预设时，温度/Top P 不能改读全局。
 */
export function presetForStory(
  storyPreset: GenerationPreset | undefined,
  globalPreset: GenerationPreset | undefined,
): GenerationPreset | undefined {
  return storyPreset ?? globalPreset;
}

/** 实际发给服务端的采样参数：经典界面沿用预设，简洁界面用创作风格覆盖温度/Top P */
export interface GenerationParamsInput {
  uiMode: "simple" | "classic";
  creativity: StyleChoice;
  replyLength: ReplyLength;
  preset: GenerationPreset | undefined;
  styleBlank: boolean;
  /** 传入预设列表后，简洁模式下优先使用对应档位在高级设置里调过的温度/Top P */
  presets?: GenerationPreset[];
}

export function generationParamsOf(input: GenerationParamsInput): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const p = input.preset;
  if (input.styleBlank || !p) return out;

  let temperature = p.temperature;
  let topP = p.topP;
  // 简洁模式下：auto 沿用故事自动/手动绑定的文风预设参数；选了具体档位才覆盖温度与 Top P
  if (input.uiMode === "simple" && input.creativity !== "auto") {
    const stylePreset = input.presets?.find((x) => x.id === input.creativity);
    const creativity = CREATIVITY_PARAMS[input.creativity] ?? CREATIVITY_PARAMS.balanced;
    temperature = stylePreset?.temperature ?? creativity.temperature;
    topP = stylePreset?.topP ?? creativity.topP;
  }
  out.temperature = temperature;
  if (topP > 0) out.top_p = topP;
  if (p.topK > 0) out.top_k = p.topK;
  if (p.minP > 0) out.min_p = p.minP;
  if (p.presencePenalty !== 0) out.presence_penalty = p.presencePenalty;
  if (p.frequencyPenalty !== 0) out.frequency_penalty = p.frequencyPenalty;
  if (p.maxTokens > 0) out.max_tokens = p.maxTokens;
  else if (input.uiMode === "simple") {
    const maxTokens = maxTokensOfReplyLength(input.replyLength);
    if (maxTokens !== undefined) out.max_tokens = maxTokens;
  }
  return out;
}

/** 剧情助手显示状态：开 / 关 / 部分开启（高级设置里单独关掉其中任意一个） */
export type StoryAssistState = "on" | "off" | "partial";

export function storyAssistStateOf(s: {
  storyAssistOn?: boolean;
  pacingOn: boolean;
  peopleOn?: boolean;
  hiddenProgressOn: boolean;
}): StoryAssistState {
  const flags =
    s.peopleOn === undefined
      ? [s.pacingOn, s.hiddenProgressOn]
      : [s.pacingOn, s.peopleOn, s.hiddenProgressOn];
  if (flags.every(Boolean)) return "on";
  if (flags.every((flag) => !flag)) return "off";
  return "partial";
}

export const STORY_ASSIST_HINT = "让剧情更有起伏、配角更活跃。会稍微多用一点额度";
