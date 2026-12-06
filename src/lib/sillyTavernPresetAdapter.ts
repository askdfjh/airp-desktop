import type { GenerationPreset, PresetPromptBlock, PromptInjectionConfig, PromptRole } from "@/types";
import { normalizePromptInjection, normalizePromptRole } from "./promptInjectionConfig.ts";

export interface SillyTavernImportOptions {
  name?: string;
  onlyEnabled?: boolean;
  now?: number;
}

export interface PresetImportItem {
  id: string;
  name: string;
  action: "kept" | "transformed" | "dropped";
  reason?: string;
  before: number;
  after: number;
}

export interface PresetImportReport {
  items: PresetImportItem[];
  kept: number;
  transformed: number;
  dropped: number;
  warnings: string[];
  ignored: string[];
  parameters: Record<string, number>;
}

export type SillyTavernConvertResult =
  | { ok: true; preset: GenerationPreset; report: PresetImportReport }
  | { ok: false; errors: string[]; warnings: string[] };

interface SourcePrompt {
  identifier?: unknown;
  name?: unknown;
  enabled?: unknown;
  role?: unknown;
  system_prompt?: unknown;
  content?: unknown;
  marker?: unknown;
  injection_position?: unknown;
  injection_depth?: unknown;
  injection_order?: unknown;
  injection_trigger?: unknown;
  forbid_overrides?: unknown;
}

const NATIVE_MARKERS = new Set([
  "worldInfoBefore",
  "worldInfoAfter",
  "personaDescription",
  "charDescription",
  "charPersonality",
  "scenario",
  "dialogueExamples",
  "chatHistory",
]);

const TECHNICAL_IDS = new Set([
  "version_info",
  "SPresetSettings",
  "catgod-macro-tutorial-doc",
  "catgod-deepthink-steps-base",
  "a00fb1fe-9907-4709-b230-43ae0d236529",
  "3df19ba7-b44d-4d46-b17a-de514d86e5d5",
]);

const STRUCTURAL_IDS = new Set([
  "9c015364-9395-46a6-b6dc-fca5637e9f06",
  "7a077e05-2616-4b58-b725-53c80ecf4931",
  "ab29af7b-4f0e-402f-8236-80b15800e554",
  "34aca678-07d4-4aeb-96ca-37f78617c525",
]);

const MAX_BLOCK_CHARS = 12_000;
const MAX_TOTAL_CHARS = 60_000;
const NATIVE_OUTPUT_INSTRUCTION =
  "直接输出故事正文本身，不要输出 <game>、<summary>、<options>、<comment>、<think_nya> 等标签，也不要输出章节名、场景信息、对话推荐、思考过程或格式说明。";

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function asPrompt(value: unknown): SourcePrompt | null {
  return isRecord(value) ? value : null;
}

function textOf(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function numericSetting(
  source: Record<string, unknown>,
  key: string,
  fallback: number,
  min: number,
  max: number,
  integer: boolean,
  warnings: string[],
): number {
  const raw = source[key];
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) {
    warnings.push(`${key} 的值无效，已使用 ${fallback}`);
    return fallback;
  }
  return value;
}

function promptRole(prompt: SourcePrompt): PromptRole {
  return normalizePromptRole(prompt.role)
    ?? (prompt.system_prompt === false ? "user" : "system");
}

function promptInjection(prompt: SourcePrompt, warnings: string[]): PromptInjectionConfig {
  const position = Number(prompt.injection_position) === 1 ? "absolute" : "relative";
  const rawDepth = prompt.injection_depth === undefined ? 4 : Number(prompt.injection_depth);
  const rawOrder = prompt.injection_order === undefined ? 100 : Number(prompt.injection_order);
  const depth = Number.isInteger(rawDepth) && rawDepth >= 0 && rawDepth <= 1000 ? rawDepth : 4;
  const order = Number.isFinite(rawOrder) && rawOrder >= -10000 && rawOrder <= 10000 ? rawOrder : 100;
  if (depth !== rawDepth) warnings.push(`提示词 ${textOf(prompt.name) || textOf(prompt.identifier)} 的注入深度无效，已使用 4`);
  if (order !== rawOrder) warnings.push(`提示词 ${textOf(prompt.name) || textOf(prompt.identifier)} 的注入顺序无效，已使用 100`);
  return normalizePromptInjection({ position, depth, order, role: promptRole(prompt) })
    ?? { position, depth, order, role: "system" };
}

function stripCommentsAndMacros(content: string): { content: string; macros: number } {
  let macros = 0;
  let out = content.replace(/{{{\/\/[\s\S]*?}}}/g, "");
  out = out.replace(/{{user}}/gi, "玩家").replace(/{{char}}/gi, "角色");
  out = out.replace(/<<<\|catgodml\|[^>]*>>>/g, (match) => {
    if (/setLastMessage|registerThinkingStep|enableMenu|historyStart|historyEnd|wiStart|wiEnd|msgStart|msgEnd|menu:|radio:/i.test(match)) {
      macros += 1;
      return "";
    }
    macros += 1;
    return "";
  });
  out = out.replace(/{{[^{}]*}}/g, () => {
    macros += 1;
    return "";
  });
  out = out
    .replace(/<run_tool_replacement>/gi, "")
    .replace(/<\/?think_nya~?>/gi, "")
    .replace(/<\|sep\|>|<\|merge\|>/g, "")
    .replace(/^\s*-{2,}.*?-{2,}\s*$/gm, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { content: out, macros };
}

function cleanPrompt(prompt: SourcePrompt): { content: string; action: "kept" | "transformed" | "dropped"; reason?: string; macros: number } {
  const id = textOf(prompt.identifier);
  const name = textOf(prompt.name);
  const raw = textOf(prompt.content);
  if (NATIVE_MARKERS.has(id)) return { content: "", action: "dropped", reason: "灵叙原生上下文 marker", macros: 0 };
  if (STRUCTURAL_IDS.has(id)) return { content: "", action: "dropped", reason: "酒馆角色/世界书包裹结构", macros: 0 };
  if (TECHNICAL_IDS.has(id)) return { content: "", action: "dropped", reason: "版本、工具或宏技术配置", macros: 0 };
  if (/^-{2,}/.test(name.trim())) return { content: "", action: "dropped", reason: "酒馆分节问答前奏", macros: 0 };
  if (!raw.trim()) return { content: "", action: "dropped", reason: "空内容", macros: 0 };
  if ((id === "nsfw" || id === "jailbreak") && /historyStart|historyEnd|wiEnd:after/i.test(raw)) {
    return { content: "", action: "dropped", reason: "酒馆历史上下文拼接结构", macros: 0 };
  }
  if (/<summary\b/i.test(raw) || /小总结|高密度场记卡/i.test(name)) {
    return { content: "", action: "dropped", reason: "摘要交给灵叙场景分析", macros: 0 };
  }
  if (/<options\b/i.test(raw) || /行动选项/i.test(name)) {
    return { content: "", action: "dropped", reason: "选项交给灵叙对话推荐", macros: 0 };
  }
  if (/<comment\b/i.test(raw) || /猫猫留言|悄悄话/i.test(name)) {
    return { content: "", action: "dropped", reason: "猫神留言不属于原生正文", macros: 0 };
  }
  if (/<game\b/i.test(raw) || /<game>标签/i.test(name)) {
    return { content: NATIVE_OUTPUT_INSTRUCTION, action: "transformed", reason: "转为直接输出正文", macros: 0 };
  }
  let sourceText = raw;
  if (id === "enhanceDefinitions") {
    sourceText = sourceText.replace(/^.*(?:soliumbra_reply|think_nya|reply工具|run_tool_replacement).*$/gim, "");
  }
  if (/soliumbra_reply|reply工具|run_tool_replacement|think_nya/i.test(sourceText) && !/防全知/i.test(name)) {
    return { content: "", action: "dropped", reason: "工具调用或思考协议", macros: 0 };
  }

  const cleaned = stripCommentsAndMacros(sourceText);
  if (!cleaned.content) return { content: "", action: "dropped", reason: "清理后无有效指令", macros: cleaned.macros };
  if (/^\|[^|\n]+\|$/.test(cleaned.content) || /^<\/?[^>]+>$/.test(cleaned.content)) return { content: "", action: "dropped", reason: "酒馆角色标记", macros: cleaned.macros };
  return {
    content: cleaned.content,
    action: cleaned.macros > 0 ? "transformed" : "kept",
    reason: cleaned.macros > 0 ? "已移除酒馆宏或控制命令" : undefined,
    macros: cleaned.macros,
  };
}

function chooseOrder(source: Record<string, unknown>, warnings: string[]): unknown[] {
  const orders = Array.isArray(source.prompt_order) ? source.prompt_order.filter(isRecord) : [];
  const preferred = orders.find((entry) => Number(entry.character_id) === 100001)
    ?? orders.find((entry) => Number(entry.character_id) === 100000);
  if (preferred) return Array.isArray(preferred.order) ? preferred.order : [];
  if (orders.length > 0) {
    warnings.push("未找到 100001/100000 顺序，改用最长的提示词顺序");
    const longest = orders.reduce<(Record<string, unknown> | undefined)>(
      (best, entry) => !best || (Array.isArray(entry.order) ? entry.order.length : 0) > (Array.isArray(best.order) ? best.order.length : 0) ? entry : best,
      undefined,
    );
    if (!longest) return [];
    return Array.isArray(longest.order) ? longest.order : [];
  }
  warnings.push("文件没有 prompt_order，按 prompts 原顺序转换");
  return [];
}

export async function sha256Text(text: string): Promise<string> {
  const data = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function convertSillyTavernPreset(
  input: unknown,
  options: SillyTavernImportOptions = {},
): Promise<SillyTavernConvertResult> {
  const warnings: string[] = [];
  const errors: string[] = [];
  if (!isRecord(input)) return { ok: false, errors: ["文件不是有效的 JSON 对象"], warnings };
  if (!Array.isArray(input.prompts)) return { ok: false, errors: ["文件缺少 prompts 数组"], warnings };

  const prompts = input.prompts.map(asPrompt).filter((p): p is SourcePrompt => !!p);
  if (prompts.length === 0) return { ok: false, errors: ["prompts 数组中没有可用的提示词"], warnings };

  const byId = new Map<string, SourcePrompt>();
  for (const prompt of prompts) {
    const id = textOf(prompt.identifier);
    if (!id) continue;
    if (byId.has(id)) warnings.push(`提示词 ID 重复：${id}，使用第一项`);
    else byId.set(id, prompt);
  }

  const order = chooseOrder(input, warnings);
  const onlyEnabled = options.onlyEnabled !== false;
  const ordered: SourcePrompt[] = [];
  const seen = new Set<string>();
  for (const rawEntry of order) {
    if (!isRecord(rawEntry)) continue;
    const id = textOf(rawEntry.identifier);
    const prompt = byId.get(id);
    if (!prompt) {
      warnings.push(`顺序引用了不存在的提示词：${id || "(空 ID)"}`);
      continue;
    }
    if (seen.has(id)) continue;
    seen.add(id);
    ordered.push(prompt);
  }
  for (const prompt of prompts) {
    const id = textOf(prompt.identifier);
    if (id && !seen.has(id) && (!onlyEnabled || prompt.enabled !== false)) {
      seen.add(id);
      ordered.push(prompt);
    }
  }

  const items: PresetImportItem[] = [];
  const blocks: PresetPromptBlock[] = [];
  const ignored = new Set<string>();
  let totalChars = 0;
  let macroCount = 0;

  for (const prompt of ordered) {
    const id = textOf(prompt.identifier) || `anonymous-${items.length}`;
    const name = textOf(prompt.name) || id;
    const before = textOf(prompt.content).length;
    const enabled = prompt.enabled !== false;
    if (onlyEnabled && !enabled) {
      items.push({ id, name, action: "dropped", reason: "未启用", before, after: 0 });
      continue;
    }
    if (prompt.marker === true) {
      items.push({ id, name, action: "dropped", reason: "marker", before, after: 0 });
      continue;
    }
    const cleaned = cleanPrompt(prompt);
    macroCount += cleaned.macros;
    if (!cleaned.content) {
      items.push({ id, name, action: "dropped", reason: cleaned.reason, before, after: 0 });
      continue;
    }
    if (cleaned.content.length > MAX_BLOCK_CHARS) {
      items.push({ id, name, action: "dropped", reason: `单块超过 ${MAX_BLOCK_CHARS} 字符`, before, after: 0 });
      continue;
    }
    if (totalChars + cleaned.content.length > MAX_TOTAL_CHARS) {
      items.push({ id, name, action: "dropped", reason: `总提示词超过 ${MAX_TOTAL_CHARS} 字符`, before, after: 0 });
      continue;
    }
    if (blocks.some((b) => b.content === cleaned.content)) {
      items.push({ id, name, action: "dropped", reason: "清理后内容重复", before, after: 0 });
      continue;
    }
    totalChars += cleaned.content.length;
    blocks.push({
      id,
      name,
      content: cleaned.content,
      enabled: true,
      role: promptRole(prompt),
      injection: promptInjection(prompt, warnings),
    });
    items.push({ id, name, action: cleaned.action, reason: cleaned.reason, before, after: cleaned.content.length });
  }

  if (blocks.length === 0) errors.push("没有可转换的启用提示词");
  if (macroCount > 0) warnings.push(`已移除 ${macroCount} 处酒馆宏或控制命令`);
  if (isRecord(input.extensions)) {
    for (const key of Object.keys(input.extensions)) ignored.add(`extensions.${key}`);
    ignored.add("extensions（包含脚本、正则、SPreset、Tavern-Helper、MVU 等）");
  }
  for (const key of ["top_a", "repetition_penalty", "seed", "n", "reasoning_effort", "verbosity", "tool_reasoning_mode", "openai_max_context", "max_context_unlocked"]) {
    if (key in input) ignored.add(key);
  }
  if (prompts.some((prompt) => Array.isArray(prompt.injection_trigger) && prompt.injection_trigger.length > 0)) {
    ignored.add("injection_trigger（仅保留每次生成都注入的精简语义）");
  }
  if (prompts.some((prompt) => prompt.forbid_overrides === true)) {
    ignored.add("forbid_overrides（角色卡覆盖规则）");
  }

  const parameters: Record<string, number> = {
    temperature: numericSetting(input, "temperature", 0.9, 0, 2, false, warnings),
    topP: numericSetting(input, "top_p", 0.95, 0, 1, false, warnings),
    topK: numericSetting(input, "top_k", 0, 0, 1000, true, warnings),
    minP: numericSetting(input, "min_p", 0, 0, 1, false, warnings),
    presencePenalty: numericSetting(input, "presence_penalty", 0, -2, 2, false, warnings),
    frequencyPenalty: numericSetting(input, "frequency_penalty", 0, -2, 2, false, warnings),
    maxTokens: numericSetting(input, "openai_max_tokens", 0, 0, 1_000_000, true, warnings),
  };

  const versionPrompt = byId.get("version_info");
  let version: string | undefined;
  if (versionPrompt) {
    try {
      const parsed = JSON.parse(textOf(versionPrompt.content));
      if (isRecord(parsed) && typeof parsed.version === "string") version = parsed.version;
    } catch {
      // 版本提示不是合法 JSON 时忽略，不影响预设转换。
    }
  }
  const extensions = isRecord(input.extensions) ? input.extensions : undefined;
  const nestedExtensions = extensions && isRecord(extensions.extensions) ? extensions.extensions : undefined;
  const metadata = [extensions?.presetdetailnfo, nestedExtensions?.presetdetailnfo].find(isRecord);
  const sourceName = options.name?.trim() || textOf(input.name).trim() || textOf(metadata?.nameGroup).trim() || "SillyTavern 预设";
  const now = options.now ?? Date.now();
  const hash = await sha256Text(JSON.stringify(input));
  if (!blocks.some((block) => block.content === NATIVE_OUTPUT_INSTRUCTION)) {
    blocks.push({
      id: "narra-native-output",
      name: "灵叙原生输出约束",
      content: NATIVE_OUTPUT_INSTRUCTION,
      enabled: true,
    });
  }

  const preset: GenerationPreset = {
    id: `st-import-${now.toString(36)}-${hash.slice(0, 8)}`,
    name: options.name?.trim() || `${sourceName} · 灵叙原生版`,
    description: `由 ${sourceName} 转换，仅保留提示词与灵叙支持的采样参数。`,
    temperature: parameters.temperature,
    topP: parameters.topP,
    topK: parameters.topK,
    minP: parameters.minP,
    presencePenalty: parameters.presencePenalty,
    frequencyPenalty: parameters.frequencyPenalty,
    maxTokens: parameters.maxTokens,
    outputStyle: "",
    promptBlocks: blocks,
    replyMode: "native",
    source: {
      format: "sillytavern-openai",
      name: sourceName,
      version,
      sha256: hash,
      importedAt: now,
    },
    isBuiltin: false,
  };

  const report: PresetImportReport = {
    items,
    kept: items.filter((item) => item.action === "kept").length,
    transformed: items.filter((item) => item.action === "transformed").length,
    dropped: items.filter((item) => item.action === "dropped").length,
    warnings,
    ignored: [...ignored],
    parameters,
  };
  if (errors.length > 0) return { ok: false, errors, warnings };
  return { ok: true, preset, report };
}

export function exportSillyTavernPreset(preset: GenerationPreset): Record<string, unknown> {
  const blocks: PresetPromptBlock[] = preset.promptBlocks?.length
    ? preset.promptBlocks
    : preset.outputStyle.trim()
      ? [{ id: "narra-output-style", name: "输出风格", content: preset.outputStyle.trim(), enabled: true }]
      : [];
  const beforeMarkers = [
    "worldInfoBefore",
    "charDescription",
    "charPersonality",
    "scenario",
    "personaDescription",
  ];
  const afterMarkers = ["worldInfoAfter", "dialogueExamples", "chatHistory"];
  const usedIds = new Set(blocks.map((block) => block.id));
  const markerEntry = (identifier: string) => ({
    identifier,
    name: identifier,
    role: "system",
    content: "",
    marker: true,
    enabled: true,
    injection_position: 0,
    injection_depth: 4,
    injection_order: 100,
  });
  const prompts: Record<string, unknown>[] = [
    ...beforeMarkers.filter((id) => !usedIds.has(id)).map(markerEntry),
    ...blocks.map((block) => {
      const injection = normalizePromptInjection(block.injection)
        ?? { position: "relative" as const, depth: 0, order: 100, role: block.role ?? "system" as const };
      return {
        identifier: block.id,
        name: block.name,
        role: injection.role,
        system_prompt: injection.role === "system",
        content: block.content,
        enabled: block.enabled,
        injection_position: injection.position === "absolute" ? 1 : 0,
        injection_depth: injection.depth,
        injection_order: injection.order,
      };
    }),
    ...afterMarkers.filter((id) => !usedIds.has(id)).map(markerEntry),
  ];
  return {
    name: preset.name,
    temperature: preset.temperature,
    top_p: preset.topP,
    top_k: preset.topK,
    min_p: preset.minP,
    presence_penalty: preset.presencePenalty,
    frequency_penalty: preset.frequencyPenalty,
    openai_max_tokens: preset.maxTokens,
    prompts,
    prompt_order: [{
      character_id: 100001,
      order: prompts.map((prompt) => ({ identifier: prompt.identifier, enabled: prompt.enabled })),
    }],
  };
}
