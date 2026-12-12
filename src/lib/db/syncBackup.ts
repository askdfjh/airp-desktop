import { invoke } from "@tauri-apps/api/core";
import type Database from "@tauri-apps/plugin-sql";
import { normalizeLegacySessionRow } from "../legacySessionRow";
import {
  getDb,
  normalizeSettingValue,
  sqlColName,
  TOMBSTONE_TABLES,
  recordTombstones,
} from "./client";

export { normalizeLegacySessionRow };

/* ---------- 设置备份（导出/导入） ---------- */

export interface SettingsDbSnapshot {
  appSettings: Record<string, unknown>[];
  mcpServers: Record<string, unknown>[];
  promptTemplates: Record<string, unknown>[];
  characterCards: Record<string, unknown>[];
  characters: Record<string, unknown>[];
  worldRules: Record<string, unknown>[];
  worldBooks: Record<string, unknown>[];
  worldBookEntries: Record<string, unknown>[];
}

export const SETTINGS_SNAPSHOT_TABLES: (keyof SettingsDbSnapshot)[] = [
  "appSettings",
  "mcpServers",
  "promptTemplates",
  "characterCards",
  "characters",
  "worldRules",
  "worldBooks",
  "worldBookEntries",
];

/** 本机专属设置：不进备份、导入时保留本机值（换机恢复不应覆盖同步配置/口令） */
export const LOCAL_ONLY_SETTING_KEYS = ["sync_config", "sync_state"] as const;

const SETTINGS_TABLE_SELECTS: Record<keyof SettingsDbSnapshot, string> = {
  appSettings: `SELECT * FROM app_settings WHERE key NOT IN (${LOCAL_ONLY_SETTING_KEYS.map((k) => `'${k}'`).join(", ")}) ORDER BY key;`,
  mcpServers: "SELECT * FROM mcp_servers ORDER BY createdAt ASC;",
  promptTemplates: "SELECT * FROM prompt_templates ORDER BY updatedAt DESC;",
  characterCards: "SELECT * FROM character_cards ORDER BY isBuiltin DESC, name ASC;",
  characters: "SELECT * FROM characters ORDER BY isBuiltin DESC, name ASC;",
  worldRules: "SELECT * FROM world_rules ORDER BY createdAt ASC;",
  worldBooks: "SELECT * FROM world_books ORDER BY isBuiltin DESC, name ASC;",
  worldBookEntries: 'SELECT * FROM world_book_entries ORDER BY bookId ASC, "order" ASC, uid ASC;',
};


/* ---------- 兼容导入 helper ---------- */

/** 交给 Rust 事务写入前，统一把旧格式的会话行补齐（备份恢复 / 会话导入 / WebDAV 合并三条路共用） */
function normalizeRestorePayload<T extends { conversations?: ConversationsSnapshot }>(payload: T): T {
  const sessions = payload.conversations?.sessions;
  if (!sessions || sessions.length === 0) return payload;
  return {
    ...payload,
    conversations: {
      ...(payload.conversations as ConversationsSnapshot),
      sessions: sessions.map(normalizeLegacySessionRow),
    },
  };
}

/**
 * 兼容导入：按备份行实际存在的列 + 指定默认值动态 INSERT OR IGNORE。
 * 旧备份缺新列（如 sessions.kind / messages.sceneAnalysis 等）时不再因 NOT NULL 失败，
 * 缺失列走默认值；新备份全列正常还原。无 id 的行跳过。
 */
export async function insertRowIgnore(
  db: Database,
  table: string,
  columns: string[],
  row: Record<string, unknown>,
  defaults: Record<string, unknown> = {},
  idColumn = "id",
): Promise<void> {
  if (!row || typeof row !== "object" || !(idColumn in row)) return;
  const present = new Set<string>();
  for (const c of columns) if (c in row) present.add(c);
  for (const c of Object.keys(defaults)) present.add(c);
  const cols = [...present];
  if (cols.length === 0) return;
  const values = cols.map((c) => {
    const v = row[c];
    if (v === undefined || v === null) {
      const d = defaults[c];
      return d === undefined ? null : normalizeSettingValue(c, d);
    }
    return normalizeSettingValue(c, v);
  });
  const sql = `INSERT OR IGNORE INTO ${table} (${cols.map(sqlColName).join(", ")}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(", ")});`;
  await db.execute(sql, values);
}

export interface SyncTombstone {
  id: string;
  tableName: string;
  deletedAt: number;
  [key: string]: unknown;
}

/** 读取墓碑；传 tableNames 时只取这些表（各同步组只上传自己的墓碑）。 */
export async function loadSyncTombstones(tableNames?: string[]): Promise<SyncTombstone[]> {
  const d = getDb();
  if (tableNames && tableNames.length > 0) {
    const ph = tableNames.map((_, i) => `$${i + 1}`).join(", ");
    return await d.select<SyncTombstone[]>(
      `SELECT id, tableName, deletedAt FROM sync_tombstones WHERE tableName IN (${ph});`,
      tableNames
    );
  }
  return await d.select<SyncTombstone[]>("SELECT id, tableName, deletedAt FROM sync_tombstones;");
}

/**
 * 应用一组墓碑：只删除「不晚于墓碑时间」的本地行（本地之后重新修改/创建的行保留），
 * 并把墓碑写回本地表，保证后续同步可以继续传播。
 */
export async function applySyncTombstones(list: SyncTombstone[]): Promise<number> {
  const d = getDb();
  let applied = 0;
  const valid: SyncTombstone[] = [];
  for (const t of list) {
    const id = String(t?.id ?? "");
    const tableName = String(t?.tableName ?? "");
    const deletedAt = Number(t?.deletedAt) || 0;
    if (!id || !TOMBSTONE_TABLES[tableName] || deletedAt <= 0) continue;
    const timeCol = TOMBSTONE_TABLES[tableName];
    const r = await d.execute(
      `DELETE FROM ${tableName} WHERE id = $1 AND COALESCE(${timeCol}, 0) <= $2;`,
      [id, deletedAt]
    );
    applied += r.rowsAffected;
    valid.push({ id, tableName, deletedAt });
  }
  if (valid.length > 0) await recordTombstones(valid);
  return applied;
}

/** 墓碑查找表：`table:id` → deletedAt */
async function loadTombstoneCutoffs(): Promise<Map<string, number>> {
  const rows = await getDb().select<SyncTombstone[]>("SELECT id, tableName, deletedAt FROM sync_tombstones;");
  const m = new Map<string, number>();
  for (const r of rows) m.set(`${r.tableName}:${r.id}`, Number(r.deletedAt) || 0);
  return m;
}

function isTombstoned(map: Map<string, number>, table: string, id: string, ts: number): boolean {
  const t = map.get(`${table}:${id}`);
  return t !== undefined && t >= ts;
}

/** 同步合并统一走 Rust 单事务：表/列白名单、引用校验、按 updatedAt 谁新用谁；返回每张表实际写入的行数。 */
async function syncMerge(payload: BackupRestorePayload): Promise<Record<string, number>> {
  const summary = await invoke<{ affected_rows?: number; tables?: Record<string, number> }>(
    "backup_import_transaction",
    { payload: normalizeRestorePayload(payload), mode: "sync" },
  );
  return summary?.tables ?? {};
}

const rowUpdatedAt = (row: Record<string, unknown>): number => Number(row.updatedAt ?? row.createdAt ?? 0) || 0;

/** 保留有主键、且未被墓碑删除的行（墓碑只删除不晚于删除时间的数据） */
function liveSyncRows(
  rows: Record<string, unknown>[] | undefined,
  table: string,
  cutoffs: Map<string, number>,
  timestampOf: (row: Record<string, unknown>) => number,
): Record<string, unknown>[] {
  return (rows ?? []).filter((row) =>
    !!row && typeof row === "object" && row.id != null &&
    !isTombstoned(cutoffs, table, String(row.id), timestampOf(row))
  );
}

/** 清理过期墓碑（默认 90 天）：设备离线超过该时长的删除将不再传播。 */
const TOMBSTONE_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;
export async function pruneSyncTombstones(maxAgeMs = TOMBSTONE_RETENTION_MS): Promise<number> {
  const r = await getDb().execute("DELETE FROM sync_tombstones WHERE deletedAt < $1;", [Date.now() - maxAgeMs]);
  return r.rowsAffected;
}

/** 导出所选设置表（原始行，含 isBuiltin 等标记，保证导入后可完整还原；不传则导出全部设置表） */
export async function snapshotSettingsTables(
  tables: (keyof SettingsDbSnapshot)[] = SETTINGS_SNAPSHOT_TABLES
): Promise<Partial<SettingsDbSnapshot>> {
  const q = (sql: string) => getDb().select<Record<string, unknown>[]>(sql);
  const out: Partial<SettingsDbSnapshot> = {};
  for (const t of tables) {
    out[t] = await q(SETTINGS_TABLE_SELECTS[t]);
  }
  return out;
}

export interface BackupRestorePayload {
  database: Partial<SettingsDbSnapshot>;
  conversations?: ConversationsSnapshot;
}

/** 备份恢复只调用专用 Rust 命令：表/列白名单、参数化写入和整库事务均由 Rust 实施。 */
export async function restoreBackupData(payload: BackupRestorePayload): Promise<void> {
  await invoke("backup_import_transaction", { payload: normalizeRestorePayload(payload) });
}

/* ---------- 对话数据快照（全量备份用） ---------- */

export interface ConversationsSnapshot {
  sessions: Record<string, unknown>[];
  messages: Record<string, unknown>[];
  favorites: Record<string, unknown>[];
  sessionCharacters: Record<string, unknown>[];
  sessionCharacterCards: Record<string, unknown>[];
  characterArcs: Record<string, unknown>[];
  /** 角色状态锚点（称呼 / 态度 / 已知 / 未决），随会话一起备份与同步 */
  characterStates: Record<string, unknown>[];
  /** 删除墓碑（随本组一起同步，合并时先按墓碑删除再 upsert） */
  tombstones?: Record<string, unknown>[];
}

/** 导出会话与消息等对话数据（原始行，含回收站状态、角色弧光与角色状态）。 */
export async function snapshotConversations(): Promise<ConversationsSnapshot> {
  const q = (sql: string) => getDb().select<Record<string, unknown>[]>(sql);
  return {
    sessions: await q("SELECT * FROM sessions;"),
    messages: await q("SELECT * FROM messages ORDER BY sessionId ASC, createdAt ASC;"),
    favorites: await q("SELECT * FROM favorites;"),
    sessionCharacters: await q("SELECT * FROM session_characters;"),
    sessionCharacterCards: await q("SELECT * FROM session_character_cards;"),
    characterArcs: await q("SELECT * FROM character_arcs;"),
    characterStates: await q("SELECT * FROM character_states;"),
    tombstones: await q(
      `SELECT id, tableName, deletedAt FROM sync_tombstones WHERE tableName IN ('sessions','messages','favorites','session_characters','session_character_cards','character_arcs');`
    ),
  };
}

function toTombstoneList(rows: unknown): SyncTombstone[] {
  if (!Array.isArray(rows)) return [];
  return rows
    .filter((r): r is Record<string, unknown> => !!r && typeof r === "object")
    .map((r) => ({ id: String(r.id ?? ""), tableName: String(r.tableName ?? ""), deletedAt: Number(r.deletedAt) || 0 }));
}

/**
 * 同步恢复：先应用墓碑，再把 survivors 整组交给 Rust 单事务合并（谁新用谁）。
 * 文件备份恢复不走这里（见 restoreBackupData），避免旧备份里的同步墓碑删除较新的本地数据。
 */
export async function restoreConversations(
  snap: ConversationsSnapshot,
  options: { applyTombstones?: boolean } = {},
): Promise<void> {
  const applyTombstones = options.applyTombstones ?? true;
  if (applyTombstones) await applySyncTombstones(toTombstoneList(snap.tombstones));
  const cutoffs = applyTombstones ? await loadTombstoneCutoffs() : new Map<string, number>();
  const byUpdatedAt = (table: string, rows?: Record<string, unknown>[]) =>
    liveSyncRows(rows, table, cutoffs, rowUpdatedAt);
  const byCreatedAt = (table: string, rows?: Record<string, unknown>[]) =>
    liveSyncRows(rows, table, cutoffs, (row) => Number(row.createdAt ?? 0) || 0);
  await syncMerge({
    database: {},
    conversations: {
      sessions: byUpdatedAt("sessions", snap.sessions),
      messages: byUpdatedAt("messages", snap.messages),
      favorites: byCreatedAt("favorites", snap.favorites),
      sessionCharacters: byCreatedAt("session_characters", snap.sessionCharacters),
      sessionCharacterCards: byCreatedAt("session_character_cards", snap.sessionCharacterCards),
      characterArcs: byCreatedAt("character_arcs", snap.characterArcs),
      // 角色状态没有独立墓碑：所属会话已被删除的行随会话一起跳过
      characterStates: (snap.characterStates ?? []).filter((row) =>
        !!row && typeof row === "object" && row.sessionId != null &&
        !isTombstoned(cutoffs, "sessions", String(row.sessionId), Number(row.updatedAt ?? 0) || 0)
      ),
    },
  });
}

/* ---------- 同步合并导入（WebDAV 云端下载用，谁新用谁） ---------- */

/** 合并导入规则书 + 词条（先应用墓碑删除）；返回各表写入行数 */
export async function mergeWorldBooks(snap: {
  worldBooks?: Record<string, unknown>[];
  worldBookEntries?: Record<string, unknown>[];
  tombstones?: Record<string, unknown>[];
}): Promise<{ books: number; entries: number }> {
  await applySyncTombstones(toTombstoneList(snap.tombstones));
  const cutoffs = await loadTombstoneCutoffs();
  const tables = await syncMerge({
    database: {
      worldBooks: liveSyncRows(snap.worldBooks, "world_books", cutoffs, rowUpdatedAt),
      worldBookEntries: liveSyncRows(snap.worldBookEntries, "world_book_entries", cutoffs, rowUpdatedAt),
    },
  });
  return { books: tables.world_books ?? 0, entries: tables.world_book_entries ?? 0 };
}

/** 合并导入角色卡（含提取卡，先应用墓碑删除）；返回写入行数 */
export async function mergeCharacterCards(
  rows: Record<string, unknown>[],
  tombstones: Record<string, unknown>[] = [],
): Promise<number> {
  await applySyncTombstones(toTombstoneList(tombstones));
  const cutoffs = await loadTombstoneCutoffs();
  const tables = await syncMerge({
    database: { characterCards: liveSyncRows(rows, "character_cards", cutoffs, rowUpdatedAt) },
  });
  return tables.character_cards ?? 0;
}

