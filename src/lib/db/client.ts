import Database from "@tauri-apps/plugin-sql";
import { logError } from "../appLog";
import { runMigrations } from "./migrations";

/** initDb 的可选挂载点：工具层不依赖 UI，通知由调用方注入 */
export interface InitDbOptions {
  /** 迁移失败时回调（数据库仍保持可用，调用方决定如何提示用户） */
  onMigrationError?: (message: string) => void;
}

let db: Database | null = null;


/** 初始化数据库连接并建表。应用启动时调用一次。 */
export async function initDb(options: InitDbOptions = {}): Promise<void> {
  if (db) {
    console.log("[db] already initialized");
    return;
  }
  console.log("[db] loading sqlite:airp.db...");
  db = await Database.load("sqlite:airp.db");
  console.log("[db] loaded", db.path);
  await db.execute(`PRAGMA foreign_keys = ON;`);
  // 并发与写性能：WAL + 等待锁 5s
  await db.select(`PRAGMA journal_mode = WAL;`).catch((e) => logError("[db] enable WAL failed", e));
  await db.execute(`PRAGMA busy_timeout = 5000;`).catch((e) => logError("[db] set busy_timeout failed", e));
  await db.execute(`
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL DEFAULT '',
      systemPrompt TEXT NOT NULL DEFAULT '',
      providerId TEXT NOT NULL DEFAULT '',
      model TEXT NOT NULL DEFAULT '',
      thinkingEnabled INTEGER NOT NULL DEFAULT 0,
      createdAt INTEGER NOT NULL,
      updatedAt INTEGER NOT NULL
    );
  `);
  await db.execute(`
    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      sessionId TEXT NOT NULL,
      role TEXT NOT NULL,
      content TEXT NOT NULL DEFAULT '',
      thinking TEXT,
      images TEXT,
      opening INTEGER NOT NULL DEFAULT 0,
      tools TEXT,
      createdAt INTEGER NOT NULL,
      FOREIGN KEY (sessionId) REFERENCES sessions(id) ON DELETE CASCADE
    );
  `);
  await db.execute(
    `CREATE INDEX IF NOT EXISTS idx_messages_session ON messages(sessionId, createdAt);`
  );
  await db.execute(`
    CREATE TABLE IF NOT EXISTS favorites (
      id TEXT PRIMARY KEY,
      sessionId TEXT NOT NULL,
      createdAt INTEGER NOT NULL,
      FOREIGN KEY (sessionId) REFERENCES sessions(id) ON DELETE CASCADE
    );
  `);
  const favoriteFk = await db.select<{ on_delete?: string }[]>(
    "PRAGMA foreign_key_list('favorites');"
  ).catch((e) => {
    logError("[db] inspect favorites FK failed", String(e));
    return [] as { on_delete?: string }[];
  });
  if (favoriteFk.some((fk) => fk.on_delete === "SET NULL")) {
    await db.execute(`
      CREATE TABLE IF NOT EXISTS favorites_new (
        id TEXT PRIMARY KEY,
        sessionId TEXT NOT NULL,
        createdAt INTEGER NOT NULL,
        FOREIGN KEY (sessionId) REFERENCES sessions(id) ON DELETE CASCADE
      );
    `);
    await db.execute(`
      INSERT OR IGNORE INTO favorites_new (id, sessionId, createdAt)
      SELECT id, sessionId, createdAt FROM favorites WHERE sessionId IS NOT NULL;
    `);
    await db.execute(`DROP TABLE favorites;`);
    await db.execute(`ALTER TABLE favorites_new RENAME TO favorites;`);
  }
  await db.execute(`
    CREATE TABLE IF NOT EXISTS prompt_templates (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT '通用',
      isBuiltin INTEGER NOT NULL DEFAULT 0,
      createdAt INTEGER NOT NULL,
      updatedAt INTEGER NOT NULL
    );
  `);
  await db.execute(`
    CREATE TABLE IF NOT EXISTS character_cards (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      systemPrompt TEXT NOT NULL,
      emoji TEXT NOT NULL DEFAULT '🎭',
      tags TEXT NOT NULL DEFAULT '[]',
      isBuiltin INTEGER NOT NULL DEFAULT 0,
      createdAt INTEGER NOT NULL,
      updatedAt INTEGER NOT NULL
    );
  `);
  await db.execute(`
    CREATE TABLE IF NOT EXISTS characters (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      appearance TEXT NOT NULL DEFAULT '',
      personality TEXT NOT NULL DEFAULT '',
      background TEXT NOT NULL DEFAULT '',
      tags TEXT NOT NULL DEFAULT '[]',
      avatar TEXT,
      isBuiltin INTEGER NOT NULL DEFAULT 0,
      createdAt INTEGER NOT NULL,
      updatedAt INTEGER NOT NULL
    );`
  );
  await db.execute(`
    CREATE TABLE IF NOT EXISTS character_arcs (
      id TEXT PRIMARY KEY,
      characterId TEXT NOT NULL,
      sessionId TEXT NOT NULL,
      worldContext TEXT NOT NULL DEFAULT '',
      event TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      turnCount INTEGER NOT NULL DEFAULT 0,
      createdAt INTEGER NOT NULL,
      FOREIGN KEY (characterId) REFERENCES characters(id) ON DELETE CASCADE
    );`
  );
  await db.execute(`
    CREATE TABLE IF NOT EXISTS session_characters (
      id TEXT PRIMARY KEY,
      sessionId TEXT NOT NULL,
      characterId TEXT NOT NULL,
      worldContext TEXT NOT NULL DEFAULT '',
      arcClearedAt INTEGER,
      createdAt INTEGER NOT NULL,
      FOREIGN KEY (characterId) REFERENCES characters(id) ON DELETE CASCADE
    );`
  );
  await db.execute(`
    CREATE TABLE IF NOT EXISTS mcp_servers (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      url TEXT NOT NULL,
      transportType TEXT NOT NULL DEFAULT 'http',
      config TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'disconnected',
      createdAt INTEGER NOT NULL,
      updatedAt INTEGER NOT NULL
    );
  `);
  await db.execute(`
    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);
  await db.execute(`
    CREATE TABLE IF NOT EXISTS world_rules (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      rules TEXT NOT NULL DEFAULT '',
      isActive INTEGER NOT NULL DEFAULT 0,
      isBuiltin INTEGER NOT NULL DEFAULT 0,
      createdAt INTEGER NOT NULL,
      updatedAt INTEGER NOT NULL
    );
  `);
  await db.execute(`
    CREATE TABLE IF NOT EXISTS world_books (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      theme TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      tags TEXT NOT NULL DEFAULT '[]',
      isActive INTEGER NOT NULL DEFAULT 0,
      isBuiltin INTEGER NOT NULL DEFAULT 0,
      violationWords TEXT NOT NULL DEFAULT '[]',
      worldBaseId TEXT NOT NULL DEFAULT '',
      customOpenings TEXT NOT NULL DEFAULT '[]',
      createdAt INTEGER NOT NULL,
      updatedAt INTEGER NOT NULL
    );
  `);
  await db.execute(`
    CREATE TABLE IF NOT EXISTS world_book_entries (
      id TEXT PRIMARY KEY,
      bookId TEXT NOT NULL,
      uid INTEGER NOT NULL,
      category TEXT NOT NULL DEFAULT '其他',
      title TEXT NOT NULL,
      "key" TEXT NOT NULL DEFAULT '[]',
      keysecondary TEXT NOT NULL DEFAULT '[]',
      content TEXT NOT NULL,
      constant INTEGER NOT NULL DEFAULT 0,
      selective INTEGER NOT NULL DEFAULT 0,
      "order" INTEGER NOT NULL DEFAULT 100,
      position TEXT NOT NULL DEFAULT 'system',
      insertion_depth INTEGER NOT NULL DEFAULT 50,
      disable INTEGER NOT NULL DEFAULT 0,
      linkedCharacterIds TEXT NOT NULL DEFAULT '[]',
      injection TEXT NOT NULL DEFAULT '{}',
      createdAt INTEGER NOT NULL,
      updatedAt INTEGER NOT NULL,
      FOREIGN KEY (bookId) REFERENCES world_books(id) ON DELETE CASCADE
    );
  `);
  await db.execute(`
    CREATE TABLE IF NOT EXISTS world_book_trash (
      id TEXT PRIMARY KEY,
      data TEXT NOT NULL,
      deletedAt INTEGER NOT NULL,
      expiredAt INTEGER NOT NULL
    );
  `);
  // 迁移（版本化）
  await runMigrations(db, options);
  await db.execute(`
    CREATE TABLE IF NOT EXISTS session_character_cards (
      id TEXT PRIMARY KEY,
      sessionId TEXT NOT NULL,
      characterCardId TEXT NOT NULL,
      worldBookId TEXT,
      createdAt INTEGER NOT NULL,
      FOREIGN KEY (characterCardId) REFERENCES character_cards(id) ON DELETE CASCADE
    );
  `);
  // 启动时清理历史遗留的孤儿关联数据（部分表没有指向 sessions 的外键）
  for (const t of ["session_characters", "session_character_cards", "character_arcs", "character_states", "session_stage_state", "messages", "favorites"]) {
    await db.execute(`DELETE FROM ${t} WHERE sessionId NOT IN (SELECT id FROM sessions);`).catch((e) => {
      logError("[db] orphan cleanup failed: " + t, String(e));
    });
  }
}

/* ---------- 基础 helper ---------- */

function getDb(): Database {
  if (!db) throw new Error("Database not initialized. Call initDb() first.");
  return db;
}

export { getDb };

/** 解析 JSON；坏值（历史数据/导入/损坏行）降级为 fallback，避免一条坏行让整表加载失败。 */
export function parseJsonSafe<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function safeStringArray(raw?: string | null): string[] {
  try {
    const parsed = JSON.parse(raw || "[]");
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** 回收站保留时长：30 天 */
export const TRASH_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

/** SQLite 单语句变量上限按 900 保守取值（实际常见上限 999） */
export const MAX_SQL_VARS = 900;

/** 允许墓碑删除的表 → 用于判断本地行是否比墓碑新的时间列 */
export const TOMBSTONE_TABLES: Record<string, string> = {
  sessions: "updatedAt",
  messages: "updatedAt",
  world_books: "updatedAt",
  world_book_entries: "updatedAt",
  character_cards: "updatedAt",
  favorites: "createdAt",
  session_characters: "createdAt",
  session_character_cards: "createdAt",
  character_arcs: "createdAt",
};

export const SQL_QUOTED_COLS = new Set(["key", "order", "position", "value", "constant", "selective", "disable"]);
export function sqlColName(c: string): string {
  return SQL_QUOTED_COLS.has(c) ? `"${c}"` : c;
}

const NUMERIC_SETTING_COLUMNS = new Set([
  "uid", "order", "insertion_depth", "createdAt", "updatedAt",
  "isBuiltin", "isActive", "constant", "selective", "disable",
  "deleted", "thinkingEnabled", "opening", "turnCount", "arcClearedAt",
  "isExtracted", "summaryUpdatedAt", "summaryCount",
]);

export function normalizeSettingValue(col: string, v: unknown): string | number | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (NUMERIC_SETTING_COLUMNS.has(col)) {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  }
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

/** 多行 INSERT OR IGNORE 批量写入（每批受变量上限约束）。返回受影响行数。 */
export async function batchInsertIgnore(
  db: Database,
  table: string,
  columns: string[],
  rows: Record<string, unknown>[],
): Promise<number> {
  if (rows.length === 0) return 0;
  const perBatch = Math.max(1, Math.floor(MAX_SQL_VARS / columns.length));
  let affected = 0;
  for (let i = 0; i < rows.length; i += perBatch) {
    const chunk = rows.slice(i, i + perBatch);
    const values: unknown[] = [];
    const tuples = chunk.map((row) => {
      const ph = columns.map((c) => {
        values.push(normalizeSettingValue(c, row[c]));
        return `$${values.length}`;
      });
      return `(${ph.join(", ")})`;
    });
    const sql = `INSERT OR IGNORE INTO ${table} (${columns.map(sqlColName).join(", ")}) VALUES ${tuples.join(", ")};`;
    affected += (await db.execute(sql, values)).rowsAffected;
  }
  return affected;
}

/** 记录墓碑（同 id 保留最新删除时间）。 */
export async function recordTombstones(list: SyncTombstoneInput[]): Promise<void> {
  const d = getDb();
  for (const t of list) {
    if (!t.id || !TOMBSTONE_TABLES[t.tableName]) continue;
    await d.execute(
      "INSERT INTO sync_tombstones (id, tableName, deletedAt) VALUES ($1, $2, $3) ON CONFLICT(id) DO UPDATE SET tableName = excluded.tableName, deletedAt = excluded.deletedAt WHERE excluded.deletedAt >= sync_tombstones.deletedAt;",
      [t.id, t.tableName, Number(t.deletedAt) || 0]
    );
  }
}

export interface SyncTombstoneInput {
  id: string;
  tableName: string;
  deletedAt: number;
}

/** 记录单条墓碑（删除消息等硬删除时调用）。 */
export async function addSyncTombstone(id: string, tableName: string): Promise<void> {
  await recordTombstones([{ id, tableName, deletedAt: Date.now() }]);
}

/** 会话级联删除前，把关联表里的行全部记为墓碑。 */
export async function recordSessionTombstones(sessionId: string): Promise<void> {
  const d = getDb();
  const now = Date.now();
  for (const table of Object.keys(TOMBSTONE_TABLES)) {
    if (table === "sessions") continue;
    await d.execute(
      `INSERT INTO sync_tombstones (id, tableName, deletedAt) SELECT id, $2, $3 FROM ${table} WHERE sessionId = $1 ON CONFLICT(id) DO UPDATE SET deletedAt = excluded.deletedAt WHERE excluded.deletedAt >= sync_tombstones.deletedAt;`,
      [sessionId, table, now]
    );
  }
  await d.execute(
    "INSERT INTO sync_tombstones (id, tableName, deletedAt) VALUES ($1, 'sessions', $2) ON CONFLICT(id) DO UPDATE SET deletedAt = excluded.deletedAt WHERE excluded.deletedAt >= sync_tombstones.deletedAt;",
    [sessionId, now]
  );
}

export async function getAppSetting(key: string): Promise<string | null> {
  const rows = await getDb().select<{ value: string }[]>(
    "SELECT value FROM app_settings WHERE key = $1 LIMIT 1;",
    [key]
  );
  return rows.length > 0 ? rows[0].value : null;
}

export async function setAppSetting(key: string, value: string): Promise<void> {
  await getDb().execute(
    "INSERT INTO app_settings (key, value) VALUES ($1, $2) ON CONFLICT(key) DO UPDATE SET value = $2;",
    [key, value]
  );
}

