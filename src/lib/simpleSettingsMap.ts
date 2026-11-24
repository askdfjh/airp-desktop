import type { GenerationPreset } from "@/types";
import type { MessageFontSize, ReplyLength } from "@/stores/uiStore";

/**
 * 简洁设置与底层参数的映射（规范 UI5-2 / 规划 6.5）。
 *
 * 这里只放纯函数，便于单测；读写 store 的动作留在组件里。
 */

export type StyleChoice = "stable" | "balanced" | "creative";
/** 创作风格的三档；custom = 当前预设不在三档内，或三档预设的参数被高级设置改过 */
export type StyleState = StyleChoice | "custom";

export const STYLE_OPTIONS: Array<{ id: StyleChoice; label: string; hint: string }> = [
  { id: "stable", label: "稳定", hint: "回答更准、更少意外" },
  { id: "balanced", label: "平衡", hint: "稳定与惊喜兼顾（默认）" },
  { id: "creative", label: "天马行空", hint: "更多转折与脑洞" },
];

/** 参与"是否被改过"比较的参数（名称/描述不算，它们不影响输出） */
const PARAM_KEYS = [
  "temperature",
  "topP",
  "topK",
  "minP",
  "presencePenalty",
  "frequencyPenalty",
  "maxTokens",
  "outputStyle",
] as const;

export function presetSignature(p: GenerationPreset): string {
  return JSON.stringify(PARAM_KEYS.map((k) => p[k] ?? null));
}

/** 三个内置预设里是否有任意一个被高级设置改过（UI5-2「已自定义」判定） */
export function customizedStyleIds(
  presets: GenerationPreset[],
  builtins: GenerationPreset[],
): StyleChoice[] {
  const out: StyleChoice[] = [];
  for (const opt of STYLE_OPTIONS) {
    const cur = presets.find((p) => p.id === opt.id);
    const base = builtins.find((p) => p.id === opt.id);
    if (!cur || !base) continue;
    if (presetSignature(cur) !== presetSignature(base)) out.push(opt.id);
  }
  return out;
}

/**
 * 当前创作风格状态：
 * - 当前预设是 stable/balanced/creative 且参数未被改过 → 对应档位
 * - 其余（当前预设是 roleplay 等，或三档中有参数被改过）→ custom
 */
export function styleStateOf(
  activePresetId: string,
  presets: GenerationPreset[],
  builtins: GenerationPreset[],
): StyleState {
  if (customizedStyleIds(presets, builtins).length > 0) return "custom";
  const opt = STYLE_OPTIONS.find((o) => o.id === activePresetId);
  return opt ? opt.id : "custom";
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

/** 回复长度三档（UI5-1 的说明文案：每段大约 300 / 沿用文风 / 1500 字） */
export const REPLY_OPTIONS: Array<{ id: ReplyLength; label: string; hint: string }> = [
  { id: "short", label: "短", hint: "每段大约 300 字" },
  { id: "medium", label: "适中", hint: "沿用所选文风" },
  { id: "long", label: "长", hint: "每段大约 1500 字" },
];

/** 回复长度 → max_tokens（规划 6.5：800 / 1600 / 3200），指令里的字数由 useChat 追加 */
export function maxTokensOfReplyLength(len: ReplyLength): number {
  if (len === "short") return 800;
  if (len === "long") return 3200;
  return 1600;
}

/** 剧情助手显示状态：开 / 关 / 部分开启（高级设置里单独关掉其中任意一个） */
export type StoryAssistState = "on" | "off" | "partial";

export function storyAssistStateOf(s: {
  storyAssistOn: boolean;
  narrativeGuardOn: boolean;
  progressionGuardOn: boolean;
  hiddenProgressOn: boolean;
}): StoryAssistState {
  if (!s.storyAssistOn) return "off";
  const allOn = s.narrativeGuardOn && s.progressionGuardOn && s.hiddenProgressOn;
  return allOn ? "on" : "partial";
}

export const STORY_ASSIST_HINT = "让剧情更有起伏、配角更活跃。会稍微多用一点额度";
