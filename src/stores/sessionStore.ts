import { create } from "zustand";
import type { PeopleState, Session, SessionEntry, StoryArc, ThinkingLevel } from "@/types";
import { normalizeThinkingLevel } from "@/lib/thinkingParams";
import { storyGroupKey, storyVolumeNo } from "@/lib/storyGroups";
import { branchSessionFields, findDuplicateVolumeFixes, inheritWorldBookIdOf } from "@/lib/branchSession";
import { continuationStoryArc } from "@/lib/storyArc";
import { defaultPacing, normalizePacing, type PacingState } from "@/lib/pacing";
import { sessionProfile } from "@/lib/sessionProfile";
import { useUIStore } from "./uiStore";
import { useProviderStore } from "./providerStore";
import {
  loadSessions, insertSession, deleteSession, deleteAllSessions, updateSession,
  loadTrashedSessions, restoreSession as restoreSessionDb,
  purgeSession as purgeSessionDb, purgeExpiredTrash,
  createBranchSession,
  loadSessionHeavyFields,
  loadFavorites, addFavorite as addFavoriteDb,
  removeFavorite as removeFavoriteDb, searchMessages as searchMessagesDb,
  loadSessionCharacterCards, duplicateCharacterCard, insertMessage, copyStageState, loadMessages,
  type Favorite, type SearchResult,
} from "@/lib/db";
import { appendPeopleLog, cleanGenericPeopleWithCards, emptyPeople, filterBaselineCards, normalizePeople } from "@/lib/people";

/** 会话大字段加载任务缓存：同一会话并发/重复调用只发一次请求 */
const hydrateTasks = new Map<string, Promise<void>>();

/** 懒加载会话大字段（摘要/档案/索引/临时条目）并合并回 store；父卷也要加载（续集注入会用到上卷档案） */
function hydrateSessionHeavyFields(
  id: string,
  get: () => SessionState,
  set: (fn: (st: SessionState) => Partial<SessionState>) => void,
): Promise<void> {
  const cached = hydrateTasks.get(id);
  if (cached) return cached;
  const task = (async () => {
    const fields = await loadSessionHeavyFields(id);
    if (fields) {
      set((st) => ({
        sessions: st.sessions.map((s) => (s.id === id ? { ...s, ...fields } : s)),
      }));
    }
    const s = get().sessions.find((x) => x.id === id);
    if (s?.parentId) {
      await hydrateSessionHeavyFields(s.parentId, get, set);
    }
  })().catch((e) => {
    // 失败不缓存：否则该会话永远不会再重试加载
    hydrateTasks.delete(id);
    console.error("[db] loadSessionHeavyFields failed:", e);
  });
  hydrateTasks.set(id, task);
  return task;
}

/** 每个会话上一次非 off 的档位：点按开关切回时用（只在本次运行内有效，记不住就用 auto） */
const lastThinkingLevel = new Map<string, ThinkingLevel>();

interface SessionState {
  sessions: Session[];
  trash: Session[];
  activeId: string | null;
  loaded: boolean;
  favorites: Favorite[];
  searchQuery: string;
  searchResults: SearchResult[];
  searching: boolean;
  targetMessageId: string | null;
  targetKeyword: string | null;
  add: (s: Session) => void;
  remove: (id: string) => { ok: boolean; reason?: string };
  removeAll: () => void;
  /** 仅移除内存中的会话（不回写数据库；续集创建失败回滚用），可指定恢复的 activeId */
  removeLocal: (id: string, restoreActiveId?: string) => void;
  rename: (id: string, title: string) => void;
  setActive: (id: string) => void;
  updateTimestamp: (id: string) => void;
  updateSessionModel: (id: string, providerId: string, model: string, thinkingSupported?: boolean) => void;
  /** 切换会话格式类型：blank(空白对话) ↔ adventure(冒险格式：章节/场景/文风) */
  setSessionKind: (id: string, kind: "blank" | "adventure") => void;
  /** 空白会话的格式开关：仅启用格式分析（章节/场景/推荐），不改变内容注入（保持空白） */
  setFormatEnabled: (id: string, enabled: boolean) => void;
  favorite: (sessionId: string) => Promise<void>;
  unfavorite: (favoriteId: string) => void;
  isFavorited: (sessionId: string) => boolean;
  loadFromDb: () => Promise<void>;
  loadTrashFromDb: () => Promise<void>;
  restoreFromTrash: (id: string) => void;
  purgeFromTrash: (id: string) => void;
  clearExpiredTrash: () => Promise<void>;
  setSearchQuery: (q: string) => void;
  doSearch: (q: string) => Promise<void>;
  clearSearch: () => void;
  jumpToMessage: (sessionId: string, messageId: string, keyword?: string) => void;
  clearTargetMessage: () => void;
  createBlankSession: () => string;
  updateSystemPrompt: (id: string, systemPrompt: string) => void;
  toggleThinking: (id: string) => void;
  setThinkingEnabled: (id: string, enabled: boolean) => void;
  /** 设置思考档位（同时写 thinkingEnabled 旧列，兼容旧版本与备份） */
  setThinkingLevel: (id: string, level: ThinkingLevel) => void;
  /** 按会话保存联网开关（规范 UI4-1）：null 表示恢复默认（故事关、聊天开） */
  setSessionWebSearch: (id: string, on: boolean | null) => void;
  /** 按会话保存文风预设（规范 UI4-1）：null 表示"自动匹配"，用全局预设 */
  setSessionStylePreset: (id: string, presetId: string | null) => void;
  /** 按会话保存底座（0.3.5）：规则书 id，或 "blank" 表示空白 */
  setSessionWorldBook: (id: string, bookId: string) => void;
  /** 叙事节奏状态（0.3.6）：内存立即更新，写库在后台做 */
  setSessionPacing: (id: string, pacing: PacingState) => void;
  /** 人物表（N2）：内存立即更新，写库在后台做 */
  setSessionPeople: (id: string, people: PeopleState) => void;
  /** 卷记录（N4b）：内存立即更新，写库在后台做 */
  setSessionStoryArc: (id: string, storyArc: StoryArc) => void;
  branchFromMessage: (sourceId: string, messageId: string) => Promise<boolean>;
  /** 创建续集会话（继承设定 + 复制前卷基线卡 + 写入档案/索引 + 继承临时条目），返回新会话 id */
  /** 创建续集会话（压缩后新卷）。返回新会话 id 与「旧卡 id → 新卡 id」映射（供角色状态迁移） */
  createContinuationSession: (
    source: Session,
    opts: { archive: string; contextIndex: string; sessionEntries?: SessionEntry[]; storyArc?: StoryArc },
  ) => Promise<{ id: string; cardIdMap: Array<[string, string]> }>;
  /** 锁定会话（压缩后只读，可分支）；DB 写失败会还原内存并抛出，调用方按失败处理 */
  lockSession: (id: string) => Promise<void>;
  /** 压缩全部步骤成功后回写原卷：补档案快照（无档案的卷）+ 记录摘要断点 + 原卷关键词索引。DB 失败不阻断成功结果 */
  backfillSourceArchive: (
    id: string,
    archive: string,
    lastSummarizedMessageId?: string,
    contextIndex?: string,
  ) => Promise<void>;
  /** 创建角色扮演会话（AI 扮演该角色，空白会话类型 + 自动开场自我介绍），返回新会话 id */
  createRoleplaySession: (role: { name: string; systemPrompt: string; intro?: string }) => Promise<string>;
  // ===== 按“书”操作（规范 UI3-3）：内部逐卷调用现有方法，不改动原有语义 =====
  /** 整本书改名（所有卷一起改） */
  renameGroup: (key: string, title: string) => void;
  /** 收藏/取消收藏整本书（收藏挂在最新一卷上） */
  favoriteGroup: (key: string, on: boolean) => void;
  /** 整本书软删除，返回被删除的会话 id（供撤销恢复）；组内有收藏时先自动取消收藏 */
  removeGroup: (key: string) => string[];
  /** 撤销删除：按 id 逐卷从回收站恢复 */
  restoreGroup: (ids: string[]) => void;
}

export const useSessionStore = create<SessionState>((set, get) => ({
  sessions: [],
  trash: [],
  activeId: null,
  loaded: false,
  favorites: [],
  searchQuery: "",
  searchResults: [],
  searching: false,
  targetMessageId: null,
  targetKeyword: null,

  add: (s) => {
    set((st) => ({ sessions: [s, ...st.sessions], activeId: s.id }));
    insertSession(s).catch((e) => console.error("[db] insertSession failed:", e));
  },

  remove: (id) => {
    const isFav = get().favorites.some((f) => f.sessionId === id);
    if (isFav) {
      return { ok: false, reason: "该对话已收藏，请先取消收藏再删除" };
    }
    const target = get().sessions.find((s) => s.id === id);
    set((st) => ({
      sessions: st.sessions.filter((s) => s.id !== id),
      trash: target ? [{ ...target, deletedAt: Date.now() }, ...st.trash] : st.trash,
      activeId: st.activeId === id ? null : st.activeId,
    }));
    deleteSession(id).catch((e) => console.error("[db] deleteSession failed:", e));
    return { ok: true };
  },

  removeAll: () => {
    const favIds = new Set(get().favorites.map((f) => f.sessionId));
    const removed = get().sessions.filter((s) => !favIds.has(s.id));
    const kept = get().sessions.length - removed.length;
    if (removed.length === 0) {
      if (kept > 0) useUIStore.getState().notify(`已保留 ${kept} 个收藏的会话`);
      return;
    }
    set((st) => ({
      sessions: st.sessions.filter((s) => favIds.has(s.id)),
      trash: [
        ...removed.map((s) => ({ ...s, deletedAt: Date.now() })),
        ...st.trash,
      ],
      activeId: st.activeId && favIds.has(st.activeId) ? st.activeId : null,
    }));
    // 收藏的会话跳过删除（与单个删除一致），其余逐条软删除
    if (kept === 0) {
      deleteAllSessions().catch((e) => console.error("[db] deleteAllSessions failed:", e));
    } else {
      Promise.all(removed.map((s) => deleteSession(s.id))).catch((e) =>
        console.error("[db] deleteSession failed:", e)
      );
    }
    if (kept > 0) useUIStore.getState().notify(`已保留 ${kept} 个收藏的会话`);
  },

  removeLocal: (id, restoreActiveId) => {
    set((st) => ({
      sessions: st.sessions.filter((s) => s.id !== id),
      activeId: restoreActiveId ?? (st.activeId === id ? null : st.activeId),
    }));
  },

  rename: (id, title) => {
    const now = Date.now();
    set((st) => ({
      sessions: st.sessions.map((s) =>
        s.id === id ? { ...s, title, updatedAt: now } : s
      ),
    }));
    updateSession(id, { title, updatedAt: now }).catch((e) =>
      console.error("[db] updateSession failed:", e)
    );
  },

  setActive: (id) => {
    // 压缩期间也允许切换：压缩任务持自己的 sessionId（contextCompress 内部解析，不读 activeId），
    // 静默吞掉切换会让用户觉得"点会话没反应"（只有侧栏导航还有效）。
    set({ activeId: id });
    // 列表只查轻量列：打开会话时补加载摘要/档案/索引/临时条目
    void hydrateSessionHeavyFields(id, get, set);
  },

  updateTimestamp: (id) => {
    const now = Date.now();
    set((st) => ({
      sessions: st.sessions.map((s) => (s.id === id ? { ...s, updatedAt: now } : s)),
    }));
    updateSession(id, { updatedAt: now }).catch((e) =>
      console.error("[db] updateSession failed:", e)
    );
  },

  updateSessionModel: (id, providerId, model, thinkingSupported) => {
    const now = Date.now();
    const defaultLevel = useUIStore.getState().defaultThinkingLevel;
    const level = thinkingSupported === undefined ? undefined : thinkingSupported ? defaultLevel : "off";
    const enabled = level === undefined ? undefined : level !== "off";
    set((st) => ({
      sessions: st.sessions.map((s) =>
        s.id === id
          ? {
              ...s,
              providerId,
              model,
              thinkingEnabled: enabled !== undefined ? enabled : s.thinkingEnabled,
              ...(level ? { thinkingLevel: level as ThinkingLevel } : {}),
              updatedAt: now,
            }
          : s
      ),
    }));
    // 思考开关未指定时不要写入该键（否则会被布尔转换写成 0，重启后思考模式被关闭）
    updateSession(id, {
      providerId,
      model,
      ...(enabled !== undefined ? { thinkingEnabled: enabled ? 1 : 0, thinkingLevel: level } : {}),
      updatedAt: now,
    }).catch((e) =>
      console.error("[db] updateSessionModel failed:", e)
    );
  },

  setSessionKind: (id, kind) => {
    const now = Date.now();
    set((st) => ({
      sessions: st.sessions.map((s) =>
        s.id === id ? { ...s, kind, updatedAt: now } : s
      ),
    }));
    updateSession(id, { kind, updatedAt: now }).catch((e) =>
      console.error("[db] setSessionKind failed:", e)
    );
  },

  setFormatEnabled: (id, enabled) => {
    const now = Date.now();
    set((st) => ({
      sessions: st.sessions.map((s) =>
        s.id === id ? { ...s, formatEnabled: enabled, updatedAt: now } : s
      ),
    }));
    updateSession(id, { formatEnabled: enabled ? 1 : 0, updatedAt: now }).catch((e) =>
      console.error("[db] setFormatEnabled failed:", e)
    );
  },

  favorite: async (sessionId) => {
    const fav = await addFavoriteDb(sessionId);
    set((st) => ({ favorites: [fav, ...st.favorites] }));
  },

  unfavorite: (favoriteId) => {
    set((st) => ({
      favorites: st.favorites.filter((f) => f.id !== favoriteId),
    }));
    removeFavoriteDb(favoriteId).catch((e) =>
      console.error("[db] removeFavorite failed:", e)
    );
  },

  isFavorited: (sessionId) => {
    return get().favorites.some((f) => f.sessionId === sessionId);
  },

  loadFromDb: async () => {
    try {
      const sessions = await loadSessions();
      const favorites = await loadFavorites();
      // 规范 UR1：修复历史脏数据——同一本书里出现重复卷号（分支曾复制原卷 chainId）
      const fixes = findDuplicateVolumeFixes(sessions);
      if (fixes.length > 0) {
        const chainBySession = new Map<string, string>();
        const titleBySession = new Map<string, string>();
        for (const f of fixes) {
          for (const id of f.ids) chainBySession.set(id, f.chainId);
          titleBySession.set(f.id, f.title);
        }
        for (const [id, chainId] of chainBySession) {
          const title = titleBySession.get(id);
          updateSession(id, title ? { chainId, title } : { chainId }).catch((e) =>
            console.error("[db] repair branch chain failed:", e),
          );
        }
        const movedCount = chainBySession.size;
        for (let i = 0; i < sessions.length; i += 1) {
          const chainId = chainBySession.get(sessions[i].id);
          if (chainId) {
            sessions[i] = {
              ...sessions[i],
              chainId,
              title: titleBySession.get(sessions[i].id) ?? sessions[i].title,
            };
          }
        }
        console.warn(`[db] repaired ${movedCount} branch session(s) merged into the original book`);
      }
      // 会话列表被整体替换（含导入备份后重新水合）：旧的大字段加载缓存全部失效，
      // 否则 ensureSessionHydrated 会误以为已加载，导致 archive/摘要/临时条目为空
      // N4a/A4：把「描述词 + 身份」留下的路人从人物表里清掉（玩家锁过的人不动）
      // N4b/B0：角色卡上的名字永远不被清掉（仅在有可疑名字时读卡）
      for (let i = 0; i < sessions.length; i += 1) {
        const raw = sessions[i].people;
        if (!raw) continue;
        const sessionId = sessions[i].id;
        const cleaned = await cleanGenericPeopleWithCards(normalizePeople(raw), () =>
          loadSessionCharacterCards(sessionId).then((list) => list.map((c) => c.name)),
        );
        if (cleaned.removed.length === 0) continue;
        sessions[i] = { ...sessions[i], people: cleaned.state };
        updateSession(sessions[i].id, { people: cleaned.state }).catch((e) =>
          console.error("[db] clean generic people failed:", e),
        );
        console.warn(`[people] ${sessions[i].title}：${cleaned.removed.join("、")} 改记为路人`);
      }
      hydrateTasks.clear();
      const activeId = get().activeId;
      set({ sessions, favorites, loaded: true });
      // 列表只含轻量字段：当前会话需立即补加载大字段
      if (activeId && sessions.some((s) => s.id === activeId)) {
        void hydrateSessionHeavyFields(activeId, get, set);
      }
    } catch (e) {
      console.error("[db] loadSessions failed:", e);
      set({ loaded: true });
    }
  },

  loadTrashFromDb: async () => {
    try {
      const trash = await loadTrashedSessions();
      set({ trash });
    } catch (e) {
      console.error("[db] loadTrashedSessions failed:", e);
    }
  },

  restoreFromTrash: (id) => {
    const target = get().trash.find((t) => t.id === id);
    if (!target) return;
    set((st) => ({
      trash: st.trash.filter((t) => t.id !== id),
      sessions: [{ ...target, deletedAt: undefined }, ...st.sessions],
    }));
    restoreSessionDb(id).catch((e) => console.error("[db] restoreSession failed:", e));
  },

  purgeFromTrash: (id) => {
    set((st) => ({ trash: st.trash.filter((t) => t.id !== id) }));
    purgeSessionDb(id).catch((e) => console.error("[db] purgeSession failed:", e));
  },

  clearExpiredTrash: async () => {
    try {
      const n = await purgeExpiredTrash();
      if (n > 0) get().loadTrashFromDb();
    } catch (e) {
      console.error("[db] purgeExpiredTrash failed:", e);
    }
  },

  /** 创建分支话题：复制源会话中 messageId（含）及之前的所有内容到新会话并切换过去 */
  branchFromMessage: async (sourceId: string, messageId: string): Promise<boolean> => {
    const source = get().sessions.find((s) => s.id === sourceId);
    if (!source) return false;
    const now = Date.now();
    const newId = "s_" + now + "_" + Math.random().toString(36).slice(2, 8);
    // 规范 UR1：分支自成一本书（chainId 用自己的 id），卷号保留，parentId 继承原卷的上一卷
    const newSession = branchSessionFields(source, newId, now);
    try {
      await createBranchSession(sourceId, messageId, newSession);
    } catch (e) {
      console.error("[db] createBranchSession failed:", e);
      return false;
    }
    set((st) => ({ sessions: [newSession, ...st.sessions], activeId: newId }));
    return true;
  },

  setSearchQuery: (q) => set({ searchQuery: q }),

  doSearch: async (q) => {
    const trimmed = q.trim();
    if (!trimmed) {
      set({ searchResults: [], searching: false });
      return;
    }
    set({ searching: true, searchQuery: trimmed });
    try {
      const results = await searchMessagesDb(trimmed);
      set({ searchResults: results, searching: false });
    } catch (e) {
      console.error("[db] searchMessages failed:", e);
      set({ searching: false, searchResults: [] });
    }
  },

  clearSearch: () => set({ searchQuery: "", searchResults: [], searching: false }),

  jumpToMessage: (sessionId, messageId, keyword) => {
    set({ activeId: sessionId, targetMessageId: messageId, targetKeyword: keyword || null });
    // 搜索结果直接 set activeId，绕过了 setActive：这里也要补加载大字段（档案/摘要/临时条目）
    void hydrateSessionHeavyFields(sessionId, get, set);
  },

  clearTargetMessage: () => set({ targetMessageId: null, targetKeyword: null }),

  createBlankSession: () => {
    const now = Date.now();
    const id = 's_' + now + '_' + Math.random().toString(36).slice(2, 8);
    const defaultThinking = useUIStore.getState().defaultThinkingLevel;
    const session = {
      id,
      title: '空白会话',
      systemPrompt: '',
      providerId: '',
      model: '',
      thinkingEnabled: defaultThinking !== 'off',
      thinkingLevel: defaultThinking,
      kind: 'blank' as const,
      // 自由会话 = 三个设置全空白（0.3.5 会话合一）
      worldBookId: 'blank',
      stylePresetId: 'blank',
      formatEnabled: false,
      createdAt: now,
      updatedAt: now,
    };
    set((st) => ({ sessions: [session, ...st.sessions], activeId: id }));
    insertSession(session).catch((e) => console.error('[db] insertSession failed:', e));
    return id;
  },

  createContinuationSession: async (source, opts) => {
    const now = Date.now();
    const id = crypto.randomUUID();
    const session: Session = {
      id,
      title: source.title,
      systemPrompt: source.systemPrompt,
      providerId: source.providerId,
      model: source.model,
      thinkingEnabled: source.thinkingEnabled ?? true,
      thinkingLevel: source.thinkingLevel ?? (source.thinkingEnabled === false ? 'off' : 'auto'),
      kind: source.kind ?? "adventure",
      // 续集继承来源会话的三个设置（底座 / 文风 / 排版）
      worldBookId: inheritWorldBookIdOf(source),
      stylePresetId: source.stylePresetId ?? null,
      formatEnabled: source.formatEnabled,
      // 规范 UR5：续集继承题材名
      genre: source.genre ?? null,
      createdAt: now,
      updatedAt: now,
      chainId: source.chainId || source.id,
      chainIndex: (source.chainIndex ?? 1) + 1,
      parentId: source.id,
      archive: opts.archive,
      contextIndex: opts.contextIndex,
      // 临时条目：压缩提取结果写入续集（无新提取时继承父卷条目，保证设定不断层）
      sessionEntries: opts.sessionEntries && opts.sessionEntries.length > 0
        ? opts.sessionEntries
        : source.sessionEntries,
      // 叙事节奏：每卷一份，新卷从「熟悉」重新开始，开局叠加设定（重生 / 穿越 / 系统）继承下来
      pacing: defaultPacing((source.chainIndex ?? 1) + 1, normalizePacing(source.pacing).hooks),
      // 卷纲与人物关系整条故事链共享，续集继承；卷记录（N4b）优先用本次整理写出的新记录
      storyArc: continuationStoryArc(source.storyArc, opts.storyArc),
      people: source.people,
    };
    // 先算续集要带哪些基线卡：本卷正文一次没出现、人物表里也没有的合成卡不带进续集（R45）
    const volumeNo = source.chainIndex ?? 1;
    let baselineCards: Awaited<ReturnType<typeof loadSessionCharacterCards>> = [];
    let skippedCards: typeof baselineCards = [];
    if (sessionProfile(session, null).baseId !== null) {
      try {
        const allCards = await loadSessionCharacterCards(source.id);
        const messages = await loadMessages(source.id);
        const volumeText = messages.map((m) => m.content ?? "").join("\n");
        const basePeople = session.people ?? emptyPeople();
        const filtered = filterBaselineCards(allCards, volumeText, basePeople.people);
        baselineCards = filtered.keep;
        skippedCards = filtered.skipped;
        if (skippedCards.length > 0) {
          session.people = appendPeopleLog(
            basePeople,
            skippedCards.map((c) => ({
              turn: 0,
              volume: volumeNo,
              who: c.name,
              what: `第 ${volumeNo} 卷整理：本卷没出场，不复制角色卡`,
            })),
          );
          console.log("[continuation] 本卷未出场，不复制角色卡：", skippedCards.map((c) => c.name).join("、"));
        }
      } catch (e) {
        console.warn("[continuation] filter baseline cards failed:", e);
      }
    }
    // 先落库会话再复制基线卡：insertSession 失败时不会留下指向不存在会话的复制卡（回滚也无需清理）
    await insertSession(session);
    // 复制前卷绑定卡作为续集基线（C2 包含 C1，各自独立；仅冒险会话有绑定卡）
    const cardIdMap: Array<[string, string]> = [];
    if (sessionProfile(session, null).baseId !== null) {
      try {
        for (const c of baselineCards) {
          const nextId = await duplicateCharacterCard(c.characterCardId, id, c.worldBookId ?? null);
          // 记录映射，压缩流程据此把旧卷角色状态搬到新卡上
          if (nextId) cardIdMap.push([c.characterCardId, nextId]);
        }
      } catch (e) {
        console.warn("[continuation] copy baseline cards failed:", e);
      }
      // 舞台局势跟着故事走：不搬的话新卷的资源存量与压力会归零
      try {
        await copyStageState(source.id, id);
      } catch (e) {
        console.warn("[continuation] copy stage state failed:", e);
      }
    }
    set((st) => ({ sessions: [session, ...st.sessions], activeId: id }));
    return { id, cardIdMap };
  },

  backfillSourceArchive: async (id, archive, lastSummarizedMessageId, contextIndex) => {
    const patch: Partial<Session> = {
      archive,
      lastSummarizedMessageId,
      ...(contextIndex !== undefined ? { contextIndex } : {}),
    };
    set((st) => ({
      sessions: st.sessions.map((s) => (s.id === id ? { ...s, ...patch } : s)),
    }));
    try {
      await updateSession(id, patch);
    } catch (e) {
      // 档案已在续集上，原卷缺快照只是信息损失，不阻断压缩成功
      console.warn("[continuation] backfill source archive failed:", e);
    }
  },

  lockSession: async (id) => {
    const now = Date.now();
    set((st) => ({
      sessions: st.sessions.map((s) => (s.id === id ? { ...s, locked: true, updatedAt: now } : s)),
    }));
    try {
      await updateSession(id, { locked: true, updatedAt: now });
    } catch (e) {
      // 写库失败必须还原内存并上抛：假装锁定成功会让压缩结果与持久态不一致，重启后原卷解锁、多卷链分叉
      console.error("[db] lockSession failed:", e);
      set((st) => ({
        sessions: st.sessions.map((s) => (s.id === id ? { ...s, locked: false } : s)),
      }));
      throw e;
    }
  },

  createRoleplaySession: async (role) => {
    const now = Date.now();
    const id = crypto.randomUUID();
    const ps = useProviderStore.getState();
    const defaultThinking = useUIStore.getState().defaultThinkingLevel;
    const session: Session = {
      id,
      title: `扮演·${role.name}`,
      systemPrompt: role.systemPrompt,
      providerId: ps.activeProviderId ?? "",
      model: ps.activeModel ?? "",
      thinkingEnabled: defaultThinking !== "off",
      thinkingLevel: defaultThinking,
      kind: "blank",
      worldBookId: "blank",
      stylePresetId: "blank",
      formatEnabled: false,
      createdAt: now,
      updatedAt: now,
    };
    // 自动开场：角色自我介绍（本地模板，不消耗 token）
    const intro = role.intro?.trim()
      ? `你好，我是「${role.name}」。${role.intro.trim()}你可以直接告诉我需求，我们开始吧。`
      : `你好，我是「${role.name}」。${role.systemPrompt.slice(0, 60)}有什么可以帮你的，直接告诉我就好。`;
    // 先落库再激活：避免 useChat 加载消息时开场白尚未写入（时序竞态导致开场白丢失）
    try {
      await insertSession(session);
      await insertMessage({
        id: crypto.randomUUID(),
        sessionId: id,
        role: "assistant",
        content: intro,
        createdAt: now,
      });
    } catch (e) {
      console.error("[db] roleplay session init failed:", e);
    }
    set((st) => ({ sessions: [session, ...st.sessions], activeId: id }));
    return id;
  },

  updateSystemPrompt: (id, systemPrompt) => {
    const now = Date.now();
    set((st) => ({
      sessions: st.sessions.map((s) =>
        s.id === id ? { ...s, systemPrompt, updatedAt: now } : s
      ),
    }));
    updateSession(id, { systemPrompt, updatedAt: now }).catch((e) =>
      console.error("[db] updateSystemPrompt failed:", e)
    );
  },

  toggleThinking: (id) => {
    const now = Date.now();
    const defaultLevel = useUIStore.getState().defaultThinkingLevel;
    const fallbackOn: ThinkingLevel = defaultLevel !== "off" ? defaultLevel : "low";
    set((st) => ({
      sessions: st.sessions.map((s) => {
        if (s.id !== id) return s;
        const cur = normalizeThinkingLevel(s.thinkingLevel ?? s.thinkingEnabled);
        // off ↔ 上一次非 off 的档位；记不住时用默认档位（默认关闭时兜底 low）
        const next: ThinkingLevel = cur === "off" ? lastThinkingLevel.get(id) ?? fallbackOn : "off";
        if (next !== "off") lastThinkingLevel.set(id, next);
        updateSession(id, {
          thinkingEnabled: next === "off" ? 0 : 1,
          thinkingLevel: next,
          updatedAt: now,
        }).catch((e) => console.error("[db] toggleThinking failed:", e));
        return { ...s, thinkingEnabled: next !== "off", thinkingLevel: next, updatedAt: now };
      }),
    }));
  },

  setThinkingLevel: (id, level) => {
    const now = Date.now();
    if (level !== "off") lastThinkingLevel.set(id, level);
    set((st) => ({
      sessions: st.sessions.map((s) =>
        s.id === id ? { ...s, thinkingEnabled: level !== "off", thinkingLevel: level, updatedAt: now } : s
      ),
    }));
    // 两列都写：旧版本、备份、WebDAV 对端仍能读懂开关状态
    updateSession(id, {
      thinkingEnabled: level === "off" ? 0 : 1,
      thinkingLevel: level,
      updatedAt: now,
    }).catch((e) => console.error("[db] setThinkingLevel failed:", e));
  },

  setThinkingEnabled: (id, enabled) => {
    const now = Date.now();
    const defaultLevel = useUIStore.getState().defaultThinkingLevel;
    const level: ThinkingLevel = enabled ? (defaultLevel !== "off" ? defaultLevel : "low") : "off";
    set((st) => ({
      sessions: st.sessions.map((s) =>
        s.id === id
          ? { ...s, thinkingEnabled: enabled, thinkingLevel: level, updatedAt: now }
          : s
      ),
    }));
    updateSession(id, { thinkingEnabled: enabled ? 1 : 0, thinkingLevel: level, updatedAt: now }).catch((e) =>
      console.error("[db] setThinkingEnabled failed:", e)
    );
  },

  setSessionWebSearch: (id, on) => {
    const now = Date.now();
    set((st) => ({
      sessions: st.sessions.map((s) =>
        s.id === id ? { ...s, webSearchOn: on === null ? undefined : on, updatedAt: now } : s
      ),
    }));
    // 不放进 SESSION_BOOL_FIELDS：null 要写成 NULL（表示回到默认），而不是 0
    updateSession(id, {
      webSearchOn: on === null ? null : on ? 1 : 0,
      updatedAt: now,
    }).catch((e) => console.error("[db] setSessionWebSearch failed:", e));
  },

  setSessionStylePreset: (id, presetId) => {
    const now = Date.now();
    set((st) => ({
      sessions: st.sessions.map((s) =>
        s.id === id ? { ...s, stylePresetId: presetId, updatedAt: now } : s
      ),
    }));
    updateSession(id, { stylePresetId: presetId, updatedAt: now }).catch((e) =>
      console.error("[db] setSessionStylePreset failed:", e)
    );
  },

  /** 底座：规则书 id，或 "blank"（空白） */
  setSessionWorldBook: (id, bookId) => {
    const now = Date.now();
    set((st) => ({
      sessions: st.sessions.map((s) =>
        s.id === id ? { ...s, worldBookId: bookId, updatedAt: now } : s
      ),
    }));
    updateSession(id, { worldBookId: bookId, updatedAt: now }).catch((e) =>
      console.error("[db] setSessionWorldBook failed:", e)
    );
  },

  /** 叙事节奏（0.3.6）：内存先更新，写库交给后台；只写这一列，不动 updatedAt（不把书顶到最前） */
  setSessionPacing: (id, pacing) => {
    set((st) => ({
      sessions: st.sessions.map((s) => (s.id === id ? { ...s, pacing } : s)),
    }));
    updateSession(id, { pacing }).catch((e) =>
      console.error("[db] setSessionPacing failed:", e)
    );
  },

  /** 人物表（N2）：写法同节奏状态，只写 people 这一列 */
  setSessionPeople: (id, people) => {
    set((st) => ({
      sessions: st.sessions.map((s) => (s.id === id ? { ...s, people } : s)),
    }));
    updateSession(id, { people }).catch((e) =>
      console.error("[db] setSessionPeople failed:", e)
    );
  },

  /** 卷记录（N4b）：写法同人物表，只写 storyArc 这一列 */
  setSessionStoryArc: (id, storyArc) => {
    set((st) => ({
      sessions: st.sessions.map((s) => (s.id === id ? { ...s, storyArc } : s)),
    }));
    updateSession(id, { storyArc }).catch((e) =>
      console.error("[db] setSessionStoryArc failed:", e)
    );
  },

  // ===== 按“书”操作（规范 UI3-3）：内部逐卷调用现有方法，不改动原有语义 =====
  renameGroup: (key, title) => {    const vols = volumesOfGroup(get().sessions, key);
    for (const v of vols) get().rename(v.id, title);
  },

  favoriteGroup: (key, on) => {
    const vols = volumesOfGroup(get().sessions, key);
    const latest = latestVolumeOf(vols);
    if (!latest) return;
    if (on) {
      if (!get().isFavorited(latest.id)) void get().favorite(latest.id);
      return;
    }
    // 取消收藏：收藏记录挂在最新一卷（也可能残留旧卷），全部清掉
    for (const f of get().favorites) {
      if (vols.some((v) => v.id === f.sessionId)) get().unfavorite(f.id);
    }
  },

  removeGroup: (key) => {
    const vols = volumesOfGroup(get().sessions, key);
    if (vols.length === 0) return [];
    // remove() 会拦截已收藏的会话：删除整本书时先自动取消收藏（规范 UI3-3）
    for (const f of get().favorites) {
      if (vols.some((v) => v.id === f.sessionId)) get().unfavorite(f.id);
    }
    const removed: string[] = [];
    for (const v of vols) {
      const r = get().remove(v.id);
      if (r.ok) removed.push(v.id);
    }
    return removed;
  },

  restoreGroup: (ids) => {
    for (const id of ids) {
      if (get().trash.some((t) => t.id === id)) get().restoreFromTrash(id);
    }
  },
}));

/** 某个分组（书）下的全部会话 */
function volumesOfGroup(sessions: Session[], key: string): Session[] {
  return sessions.filter((s) => storyGroupKey(s) === key);
}

/** 分组里 chainIndex 最大的会话（同卷号取最近更新） */
function latestVolumeOf(vols: Session[]): Session | undefined {
  if (vols.length === 0) return undefined;
  return vols.reduce((best, v) => {
    const cmp = storyVolumeNo(v) - storyVolumeNo(best);
    if (cmp > 0) return v;
    if (cmp < 0) return best;
    return v.updatedAt >= best.updatedAt ? v : best;
  }, vols[0]);
}

/**
 * 等待会话大字段（档案/摘要/临时条目/父卷档案）加载完成。
 * 发送消息、重新生成前调用，避免切换会话后立刻请求时用到空档案。
 */
export function ensureSessionHydrated(id: string): Promise<void> {
  return hydrateSessionHeavyFields(id, useSessionStore.getState, (fn) => useSessionStore.setState(fn));
}
