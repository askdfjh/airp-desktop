// U1 回归快照用的固定输入：三种旧会话（冒险 / 空白 / 空白+排版）共用同一份历史、规则书、文风与界面开关。
// 只在 node 测试里用：先塞一个内存版 localStorage，再灌 zustand store，最后调 buildApiMessageList。
const mem = new Map();
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => mem.set(k, String(v)),
  removeItem: (k) => mem.delete(k),
  clear: () => mem.clear(),
  key: (i) => [...mem.keys()][i] ?? null,
  get length() {
    return mem.size;
  },
};

const BOOK = {
  id: "book-fixture",
  name: "测试规则书",
  theme: "仙侠",
  description: "测试用规则书",
  tags: [],
  isActive: true,
  isBuiltin: false,
  violationWords: [],
  createdAt: 1,
  updatedAt: 1,
  entries: [
    {
      id: "entry-const",
      uid: 1,
      category: "设定",
      title: "世界基本法则",
      key: [],
      content: "此界修行分炼气、筑基、金丹三层。",
      constant: true,
      selective: false,
      order: 1,
      position: "system",
      insertionDepth: 0,
      disable: false,
      createdAt: 1,
      updatedAt: 1,
    },
    {
      id: "entry-key",
      uid: 2,
      category: "地名",
      title: "青云山",
      key: ["青云山", "山门"],
      content: "青云山高三千丈，山门在云海之上。",
      constant: false,
      selective: false,
      order: 2,
      position: "situation",
      insertionDepth: 0,
      disable: false,
      createdAt: 1,
      updatedAt: 1,
    },
  ],
};

const PRESET = {
  id: "preset-fixture",
  name: "测试文风",
  description: "测试用文风",
  temperature: 0.8,
  topP: 0.9,
  topK: 0,
  minP: 0,
  presencePenalty: 0,
  frequencyPenalty: 0,
  maxTokens: 2048,
  outputStyle: "冷静克制，短句为主。",
  promptBlocks: [
    { id: "block-1", content: "旁白多用环境描写。", enabled: true },
    { id: "block-2", content: "这条是关掉的。", enabled: false },
  ],
};

const HISTORY = [
  {
    id: "m1",
    sessionId: "sess",
    role: "user",
    content: "我去青云山找师父。",
    createdAt: 10,
  },
  {
    id: "m2",
    sessionId: "sess",
    role: "assistant",
    content: "山门在云海之上，你踏上石阶。",
    sceneAnalysis: JSON.stringify({
      location: "青云山石阶",
      time: "清晨",
      characters: "我、守门弟子",
      cause: "寻师",
      hiddenProgress: "守门弟子已通报内门",
    }),
    createdAt: 11,
  },
  {
    id: "m3",
    sessionId: "sess",
    role: "user",
    content: "守门弟子让我等着。",
    createdAt: 12,
  },
];

const SESSIONS = {
  adventure: {
    id: "sess-adventure",
    title: "冒险会话",
    systemPrompt: "你是故事叙述者。",
    providerId: "p",
    model: "m",
    thinkingEnabled: false,
    createdAt: 1,
    updatedAt: 2,
    kind: "adventure",
    stylePresetId: "preset-fixture",
    genre: "仙侠",
    sessionEntries: [
      { id: "e1", title: "临时地名", key: ["山门"], content: "山门有九十九级台阶。", createdAt: 1 },
      { id: "e2", title: "临时人物", key: ["守门弟子"], content: "守门弟子姓周。", createdAt: 2 },
    ],
  },
  blank: {
    id: "sess-blank",
    title: "空白会话",
    systemPrompt: "",
    providerId: "p",
    model: "m",
    thinkingEnabled: false,
    createdAt: 1,
    updatedAt: 2,
    kind: "blank",
    formatEnabled: false,
  },
  blankFormat: {
    id: "sess-blank-format",
    title: "空白+排版",
    systemPrompt: "",
    providerId: "p",
    model: "m",
    thinkingEnabled: false,
    createdAt: 1,
    updatedAt: 2,
    kind: "blank",
    formatEnabled: true,
  },
  // 0.3.5 起的新形态：故事带底座、文风设成空白
  adventureBlankStyle: {
    id: "sess-adventure-blank-style",
    title: "冒险·文风空白",
    systemPrompt: "你是故事叙述者。",
    providerId: "p",
    model: "m",
    thinkingEnabled: false,
    createdAt: 1,
    updatedAt: 2,
    kind: "adventure",
    worldBookId: "book-fixture",
    stylePresetId: "blank",
    genre: "仙侠",
  },
  // 聊天挂上底座（U4 入口；这里先验请求）
  chatWithBase: {
    id: "sess-chat-with-base",
    title: "聊天·挂底座",
    systemPrompt: "",
    providerId: "p",
    model: "m",
    thinkingEnabled: false,
    createdAt: 1,
    updatedAt: 2,
    kind: "blank",
    worldBookId: "book-fixture",
    stylePresetId: "blank",
    formatEnabled: false,
  },
};

const CASES = ["adventure", "blank", "blankFormat", "adventureBlankStyle", "chatWithBase"];

async function seedStores(caseName) {
  const { useSessionStore } = await import("../../src/stores/sessionStore.ts");
  const { useUIStore } = await import("../../src/stores/uiStore.ts");
  const { useGenerationStore } = await import("../../src/stores/generationStore.ts");
  const session = SESSIONS[caseName];
  useSessionStore.setState({
    sessions: [session],
    activeSessionId: session.id,
    messages: {},
  });
  useUIStore.setState({
    webSearchOn: false,
    replyLength: "long",
    pacingOn: true,
    peopleOn: true,
    hiddenProgressOn: true,
    uiMode: "simple",
  });
  useGenerationStore.setState({ presets: [PRESET] });
  return session;
}

/** 生成一次请求的 messages 列表（三种会话结构一致，只有会话字段不同） */
export async function buildFor(caseName, extra = {}) {
  const { buildApiMessageList } = await import("../../src/services/apiMessageBuilder.ts");
  const session = await seedStores(caseName);
  return buildApiMessageList({
    sessionId: session.id,
    history: HISTORY,
    lastUserContent: "我抬头看山门。",
    fallbackSession: session,
    activeWorldBook: BOOK,
    activeGenPreset: undefined,
    activeInjections: ["注入词：只用第二人称。"],
    sessionCards: [],
    sessionStates: [],
    stageState: null,
    parentMessages: [],
    worldEventLine: "山巅传来钟声。",
    antiRepeat: true,
    onSystem: undefined,
    ...extra,
  });
}

export { CASES, SESSIONS, HISTORY, BOOK, PRESET };
