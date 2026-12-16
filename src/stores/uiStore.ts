import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { HotTropeId } from "@/lib/popularTropes";
import type { ProviderType, ThinkingLevel } from "@/types";
import { THINKING_LEVELS } from "@/types";
import { routeWithHero } from "@/lib/motion/heroTransition";
import type { MotionPref } from "@/lib/motion/motionPref";
import type { HeroIntroInfo } from "@/lib/protagonistInfo";

export type ThemeMode = "dark" | "light" | "system";
export type MessageFontSize = "xs" | "sm" | "md" | "lg" | "xl";
/** 正文字体：默认跟随本机系统字体；衬线/楷体仅在系统装有对应字体时生效 */
export type ReaderFont = "system" | "serif" | "kai";
export type OnboardingStep = 1 | 2 | 3 | 4 | 5 | 6 | 7;

/** 界面模式（规范 UI2-1）：simple=新外壳 / classic=原界面。新装 simple，老用户 simple + 一次提示 */
export type UIMode = "simple" | "classic";

/** 连接页入口（规范 UI2-3/UI2-4/UI2-5）：决定返回位置与成功按钮文案 */
export type ConnectFrom = "first" | "later" | "settings" | "chat";
export interface ConnectRequest {
  from: ConnectFrom;
  /** 指定服务商（设置页“添加”/错误卡片“重新填写密钥”时直接进入第二屏） */
  presetType?: ProviderType;
  /** 重新填写密钥：第二屏提示重新粘贴一次 */
  rekey?: boolean;
}

/** 简洁模式路由（规范 UI3-1）：与经典模式的 appPhase 互不影响，不持久化 */
export type SimpleRoute = "connect" | "home" | "quickstart" | "chat" | "settings" | "library";

/** 简洁设置内部页面（规范 UI5-1/5-4/5-5/5-6）：main=四组简洁设置 / advanced=高级设置 / help=使用指南 / sync=云同步向导 */
export type SettingsView = "main" | "advanced" | "help" | "sync";

/** 格式分析（章节/场景/对话推荐）执行模型设置：自动（用快速模型）/ 跟随当前模型 / 指定模型 / 关闭 */
export interface FormatModelConfig {
  mode: "auto" | "follow" | "custom" | "off";
  providerId?: string;
  model?: string;
}

/** 回复长度（简洁设置）：短 / 适中 / 长 */
export type ReplyLength = "short" | "medium" | "long";
/** 创作风格（简洁设置）：auto = 按故事题材自动匹配；其余三档覆盖温度与 Top P */
export type Creativity = "auto" | "stable" | "balanced" | "creative";
/** 长故事整理策略（简洁设置）：自动整理 / 每次询问 / 关闭 */
export type AutoCompressMode = "hint" | "off";

/** N4a：整理提示的三种来由（同时满足多条只显示最后一条） */
export type CompressHintKind = "arc" | "long" | "full";

let toastTimer: ReturnType<typeof setTimeout> | null = null;

interface UIState {
  sidebarOpen: boolean;
  setSidebarOpen: (v: boolean) => void;
  settingsOpen: boolean;
  theme: ThemeMode;
  messageFontSize: MessageFontSize;
  readerFont: ReaderFont;
  webSearchOn: boolean;
  mcpActive: boolean;
  // 格式分析执行模型（章节/场景/对话推荐独立请求所用模型）
  formatModel: FormatModelConfig;
  setFormatModel: (c: FormatModelConfig) => void;
  // 剧情（增强功能）：叙事节奏 / 人物 / 世界事件（0.3.6 叙事导演）
  pacingOn: boolean;
  setPacingOn: (v: boolean) => void;
  /** 人物：关系记账、让步检测与议程（N2 起生效，先存开关） */
  peopleOn: boolean;
  setPeopleOn: (v: boolean) => void;
  // 角色后台进展（隐藏幕后进展注入正文生成，默认开启）
  hiddenProgressOn: boolean;
  setHiddenProgressOn: (v: boolean) => void;
  // 随机世界事件（插件设置页开关，默认关闭）：世界书条目按节奏随机注入剧情
  randomWorldEventOn: boolean;
  setRandomWorldEventOn: (v: boolean) => void;
  // 简洁参数底座（第 1 批只做数据与生效逻辑，界面在第 5 批）
  replyLength: ReplyLength;
  setReplyLength: (v: ReplyLength) => void;
  /** 创作风格：只覆盖温度与 Top P，不改变故事绑定的文风视角（默认平衡） */
  creativity: Creativity;
  setCreativity: (v: Creativity) => void;
  /** 新建故事与对话的默认思考档位（默认低） */
  defaultThinkingLevel: ThinkingLevel;
  setDefaultThinkingLevel: (v: ThinkingLevel) => void;
  /** 剧情助手：一次控制 叙事防护 / 剧情推进 / 角色后台进展 三个开关（新装默认开） */
  storyAssistOn: boolean;
  setStoryAssistOn: (v: boolean) => void;
  /** 长故事整理策略：提示 / 关闭（不再自动整理） */
  autoCompress: AutoCompressMode;
  setAutoCompress: (v: AutoCompressMode) => void;
  /** 长故事提示条（N4a：按来由分三种文案，不拦截发送；不持久化） */
  longStoryHint: { sessionId: string; kind: CompressHintKind } | null;
  setLongStoryHint: (p: { sessionId: string; kind: CompressHintKind } | null) => void;
  toast: string | null;
  /** 每次 notify 自增：让提示条能分清「换了一条」还是「还是那条」 */
  toastId: number;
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
  // 新开局主角概念提示框（内存态，不持久化；玩家确认缩回右上角书本后清空）
  pendingHeroIntro: HeroIntroInfo | null;
  // Existing methods
  toggleSidebar: () => void;
  setSettingsOpen: (v: boolean) => void;
  setTheme: (t: ThemeMode) => void;
  setMessageFontSize: (s: MessageFontSize) => void;
  setReaderFont: (f: ReaderFont) => void;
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
  setPendingHeroIntro: (info: HeroIntroInfo | null) => void;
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
  // ===== 第 2 批：界面模式与连接流程（规范 UI2-1/UI2-4） =====
  /** 界面模式：simple=新外壳 / classic=原界面 */
  uiMode: UIMode;
  setUiMode: (m: UIMode) => void;
  /** 老用户升级提示（提示弹窗第 5 批实现，本批只记录字段） */
  showModeIntro: boolean;
  setShowModeIntro: (v: boolean) => void;
  /** 点过“先逛逛”：启动不再强制显示连接页（不持久化重置，跟随用户选择） */
  connectSkipped: boolean;
  setConnectSkipped: (v: boolean) => void;
  /** “需要 AI”统一引导的底部弹窗（不持久化） */
  needConnectOpen: boolean;
  setNeedConnectOpen: (v: boolean) => void;
  /** 连接页弹层请求（不持久化）：null = 关闭 */
  connectRequest: ConnectRequest | null;
  openConnect: (req: ConnectRequest) => void;
  closeConnect: () => void;
  /** 点“开始故事”被引导进连接页：成功后自动继续开局（不持久化） */
  connectPendingStart: boolean;
  setConnectPendingStart: (v: boolean) => void;
  /** 连接成功时间戳：useChat 监听它重试被拦下的开局消息（不持久化） */
  connectSucceededAt: number;
  markConnectSucceeded: () => void;
  /** ===== 第 3 批：简洁模式路由（规范 UI3-1，不持久化） ===== */
  /** 当前页面：connect/home/quickstart/chat/settings/library */
  simpleRoute: SimpleRoute;
  setSimpleRoute: (r: SimpleRoute) => void;
  /** M2b：打开故事时是否播“卡片展开成对话页”的共享元素过渡 */
  motionHero: boolean;
  setMotionHero: (v: boolean) => void;
  /** M5-3：动画强度（跟随系统 / 减少 / 完整），持久化 */
  motionPref: MotionPref;
  setMotionPref: (v: MotionPref) => void;
  /** UI6-7：Ctrl+K 打开书架搜索的请求序号（不持久化；递增触发书架聚焦搜索框） */
  shelfSearchRequest: number;
  requestShelfSearch: () => void;
  /** 素材库默认标签页（从“我的世界”卡片进入时是 world） */
  libraryTab: "character" | "world";
  setLibraryTab: (t: "character" | "world") => void;
  /** ===== 第 5 批：简洁设置（规范 UI5-1/5-4/5-5/5-6） ===== */
  /** 简洁设置内部页面 */
  settingsView: SettingsView;
  setSettingsView: (v: SettingsView) => void;
  /** 打开设置前所在的页面（返回时回到这里） */
  settingsReturn: SimpleRoute;
  /** ===== 第 6 批：首次进入对话页的 3 步引导（规范 UI6-2） ===== */
  chatTipsSeen: boolean;
  /** 高级设置顶部的说明只在首次进入时显示，点「知道了」后不再出现 */
  advNoteSeen: boolean;
  setChatTipsSeen: (v: boolean) => void;
  setAdvNoteSeen: (v: boolean) => void;
  /** 从指定页面打开简洁设置（置于 settingsOpen 之前，保证返回页正确） */
  openSettings: (from: SimpleRoute) => void;
  closeSettings: () => void;
}

/**
 * 持久化迁移（独立导出便于单测；zustand v5 不再在 hook 上暴露 persist 选项）。
 * v0→v1：storyAssistOn 由三个旧开关推导；v1→v2：老用户默认简洁界面；
 * v2→v3：叙事节奏 / 人物 / 世界事件替换旧三个插件开关；
 * v3→v4（N4a）：autoCompress 的 auto / ask 都变成 hint。
 */
export function migrateUIState(persisted: unknown, version: number): UIState {
  const state = { ...((persisted ?? {}) as Partial<UIState>) };
  // 旧版本才有这三个键（0.3.6 起删除），迁移时要读它们
  const legacy = state as unknown as {
    narrativeGuardOn?: boolean;
    progressionGuardOn?: boolean;
    hiddenProgressOn?: boolean;
  };
  if (version < 1 && typeof state.storyAssistOn !== "boolean") {
    state.storyAssistOn = !!(legacy.narrativeGuardOn || legacy.progressionGuardOn || legacy.hiddenProgressOn);
  }
  if (version < 2 && typeof state.uiMode !== "string") {
    state.uiMode = "simple";
    state.showModeIntro = true;
  }
  if (version < 3) {
    if (typeof state.pacingOn !== "boolean") {
      state.pacingOn = state.storyAssistOn !== false;
    }
    if (typeof state.peopleOn !== "boolean") state.peopleOn = true;
    delete (state as Record<string, unknown>).narrativeGuardOn;
    delete (state as Record<string, unknown>).progressionGuardOn;
    delete (state as Record<string, unknown>).ensembleGuardOn;
  }
  if (version < 4) {
    const legacyMode = (state as { autoCompress?: unknown }).autoCompress;
    state.autoCompress = legacyMode === "off" ? "off" : "hint";
  }
  if (version < 5 || !THINKING_LEVELS.includes(state.defaultThinkingLevel as ThinkingLevel)) {
    state.defaultThinkingLevel = "low";
  }
  if (version < 5) {
    // 旧版默认值 balanced 升级为 auto（按故事题材自动匹配）；显式选过 stable / creative 的保留
    const prevCreativity = state.creativity as string | undefined;
    if (!prevCreativity || prevCreativity === "balanced") {
      state.creativity = "auto";
    }
  }
  return state as UIState;
}

export const useUIStore = create<UIState>()(
  persist(
    (set, get) => ({
      sidebarOpen: false,
      settingsOpen: false,
      theme: "system",
      messageFontSize: "sm",
      readerFont: "system",
      webSearchOn: false,
      mcpActive: false,
      formatModel: { mode: "auto" },
      setFormatModel: (c) => set({ formatModel: c }),
      // 新装：剧情（叙事节奏 + 人物）与角色后台进展默认开启
      pacingOn: true,
      setPacingOn: (v) => set((s) => ({ pacingOn: v, storyAssistOn: v || s.peopleOn || s.hiddenProgressOn })),
      peopleOn: true,
      setPeopleOn: (v) => set((s) => ({ peopleOn: v, storyAssistOn: s.pacingOn || v || s.hiddenProgressOn })),
      hiddenProgressOn: true,
      setHiddenProgressOn: (v) => set((s) => ({ hiddenProgressOn: v, storyAssistOn: s.pacingOn || s.peopleOn || v })),
      randomWorldEventOn: false,
      setRandomWorldEventOn: (v) => set({ randomWorldEventOn: v }),
      replyLength: "medium",
      setReplyLength: (v) => set({ replyLength: v }),
      creativity: "auto",
      setCreativity: (v) => set({ creativity: v }),
      defaultThinkingLevel: "low",
      setDefaultThinkingLevel: (v) => set({ defaultThinkingLevel: v }),
      storyAssistOn: true,
      setStoryAssistOn: (v) =>
        set({
          storyAssistOn: v,
          // 一个开关同时写「叙事节奏」「人物与关系」与「场景暗线」
          pacingOn: v,
          peopleOn: v,
          hiddenProgressOn: v,
        }),
      autoCompress: "hint",
      setAutoCompress: (v) => set({ autoCompress: v }),
      longStoryHint: null,
      setLongStoryHint: (p) => set({ longStoryHint: p }),
      pendingHeroIntro: null,
      setPendingHeroIntro: (info) => set({ pendingHeroIntro: info }),
      toast: null,
      toastId: 0,
      toastAction: null,
      notify: (msg, action) => {
        set((s) => ({ toast: msg, toastId: s.toastId + 1, toastAction: action ?? null }));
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
      setReaderFont: (f) => set({ readerFont: f }),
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
      // ===== 第 2 批：界面模式与连接流程 =====
      // 新装默认简洁界面（规划 §14 决策）
      uiMode: "simple",
      setUiMode: (m) => set({ uiMode: m }),
      // 新装不弹升级提示（showModeIntro 只给 migrate 出来的老用户）
      showModeIntro: false,
      setShowModeIntro: (v) => set({ showModeIntro: v }),
      connectSkipped: false,
      setConnectSkipped: (v) => set({ connectSkipped: v }),
      needConnectOpen: false,
      setNeedConnectOpen: (v) => set({ needConnectOpen: v }),
      connectRequest: null,
      openConnect: (req) => set({ connectRequest: req, needConnectOpen: false }),
      closeConnect: () => set({ connectRequest: null }),
      connectPendingStart: false,
      setConnectPendingStart: (v) => set({ connectPendingStart: v }),
      connectSucceededAt: 0,
      markConnectSucceeded: () => set({ connectSucceededAt: Date.now() }),
      // ===== 第 3 批：简洁模式路由（不持久化；启动时由 AppShell 判定） =====
      simpleRoute: "home",
      // 书架 → 对话页走共享元素过渡；不支持的设备自动退回普通转场
      motionHero: true,
      setMotionHero: (v) => set({ motionHero: v }),
      motionPref: "system",
      setMotionPref: (v) => set({ motionPref: v }),
      setSimpleRoute: (r) =>
        // 只改两个入口（书架卡片 / 侧栏最近）的“展开”和对话页返回的“收回”，
        // 其余路由照旧走 M2a；路线本身仍由 set 同步决定，这里只是可能多一层动画
        void routeWithHero(get, r, () => set({ simpleRoute: r })),
      shelfSearchRequest: 0,
      requestShelfSearch: () => set((s) => ({ shelfSearchRequest: s.shelfSearchRequest + 1 })),
      libraryTab: "character",
      setLibraryTab: (t) => set({ libraryTab: t }),
      // ===== 第 5 批：简洁设置（内部页面与返回页均不持久化） =====
      settingsView: "main",
      setSettingsView: (v) => set({ settingsView: v }),
      settingsReturn: "home",
      chatTipsSeen: false,
      advNoteSeen: false,
      setChatTipsSeen: (v) => set({ chatTipsSeen: v }),
      setAdvNoteSeen: (v) => set({ advNoteSeen: v }),
      openSettings: (from) =>
        set({
          settingsReturn: from === "settings" ? "home" : from,
          settingsView: "main",
          settingsOpen: true,
          simpleRoute: "settings",
        }),
      closeSettings: () =>
        set((s) => ({
          settingsOpen: false,
          settingsView: "main",
          simpleRoute: s.uiMode === "simple" ? (s.settingsReturn === "settings" ? "home" : s.settingsReturn) : s.simpleRoute,
        })),
    }),
    {
      name: "airp-ui-v3",
      version: 5,
      // 仅持久化用户偏好,不持久化开局流程状态
      // appPhase/onboardingStep/selected* 每次启动由 AppShell 根据有无活跃会话重新判定
      partialize: (s) => ({
        sidebarOpen: s.sidebarOpen,
        theme: s.theme,
        messageFontSize: s.messageFontSize,
        readerFont: s.readerFont,
        webSearchOn: s.webSearchOn,
        mcpActive: s.mcpActive,
        formatModel: s.formatModel,
        pacingOn: s.pacingOn,
        peopleOn: s.peopleOn,
        hiddenProgressOn: s.hiddenProgressOn,
        randomWorldEventOn: s.randomWorldEventOn,
        replyLength: s.replyLength,
        creativity: s.creativity,
        defaultThinkingLevel: s.defaultThinkingLevel,
        storyAssistOn: s.storyAssistOn,
        autoCompress: s.autoCompress,
        // 第 2 批（规范 UI2-1）：界面模式与连接引导字段
        uiMode: s.uiMode,
        motionHero: s.motionHero,
        motionPref: s.motionPref,
        showModeIntro: s.showModeIntro,
        connectSkipped: s.connectSkipped,
        chatTipsSeen: s.chatTipsSeen,
        advNoteSeen: s.advNoteSeen,
      }),
      /**
       * v0 → v1 迁移（老用户，规范 UI1-6）：
       * - 新增 storyAssistOn：**不修改**用户原有的三个剧情插件开关，
       *   取值 = "narrativeGuardOn / progressionGuardOn / hiddenProgressOn 任一为 true"；
       * - 其余字段（含 formatModel）老用户已有持久化值，一律不动。
       * v1 → v2 迁移（规范 UI2-1）：
       * - 老用户（有持久化数据但没有 uiMode 字段）默认简洁界面（uiMode="simple"）
       *   且记录一次升级提示（showModeIntro=true，提示弹窗第 5 批实现）；
       * - 新装（没有持久化数据）走 state 默认值：simple + showModeIntro=false。
       * v2 → v3 迁移（0.3.6 叙事导演）：
       * - 旧的叙事防护 / 剧情推进 / 角色群像三个开关删掉，换成「叙事节奏 / 人物 / 世界事件」；
       * - 叙事节奏沿用旧「剧情助手」的取值，人物默认开，旧键一并丢弃。
       * v3 → v4 迁移（N4a 整理只提示）：
       * - autoCompress 从 auto / ask / off 三态改成 hint / off 两态，auto 与 ask 都变成「提示」。
       */
      migrate: (persisted, version) => migrateUIState(persisted, version),
      // 旧版本曾持久化 settingsOpen；恢复时强制关闭，避免启动直接弹设置面板
      merge: (persisted, current) => ({
        ...current,
        ...((persisted ?? {}) as Partial<UIState>),
        settingsOpen: false,
        // 长故事提示条是运行时状态，不从持久化恢复
        longStoryHint: null,
        pendingHeroIntro: null,
        compressing: false,
        compressPrompt: null,
        compressPromptCallbacks: null,
      }),
    },
  ),
);

/**
 * “需要 AI 才能继续”的统一出口（规范 UI2-4）：
 * - 简洁模式下 getSendBlocker 返回“未配置服务”时不再弹 toast，
 *   改为打开底部引导弹窗（文案见 AppShell 的 needConnect sheet）；
 * - 其余情况（锁定、缺地址、缺密钥等）维持原有 toast 行为。
 *
 * 使用方：useChat.blockSend（发送/重写/重新生成）、CreateModeView（AI 创建角色/世界）、
 * contextCompress（整理新卷）——所有“需要 AI”的入口统一走这里。
 */
export function surfaceAiBlocker(reason: string | null | undefined): void {
  if (!reason) return;
  const ui = useUIStore.getState();
  if (ui.uiMode === "simple" && reason.includes("未配置")) {
    ui.setNeedConnectOpen(true);
    return;
  }
  if (ui.uiMode === "simple") {
    if (reason.includes("API Key") || reason.includes("密钥")) {
      ui.notify("密钥没填完整，去设置里补一下", "settings");
      return;
    }
    if (reason.includes("已停用")) {
      ui.notify("这个 AI 服务被停用了，去设置里重新打开", "settings");
      return;
    }
    if (reason.includes("API 地址")) {
      ui.notify("这个 AI 服务还差一个地址，去设置里补一下", "settings");
      return;
    }
    if (reason.includes("未选择模型")) {
      ui.notify("还没有选好模型，去设置里选一个", "settings");
      return;
    }
    if (reason.includes("整理锁定") || reason.includes("只读")) {
      ui.notify("这一卷已经归档了，去最新一卷继续写");
      return;
    }
  }
  ui.notify(reason, "settings");
}
