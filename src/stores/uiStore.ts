import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { HotTropeId } from "@/lib/popularTropes";

export type ThemeMode = "dark" | "light" | "system";
export type MessageFontSize = "xs" | "sm" | "md" | "lg" | "xl";
export type OnboardingStep = 1 | 2 | 3 | 4 | 5 | 6 | 7;

/** 格式分析（章节/场景/对话推荐）执行模型设置：自动（用快速模型）/ 跟随当前模型 / 指定模型 / 关闭 */
export interface FormatModelConfig {
  mode: "auto" | "follow" | "custom" | "off";
  providerId?: string;
  model?: string;
}

/** 回复长度（简洁设置）：短 / 适中 / 长 */
export type ReplyLength = "short" | "medium" | "long";
/** 长故事整理策略（简洁设置）：自动整理 / 每次询问 / 关闭 */
export type AutoCompressMode = "auto" | "ask" | "off";

let toastTimer: ReturnType<typeof setTimeout> | null = null;

interface UIState {
  sidebarOpen: boolean;
  setSidebarOpen: (v: boolean) => void;
  settingsOpen: boolean;
  theme: ThemeMode;
  messageFontSize: MessageFontSize;
  webSearchOn: boolean;
  mcpActive: boolean;
  // 格式分析执行模型（章节/场景/对话推荐独立请求所用模型）
  formatModel: FormatModelConfig;
  setFormatModel: (c: FormatModelConfig) => void;
  // 叙事约束开关（插件设置页）：叙事防护 / 剧情推进
  narrativeGuardOn: boolean;
  setNarrativeGuardOn: (v: boolean) => void;
  progressionGuardOn: boolean;
  setProgressionGuardOn: (v: boolean) => void;
  // 角色群像（NPC 以自身利益为中心）
  ensembleGuardOn: boolean;
  setEnsembleGuardOn: (v: boolean) => void;
  // 角色后台进展（隐藏幕后进展注入正文生成，默认开启）
  hiddenProgressOn: boolean;
  setHiddenProgressOn: (v: boolean) => void;
  // 随机世界事件（插件设置页开关，默认关闭）：世界书条目按节奏随机注入剧情
  randomWorldEventOn: boolean;
  setRandomWorldEventOn: (v: boolean) => void;
  // 简洁参数底座（第 1 批只做数据与生效逻辑，界面在第 5 批）
  replyLength: ReplyLength;
  setReplyLength: (v: ReplyLength) => void;
  /** 剧情助手：一次控制 叙事防护 / 剧情推进 / 角色后台进展 三个开关（新装默认开） */
  storyAssistOn: boolean;
  setStoryAssistOn: (v: boolean) => void;
  /** 长故事整理策略：自动（95% 回复完成后整理）/ 每次询问 / 关闭 */
  autoCompress: AutoCompressMode;
  setAutoCompress: (v: AutoCompressMode) => void;
  /** 长故事提示条（85% 起显示，不拦截发送；不持久化） */
  longStoryHint: { sessionId: string } | null;
  setLongStoryHint: (p: { sessionId: string } | null) => void;
  toast: string | null;
  toastAction: "settings" | null;
  notify: (msg: string, action?: "settings" | null) => void;
  // Onboarding state
  appPhase: "onboarding" | "dialogue";
  onboardingStep: OnboardingStep;
  selectedWorldId: string | null;
  selectedWorldName: string | null;
  selectedTopicSchemeId: string | null;
  selectedTopicSchemeName: string | null;
  selectedMainEntryId: string | null;
  selectedMainEntryName: string | null;
  selectedStylePresetId: string | null;
  selectedStylePresetName: string | null;
  selectedMode: "novel" | "player" | "custom" | null;
  selectedCharacterId: string | null;
  selectedCharacterName: string | null;
  selectedScenarioId: string | null;
  selectedScenarioName: string | null;
  selectedTropeId: HotTropeId | null;
  selectedTropeName: string | null;
  // 玩家主角名（开局第 3 步输入，未填时兜底「主角」；选角色卡时自动带入可改）
  playerName: string;
  // 开局进入的频道 tab（全部/男频/女频），用于按频道区分开局文案
  onboardingAudience: "all" | "male" | "female";
  // 开局自动发送标记：开始冒险后由 OnboardingFlow 写入，useChat 加载完成后消费
  pendingOpeningMessage: string | null;
  // Existing methods
  toggleSidebar: () => void;
  setSettingsOpen: (v: boolean) => void;
  setTheme: (t: ThemeMode) => void;
  setMessageFontSize: (s: MessageFontSize) => void;
  setWebSearchOn: (v: boolean) => void;
  setMcpActive: (v: boolean) => void;
  effectiveTheme: () => "dark" | "light";
  // Onboarding methods
  setAppPhase: (phase: "onboarding" | "dialogue") => void;
  setOnboardingStep: (step: OnboardingStep) => void;
  setSelectedWorld: (id: string | null, name: string | null) => void;
  setSelectedTopicScheme: (id: string | null, name: string | null) => void;
  setSelectedMainEntry: (id: string | null, name: string | null) => void;
  setSelectedStylePreset: (id: string | null, name: string | null) => void;
  setSelectedMode: (mode: "novel" | "player" | "custom" | null) => void;
  setSelectedCharacter: (id: string | null, name: string | null) => void;
  setSelectedScenario: (id: string | null, name: string | null) => void;
  setSelectedTrope: (id: HotTropeId | null, name: string | null) => void;
  setPlayerName: (name: string) => void;
  setOnboardingAudience: (a: "all" | "male" | "female") => void;
  setPendingOpeningMessage: (msg: string | null) => void;
  resetOnboarding: () => void;
  // 长对话压缩：全局锁 + 阶段 + 自动确认框
  compressing: boolean;
  compressStage: "extracting" | "summarizing" | "";
  compressPrompt: {
    sessionId: string;
    count: number;
    estimatedTokens: number;
    windowCount: number;
    keptCount: number;
  } | null;
  compressPromptCallbacks: { onConfirm: () => void; onCancel: () => void } | null;
  lastCompressDeclineAt: number;
  setCompressing: (v: boolean) => void;
  setCompressStage: (s: "extracting" | "summarizing" | "") => void;
  setCompressPrompt: (p: UIState["compressPrompt"]) => void;
  setCompressPromptCallbacks: (c: UIState["compressPromptCallbacks"]) => void;
  markCompressDeclined: () => void;
  // AI 创建模式（角色/世界）：null = 未打开
  createMode: "character" | "world" | null;
  setCreateMode: (m: "character" | "world" | null) => void;
}

export const useUIStore = create<UIState>()(
  persist(
    (set, get) => ({
      sidebarOpen: false,
      settingsOpen: false,
      theme: "system",
      messageFontSize: "sm",
      webSearchOn: false,
      mcpActive: false,
      formatModel: { mode: "auto" },
      setFormatModel: (c) => set({ formatModel: c }),
      // 新装：剧情助手（叙事防护 + 剧情推进 + 角色后台进展）默认开启
      narrativeGuardOn: true,
      setNarrativeGuardOn: (v) => set((s) => ({ narrativeGuardOn: v, storyAssistOn: v || s.progressionGuardOn || s.hiddenProgressOn })),
      progressionGuardOn: true,
      setProgressionGuardOn: (v) => set((s) => ({ progressionGuardOn: v, storyAssistOn: s.narrativeGuardOn || v || s.hiddenProgressOn })),
      ensembleGuardOn: false,
      setEnsembleGuardOn: (v) => set({ ensembleGuardOn: v }),
      hiddenProgressOn: true,
      setHiddenProgressOn: (v) => set((s) => ({ hiddenProgressOn: v, storyAssistOn: s.narrativeGuardOn || s.progressionGuardOn || v })),
      randomWorldEventOn: false,
      setRandomWorldEventOn: (v) => set({ randomWorldEventOn: v }),
      replyLength: "medium",
      setReplyLength: (v) => set({ replyLength: v }),
      storyAssistOn: true,
      setStoryAssistOn: (v) =>
        set({
          storyAssistOn: v,
          // 一个开关同时写三个剧情插件
          narrativeGuardOn: v,
          progressionGuardOn: v,
          hiddenProgressOn: v,
        }),
      autoCompress: "auto",
      setAutoCompress: (v) => set({ autoCompress: v }),
      longStoryHint: null,
      setLongStoryHint: (p) => set({ longStoryHint: p }),
      toast: null,
      toastAction: null,
      notify: (msg, action) => {
        set({ toast: msg, toastAction: action ?? null });
        if (toastTimer) clearTimeout(toastTimer);
        toastTimer = setTimeout(() => set({ toast: null, toastAction: null }), 2200);
      },
      // Onboarding state defaults
      appPhase: "onboarding",
      onboardingStep: 1,
      selectedWorldId: null,
      selectedWorldName: null,
      selectedTopicSchemeId: null,
      selectedTopicSchemeName: null,
      selectedMainEntryId: null,
      selectedMainEntryName: null,
      selectedStylePresetId: null,
      selectedStylePresetName: null,
      selectedMode: null,
      selectedCharacterId: null,
      selectedCharacterName: null,
      selectedScenarioId: null,
      selectedScenarioName: null,
      selectedTropeId: null,
      selectedTropeName: null,
      playerName: "",
      onboardingAudience: "all",
      pendingOpeningMessage: null,
      // Existing methods
      setSidebarOpen: (v) => set({ sidebarOpen: v }),
      toggleSidebar: () => set((s) => ({ sidebarOpen: !s.sidebarOpen })),
      setSettingsOpen: (v) => set({ settingsOpen: v }),
      setTheme: (t) => set({ theme: t }),
      setMessageFontSize: (s) => set({ messageFontSize: s }),
      setWebSearchOn: (v: boolean) => set({ webSearchOn: v }),
      setMcpActive: (v: boolean) => set({ mcpActive: v }),
      effectiveTheme: () => {
        const t = get().theme;
        if (t === "system") {
          return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
        }
        return t;
      },
      // Onboarding methods
      setAppPhase: (phase) => set({ appPhase: phase }),
      setOnboardingStep: (step) => set({ onboardingStep: step }),
      setSelectedWorld: (id, name) => set({ selectedWorldId: id, selectedWorldName: name }),
      setSelectedTopicScheme: (id, name) => set({ selectedTopicSchemeId: id, selectedTopicSchemeName: name }),
      setSelectedMainEntry: (id, name) => set({ selectedMainEntryId: id, selectedMainEntryName: name }),
      setSelectedStylePreset: (id, name) => set({ selectedStylePresetId: id, selectedStylePresetName: name }),
      setSelectedMode: (mode) => set({ selectedMode: mode }),
      setSelectedCharacter: (id, name) => set({ selectedCharacterId: id, selectedCharacterName: name }),
      setSelectedScenario: (id, name) => set({ selectedScenarioId: id, selectedScenarioName: name }),
      setSelectedTrope: (id, name) => set({ selectedTropeId: id, selectedTropeName: name }),
      setPlayerName: (name) => set({ playerName: name }),
      setOnboardingAudience: (a) => set({ onboardingAudience: a }),
      setPendingOpeningMessage: (msg) => set({ pendingOpeningMessage: msg }),
      resetOnboarding: () =>
        set({
          onboardingStep: 1,
          selectedWorldId: null,
          selectedWorldName: null,
          selectedTopicSchemeId: null,
          selectedTopicSchemeName: null,
          selectedMainEntryId: null,
          selectedMainEntryName: null,
          selectedStylePresetId: null,
          selectedStylePresetName: null,
          selectedMode: null,
          selectedCharacterId: null,
          selectedCharacterName: null,
          selectedScenarioId: null,
          selectedScenarioName: null,
          selectedTropeId: null,
          selectedTropeName: null,
          playerName: "",
          pendingOpeningMessage: null,
        }),
      // 长对话压缩状态（不持久化）
      compressing: false,
      compressStage: "",
      compressPrompt: null,
      compressPromptCallbacks: null,
      lastCompressDeclineAt: 0,
      setCompressing: (v) => set({ compressing: v }),
      setCompressStage: (s) => set({ compressStage: s }),
      setCompressPrompt: (p) => set({ compressPrompt: p }),
      setCompressPromptCallbacks: (c) => set({ compressPromptCallbacks: c }),
      markCompressDeclined: () => set({ lastCompressDeclineAt: Date.now() }),
      // AI 创建模式（不持久化）
      createMode: null,
      setCreateMode: (m) => set({ createMode: m }),
    }),
    {
      name: "airp-ui-v3",
      version: 1,
      // 仅持久化用户偏好,不持久化开局流程状态
      // appPhase/onboardingStep/selected* 每次启动由 AppShell 根据有无活跃会话重新判定
      partialize: (s) => ({
        sidebarOpen: s.sidebarOpen,
        theme: s.theme,
        messageFontSize: s.messageFontSize,
        webSearchOn: s.webSearchOn,
        mcpActive: s.mcpActive,
        formatModel: s.formatModel,
        narrativeGuardOn: s.narrativeGuardOn,
        progressionGuardOn: s.progressionGuardOn,
        ensembleGuardOn: s.ensembleGuardOn,
        hiddenProgressOn: s.hiddenProgressOn,
        randomWorldEventOn: s.randomWorldEventOn,
        replyLength: s.replyLength,
        storyAssistOn: s.storyAssistOn,
        autoCompress: s.autoCompress,
      }),
      /**
       * v0 → v1 迁移（老用户，规范 UI1-6）：
       * - 新增 storyAssistOn：**不修改**用户原有的三个剧情插件开关，
       *   取值 = "narrativeGuardOn / progressionGuardOn / hiddenProgressOn 任一为 true"；
       * - 其余字段（含 formatModel）老用户已有持久化值，一律不动。
       * 新装（没有持久化数据）直接用 state 默认值：三个开关 + storyAssistOn = true、formatModel = auto。
       */
      migrate: (persisted, version) => {
        const state = { ...((persisted ?? {}) as Partial<UIState>) };
        if (version < 1 && typeof state.storyAssistOn !== "boolean") {
          state.storyAssistOn = !!(state.narrativeGuardOn || state.progressionGuardOn || state.hiddenProgressOn);
        }
        return state as UIState;
      },
      // 旧版本曾持久化 settingsOpen；恢复时强制关闭，避免启动直接弹设置面板
      merge: (persisted, current) => ({
        ...current,
        ...((persisted ?? {}) as Partial<UIState>),
        settingsOpen: false,
        // 长故事提示条是运行时状态，不从持久化恢复
        longStoryHint: null,
        compressing: false,
        compressPrompt: null,
        compressPromptCallbacks: null,
      }),
    },
  ),
);
