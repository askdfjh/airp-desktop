import {
  snapshotSettingsTables,
  snapshotConversations,
  mergeWorldBooks,
  mergeCharacterCards,
  restoreConversations,
  loadSyncTombstones,
  getAppSetting,
  setAppSetting,
  type ConversationsSnapshot,
  type SyncTombstone,
} from "@/lib/db";

/** WebDAV 云端同步：三组独立文件（对应 AIRP-移动端开发日志 P1 同步架构） */

export const SYNC_SPEC = "airp_sync_v1";

export type SyncGroup = "worldbooks" | "charactercards" | "conversations";

export const SYNC_GROUPS: SyncGroup[] = ["worldbooks", "charactercards", "conversations"];

export const SYNC_GROUP_LABELS: Record<SyncGroup, string> = {
  worldbooks: "规则书与词条",
  charactercards: "角色卡与提取卡",
  conversations: "会话与消息",
};

/** 云端文件名（目录名固定 AIRP） */
export const SYNC_FILE_NAMES: Record<SyncGroup, string> = {
  worldbooks: "worldbooks.json",
  charactercards: "charactercards.json",
  conversations: "conversations.json",
};

export interface SyncFile {
  spec: string;
  group: SyncGroup;
  updatedAt: number;
  data: unknown;
}

export interface WorldBooksData {
  worldBooks: Record<string, unknown>[];
  worldBookEntries: Record<string, unknown>[];
  tombstones?: SyncTombstone[];
}

export interface CharacterCardsData {
  characterCards: Record<string, unknown>[];
  tombstones?: SyncTombstone[];
}

/** 生成本组数据快照（原始行，含 isBuiltin 等标记；墓碑随组上传，删除才能传播） */
export async function buildWorldBooksData(): Promise<WorldBooksData> {
  const [s, tombstones] = await Promise.all([
    snapshotSettingsTables(["worldBooks", "worldBookEntries"]),
    loadSyncTombstones(["world_books", "world_book_entries"]),
  ]);
  return { worldBooks: s.worldBooks ?? [], worldBookEntries: s.worldBookEntries ?? [], tombstones };
}

export async function buildCharacterCardsData(): Promise<CharacterCardsData> {
  const [s, tombstones] = await Promise.all([
    snapshotSettingsTables(["characterCards"]),
    loadSyncTombstones(["character_cards"]),
  ]);
  return { characterCards: s.characterCards ?? [], tombstones };
}

export async function buildConversationsData(): Promise<ConversationsSnapshot> {
  return snapshotConversations();
}

/** 取行集最大时间戳（reduce 实现，避免 Math.max 展开超大数组触发 RangeError） */
function maxTimestamp(rows: Record<string, unknown>[] | undefined, field: string): number {
  return (rows ?? []).reduce((max, r) => Math.max(max, Number(r[field]) || 0), 0);
}

/** 组级时间戳：本组所有行（含墓碑）的最新修改时间（无 updatedAt 的用 createdAt） */
export function computeGroupUpdatedAt(group: SyncGroup, data: unknown): number {
  if (group === "worldbooks") {
    const d = data as WorldBooksData;
    return Math.max(
      maxTimestamp(d.worldBooks, "updatedAt"),
      maxTimestamp(d.worldBookEntries, "updatedAt"),
      maxTimestamp(d.tombstones, "deletedAt"),
    );
  }
  if (group === "charactercards") {
    const d = data as CharacterCardsData;
    return Math.max(
      maxTimestamp(d.characterCards, "updatedAt"),
      maxTimestamp(d.tombstones, "deletedAt"),
    );
  }
  const d = data as ConversationsSnapshot;
  const messageTs = (d.messages ?? []).reduce(
    (max, r) => Math.max(max, Number(r.updatedAt ?? r.createdAt) || 0),
    0,
  );
  return Math.max(
    maxTimestamp(d.sessions, "updatedAt"),
    messageTs,
    maxTimestamp(d.favorites, "createdAt"),
    maxTimestamp(d.sessionCharacters, "createdAt"),
    maxTimestamp(d.sessionCharacterCards, "createdAt"),
    maxTimestamp(d.characterArcs, "createdAt"),
    maxTimestamp(d.characterStates, "updatedAt"),
    maxTimestamp(d.tombstones, "deletedAt"),
  );
}

export function buildSyncFile(group: SyncGroup, data: unknown): SyncFile {
  return { spec: SYNC_SPEC, group, updatedAt: computeGroupUpdatedAt(group, data), data };
}

/** 解析并校验云端文件（spec / group / updatedAt / data） */
export function parseSyncFile(raw: string): SyncFile {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("云端文件不是有效 JSON（地址可能指向了网页而不是同步文件）");
  }
  if (!parsed || typeof parsed !== "object") throw new Error("云端文件不是有效 JSON");
  const f = parsed as Partial<SyncFile>;
  if (f.spec !== SYNC_SPEC || !SYNC_GROUPS.includes(f.group as SyncGroup) || typeof f.updatedAt !== "number" || f.data === undefined || f.data === null) {
    throw new Error("云端文件格式无效或版本不匹配");
  }
  return f as SyncFile;
}

/** 合并导入（按 updatedAt 逐行 upsert：谁新用谁；先应用墓碑删除）；返回中文摘要 */
export async function mergeSyncData(group: SyncGroup, data: unknown): Promise<string> {
  if (group === "worldbooks") {
    const { books, entries } = await mergeWorldBooks(data as WorldBooksData);
    return `规则书 ${books} 本 / 词条 ${entries} 条（含更新）`;
  }
  if (group === "charactercards") {
    const d = data as CharacterCardsData;
    const n = await mergeCharacterCards(d.characterCards ?? [], d.tombstones ?? []);
    return `角色卡 ${n} 张（含更新）`;
  }
  await restoreConversations(data as ConversationsSnapshot);
  return "会话与消息已按修改时间合并（删除已同步）";
}

/* ---------- 同步配置与状态持久化（app_settings） ---------- */

export interface SyncConfig {
  url: string;
  username: string;
  password: string;
}

export interface SyncState {
  /** 每组上次成功同步时间（组级 updatedAt） */
  lastSyncedAt: Partial<Record<SyncGroup, number>>;
}

const SYNC_CONFIG_KEY = "sync_config";
const SYNC_STATE_KEY = "sync_state";

export async function loadSyncConfig(): Promise<SyncConfig> {
  const raw = await getAppSetting(SYNC_CONFIG_KEY);
  if (!raw) return { url: "", username: "", password: "" };
  try {
    const c = JSON.parse(raw) as Partial<SyncConfig>;
    return { url: c.url ?? "", username: c.username ?? "", password: c.password ?? "" };
  } catch {
    return { url: "", username: "", password: "" };
  }
}

export async function saveSyncConfig(cfg: SyncConfig): Promise<void> {
  await setAppSetting(SYNC_CONFIG_KEY, JSON.stringify(cfg));
}

export async function loadSyncState(): Promise<SyncState> {
  const raw = await getAppSetting(SYNC_STATE_KEY);
  if (!raw) return { lastSyncedAt: {} };
  try {
    const s = JSON.parse(raw) as Partial<SyncState>;
    return { lastSyncedAt: s.lastSyncedAt ?? {} };
  } catch {
    return { lastSyncedAt: {} };
  }
}

export async function saveSyncState(state: SyncState): Promise<void> {
  await setAppSetting(SYNC_STATE_KEY, JSON.stringify(state));
}

/* ---------- 云端备份保留策略 ---------- */

export interface BackupRetention {
  /** limit = 仅保留最近 N 个；all = 全部保留 */
  mode: "limit" | "all";
  count: number;
}

const RETENTION_KEY = "cloud_backup_retention";

export async function loadBackupRetention(): Promise<BackupRetention> {
  const raw = await getAppSetting(RETENTION_KEY);
  if (!raw) return { mode: "limit", count: 30 };
  try {
    const c = JSON.parse(raw) as Partial<BackupRetention>;
    return {
      mode: c.mode === "all" ? "all" : "limit",
      count: Number(c.count) > 0 ? Math.floor(Number(c.count)) : 30,
    };
  } catch {
    return { mode: "limit", count: 30 };
  }
}

export async function saveBackupRetention(r: BackupRetention): Promise<void> {
  await setAppSetting(RETENTION_KEY, JSON.stringify({ mode: r.mode, count: Math.max(1, Math.floor(r.count)) }));
}
