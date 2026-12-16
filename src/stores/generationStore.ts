import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { GenerationPreset } from "@/types";
import { normalizePromptInjection, normalizePromptRole } from "@/lib/promptInjectionConfig";

export const BUILTIN_PRESETS: GenerationPreset[] = [
  {
    id: "balanced",
    name: "平衡叙事",
    description: "稳定与鲜活的均衡点，适合日常剧情推进与人物互动",
    temperature: 0.9,
    topP: 0.95,
    topK: 40,
    minP: 0.05,
    presencePenalty: 0,
    frequencyPenalty: 0.3,
    maxTokens: 0,
    outputStyle: "以具体场景、动作与口语化对话推进故事，保持人物性格与声口连贯。用可感细节呈现情绪和氛围，少用旁白直接下结论，篇幅舒展自然、交代完整。",
    isBuiltin: true,
  },
  {
    id: "stable",
    name: "沉稳克制",
    description: "低随机性、因果严密，适合悬疑、规则推演与强逻辑剧情",
    temperature: 0.6,
    topP: 0.9,
    topK: 20,
    minP: 0.1,
    presencePenalty: 0,
    frequencyPenalty: 0.5,
    maxTokens: 0,
    outputStyle: "叙事沉稳克制、因果链清晰，线索与细节前后呼应。先立住场景实感再逐步铺开异样或推演过程，不跳跃、不生硬煽情，把信息差与处境交代扎实。",
    isBuiltin: true,
  },
  {
    id: "creative",
    name: "创意迸发",
    description: "高自由度与画面感，适合奇遇、脑洞与轻快节奏展开",
    temperature: 1.0,
    topP: 0.98,
    topK: 80,
    minP: 0.02,
    presencePenalty: 0.3,
    frequencyPenalty: 0.2,
    maxTokens: 0,
    outputStyle: "笔触鲜活灵动，善于在具体场景里做出意料之外又合乎情理的变数与反差。画面感强、节奏轻快有推进力，避免为了反转而破坏人物逻辑。",
    isBuiltin: true,
  },
  {
    id: "roleplay",
    name: "沉浸扮演",
    description: "重在人物神态、对话潜台词与情绪张力，适合情感与强互动剧情",
    temperature: 0.92,
    topP: 0.95,
    topK: 50,
    minP: 0.05,
    presencePenalty: 0.1,
    frequencyPenalty: 0.25,
    maxTokens: 0,
    outputStyle: "聚焦人物互动与临场情绪流动：用细微的神态、停顿、动作和贴近生活的对话展现潜台词，少用旁白概括心情；让对话有来有回，人物关系在细节里自然推进。",
    isBuiltin: true,
  },
  {
    id: "longform",
    name: "长篇叙事",
    description: "连贯厚重、层次分明，适合长线连载、权谋事业与年代故事",
    temperature: 0.85,
    topP: 0.92,
    topK: 30,
    minP: 0.05,
    presencePenalty: 0,
    frequencyPenalty: 0.4,
    maxTokens: 0,
    outputStyle: "以小说章回笔法娓娓展开，场景铺陈有层次、人物群像与伏笔自然衔接。收尾留出余韵或可承接的切口，不生硬总结、不替后续抢跑。",
    isBuiltin: true,
  },
  {
    id: "player-control",
    name: "玩家视角 · 自主行动",
    description: "强主体感第二人称：行动与对话由玩家主导，AI 负责世界与人物反馈",
    temperature: 0.9,
    topP: 0.95,
    topK: 40,
    minP: 0.05,
    presencePenalty: 0.1,
    frequencyPenalty: 0.3,
    maxTokens: 0,
    outputStyle: `玩家视角叙事准则

核心分工：你负责环境氛围、现场细节、其他人物的言行神态与事件因果；玩家角色（「你」）的决定、台词与行动交由玩家自己发出，不代写「你」的发言或替「你」拍板。

叙事方式：
- 用第二人称「你」称呼玩家角色，用名字称呼在场人物。
- 通过视觉、声音、气味、光线与对方细微神态传递现场氛围和情绪张力，信息随「你」当下的见闻自然展开，其他人物不会凭空读懂「你」未说出口的心思。
- 每次回应围绕玩家刚做出的行动给出真实、有画面感的后果与回应，把下一步行动与选择空间留给玩家；若行动细节不足，可由场景或人物自然发问承接，不擅自替玩家补完关键动作。`,
    isBuiltin: true,
  },
];

interface GenerationState {
  presets: GenerationPreset[];
  activePresetId: string;
  setActivePreset: (id: string) => void;
  getActivePreset: () => GenerationPreset | undefined;
  upsertPreset: (preset: GenerationPreset) => void;
  removePreset: (id: string) => void;
}

export const useGenerationStore = create<GenerationState>()(
  persist(
    (set, get) => ({
      presets: BUILTIN_PRESETS,
      activePresetId: "balanced",

      setActivePreset: (id) => set({ activePresetId: id }),

      getActivePreset: () => {
        const { presets, activePresetId } = get();
        if (activePresetId === "none") return undefined;
        return presets.find((p) => p.id === activePresetId) || presets[0];
      },

      upsertPreset: (preset) =>
        set((st) => {
          const exists = st.presets.some((p) => p.id === preset.id);
          return {
            presets: exists
              ? st.presets.map((p) => (p.id === preset.id ? preset : p))
              : [...st.presets, preset],
          };
        }),

      removePreset: (id) =>
        set((st) => {
          const presets = st.presets.filter((p) => p.id !== id);
          return {
            presets,
            activePresetId: st.activePresetId === id ? (presets[0]?.id ?? "balanced") : st.activePresetId,
          };
        }),
    }),
    { name: "airp-generation-v1", version: 9, migrate: (persisted: unknown) => {
      const old = (persisted ?? {}) as Partial<GenerationState>;
      const presets = Array.isArray(old?.presets) ? old.presets : [];
      // 清除 dm-master + 旧 jailbreak 字段
      const cleaned = presets
        .filter((p: GenerationPreset & { jailbreak?: unknown }) => p?.id !== "dm-master")
        .map((p: GenerationPreset & { jailbreak?: unknown }): GenerationPreset => {
          const { jailbreak: _drop, ...rest } = p;
          const promptBlocks = Array.isArray(rest.promptBlocks)
            ? rest.promptBlocks
                .filter((b) => b && typeof b.id === "string" && typeof b.name === "string" && typeof b.content === "string")
                .map((b) => ({
                  ...b,
                  enabled: b.enabled !== false,
                  role: normalizePromptRole(b.role) ?? "system",
                  injection: normalizePromptInjection(b.injection),
                }))
            : undefined;
          return {
            ...rest,
            promptBlocks,
            replyMode: rest.replyMode === "native" ? "native" : undefined,
            source: rest.source?.format === "sillytavern-openai" ? rest.source : undefined,
          };
        });
      // 内置预设：缺失则补入；已存在时更新最新文案/输出风格，保留用户在高级设置里自定义调过的采样数值
      const v8BuiltinTemp: Record<string, number> = {
        balanced: 0.9,
        stable: 0.6,
        creative: 1.0,
        roleplay: 1.0,
        longform: 0.85,
        "player-control": 0.9,
      };
      for (const builtin of BUILTIN_PRESETS) {
        const idx = cleaned.findIndex((p: GenerationPreset) => p.id === builtin.id);
        if (idx === -1) {
          cleaned.push(builtin);
        } else if (builtin.isBuiltin) {
          const prev = cleaned[idx];
          const prevTempWasDefault =
            prev.temperature === v8BuiltinTemp[builtin.id] || prev.temperature === builtin.temperature;
          cleaned[idx] = {
            ...builtin,
            temperature:
              typeof prev.temperature === "number" && !prevTempWasDefault
                ? prev.temperature
                : builtin.temperature,
            topP: typeof prev.topP === "number" ? prev.topP : builtin.topP,
            topK: typeof prev.topK === "number" ? prev.topK : builtin.topK,
            minP: typeof prev.minP === "number" ? prev.minP : builtin.minP,
            presencePenalty:
              typeof prev.presencePenalty === "number" ? prev.presencePenalty : builtin.presencePenalty,
            frequencyPenalty:
              typeof prev.frequencyPenalty === "number" ? prev.frequencyPenalty : builtin.frequencyPenalty,
            maxTokens: typeof prev.maxTokens === "number" ? prev.maxTokens : builtin.maxTokens,
          };
        }
      }
      return { ...old, presets: cleaned } as GenerationState;
    } },
  ),
);
