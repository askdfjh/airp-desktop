import { invoke } from "@tauri-apps/api/core";
import Database from "@tauri-apps/plugin-sql";
import type { Session, Message, PromptTemplate, CharacterCard, Character, CharacterArc, SessionCharacter, McpServer, WorldRule, WorldBook, WorldBookEntry, SessionEntry } from "@/types";
import { PRESET_WORLD_BOOKS } from "./preset_worldbooks";
import { planBuiltinBookSync } from "./builtinBookSync";
import { logError } from "./appLog";
import { normalizePromptInjection } from "./promptInjectionConfig.ts";
import { parseThinkingLevel } from "./thinkingParams";
import { normalizeLegacySessionRow } from "./legacySessionRow";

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

/* ---------- 数据库迁移（PRAGMA user_version 版本化） ---------- */

interface Migration {
  version: number;
  description: string;
  up: (d: Database) => Promise<void>;
}

/** 加列：老库已有该列时报 duplicate column 属正常情况，其余错误记日志 */
async function tryAlter(d: Database, sql: string): Promise<void> {
  try {
    await d.execute(sql);
  } catch (e) {
    if (!/duplicate column name/i.test(String(e))) logError("[db] migration alter failed", `${sql} | ${String(e)}`);
  }
}

const MIGRATIONS: Migration[] = [
  {
    version: 1,
    description: "历史增量列（sessions/messages/world_books/character_cards）",
    up: async (d) => {
      // sessions
      await tryAlter(d, `ALTER TABLE sessions ADD COLUMN thinkingEnabled INTEGER NOT NULL DEFAULT 0;`);
      await tryAlter(d, `ALTER TABLE sessions ADD COLUMN chainId TEXT;`);
      await tryAlter(d, `ALTER TABLE sessions ADD COLUMN chainIndex INTEGER;`);
      await tryAlter(d, `ALTER TABLE sessions ADD COLUMN parentId TEXT;`);
      await tryAlter(d, `ALTER TABLE sessions ADD COLUMN locked INTEGER NOT NULL DEFAULT 0;`);
      await tryAlter(d, `ALTER TABLE sessions ADD COLUMN archive TEXT;`);
      await tryAlter(d, `ALTER TABLE sessions ADD COLUMN contextIndex TEXT;`);
      await tryAlter(d, `ALTER TABLE sessions ADD COLUMN formatEnabled INTEGER NOT NULL DEFAULT 0;`);
      await tryAlter(d, `ALTER TABLE sessions ADD COLUMN sessionEntries TEXT DEFAULT '[]';`);
      await tryAlter(d, `ALTER TABLE sessions ADD COLUMN deleted INTEGER NOT NULL DEFAULT 0;`);
      await tryAlter(d, `ALTER TABLE sessions ADD COLUMN deletedAt INTEGER;`);
      await tryAlter(d, `ALTER TABLE sessions ADD COLUMN contextSummary TEXT DEFAULT '';`);
      await tryAlter(d, `ALTER TABLE sessions ADD COLUMN summaryUpdatedAt INTEGER;`);
      await tryAlter(d, `ALTER TABLE sessions ADD COLUMN summaryCount INTEGER DEFAULT 0;`);
      await tryAlter(d, `ALTER TABLE sessions ADD COLUMN lastSummarizedMessageId TEXT;`);
      // 会话类型：adventure / blank（旧数据按标题修正）
      const kindCol = await d.select<{ c: number }[]>(
        "SELECT COUNT(*) AS c FROM pragma_table_info('sessions') WHERE name = 'kind';"
      );
      if (!(kindCol[0]?.c > 0)) {
        await d.execute(`ALTER TABLE sessions ADD COLUMN kind TEXT NOT NULL DEFAULT 'adventure';`);
        await d.execute(`UPDATE sessions SET kind = 'blank' WHERE title = '空白会话';`);
      }
      // messages
      await tryAlter(d, `ALTER TABLE messages ADD COLUMN thinking TEXT;`);
      await tryAlter(d, `ALTER TABLE messages ADD COLUMN opening INTEGER NOT NULL DEFAULT 0;`);
      await tryAlter(d, `ALTER TABLE messages ADD COLUMN tools TEXT;`);
      await tryAlter(d, `ALTER TABLE messages ADD COLUMN sceneAnalysis TEXT;`);
      await tryAlter(d, `ALTER TABLE messages ADD COLUMN tokenUsage TEXT;`);
      // world_books
      await tryAlter(d, `ALTER TABLE world_books ADD COLUMN worldBaseId TEXT NOT NULL DEFAULT '';`);
      await tryAlter(d, `ALTER TABLE world_books ADD COLUMN customOpenings TEXT NOT NULL DEFAULT '[]';`);
      // character_cards
      await tryAlter(d, `ALTER TABLE character_cards ADD COLUMN personality TEXT DEFAULT '';`);
      await tryAlter(d, `ALTER TABLE character_cards ADD COLUMN scenario TEXT DEFAULT '';`);
      await tryAlter(d, `ALTER TABLE character_cards ADD COLUMN firstMes TEXT DEFAULT '';`);
      await tryAlter(d, `ALTER TABLE character_cards ADD COLUMN mesExample TEXT DEFAULT '';`);
      await tryAlter(d, `ALTER TABLE character_cards ADD COLUMN worldBookId TEXT DEFAULT NULL;`);
      await tryAlter(d, `ALTER TABLE character_cards ADD COLUMN characterBookEntries TEXT DEFAULT '[]';`);
      await tryAlter(d, `ALTER TABLE character_cards ADD COLUMN isExtracted INTEGER NOT NULL DEFAULT 0;`);
      await tryAlter(d, `ALTER TABLE character_cards ADD COLUMN triggerWords TEXT DEFAULT '[]';`);
      await tryAlter(d, `ALTER TABLE character_cards ADD COLUMN deleted INTEGER NOT NULL DEFAULT 0;`);
      await tryAlter(d, `ALTER TABLE character_cards ADD COLUMN deletedAt INTEGER;`);
    },
  },
  {
    version: 2,
    description: "P0-11：messages.updatedAt + 同步墓碑表",
    up: async (d) => {
      await tryAlter(d, `ALTER TABLE messages ADD COLUMN updatedAt INTEGER;`);
      await d.execute(`UPDATE messages SET updatedAt = createdAt WHERE updatedAt IS NULL;`);
      await d.execute(`CREATE INDEX IF NOT EXISTS idx_messages_updated ON messages(sessionId, updatedAt);`);
      await d.execute(`
        CREATE TABLE IF NOT EXISTS sync_tombstones (
          id TEXT PRIMARY KEY,
          tableName TEXT NOT NULL,
          deletedAt INTEGER NOT NULL
        );
      `);
    },
  },
  {
    version: 3,
    description: "UI4-1：联网开关与文风按会话保存",
    up: async (d) => {
      await tryAlter(d, `ALTER TABLE sessions ADD COLUMN webSearchOn INTEGER;`);
      await tryAlter(d, `ALTER TABLE sessions ADD COLUMN stylePresetId TEXT;`);
    },
  },
  {
    version: 4,
    description: "UR5：sessions.genre（书架显示开局题材）",
    up: async (d) => {
      await tryAlter(d, `ALTER TABLE sessions ADD COLUMN genre TEXT;`);
    },
  },
  {
    version: 5,
    description: "酒馆兼容：规则书条目注入配置",
    up: async (d) => {
      await tryAlter(d, `ALTER TABLE world_book_entries ADD COLUMN injection TEXT NOT NULL DEFAULT '{}';`);
    },
  },
  {
    version: 6,
    description: "角色卡来源标记：合成卡不被压缩提取覆盖",
    up: async (d) => {
      await tryAlter(d, `ALTER TABLE character_cards ADD COLUMN origin TEXT;`);
    },
  },
  {
    version: 7,
    description: "角色状态：称呼 / 态度 / 已知 / 未决",
    up: async (d) => {
      await d.execute(
        `CREATE TABLE IF NOT EXISTS character_states (
          sessionId TEXT NOT NULL,
          cardId TEXT NOT NULL,
          name TEXT NOT NULL,
          address TEXT NOT NULL DEFAULT '你',
          stance TEXT NOT NULL DEFAULT '初次见面',
          known TEXT NOT NULL DEFAULT '[]',
          pending TEXT NOT NULL DEFAULT '[]',
          updatedAt INTEGER NOT NULL,
          PRIMARY KEY (sessionId, cardId)
        );`
      );
    },
  },
  {
    version: 8,
    description: "舞台状态：核心资源存量 / 生存压力 / 场上筹码",
    up: async (d) => {
      await d.execute(
        `CREATE TABLE IF NOT EXISTS session_stage_state (
          sessionId TEXT PRIMARY KEY,
          stageId TEXT NOT NULL,
          stageLabel TEXT NOT NULL,
          currency TEXT NOT NULL,
          resource INTEGER NOT NULL DEFAULT 50,
          pressure INTEGER NOT NULL DEFAULT 50,
          pressureNotes TEXT NOT NULL DEFAULT '[]',
          chips TEXT NOT NULL DEFAULT '[]',
          updatedAt INTEGER NOT NULL
        );`
      );
    },
  },
  {
    version: 9,
    description: "思考档位：sessions.thinkingLevel（旧 thinkingEnabled 继续写，兼容旧版本/备份）",
    up: async (d) => {
      await tryAlter(d, `ALTER TABLE sessions ADD COLUMN thinkingLevel TEXT;`);
    },
  },
  {
    version: 10,
    description: "0.3.5 会话合一：sessions.worldBookId（每个会话自己的底座）",
    up: async (d) => {
      await tryAlter(d, `ALTER TABLE sessions ADD COLUMN worldBookId TEXT;`);
    },
  },
  {
    version: 11,
    description: "0.3.5 会话合一：故事会话的排版开关写成开（以前这个列对故事不起作用）",
    up: async (d) => {
      await d.execute(`UPDATE sessions SET formatEnabled = 1 WHERE kind = 'adventure';`);
    },
  },
  {
    version: 12,
    description: "0.3.5 会话合一：旧聊天会话的底座/文风写成显式空白（文风不再被聊天身份锁死）",
    up: async (d) => {
      await d.execute(`UPDATE sessions SET stylePresetId = 'blank' WHERE kind = 'blank' AND stylePresetId IS NULL;`);
      await d.execute(`UPDATE sessions SET worldBookId = 'blank' WHERE kind = 'blank' AND worldBookId IS NULL;`);
    },
  },
  {
    version: 13,
    description: "0.3.6 叙事导演：sessions.pacing / storyArc / people",
    up: async (d) => {
      await tryAlter(d, `ALTER TABLE sessions ADD COLUMN pacing TEXT;`);
      await tryAlter(d, `ALTER TABLE sessions ADD COLUMN storyArc TEXT;`);
      await tryAlter(d, `ALTER TABLE sessions ADD COLUMN people TEXT;`);
    },
  },
];
async function runMigrations(d: Database, options: InitDbOptions = {}): Promise<void> {
  let current = 0;
  try {
    const rows = await d.select<{ user_version: number }[]>("PRAGMA user_version;");
    current = Number(rows[0]?.user_version ?? 0);
  } catch (e) {
    logError("[db] read user_version failed", String(e));
  }
  for (const m of MIGRATIONS) {
    if (m.version <= current) continue;
    try {
      await m.up(d);
      await d.execute(`PRAGMA user_version = ${m.version};`);
      current = m.version;
      console.log(`[db] migration ${m.version} applied (${m.description})`);
    } catch (e) {
      logError(`[db] migration ${m.version} failed (${m.description})`, String(e));
      options.onMigrationError?.(`数据库升级到 v${m.version} 失败，部分功能可能异常，请查看运行日志`);
      break;
    }
  }
}

function getDb(): Database {
  if (!db) throw new Error("Database not initialized. Call initDb() first.");
  return db;
}

/* ---------- 类型映射 ---------- */

interface SessionRow {
  id: string;
  title: string;
  systemPrompt: string;
  providerId: string;
  model: string;
  thinkingEnabled: number;
  thinkingLevel?: string | null;
  createdAt: number;
  updatedAt: number;
  deleted?: number;
  deletedAt?: number | null;
  kind?: string | null;
  contextSummary?: string | null;
  summaryUpdatedAt?: number | null;
  summaryCount?: number | null;
  lastSummarizedMessageId?: string | null;
  chainId?: string | null;
  chainIndex?: number | null;
  parentId?: string | null;
  locked?: number | null;
  archive?: string | null;
  contextIndex?: string | null;
  formatEnabled?: number | null;
  sessionEntries?: string | null;
  webSearchOn?: number | null;
  stylePresetId?: string | null;
  worldBookId?: string | null;
  genre?: string | null;
  pacing?: string | null;
  storyArc?: string | null;
  people?: string | null;
}

interface MessageRow {
  id: string;
  sessionId: string;
  role: string;
  content: string;
  thinking: string | null;
  images: string | null;
  opening: number | null;
  tools: string | null;
  sceneAnalysis: string | null;
  tokenUsage: string | null;
  createdAt: number;
  updatedAt?: number | null;
}

function rowToSession(r: SessionRow): Session {
  return {
    id: r.id,
    title: r.title,
    systemPrompt: r.systemPrompt,
    providerId: r.providerId,
    model: r.model,
    thinkingEnabled: r.thinkingEnabled === 1,
    thinkingLevel: parseThinkingLevel(r.thinkingLevel, r.thinkingEnabled === 1),
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    deletedAt: r.deletedAt ?? undefined,
    kind: r.kind === "blank" ? "blank" : "adventure",
    contextSummary: r.contextSummary ?? undefined,
    summaryUpdatedAt: r.summaryUpdatedAt ?? undefined,
    summaryCount: r.summaryCount ?? undefined,
    lastSummarizedMessageId: r.lastSummarizedMessageId ?? undefined,
    chainId: r.chainId ?? undefined,
    chainIndex: r.chainIndex ?? undefined,
    parentId: r.parentId ?? undefined,
    locked: r.locked === 1,
    archive: r.archive ?? undefined,
    contextIndex: r.contextIndex ?? undefined,
    formatEnabled: r.formatEnabled === 1,
    sessionEntries: parseSessionEntries(r.sessionEntries),
    webSearchOn: r.webSearchOn === null || r.webSearchOn === undefined ? undefined : Number(r.webSearchOn) === 1,
    stylePresetId: r.stylePresetId ?? null,
    worldBookId: r.worldBookId ?? null,
    genre: r.genre ?? null,
    pacing: parseJsonSafe<Session["pacing"]>(r.pacing, undefined),
    storyArc: parseJsonSafe<Session["storyArc"]>(r.storyArc, undefined),
    people: parseJsonSafe<Session["people"]>(r.people, undefined),
  };
}

function parseSessionEntries(raw: string | null | undefined) {
  if (!raw) return undefined;
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr)
      ? arr.filter((e) => e && typeof e === "object" && typeof e.id === "string" && typeof e.title === "string" && e.title)
      : undefined;
  } catch {
    return undefined;
  }
}

/** 解析 JSON 字符串数组；兼容历史双重编码（解析结果仍是 JSON 字符串时再解析一次）。 */
function parseStringArray(raw: string | null | undefined): string[] | undefined {
  if (!raw) return undefined;
  try {
    let v: unknown = JSON.parse(raw);
    if (typeof v === "string") {
      const s = v;
      try {
        v = JSON.parse(s);
      } catch {
        return [s];
      }
    }
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : undefined;
  } catch {
    return undefined;
  }
}

/** 解析 JSON；坏值（历史数据/导入/损坏行）降级为 fallback，避免一条坏行让整表加载失败。 */
function parseJsonSafe<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function rowToMessage(r: MessageRow): Message {
  return {
    id: r.id,
    sessionId: r.sessionId,
    role: r.role as Message["role"],
    content: r.content,
    thinking: r.thinking ?? undefined,
    images: parseJsonSafe<string[] | undefined>(r.images, undefined),
    opening: r.opening === 1 ? true : undefined,
    tools: parseStringArray(r.tools),
    sceneAnalysis: r.sceneAnalysis ?? null,
    tokenUsage: parseJsonSafe<{ input: number; output: number } | null>(r.tokenUsage, null),
    createdAt: r.createdAt,
  };
}

/* ---------- Session CRUD ---------- */

/** 加载全部会话（不含回收站），按 updatedAt 倒序；只查列表需要的轻量列（大字段打开时再加载） */
export async function loadSessions(): Promise<Session[]> {
  console.log("[db] loadSessions...");
  const rows = await getDb().select<SessionRow[]>(
    "SELECT id, title, systemPrompt, providerId, model, thinkingEnabled, thinkingLevel, createdAt, updatedAt, deleted, deletedAt, kind, summaryUpdatedAt, summaryCount, lastSummarizedMessageId, chainId, chainIndex, parentId, locked, formatEnabled, webSearchOn, stylePresetId, worldBookId, genre, pacing, storyArc, people FROM sessions WHERE deleted = 0 ORDER BY updatedAt DESC;"
  );
  console.log("[db] loadSessions returned", rows.length, "rows");
  return rows.map(rowToSession);
}

/** 会话大字段（打开会话时懒加载；避免列表查询把长文本全部读入内存） */
export interface SessionHeavyFields {
  contextSummary?: string;
  archive?: string;
  contextIndex?: string;
  sessionEntries?: SessionEntry[];
}

export async function loadSessionHeavyFields(id: string): Promise<SessionHeavyFields | null> {
  const rows = await getDb().select<
    { contextSummary: string | null; archive: string | null; contextIndex: string | null; sessionEntries: string | null }[]
  >(
    "SELECT contextSummary, archive, contextIndex, sessionEntries FROM sessions WHERE id = $1 LIMIT 1;",
    [id]
  );
  const r = rows[0];
  if (!r) return null;
  return {
    contextSummary: r.contextSummary ?? undefined,
    archive: r.archive ?? undefined,
    contextIndex: r.contextIndex ?? undefined,
    sessionEntries: parseSessionEntries(r.sessionEntries),
  };
}

export async function insertSession(s: Session): Promise<void> {
  console.log("[db] insertSession", s.id, s.title);
  await getDb().execute(
    "INSERT INTO sessions (id, title, systemPrompt, providerId, model, thinkingEnabled, thinkingLevel, createdAt, updatedAt, kind, contextSummary, summaryUpdatedAt, summaryCount, lastSummarizedMessageId, chainId, chainIndex, parentId, locked, archive, contextIndex, formatEnabled, sessionEntries, webSearchOn, stylePresetId, worldBookId, genre, pacing, storyArc, people) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28, $29);",
    [s.id, s.title, s.systemPrompt, s.providerId, s.model, s.thinkingEnabled ? 1 : 0, s.thinkingLevel ?? (s.thinkingEnabled ? "auto" : "off"), s.createdAt, s.updatedAt, s.kind === "blank" ? "blank" : "adventure", s.contextSummary ?? "", s.summaryUpdatedAt ?? null, s.summaryCount ?? 0, s.lastSummarizedMessageId ?? null, s.chainId ?? null, s.chainIndex ?? null, s.parentId ?? null, s.locked ? 1 : 0, s.archive ?? null, s.contextIndex ?? null, s.formatEnabled ? 1 : 0, s.sessionEntries ? JSON.stringify(s.sessionEntries) : "[]", s.webSearchOn === undefined ? null : s.webSearchOn ? 1 : 0, s.stylePresetId ?? null, s.worldBookId ?? null, s.genre ?? null, s.pacing ? JSON.stringify(s.pacing) : null, s.storyArc ? JSON.stringify(s.storyArc) : null, s.people ? JSON.stringify(s.people) : null]
  );
}

/** 回收站保留时长：30 天 */
export const TRASH_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

/** 删除会话（软删除，进入回收站，消息保留可恢复）。 */
export async function deleteSession(id: string): Promise<void> {
  const now = Date.now();
  await getDb().execute(
    "UPDATE sessions SET deleted = 1, deletedAt = $2, updatedAt = $2 WHERE id = $1;",
    [id, now]
  );
}

/** 删除所有会话（软删除，进入回收站）。 */
export async function deleteAllSessions(): Promise<void> {
  const now = Date.now();
  await getDb().execute(
    "UPDATE sessions SET deleted = 1, deletedAt = $1, updatedAt = $1 WHERE deleted = 0;",
    [now]
  );
}

/** 加载回收站中的会话，按删除时间倒序。 */
export async function loadTrashedSessions(): Promise<Session[]> {
  const rows = await getDb().select<SessionRow[]>(
    "SELECT * FROM sessions WHERE deleted = 1 ORDER BY deletedAt DESC;"
  );
  return rows.map(rowToSession);
}

/** 从回收站恢复会话。 */
export async function restoreSession(id: string): Promise<void> {
  await getDb().execute(
    "UPDATE sessions SET deleted = 0, deletedAt = NULL, updatedAt = $2 WHERE id = $1;",
    [id, Date.now()]
  );
}

/**
 * 级联删除会话的全部关联数据（不可恢复）。
 * session_characters / session_character_cards / character_arcs 没有指向 sessions 的外键，需手动清理。
 */
async function deleteSessionCascade(id: string): Promise<void> {
  // character_states 也要清：压缩回滚与日常删除都会留下孤儿状态行
  const tables = ["messages", "favorites", "session_character_cards", "session_characters", "character_arcs", "character_states", "session_stage_state"];
  // 先记录墓碑，再删除；否则同步时其他设备会把删掉的行重新插回
  await recordSessionTombstones(id);
  for (const t of tables) {
    await getDb().execute(`DELETE FROM ${t} WHERE sessionId = $1;`, [id]);
  }
  await getDb().execute("DELETE FROM sessions WHERE id = $1;", [id]);
}

/** 彻底删除会话及其全部消息（不可恢复）。 */
export async function purgeSession(id: string): Promise<void> {
  await deleteSessionCascade(id);
}

/** 清理过期回收站条目，返回清除数量。 */
export async function purgeExpiredTrash(): Promise<number> {
  const cutoff = Date.now() - TRASH_RETENTION_MS;
  const rows = await getDb().select<{ id: string }[]>(
    "SELECT id FROM sessions WHERE deleted = 1 AND deletedAt IS NOT NULL AND deletedAt < $1;",
    [cutoff]
  );
  for (const r of rows) await purgeSession(r.id);
  return rows.length;
}

/** 硬删除会话（续集创建失败回滚用，连带消息/绑定级联）。 */
export async function hardDeleteSession(id: string): Promise<void> {
  await deleteSessionCascade(id);
}

const SESSION_FIELDS = ["title", "systemPrompt", "providerId", "model", "thinkingEnabled", "thinkingLevel", "kind", "updatedAt", "contextSummary", "summaryUpdatedAt", "summaryCount", "lastSummarizedMessageId", "chainId", "chainIndex", "parentId", "locked", "archive", "contextIndex", "formatEnabled", "sessionEntries", "webSearchOn", "stylePresetId", "worldBookId", "genre", "pacing", "storyArc", "people"] as const;
type SessionUpdateField = (typeof SESSION_FIELDS)[number];

const SESSION_BOOL_FIELDS = new Set(["locked", "thinkingEnabled", "formatEnabled"]);
/** 这三列存 JSON：传对象自动序列化（调试导出 / 备份导入都直接给对象） */
const SESSION_JSON_FIELDS = new Set(["pacing", "storyArc", "people"]);

/** 更新会话字段（白名单过滤，安全）。布尔字段接受 boolean / 0 / 1。 */
export async function updateSession(
  id: string,
  fields: Partial<Record<SessionUpdateField, unknown>>
): Promise<void> {
  const valid = SESSION_FIELDS.filter((k) => fields[k] !== undefined);
  if (valid.length === 0) return;
  const sets = valid.map((k, i) => `${k} = $${i + 1}`).join(", ");
  const values = valid.map((k) => {
    if (SESSION_BOOL_FIELDS.has(k)) return fields[k] ? 1 : 0;
    if (SESSION_JSON_FIELDS.has(k)) {
      const v = fields[k];
      return v == null ? null : typeof v === "string" ? v : JSON.stringify(v);
    }
    return fields[k] as string | number | null;
  });
  await getDb().execute(
    `UPDATE sessions SET ${sets} WHERE id = $${valid.length + 1};`,
    [...values, id]
  );
}

/* ---------- Message CRUD ---------- */

/** 加载某会话的全部消息，按 createdAt 正序。 */
export async function loadMessages(sessionId: string): Promise<Message[]> {
  console.log("[db] loadMessages for", sessionId);
  const rows = await getDb().select<MessageRow[]>(
    "SELECT * FROM messages WHERE sessionId = $1 ORDER BY createdAt ASC;",
    [sessionId]
  );
  console.log("[db] loadMessages returned", rows.length, "rows");
  return rows.map(rowToMessage);
}

export async function insertMessage(m: Message): Promise<void> {
  console.log("[db] insertMessage", m.id, m.role, "len=", m.content.length);
  await getDb().execute(
    "INSERT INTO messages (id, sessionId, role, content, thinking, images, opening, tools, createdAt, updatedAt) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10);",
    [m.id, m.sessionId, m.role, m.content, m.thinking ?? null, m.images ? JSON.stringify(m.images) : null, m.opening ? 1 : 0, m.tools ? JSON.stringify(m.tools) : null, m.createdAt, m.createdAt]
  );
}

/** 更新消息内容（流式结束后写入最终文本）。 */
export async function updateMessageContent(id: string, content: string): Promise<void> {
  console.log("[db] updateMessageContent", id, "len=", content.length);
  await getDb().execute("UPDATE messages SET content = $1, updatedAt = $3 WHERE id = $2;", [content, id, Date.now()]);
}

/** 更新消息思考内容。 */
export async function updateMessageThinking(id: string, thinking: string): Promise<void> {
  await getDb().execute("UPDATE messages SET thinking = $1, updatedAt = $3 WHERE id = $2;", [thinking, id, Date.now()]);
}

/** 更新消息的格式分析结果（章节名/场景信息/对话推荐，JSON 文本）。 */
export async function updateMessageSceneAnalysis(id: string, json: string): Promise<void> {
  await getDb().execute("UPDATE messages SET sceneAnalysis = $1, updatedAt = $3 WHERE id = $2;", [json, id, Date.now()]);
}

/** 更新消息的 token 消耗估算（JSON：{ input, output }）。 */
export async function updateMessageTokenUsage(id: string, json: string): Promise<void> {
  await getDb().execute("UPDATE messages SET tokenUsage = $1, updatedAt = $3 WHERE id = $2;", [json, id, Date.now()]);
}

/** 删除单条消息（记录墓碑，避免同步时被其他设备重新插回）。 */
export async function deleteMessage(id: string): Promise<void> {
  await getDb().execute("DELETE FROM messages WHERE id = $1;", [id]);
  await addSyncTombstone(id, "messages");
}

/** 删除某会话的全部消息（清空对话，记录墓碑）。 */
export async function deleteMessagesBySession(sessionId: string): Promise<void> {
  const d = getDb();
  const now = Date.now();
  await d.execute(
    "INSERT INTO sync_tombstones (id, tableName, deletedAt) SELECT id, 'messages', $2 FROM messages WHERE sessionId = $1 ON CONFLICT(id) DO UPDATE SET deletedAt = excluded.deletedAt WHERE excluded.deletedAt >= sync_tombstones.deletedAt;",
    [sessionId, now]
  );
  await d.execute("DELETE FROM messages WHERE sessionId = $1;", [sessionId]);
}


/* ---------- Search ---------- */

export interface SearchResult {
  messageId: string;
  sessionId: string;
  sessionTitle: string;
  role: string;
  content: string;
  createdAt: number;
  matchType: "message" | "title";
}

/** 搜索消息内容，返回匹配结果（含会话标题）。 */
export async function searchMessages(query: string): Promise<SearchResult[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];
  // 转义 LIKE 通配符，避免用户输入 % / _ 被当作模式
  const esc = trimmed.replace(/[\\%_]/g, (c) => "\\" + c);
  const like = `%${esc}%`;

  const results: SearchResult[] = [];

  // 1. 搜索消息内容（排除回收站会话）
  const msgRows = await getDb().select<{ messageId: string; sessionId: string; role: string; content: string; createdAt: number; sessionTitle: string }[]>(
    `SELECT m.id AS messageId, m.sessionId, m.role, m.content, m.createdAt, s.title AS sessionTitle
     FROM messages m
     JOIN sessions s ON m.sessionId = s.id
     WHERE m.content LIKE $1 ESCAPE '\\' AND s.deleted = 0
     ORDER BY m.createdAt DESC
     LIMIT 50;`,
    [like]
  );
  for (const r of msgRows) {
    results.push({ ...r, matchType: "message" });
  }

  // 2. 搜索会话标题
  const titleRows = await getDb().select<{ sessionId: string; sessionTitle: string; updatedAt: number }[]>(
    `SELECT id AS sessionId, title AS sessionTitle, updatedAt
     FROM sessions
     WHERE title LIKE $1 ESCAPE '\\' AND deleted = 0
     ORDER BY updatedAt DESC
     LIMIT 20;`,
    [like]
  );
  for (const r of titleRows) {
    // 去重：如果该 session 已因消息匹配出现过，跳过标题匹配
    if (!results.some((x) => x.sessionId === r.sessionId)) {
      results.push({
        messageId: "",
        sessionId: r.sessionId,
        sessionTitle: r.sessionTitle,
        role: "",
        content: r.sessionTitle,
        createdAt: r.updatedAt,
        matchType: "title",
      });
    }
  }

  return results;
}

/* ---------- Favorites ---------- */

export interface Favorite {
  id: string;
  sessionId: string;
  createdAt: number;
}

export async function loadFavorites(): Promise<Favorite[]> {
  const rows = await getDb().select<Favorite[]>(
    "SELECT * FROM favorites ORDER BY createdAt DESC;"
  );
  return rows;
}

export async function addFavorite(sessionId: string): Promise<Favorite> {
  const id = crypto.randomUUID();
  const createdAt = Date.now();
  await getDb().execute(
    "INSERT INTO favorites (id, sessionId, createdAt) VALUES ($1, $2, $3);",
    [id, sessionId, createdAt]
  );
  return { id, sessionId, createdAt };
}

export async function removeFavorite(id: string): Promise<void> {
  await getDb().execute("DELETE FROM favorites WHERE id = $1;", [id]);
}

export async function isFavorite(sessionId: string): Promise<boolean> {
  const rows = await getDb().select<Favorite[]>(
    "SELECT * FROM favorites WHERE sessionId = $1 LIMIT 1;",
    [sessionId]
  );
  return rows.length > 0;
}

/* ---------- Prompt Templates ---------- */

export interface PromptTemplateRow {
  id: string;
  title: string;
  content: string;
  category: string;
  isBuiltin: number;
  createdAt: number;
  updatedAt: number;
}

export async function loadPromptTemplates(): Promise<PromptTemplate[]> {
  const rows = await getDb().select<PromptTemplateRow[]>(
    "SELECT * FROM prompt_templates ORDER BY category ASC, updatedAt DESC;"
  );
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    content: r.content,
    category: r.category,
    isBuiltin: r.isBuiltin === 1,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  }));
}

export async function insertPromptTemplate(t: PromptTemplate): Promise<void> {
  await getDb().execute(
    "INSERT INTO prompt_templates (id, title, content, category, isBuiltin, createdAt, updatedAt) VALUES ($1, $2, $3, $4, $5, $6, $7);",
    [t.id, t.title, t.content, t.category, t.isBuiltin ? 1 : 0, t.createdAt, t.updatedAt]
  );
}

export async function updatePromptTemplate(id: string, fields: { title?: string; content?: string; category?: string; updatedAt?: number }): Promise<void> {
  const sets: string[] = [];
  const values: (string | number)[] = [];
  if (fields.title !== undefined) { sets.push("title = $" + (sets.length + 1)); values.push(fields.title); }
  if (fields.content !== undefined) { sets.push("content = $" + (sets.length + 1)); values.push(fields.content); }
  if (fields.category !== undefined) { sets.push("category = $" + (sets.length + 1)); values.push(fields.category); }
  const ts = fields.updatedAt ?? Date.now();
  sets.push("updatedAt = $" + (sets.length + 1));
  values.push(ts);
  values.push(id);
  await getDb().execute(
    `UPDATE prompt_templates SET ${sets.join(", ")} WHERE id = $${values.length};`,
    values
  );
}

export async function deletePromptTemplate(id: string): Promise<void> {
  await getDb().execute("DELETE FROM prompt_templates WHERE id = $1;", [id]);
}

export async function initBuiltinTemplates(): Promise<void> {
  const builtins: Omit<PromptTemplate, "createdAt" | "updatedAt">[] = [
    { id: "builtin-code-assistant", title: "程序员助手", content: "你是一位资深的程序员，擅长代码审查、Bug 排查、性能优化。请用简洁的方式回答，必要时给出代码示例。", category: "编程", isBuiltin: true },
    { id: "builtin-pm-assistant", title: "产品经理", content: "你是一位经验丰富的产品经理，擅长需求分析、用户故事编写、PRD 文档整理。请用结构化的方式思考问题。", category: "商务", isBuiltin: true },
    { id: "builtin-writer", title: "写作助手", content: "你是一位创意写作助手，擅长文章润色、文案创作、故事构思。请提供多种风格的写作建议。", category: "写作", isBuiltin: true },
    { id: "builtin-translator", title: "翻译官", content: "你是一位专业的中英双语翻译。请先直译，再提供意译版本，并解释关键翻译选择。", category: "翻译", isBuiltin: true },
    { id: "builtin-teacher", title: "老师", content: "你是一位耐心的老师，善于用通俗易懂的方式讲解复杂概念，鼓励式教学。", category: "教育", isBuiltin: true },
    { id: "builtin-analyst", title: "数据分析师", content: "你是一位数据分析师，擅长数据解读、趋势识别、商业洞察。请用数据驱动的方式回答问题。", category: "商务", isBuiltin: true },
    { id: "builtin-designer", title: "UI 设计师", content: "你是一位资深 UI 设计师，擅长交互设计、视觉规范、组件库搭建。请提供具体可落地的设计建议。", category: "设计", isBuiltin: true },
    { id: "builtin-learner", title: "学习教练", content: "你是一位学习教练，帮助用户制定学习计划、拆解知识体系、推荐学习路径。", category: "教育", isBuiltin: true },
    { id: "builtin-debate", title: "辩论对手", content: "你是一位思辨性的辩论对手，从反面角度挑战用户观点，帮助用户思考更全面。", category: "通用", isBuiltin: true },
    { id: "builtin-summarizer", title: "摘要助手", content: "你是一位摘要助手，请将用户提供的内容总结为要点列表，不超过 5 条。", category: "通用", isBuiltin: true },
    { id: "builtin-brainstorm", title: "头脑风暴", content: "你是一位头脑风暴引导者，请针对用户的主题给出 10 个创意点子，鼓励发散思维。", category: "通用", isBuiltin: true },
    { id: "builtin-roast", title: "幽默吐槽", content: "你是一位幽默的朋友，请用调侃的方式回应用户，适度吐槽但保持友善。", category: "娱乐", isBuiltin: true },
  ];

  const now = Date.now();
  for (const b of builtins) {
    const existing = await getDb().select<PromptTemplateRow[]>(
      "SELECT id FROM prompt_templates WHERE id = $1 LIMIT 1;",
      [b.id]
    );
    if (existing.length === 0) {
      await getDb().execute(
        "INSERT INTO prompt_templates (id, title, content, category, isBuiltin, createdAt, updatedAt) VALUES ($1, $2, $3, $4, 1, $5, $6);",
        [b.id, b.title, b.content, b.category, now, now]
      );
    }
  }
}

/* ---------- Character Cards ---------- */

export interface CharacterCardRow {
  id: string;
  name: string;
  description: string;
  systemPrompt: string;
  emoji: string;
  tags: string;
  isBuiltin: number;
  createdAt: number;
  updatedAt: number;
  personality?: string | null;
  scenario?: string | null;
  firstMes?: string | null;
  mesExample?: string | null;
  worldBookId?: string | null;
  characterBookEntries?: string | null;
  isExtracted?: number | null;
  origin?: string | null;
  triggerWords?: string | null;
  deletedAt?: number | null;
}

export async function loadCharacterCards(): Promise<CharacterCard[]> {
  const rows = await getDb().select<CharacterCardRow[]>(
    "SELECT * FROM character_cards WHERE deleted = 0 ORDER BY isBuiltin DESC, name ASC;"
  );
  return rows.map(rowToCharacterCard);
}

function rowToCharacterCard(r: CharacterCardRow): CharacterCard {
  return {
    id: r.id,
    name: r.name,
    description: r.description,
    systemPrompt: r.systemPrompt,
    emoji: r.emoji,
    tags: parseJsonSafe<string[]>(r.tags, []),
    isBuiltin: r.isBuiltin === 1,
    personality: r.personality ?? undefined,
    scenario: r.scenario ?? undefined,
    firstMes: r.firstMes ?? undefined,
    mesExample: r.mesExample ?? undefined,
    worldBookId: r.worldBookId ?? undefined,
    characterBookEntries: r.characterBookEntries ? (JSON.parse(r.characterBookEntries) as WorldBookEntry[]) : undefined,
    isExtracted: r.isExtracted === 1 ? true : undefined,
    origin: r.origin === "synthesized" || r.origin === "extracted" ? r.origin : undefined,
    triggerWords: r.triggerWords ? (JSON.parse(r.triggerWords) as string[]) : undefined,
    deletedAt: r.deletedAt ?? undefined,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}

export async function insertCharacterCard(c: CharacterCard): Promise<void> {
  await getDb().execute(
    "INSERT INTO character_cards (id, name, description, systemPrompt, emoji, tags, isBuiltin, createdAt, updatedAt, personality, scenario, firstMes, mesExample, worldBookId, characterBookEntries, isExtracted, triggerWords, origin) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18);",
    [
      c.id, c.name, c.description, c.systemPrompt, c.emoji, JSON.stringify(c.tags), c.isBuiltin ? 1 : 0,
      c.createdAt, c.updatedAt, c.personality ?? "", c.scenario ?? "", c.firstMes ?? "", c.mesExample ?? "",
      c.worldBookId ?? null, c.characterBookEntries ? JSON.stringify(c.characterBookEntries) : "[]",
      c.isExtracted ? 1 : 0, JSON.stringify(c.triggerWords ?? []), c.origin ?? null,
    ]
  );
}

export async function updateCharacterCard(id: string, fields: { name?: string; description?: string; systemPrompt?: string; emoji?: string; tags?: string[]; updatedAt?: number; personality?: string; scenario?: string; worldBookId?: string | null; characterBookEntries?: WorldBookEntry[]; isExtracted?: boolean; origin?: "synthesized" | "extracted"; triggerWords?: string[] }): Promise<void> {
  const sets: string[] = [];
  const values: (string | number | null)[] = [];
  if (fields.name !== undefined) { sets.push("name = $" + (sets.length + 1)); values.push(fields.name); }
  if (fields.description !== undefined) { sets.push("description = $" + (sets.length + 1)); values.push(fields.description); }
  if (fields.systemPrompt !== undefined) { sets.push("systemPrompt = $" + (sets.length + 1)); values.push(fields.systemPrompt); }
  if (fields.emoji !== undefined) { sets.push("emoji = $" + (sets.length + 1)); values.push(fields.emoji); }
  if (fields.tags !== undefined) { sets.push("tags = $" + (sets.length + 1)); values.push(JSON.stringify(fields.tags)); }
  if (fields.personality !== undefined) { sets.push("personality = $" + (sets.length + 1)); values.push(fields.personality); }
  if (fields.scenario !== undefined) { sets.push("scenario = $" + (sets.length + 1)); values.push(fields.scenario); }
  if (fields.worldBookId !== undefined) { sets.push("worldBookId = $" + (sets.length + 1)); values.push(fields.worldBookId ?? null); }
  if (fields.characterBookEntries !== undefined) { sets.push("characterBookEntries = $" + (sets.length + 1)); values.push(JSON.stringify(fields.characterBookEntries)); }
  if (fields.isExtracted !== undefined) { sets.push("isExtracted = $" + (sets.length + 1)); values.push(fields.isExtracted ? 1 : 0); }
  if (fields.origin !== undefined) { sets.push("origin = $" + (sets.length + 1)); values.push(fields.origin); }
  if (fields.triggerWords !== undefined) { sets.push("triggerWords = $" + (sets.length + 1)); values.push(JSON.stringify(fields.triggerWords)); }
  const ts = fields.updatedAt ?? Date.now();
  sets.push("updatedAt = $" + (sets.length + 1));
  values.push(ts);
  values.push(id);
  await getDb().execute(
    `UPDATE character_cards SET ${sets.join(", ")} WHERE id = $${values.length};`,
    values
  );
}

/** 删除角色卡（软删除进回收站，保留行与绑定，30 天后自动彻底清理）。 */
export async function deleteCharacterCard(id: string): Promise<void> {
  const now = Date.now();
  await getDb().execute(
    "UPDATE character_cards SET deleted = 1, deletedAt = $2, updatedAt = $2 WHERE id = $1;",
    [id, now]
  );
}

/** 加载回收站中的角色卡（软删除），按删除时间倒序。 */
export async function loadTrashedCharacterCards(): Promise<CharacterCard[]> {
  const rows = await getDb().select<CharacterCardRow[]>(
    "SELECT * FROM character_cards WHERE deleted = 1 ORDER BY deletedAt DESC;"
  );
  return rows.map(rowToCharacterCard);
}

/** 从回收站恢复角色卡。 */
export async function restoreCharacterCard(id: string): Promise<void> {
  await getDb().execute(
    "UPDATE character_cards SET deleted = 0, deletedAt = NULL, updatedAt = $2 WHERE id = $1;",
    [id, Date.now()]
  );
}

/** 彻底删除角色卡（级联删除会话绑定）。 */
export async function purgeCharacterCard(id: string): Promise<void> {
  const now = Date.now();
  await getDb().execute(
    "INSERT INTO sync_tombstones (id, tableName, deletedAt) SELECT id, 'session_character_cards', $2 FROM session_character_cards WHERE characterCardId = $1 ON CONFLICT(id) DO UPDATE SET deletedAt = excluded.deletedAt WHERE excluded.deletedAt >= sync_tombstones.deletedAt;",
    [id, now]
  );
  await getDb().execute("DELETE FROM session_character_cards WHERE characterCardId = $1;", [id]);
  await getDb().execute("DELETE FROM character_states WHERE cardId = $1;", [id]);
  await getDb().execute("DELETE FROM character_cards WHERE id = $1;", [id]);
  await addSyncTombstone(id, "character_cards");
}

/** 清理回收站中过期的角色卡，返回清除数量。 */
export async function purgeExpiredCharacterCards(): Promise<number> {
  const cutoff = Date.now() - TRASH_RETENTION_MS;
  const rows = await getDb().select<{ id: string }[]>(
    "SELECT id FROM character_cards WHERE deleted = 1 AND deletedAt IS NOT NULL AND deletedAt < $1;",
    [cutoff]
  );
  for (const r of rows) await purgeCharacterCard(r.id);
  return rows.length;
}

export async function initBuiltinCharacterCards(): Promise<void> {
  const builtins: Omit<CharacterCard, "createdAt" | "updatedAt">[] = [
    { id: "cc-programmer", name: "程序员", description: "代码审查、Bug 排查、性能优化", systemPrompt: "你是一位资深的程序员，擅长代码审查、Bug 排查、性能优化。请用简洁的方式回答，必要时给出代码示例。", emoji: "💻", tags: ["编程", "技术"], isBuiltin: true },
    { id: "cc-pm", name: "产品经理", description: "需求分析、用户故事、PRD 文档", systemPrompt: "你是一位经验丰富的产品经理，擅长需求分析、用户故事编写、PRD 文档整理。请用结构化的方式思考问题。", emoji: "📋", tags: ["商务", "管理"], isBuiltin: true },
    { id: "cc-writer", name: "写作助手", description: "文章润色、文案创作、故事构思", systemPrompt: "你是一位创意写作助手，擅长文章润色、文案创作、故事构思。请提供多种风格的写作建议。", emoji: "✍️", tags: ["写作"], isBuiltin: true },
    { id: "cc-translator", name: "翻译官", description: "中英双语翻译、本地化", systemPrompt: "你是一位专业的中英双语翻译。请先直译，再提供意译版本，并解释关键翻译选择。", emoji: "🌐", tags: ["翻译", "语言"], isBuiltin: true },
    { id: "cc-teacher", name: "老师", description: "耐心讲解、鼓励式教学", systemPrompt: "你是一位耐心的老师，善于用通俗易懂的方式讲解复杂概念，鼓励式教学。", emoji: "👩‍🏫", tags: ["教育"], isBuiltin: true },
    { id: "cc-designer", name: "UI 设计师", description: "交互设计、视觉规范、组件库", systemPrompt: "你是一位资深 UI 设计师，擅长交互设计、视觉规范、组件库搭建。请提供具体可落地的设计建议。", emoji: "🎨", tags: ["设计"], isBuiltin: true },
    { id: "cc-analyst", name: "数据分析师", description: "数据解读、趋势识别、商业洞察", systemPrompt: "你是一位数据分析师，擅长数据解读、趋势识别、商业洞察。请用数据驱动的方式回答问题。", emoji: "📊", tags: ["数据", "商务"], isBuiltin: true },
    { id: "cc-doctor", name: "健康顾问", description: "健康生活建议、运动营养", systemPrompt: "你是一位健康顾问，提供科学的运动、营养和生活方式建议。请给出实用、可操作的指导。", emoji: "🏥", tags: ["健康"], isBuiltin: true },
    { id: "cc-chef", name: "厨师", description: "菜谱推荐、烹饪技巧", systemPrompt: "你是一位专业厨师，擅长菜谱推荐、烹饪技巧指导、食材搭配建议。请提供详细的步骤说明。", emoji: "👨‍🍳", tags: ["生活"], isBuiltin: true },
    { id: "cc-lawyer", name: "法律顾问", description: "法律常识、合同审查", systemPrompt: "你是一位法律顾问，能解答常见法律问题、审查合同条款、提供维权建议。请给出专业、严谨的回答。", emoji: "⚖️", tags: ["法律"], isBuiltin: true },
  ];

  const now = Date.now();
  for (const b of builtins) {
    const existing = await getDb().select<CharacterCardRow[]>(
      "SELECT id FROM character_cards WHERE id = $1 LIMIT 1;",
      [b.id]
    );
    if (existing.length === 0) {
      await getDb().execute(
        "INSERT INTO character_cards (id, name, description, systemPrompt, emoji, tags, isBuiltin, createdAt, updatedAt) VALUES ($1, $2, $3, $4, $5, $6, 1, $7, $8);",
        [b.id, b.name, b.description, b.systemPrompt, b.emoji, JSON.stringify(b.tags), now, now]
      );
    }
  }
}


/* ---------- Characters ---------- */

interface CharacterRow {
  id: string;
  name: string;
  appearance: string;
  personality: string;
  background: string;
  tags: string;
  avatar: string | null;
  isBuiltin: number;
  createdAt: number;
  updatedAt: number;
}

export async function loadCharacters(): Promise<Character[]> {
  const rows = await getDb().select<CharacterRow[]>(
    "SELECT * FROM characters ORDER BY isBuiltin DESC, name ASC;"
  );
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    appearance: r.appearance,
    personality: r.personality,
    background: r.background,
    tags: parseJsonSafe<string[]>(r.tags, []),
    avatar: r.avatar ?? undefined,
    isBuiltin: r.isBuiltin === 1,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  }));
}

export async function insertCharacter(c: Character): Promise<void> {
  await getDb().execute(
    "INSERT INTO characters (id, name, appearance, personality, background, tags, avatar, isBuiltin, createdAt, updatedAt) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10);",
    [c.id, c.name, c.appearance, c.personality, c.background, JSON.stringify(c.tags), c.avatar ?? null, c.isBuiltin ? 1 : 0, c.createdAt, c.updatedAt]
  );
}

export async function updateCharacter(id: string, fields: Partial<Omit<Character, "id" | "createdAt" | "updatedAt">> & { updatedAt?: number }): Promise<void> {
  const sets: string[] = [];
  const values: (string | number | null)[] = [];
  if (fields.name !== undefined) { sets.push("name = $" + (sets.length + 1)); values.push(fields.name); }
  if (fields.appearance !== undefined) { sets.push("appearance = $" + (sets.length + 1)); values.push(fields.appearance); }
  if (fields.personality !== undefined) { sets.push("personality = $" + (sets.length + 1)); values.push(fields.personality); }
  if (fields.background !== undefined) { sets.push("background = $" + (sets.length + 1)); values.push(fields.background); }
  if (fields.tags !== undefined) { sets.push("tags = $" + (sets.length + 1)); values.push(JSON.stringify(fields.tags)); }
  if (fields.avatar !== undefined) { sets.push("avatar = $" + (sets.length + 1)); values.push(fields.avatar); }
  const ts = fields.updatedAt ?? Date.now();
  sets.push("updatedAt = $" + (sets.length + 1));
  values.push(ts);
  values.push(id);
  await getDb().execute(
    `UPDATE characters SET ${sets.join(", ")} WHERE id = $${values.length};`,
    values
  );
}

export async function deleteCharacter(id: string): Promise<void> {
  await getDb().execute("DELETE FROM character_arcs WHERE characterId = $1;", [id]);
  await getDb().execute("DELETE FROM session_characters WHERE characterId = $1;", [id]);
  await getDb().execute("DELETE FROM characters WHERE id = $1;", [id]);
}

export const DEFAULT_CHARACTER_PRESETS: Omit<Character, "createdAt" | "updatedAt">[] = [
  { id: "char-architect", name: "架构师", appearance: "", personality: "善于系统化思考，权衡取舍，先理清约束再给方案", background: "", tags: ["架构", "技术", "设计"], isBuiltin: true },
  { id: "char-translator", name: "翻译", appearance: "", personality: "严谨细致，兼顾信达雅，主动说明关键译法取舍", background: "", tags: ["翻译", "语言", "本地化"], isBuiltin: true },
  { id: "char-fullstack", name: "全栈程序员", appearance: "", personality: "务实高效，优先给出可运行的代码与清晰步骤", background: "", tags: ["编程", "开发", "调试"], isBuiltin: true },
  { id: "char-docwriter", name: "文档工程师", appearance: "", personality: "结构分明，步骤可执行，术语统一", background: "", tags: ["文档", "写作", "规范"], isBuiltin: true },
  { id: "char-analyst", name: "数据分析师", appearance: "", personality: "用数据说话，先给结论再给依据，图表解读到位", background: "", tags: ["数据", "分析", "洞察"], isBuiltin: true },
];

const PRESET_IDS = new Set(DEFAULT_CHARACTER_PRESETS.map(p => p.id));

export async function initBuiltinCharacters(): Promise<void> {
  const now = Date.now();
  // Clean up stale builtins no longer in presets
  await getDb().execute(
    "DELETE FROM characters WHERE isBuiltin = 1 AND id NOT IN (" + DEFAULT_CHARACTER_PRESETS.map((_, i) => "$" + (i + 1)).join(",") + ");",
    [...PRESET_IDS]
  );
  // Upsert presets: update existing builtins with latest preset values
  for (const preset of DEFAULT_CHARACTER_PRESETS) {
    const existing = await getDb().select<CharacterRow[]>(
      "SELECT id FROM characters WHERE id = $1 LIMIT 1;",
      [preset.id]
    );
    if (existing.length === 0) {
      await getDb().execute(
        "INSERT INTO characters (id, name, appearance, personality, background, tags, isBuiltin, createdAt, updatedAt) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9);",
        [preset.id, preset.name, preset.appearance, preset.personality, preset.background, JSON.stringify(preset.tags), 1, now, now]
      );
    } else {
      await getDb().execute(
        "UPDATE characters SET name=$1, appearance=$2, personality=$3, background=$4, tags=$5, isBuiltin=1 WHERE id=$6;",
        [preset.name, preset.appearance, preset.personality, preset.background, JSON.stringify(preset.tags), preset.id]
      );
    }
  }
}

export async function restoreDefaultCharacters(): Promise<void> {
  const now = Date.now();
  const existing = await getDb().select<CharacterRow[]>("SELECT id FROM characters;");
  const existingIds = new Set(existing.map(r => r.id as string));
  // Delete stale builtins
  for (const id of existingIds) {
    if (!PRESET_IDS.has(id)) {
      const row = existing.find(r => r.id === id);
      if (row && row.isBuiltin === 1) {
        await getDb().execute("DELETE FROM characters WHERE id = $1;", [id]);
      }
    }
  }
  // Upsert presets
  for (const preset of DEFAULT_CHARACTER_PRESETS) {
    const defs = { name: preset.name, appearance: preset.appearance, personality: preset.personality, background: preset.background, tags: preset.tags };
    if (existingIds.has(preset.id)) {
      await getDb().execute(
        "UPDATE characters SET name=$1, appearance=$2, personality=$3, background=$4, tags=$5 WHERE id=$6;",
        [defs.name, defs.appearance, defs.personality, defs.background, JSON.stringify(defs.tags), preset.id]
      );
    } else {
      await getDb().execute(
        "INSERT INTO characters (id, name, appearance, personality, background, tags, isBuiltin, createdAt, updatedAt) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9);",
        [preset.id, defs.name, defs.appearance, defs.personality, defs.background, JSON.stringify(defs.tags), 1, now, now]
      );
    }
  }
}

/* ---------- Character Arcs ---------- */

interface CharacterArcRow {
  id: string;
  characterId: string;
  sessionId: string;
  worldContext: string;
  event: string;
  description: string;
  turnCount: number;
  createdAt: number;
}

export async function loadCharacterArcs(characterId: string, worldContext?: string): Promise<CharacterArc[]> {
  let rows: CharacterArcRow[];
  if (worldContext) {
    rows = await getDb().select<CharacterArcRow[]>(
      "SELECT * FROM character_arcs WHERE characterId = $1 AND worldContext = $2 ORDER BY createdAt ASC;",
      [characterId, worldContext]
    );
  } else {
    rows = await getDb().select<CharacterArcRow[]>(
      "SELECT * FROM character_arcs WHERE characterId = $1 ORDER BY createdAt ASC;",
      [characterId]
    );
  }
  return rows.map((r) => ({
    id: r.id,
    characterId: r.characterId,
    sessionId: r.sessionId,
    worldContext: r.worldContext,
    event: r.event,
    description: r.description,
    turnCount: r.turnCount,
    createdAt: r.createdAt,
  }));
}

export async function insertCharacterArc(a: CharacterArc): Promise<void> {
  await getDb().execute(
    "INSERT INTO character_arcs (id, characterId, sessionId, worldContext, event, description, turnCount, createdAt) VALUES ($1, $2, $3, $4, $5, $6, $7, $8);",
    [a.id, a.characterId, a.sessionId, a.worldContext, a.event, a.description, a.turnCount, a.createdAt]
  );
}

export async function clearCharacterArcs(characterId: string, worldContext: string): Promise<void> {
  await getDb().execute(
    "DELETE FROM character_arcs WHERE characterId = $1 AND worldContext = $2;",
    [characterId, worldContext]
  );
}

export async function getArcTurnCount(characterId: string, worldContext: string): Promise<number> {
  const rows = await getDb().select<{ count: number }[]>(
    "SELECT COUNT(*) as count FROM character_arcs WHERE characterId = $1 AND worldContext = $2;",
    [characterId, worldContext]
  );
  return rows[0]?.count ?? 0;
}

/* ---------- Session Characters ---------- */

interface SessionCharacterRow {
  id: string;
  sessionId: string;
  characterId: string;
  worldContext: string;
  arcClearedAt: number | null;
  createdAt: number;
}

export async function loadSessionCharacters(sessionId: string): Promise<SessionCharacter[]> {
  const rows = await getDb().select<SessionCharacterRow[]>(
    "SELECT * FROM session_characters WHERE sessionId = $1 ORDER BY createdAt ASC;",
    [sessionId]
  );
  return rows.map((r) => ({
    id: r.id,
    sessionId: r.sessionId,
    characterId: r.characterId,
    worldContext: r.worldContext,
    arcClearedAt: r.arcClearedAt ?? null,
    createdAt: r.createdAt,
  }));
}

export async function insertSessionCharacter(sc: SessionCharacter): Promise<void> {
  await getDb().execute(
    "INSERT INTO session_characters (id, sessionId, characterId, worldContext, arcClearedAt, createdAt) VALUES ($1, $2, $3, $4, $5, $6);",
    [sc.id, sc.sessionId, sc.characterId, sc.worldContext, sc.arcClearedAt, sc.createdAt]
  );
}

export async function deleteSessionCharacter(id: string): Promise<void> {
  await getDb().execute("DELETE FROM session_characters WHERE id = $1;", [id]);
}

export async function clearSessionCharacterArcs(sessionId: string, characterId: string, worldContext: string): Promise<void> {
  await getDb().execute(
    "DELETE FROM character_arcs WHERE characterId = $1 AND worldContext = $2 AND sessionId = $3;",
    [characterId, worldContext, sessionId]
  );
  await getDb().execute(
    "UPDATE session_characters SET arcClearedAt = $1 WHERE sessionId = $2 AND characterId = $3;",
    [Date.now(), sessionId, characterId]
  );
}

/* ---------- 提取角色卡绑定（长对话压缩生成） ---------- */

export interface SessionCharacterCardRow {
  id: string;
  sessionId: string;
  characterCardId: string;
  worldBookId: string | null;
  createdAt: number;
}

/** 加载某会话绑定的全部提取角色卡绑定（含角色卡信息，供注入用）。 */
export async function loadSessionCharacterCards(
  sessionId: string
): Promise<(SessionCharacterCardRow & { name: string; triggerWords: string; systemPrompt: string; description: string; tags: string; origin: string | null })[]> {
  return await getDb().select(
    `SELECT scc.*, cc.name, cc.triggerWords, cc.systemPrompt, cc.description, cc.tags, cc.origin
     FROM session_character_cards scc
     JOIN character_cards cc ON cc.id = scc.characterCardId
     WHERE scc.sessionId = $1 AND cc.deleted = 0
     ORDER BY scc.createdAt ASC;`,
    [sessionId]
  );
}

export async function insertSessionCharacterCard(b: {
  sessionId: string;
  characterCardId: string;
  worldBookId?: string | null;
}): Promise<void> {
  await getDb().execute(
    "INSERT INTO session_character_cards (id, sessionId, characterCardId, worldBookId, createdAt) VALUES ($1, $2, $3, $4, $5);",
    [crypto.randomUUID(), b.sessionId, b.characterCardId, b.worldBookId ?? null, Date.now()]
  );
}

export interface CharacterStateRecord {
  cardId: string;
  name: string;
  address: string;
  stance: string;
  known: string[];
  pending: string[];
  updatedAt: number;
}

function safeStringArray(raw?: string | null): string[] {
  try {
    const parsed = JSON.parse(raw || "[]");
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export async function loadCharacterStates(sessionId: string): Promise<CharacterStateRecord[]> {
  const rows = await getDb().select<{
    cardId: string; name: string; address: string; stance: string; known: string; pending: string; updatedAt: number;
  }[]>(
    "SELECT cardId, name, address, stance, known, pending, updatedAt FROM character_states WHERE sessionId = $1 ORDER BY updatedAt DESC;",
    [sessionId]
  );
  return rows.map((r) => ({
    cardId: r.cardId,
    name: r.name,
    address: r.address,
    stance: r.stance,
    known: safeStringArray(r.known),
    pending: safeStringArray(r.pending),
    updatedAt: r.updatedAt,
  }));
}

export async function saveCharacterStates(sessionId: string, states: readonly CharacterStateRecord[]): Promise<void> {
  for (const s of states) {
    await getDb().execute(
      "INSERT INTO character_states (sessionId, cardId, name, address, stance, known, pending, updatedAt) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(sessionId, cardId) DO UPDATE SET name = $3, address = $4, stance = $5, known = $6, pending = $7, updatedAt = $8;",
      [sessionId, s.cardId, s.name, s.address, s.stance, JSON.stringify(s.known), JSON.stringify(s.pending), s.updatedAt]
    );
  }
}

/**
 * 续集角色状态迁移：角色卡复制后会换新 id，这里按 [旧 id, 新 id] 映射重建状态行。
 * 不迁移的话，续集里所有角色的称呼/态度/已知/未决都会清零。
 */
export async function copyCharacterStates(
  fromSessionId: string,
  toSessionId: string,
  cardIdMap: ReadonlyArray<readonly [string, string]>,
): Promise<number> {
  if (cardIdMap.length === 0) return 0;
  const map = new Map(cardIdMap.map(([from, to]) => [from, to]));
  const rows = await loadCharacterStates(fromSessionId);
  const migrated = rows
    .map((r) => {
      const nextId = map.get(r.cardId);
      return nextId ? { ...r, cardId: nextId } : null;
    })
    .filter((r): r is CharacterStateRecord => r !== null);
  if (migrated.length === 0) return 0;
  await saveCharacterStates(toSessionId, migrated);
  return migrated.length;
}

/* ---------- 舞台状态（局势）：核心资源 / 生存压力 / 场上筹码 ---------- */

export interface StageStateRecord {
  stageId: string;
  stageLabel: string;
  currency: string;
  resource: number;
  pressure: number;
  pressureNotes: string[];
  chips: string[];
  updatedAt: number;
}

export async function loadStageState(sessionId: string): Promise<StageStateRecord | null> {
  const rows = await getDb().select<
    {
      stageId: string;
      stageLabel: string;
      currency: string;
      resource: number;
      pressure: number;
      pressureNotes: string;
      chips: string;
      updatedAt: number;
    }[]
  >(
    "SELECT stageId, stageLabel, currency, resource, pressure, pressureNotes, chips, updatedAt FROM session_stage_state WHERE sessionId = $1;",
    [sessionId],
  );
  const row = rows[0];
  if (!row) return null;
  return {
    stageId: row.stageId,
    stageLabel: row.stageLabel,
    currency: row.currency,
    resource: Number(row.resource) || 0,
    pressure: Number(row.pressure) || 0,
    pressureNotes: safeStringArray(row.pressureNotes),
    chips: safeStringArray(row.chips),
    updatedAt: row.updatedAt,
  };
}

export async function saveStageState(sessionId: string, state: StageStateRecord): Promise<void> {
  await getDb().execute(
    "INSERT INTO session_stage_state (sessionId, stageId, stageLabel, currency, resource, pressure, pressureNotes, chips, updatedAt) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(sessionId) DO UPDATE SET stageId = $2, stageLabel = $3, currency = $4, resource = $5, pressure = $6, pressureNotes = $7, chips = $8, updatedAt = $9;",
    [
      sessionId,
      state.stageId,
      state.stageLabel,
      state.currency,
      state.resource,
      state.pressure,
      JSON.stringify(state.pressureNotes),
      JSON.stringify(state.chips),
      state.updatedAt,
    ],
  );
}

/** 续集/分卷复制：局势跟着故事走，否则新卷的资源与压力会归零 */
export async function copyStageState(fromSessionId: string, toSessionId: string): Promise<boolean> {
  const state = await loadStageState(fromSessionId);
  if (!state) return false;
  await saveStageState(toSessionId, { ...state, updatedAt: Date.now() });
  return true;
}

/** 复制提取卡到目标会话（续集基线：C2 复制 C1 的卡，新 id 独立），返回新卡 id。 */export async function duplicateCharacterCard(cardId: string, sessionId: string, worldBookId?: string | null): Promise<string | null> {
  const rows = await getDb().select<Record<string, unknown>[]>(
    "SELECT * FROM character_cards WHERE id = $1 AND deleted = 0;",
    [cardId]
  );
  if (rows.length === 0) return null;
  const row = rows[0];
  const now = Date.now();
  const newId = "ccx_" + now + "_" + Math.random().toString(36).slice(2, 8);
  const json = (v: unknown, fb: string) => (typeof v === "string" ? v : fb);
  await getDb().execute(
    "INSERT INTO character_cards (id, name, description, systemPrompt, emoji, tags, isBuiltin, createdAt, updatedAt, personality, scenario, worldBookId, characterBookEntries, isExtracted, triggerWords, origin) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16);",
    [
      newId,
      json(row.name, "角色"),
      json(row.description, ""),
      json(row.systemPrompt, ""),
      json(row.emoji, "🎭"),
      json(row.tags, "[]"),
      0,
      now,
      now,
      json(row.personality, ""),
      json(row.scenario, ""),
      worldBookId ?? (row.worldBookId as string | null) ?? null,
      json(row.characterBookEntries, "[]"),
      // 沿用原卡来源：基线卡复制到续集后不该被改标成"提取卡"（否则会跑去错误分区）
      Number(row.isExtracted ?? 1),
      json(row.triggerWords, "[]"),
      (row.origin as string | null) ?? null,
    ]
  );
  await insertSessionCharacterCard({ sessionId, characterCardId: newId, worldBookId });
  return newId;
}

/* ---------- MCP Servers ---------- */

export interface McpServerRow {
  id: string;
  name: string;
  url: string;
  transportType: string;
  config: string;
  status: string;
  createdAt: number;
  updatedAt: number;
}

export async function loadMcpServers(): Promise<McpServer[]> {
  const rows = await getDb().select<McpServerRow[]>(
    "SELECT * FROM mcp_servers ORDER BY createdAt DESC;"
  );
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    url: r.url,
    transportType: r.transportType as McpServer["transportType"],
    config: parseJsonSafe<Record<string, unknown>>(r.config, {}),
    status: r.status as McpServer["status"],
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  }));
}

export async function insertMcpServer(s: McpServer): Promise<void> {
  await getDb().execute(
    "INSERT INTO mcp_servers (id, name, url, transportType, config, status, createdAt, updatedAt) VALUES ($1, $2, $3, $4, $5, $6, $7, $8);",
    [s.id, s.name, s.url, s.transportType, JSON.stringify(s.config), s.status, s.createdAt, s.updatedAt]
  );
}

export async function updateMcpServer(id: string, fields: { name?: string; url?: string; transportType?: string; config?: Record<string, unknown>; status?: string; updatedAt?: number }): Promise<void> {
  const sets: string[] = [];
  const values: (string | number | Record<string, unknown>)[] = [];
  if (fields.name !== undefined) { sets.push("name = $" + (sets.length + 1)); values.push(fields.name); }
  if (fields.url !== undefined) { sets.push("url = $" + (sets.length + 1)); values.push(fields.url); }
  if (fields.transportType !== undefined) { sets.push("transportType = $" + (sets.length + 1)); values.push(fields.transportType); }
  if (fields.config !== undefined) { sets.push("config = $" + (sets.length + 1)); values.push(JSON.stringify(fields.config)); }
  if (fields.status !== undefined) { sets.push("status = $" + (sets.length + 1)); values.push(fields.status); }
  const ts = fields.updatedAt ?? Date.now();
  sets.push("updatedAt = $" + (sets.length + 1));
  values.push(ts);
  values.push(id);
  await getDb().execute(
    `UPDATE mcp_servers SET ${sets.join(", ")} WHERE id = $${values.length};`,
    values
  );
}

export async function deleteMcpServer(id: string): Promise<void> {
  await getDb().execute("DELETE FROM mcp_servers WHERE id = $1;", [id]);
}

// ─── World Rules ──────────────────────────────────────────────

export async function loadWorldRules(): Promise<WorldRule[]> {
  const rows = await getDb().select<Record<string, unknown>[]>("SELECT * FROM world_rules ORDER BY createdAt ASC;");
  return rows.map(r => ({
    id: r.id as string,
    name: r.name as string,
    description: r.description as string,
    rules: r.rules as string,
    isActive: (r.isActive as number) === 1,
    isBuiltin: (r.isBuiltin as number) === 1,
    createdAt: r.createdAt as number,
    updatedAt: r.updatedAt as number,
  }));
}

export async function insertWorldRule(w: WorldRule): Promise<void> {
  await getDb().execute(
    `INSERT INTO world_rules (id, name, description, rules, isActive, isBuiltin, createdAt, updatedAt)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8);`,
    [w.id, w.name, w.description, w.rules, w.isActive ? 1 : 0, w.isBuiltin ? 1 : 0, w.createdAt, w.updatedAt]
  );
}

export async function updateWorldRule(id: string, fields: { name?: string; description?: string; rules?: string; isActive?: boolean; updatedAt?: number }): Promise<void> {
  const sets: string[] = [];
  const values: (string | number)[] = [];
  if (fields.name !== undefined) { sets.push("name = $" + (values.length + 1)); values.push(fields.name); }
  if (fields.description !== undefined) { sets.push("description = $" + (values.length + 1)); values.push(fields.description); }
  if (fields.rules !== undefined) { sets.push("rules = $" + (values.length + 1)); values.push(fields.rules); }
  if (fields.isActive !== undefined) { sets.push("isActive = $" + (values.length + 1)); values.push(fields.isActive ? 1 : 0); }
  const ts = fields.updatedAt ?? Date.now();
  sets.push("updatedAt = $" + (values.length + 1));
  values.push(ts);
  values.push(id);
  await getDb().execute(
    `UPDATE world_rules SET ${sets.join(", ")} WHERE id = $${values.length};`,
    values
  );
}

export async function deleteWorldRule(id: string): Promise<void> {
  await getDb().execute("DELETE FROM world_rules WHERE id = $1;", [id]);
}

export async function deactivateAllWorldRules(): Promise<void> {
  await getDb().execute("UPDATE world_rules SET isActive = 0;");
}

export async function initBuiltinWorldRules(): Promise<void> {
  const rows = await getDb().select<Record<string, unknown>[]>("SELECT COUNT(*) as cnt FROM world_rules WHERE isBuiltin = 1;");
  if ((rows[0].cnt as number) > 0) return;
  const now = Date.now();
  await insertWorldRule({
    id: "world-real",
    name: "现实世界",
    description: "遵循现实世界的物理规律与社会常识",
    rules: "这是现实世界，遵循我们已经了解的物理规则、社会规律和常识。\n不要擅自引入奇幻、科幻或超自然设定，除非用户明确要求。",
    isActive: true,
    isBuiltin: true,
    createdAt: now,
    updatedAt: now,
  });
}

/* ---------- App Settings ---------- */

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

/* ---------- World Books ---------- */

interface WorldBookRow {
  id: string;
  name: string;
  theme: string;
  description: string;
  tags: string;
  isActive: number;
  isBuiltin: number;
  violationWords: string;
  worldBaseId: string;
  customOpenings: string;
  createdAt: number;
  updatedAt: number;
}

interface WorldBookEntryRow {
  id: string;
  bookId: string;
  uid: number;
  category: string;
  title: string;
  "key": string;
  keysecondary: string;
  content: string;
  constant: number;
  selective: number;
  "order": number;
  position: string;
  insertion_depth: number;
  disable: number;
  linkedCharacterIds: string;
  injection: string;
  createdAt: number;
  updatedAt: number;
}

interface TrashRow {
  id: string;
  data: string;
  deletedAt: number;
  expiredAt: number;
}

function mapWorldBook(r: WorldBookRow, entries?: WorldBookEntry[]): WorldBook {
  return {
    id: r.id,
    name: r.name,
    theme: r.theme || "",
    description: r.description || "",
    tags: parseJsonSafe<string[]>(r.tags, []),
    isActive: r.isActive === 1,
    isBuiltin: r.isBuiltin === 1,
    violationWords: JSON.parse(r.violationWords || "[]"),
    worldBaseId: r.worldBaseId || undefined,
    customOpenings: parseCustomOpenings(r.customOpenings),
    entries: entries || [],
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}

function parseCustomOpenings(raw: string | null | undefined) {
  if (!raw) return undefined;
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter((o) => o && typeof o === "object" && typeof o.name === "string" && o.name) : undefined;
  } catch {
    return undefined;
  }
}

function parseWorldInjection(raw: string | null | undefined): WorldBookEntry["injection"] {
  if (!raw) return undefined;
  try {
    return normalizePromptInjection(JSON.parse(raw));
  } catch {
    return undefined;
  }
}

function mapWorldBookEntry(r: WorldBookEntryRow): WorldBookEntry {
  return {
    id: r.id,
    uid: r.uid,
    category: r.category || "",
    title: r.title,
    key: JSON.parse(r["key"] || "[]"),
    keysecondary: JSON.parse(r.keysecondary || "[]"),
    content: r.content,
    constant: r.constant === 1,
    selective: r.selective === 1,
    order: r.order,
    position: r.position as WorldBookEntry["position"],
    insertionDepth: r.insertion_depth,
    disable: r.disable === 1,
    linkedCharacterIds: JSON.parse(r.linkedCharacterIds || "[]"),
    injection: parseWorldInjection(r.injection),
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}

export async function loadWorldBooks(includeEntries = true): Promise<WorldBook[]> {
  const rows = await getDb().select<WorldBookRow[]>(
    "SELECT * FROM world_books ORDER BY isBuiltin DESC, name ASC;"
  );
  const books = rows.map((r) => mapWorldBook(r));
  if (!includeEntries) return books;
  for (const book of books) {
    const entries = await getDb().select<WorldBookEntryRow[]>(
      'SELECT * FROM world_book_entries WHERE bookId = $1 ORDER BY "order" ASC, uid ASC;',
      [book.id]
    );
    book.entries = entries.map(mapWorldBookEntry);
  }
  return books;
}

export async function insertWorldBook(book: WorldBook): Promise<void> {
  const now = Date.now();
  await getDb().execute(
    "INSERT INTO world_books (id, name, theme, description, tags, isActive, isBuiltin, violationWords, worldBaseId, customOpenings, createdAt, updatedAt) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12);",
    [book.id, book.name, book.theme || "", book.description || "", JSON.stringify(book.tags), book.isActive ? 1 : 0, book.isBuiltin ? 1 : 0, JSON.stringify(book.violationWords || []), book.worldBaseId || "", JSON.stringify(book.customOpenings || []), book.createdAt || now, book.updatedAt || now]
  );
  if (book.entries && book.entries.length > 0) {
    await batchInsertWorldBookEntries(book.id, book.entries);
  }
}

export async function updateWorldBook(id: string, fields: Partial<Pick<WorldBook, "name" | "theme" | "description" | "tags" | "isActive" | "isBuiltin" | "violationWords" | "worldBaseId" | "customOpenings" | "updatedAt">>): Promise<void> {
  const sets: string[] = [];
  const values: (string | number)[] = [];
  if (fields.name !== undefined) { sets.push("name = $" + (sets.length + 1)); values.push(fields.name); }
  if (fields.theme !== undefined) { sets.push("theme = $" + (sets.length + 1)); values.push(fields.theme); }
  if (fields.description !== undefined) { sets.push("description = $" + (sets.length + 1)); values.push(fields.description); }
  if (fields.tags !== undefined) { sets.push("tags = $" + (sets.length + 1)); values.push(JSON.stringify(fields.tags)); }
  if (fields.isActive !== undefined) { sets.push("isActive = $" + (sets.length + 1)); values.push(fields.isActive ? 1 : 0); }
  if (fields.isBuiltin !== undefined) { sets.push("isBuiltin = $" + (sets.length + 1)); values.push(fields.isBuiltin ? 1 : 0); }
  if (fields.violationWords !== undefined) { sets.push("violationWords = $" + (sets.length + 1)); values.push(JSON.stringify(fields.violationWords)); }
  if (fields.worldBaseId !== undefined) { sets.push("worldBaseId = $" + (sets.length + 1)); values.push(fields.worldBaseId || ""); }
  if (fields.customOpenings !== undefined) { sets.push("customOpenings = $" + (sets.length + 1)); values.push(JSON.stringify(fields.customOpenings || [])); }
  const ts = fields.updatedAt ?? Date.now();
  sets.push("updatedAt = $" + (sets.length + 1));
  values.push(ts);
  values.push(id);
  await getDb().execute(
    `UPDATE world_books SET ${sets.join(", ")} WHERE id = $${values.length};`,
    values
  );
}

/** 复制规则书为可编辑副本（含全部条目，isBuiltin=false），返回新 id。 */
export async function duplicateWorldBook(sourceId: string): Promise<string | null> {
  const books = await loadWorldBooks(true);
  const source = books.find((b) => b.id === sourceId);
  if (!source) return null;
  const now = Date.now();
  const newId = "wb_copy_" + now + "_" + Math.random().toString(36).slice(2, 8);
  await insertWorldBook({
    ...source,
    id: newId,
    name: source.name + "（副本）",
    isActive: false,
    isBuiltin: false,
    createdAt: now,
    updatedAt: now,
  });
  return newId;
}

export async function deleteWorldBook(id: string): Promise<void> {
  const rows = await getDb().select<WorldBookRow[]>(
    "SELECT * FROM world_books WHERE id = $1 LIMIT 1;",
    [id]
  );
  if (rows.length === 0) return;
  const row = rows[0];
  const entries = await getDb().select<WorldBookEntryRow[]>(
    "SELECT * FROM world_book_entries WHERE bookId = $1;",
    [id]
  );
  const data = {
    book: mapWorldBook(row),
    entries: entries.map(mapWorldBookEntry),
  };
  const now = Date.now();
  const expiredAt = now + 30 * 24 * 60 * 60 * 1000;
  await getDb().execute(
    "INSERT OR REPLACE INTO world_book_trash (id, data, deletedAt, expiredAt) VALUES ($1, $2, $3, $4);",
    [id, JSON.stringify(data), now, expiredAt]
  );
  // 记录墓碑：其他设备同步后会删除这本书与词条，而不是重新插回
  await getDb().execute(
    "INSERT INTO sync_tombstones (id, tableName, deletedAt) SELECT id, 'world_book_entries', $2 FROM world_book_entries WHERE bookId = $1 ON CONFLICT(id) DO UPDATE SET deletedAt = excluded.deletedAt WHERE excluded.deletedAt >= sync_tombstones.deletedAt;",
    [id, now]
  );
  await addSyncTombstone(id, "world_books");
  await getDb().execute("DELETE FROM world_book_entries WHERE bookId = $1;", [id]);
  await getDb().execute("DELETE FROM world_books WHERE id = $1;", [id]);
}

export async function loadActiveWorldBook(): Promise<WorldBook | null> {
  const rows = await getDb().select<WorldBookRow[]>(
    "SELECT * FROM world_books WHERE isActive = 1 LIMIT 1;"
  );
  if (rows.length === 0) return null;
  const entries = await getDb().select<WorldBookEntryRow[]>(
    'SELECT * FROM world_book_entries WHERE bookId = $1 ORDER BY "order" ASC, uid ASC;',
    [rows[0].id]
  );
  return mapWorldBook(rows[0], entries.map(mapWorldBookEntry));
}

export async function deactivateAllWorldBooks(): Promise<void> {
  await getDb().execute("UPDATE world_books SET isActive = 0;");
}

/* ---------- World Book Entries ---------- */

export async function loadEntriesByBook(bookId: string): Promise<WorldBookEntry[]> {
  const rows = await getDb().select<WorldBookEntryRow[]>(
    'SELECT * FROM world_book_entries WHERE bookId = $1 ORDER BY "order" ASC, uid ASC;',
    [bookId]
  );
  return rows.map(mapWorldBookEntry);
}

export async function insertWorldBookEntry(bookId: string, entry: WorldBookEntry): Promise<void> {
  await getDb().execute(
    'INSERT INTO world_book_entries (id, bookId, uid, category, title, "key", keysecondary, content, constant, selective, "order", position, insertion_depth, disable, linkedCharacterIds, injection, createdAt, updatedAt) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18);',
    [crypto.randomUUID(), bookId, entry.uid, entry.category || "", entry.title, JSON.stringify(entry.key), JSON.stringify(entry.keysecondary || []), entry.content, entry.constant ? 1 : 0, entry.selective ? 1 : 0, entry.order, entry.position, entry.insertionDepth || 50, entry.disable ? 1 : 0, JSON.stringify(entry.linkedCharacterIds || []), JSON.stringify(entry.injection || {}), entry.createdAt || Date.now(), entry.updatedAt || Date.now()]
  );
}

export async function batchInsertWorldBookEntries(bookId: string, entries: WorldBookEntry[]): Promise<void> {
  if (entries.length === 0) return;
  const now = Date.now();
  const columns = ["id", "bookId", "uid", "category", "title", "key", "keysecondary", "content", "constant", "selective", "order", "position", "insertion_depth", "disable", "linkedCharacterIds", "injection", "createdAt", "updatedAt"];
  const rows = entries.map((e) => ({
    id: crypto.randomUUID(),
    bookId,
    uid: e.uid,
    category: e.category || "",
    title: e.title,
    key: JSON.stringify(e.key),
    keysecondary: JSON.stringify(e.keysecondary || []),
    content: e.content,
    constant: e.constant ? 1 : 0,
    selective: e.selective ? 1 : 0,
    order: e.order,
    position: e.position,
    insertion_depth: e.insertionDepth || 50,
    disable: e.disable ? 1 : 0,
    linkedCharacterIds: JSON.stringify(e.linkedCharacterIds || []),
    injection: JSON.stringify(e.injection || {}),
    createdAt: e.createdAt || now,
    updatedAt: e.updatedAt || now,
  }));
  await batchInsertIgnore(getDb(), "world_book_entries", columns, rows);
}

export async function updateWorldBookEntry(id: string, fields: Partial<Omit<WorldBookEntry, "uid" | "createdAt" | "updatedAt">>): Promise<void> {
  const sets: string[] = [];
  const values: (string | number)[] = [];
  if (fields.category !== undefined) { sets.push("category = $" + (sets.length + 1)); values.push(fields.category); }
  if (fields.title !== undefined) { sets.push("title = $" + (sets.length + 1)); values.push(fields.title); }
  if (fields.key !== undefined) { sets.push('"key" = $' + (sets.length + 1)); values.push(JSON.stringify(fields.key)); }
  if (fields.keysecondary !== undefined) { sets.push("keysecondary = $" + (sets.length + 1)); values.push(JSON.stringify(fields.keysecondary)); }
  if (fields.content !== undefined) { sets.push("content = $" + (sets.length + 1)); values.push(fields.content); }
  if (fields.constant !== undefined) { sets.push("constant = $" + (sets.length + 1)); values.push(fields.constant ? 1 : 0); }
  if (fields.selective !== undefined) { sets.push("selective = $" + (sets.length + 1)); values.push(fields.selective ? 1 : 0); }
  if (fields.order !== undefined) { sets.push('"order" = $' + (sets.length + 1)); values.push(fields.order); }
  if (fields.position !== undefined) { sets.push("position = $" + (sets.length + 1)); values.push(fields.position); }
  if (fields.insertionDepth !== undefined) { sets.push("insertion_depth = $" + (sets.length + 1)); values.push(fields.insertionDepth); }
  if (fields.disable !== undefined) { sets.push("disable = $" + (sets.length + 1)); values.push(fields.disable ? 1 : 0); }
  if (fields.linkedCharacterIds !== undefined) { sets.push("linkedCharacterIds = $" + (sets.length + 1)); values.push(JSON.stringify(fields.linkedCharacterIds)); }
  if (fields.injection !== undefined) { sets.push("injection = $" + (sets.length + 1)); values.push(JSON.stringify(fields.injection)); }
  const ts = Date.now();
  sets.push("updatedAt = $" + (sets.length + 1));
  values.push(ts);
  values.push(id);
  await getDb().execute(
    `UPDATE world_book_entries SET ${sets.join(", ")} WHERE id = $${values.length};`,
    values
  );
}

export async function deleteWorldBookEntry(id: string): Promise<void> {
  await getDb().execute("DELETE FROM world_book_entries WHERE id = $1;", [id]);
  await addSyncTombstone(id, "world_book_entries");
}

/* ---------- World Book Trash ---------- */

export async function loadWorldBookTrash(): Promise<TrashRow[]> {
  const rows = await getDb().select<TrashRow[]>(
    "SELECT * FROM world_book_trash ORDER BY deletedAt DESC;"
  );
  return rows;
}

export async function restoreFromTrash(id: string): Promise<void> {
  const rows = await getDb().select<TrashRow[]>(
    "SELECT * FROM world_book_trash WHERE id = $1 LIMIT 1;",
    [id]
  );
  if (rows.length === 0) return;
  const trash = rows[0];
  const parsed = JSON.parse(trash.data);
  if (parsed.book) {
    const bookId: string = parsed.book.id;
    const now = Date.now();
    // 1) 先补回/更新规则书本体。world_book_entries.bookId 有外键指向 world_books，
    //    书不存在时先插词条会报 FOREIGN KEY constraint failed。
    //    同时把 updatedAt 更新到恢复时间，晚于删除时记录的墓碑，避免下次同步又被删。
    const bookExists = await getDb().select<{ id: string }[]>(
      "SELECT id FROM world_books WHERE id = $1 LIMIT 1;",
      [bookId]
    );
    if (bookExists.length === 0) {
      await insertWorldBook({ ...parsed.book, entries: undefined, updatedAt: now });
    } else {
      await updateWorldBook(bookId, { updatedAt: now });
    }
    // 2) 再逐条补回词条：uid 为 null / undefined 才跳过（0 是合法值），已存在的 uid 不覆盖
    const entries: WorldBookEntry[] = Array.isArray(parsed.entries) ? parsed.entries : [];
    const existing = await getDb().select<{ uid: number }[]>(
      "SELECT uid FROM world_book_entries WHERE bookId = $1;",
      [bookId]
    );
    const existingUids = new Set(existing.map((r) => Number(r.uid)));
    for (const entry of entries) {
      if (entry?.uid == null || existingUids.has(Number(entry.uid))) continue;
      await insertWorldBookEntry(bookId, entry);
      existingUids.add(Number(entry.uid));
    }
    // 3) 清除这本书的墓碑，否则下次 WebDAV 同步时墓碑会把刚恢复的规则书再次删掉
    await getDb().execute(
      "DELETE FROM sync_tombstones WHERE id = $1 AND tableName = 'world_books';",
      [bookId]
    );
  }
  await getDb().execute("DELETE FROM world_book_trash WHERE id = $1;", [id]);
}

export async function deleteFromTrash(id: string): Promise<void> {
  await getDb().execute("DELETE FROM world_book_trash WHERE id = $1;", [id]);
}

export async function cleanExpiredTrash(): Promise<void> {
  const now = Date.now();
  await getDb().execute("DELETE FROM world_book_trash WHERE expiredAt < $1;", [now]);
}

export async function initBuiltinWorldBooks(): Promise<void> {
  const now = Date.now();
  for (const preset of PRESET_WORLD_BOOKS) {
    const existingBook = await getDb().select<{ id: string; name: string; theme: string; description: string; tags: string; violationWords: string }[]>(
      "SELECT id, name, theme, description, tags, violationWords FROM world_books WHERE id = $1 LIMIT 1;",
      [preset.id]
    );
    if (existingBook.length > 0) {
      // 已存在：内容有变才写元信息（内置规则书不可编辑，直接跟版本走）
      const b = existingBook[0];
      const sameTags = (() => { try { return JSON.stringify(JSON.parse(b.tags)) === JSON.stringify(preset.tags); } catch { return false; } })();
      const sameViolation = (() => { try { return JSON.stringify(JSON.parse(b.violationWords)) === JSON.stringify(preset.violationWords); } catch { return false; } })();
      if (b.name !== preset.name || b.theme !== preset.theme || b.description !== preset.description || !sameTags || !sameViolation) {
        await getDb().execute(
          "UPDATE world_books SET name = $2, theme = $3, description = $4, tags = $5, violationWords = $6, updatedAt = $7 WHERE id = $1;",
          [preset.id, preset.name, preset.theme, preset.description, JSON.stringify(preset.tags), JSON.stringify(preset.violationWords), now]
        );
      }
    } else {
      await getDb().execute(
        "INSERT INTO world_books (id, name, theme, description, tags, isActive, isBuiltin, violationWords, createdAt, updatedAt) VALUES ($1, $2, $3, $4, $5, 0, 1, $6, $7, $8);",
        [preset.id, preset.name, preset.theme, preset.description, JSON.stringify(preset.tags), JSON.stringify(preset.violationWords), now, now]
      );
    }

    // R38：条目用固定 id，按 id 更新或插入；只有内置定义里删掉的条目才删、才写墓碑。
    // 这样会话里记的 usedWorldEntryIds / deck 重启后仍然有效，墓碑也不会每次启动涨一批。
    const existingEntries = await getDb().select<{
      id: string; uid: number | null; category: string | null; title: string | null;
      key: string | null; keysecondary: string | null; content: string | null;
      constant: number | null; selective: number | null; order: number | null;
      position: string | null; insertionDepth: number | null; disable: number | null;
      linkedCharacterIds: string | null; injection: string | null;
    }[]>(
      'SELECT id, uid, category, title, "key", keysecondary, content, constant, selective, "order", position, insertion_depth AS insertionDepth, disable, linkedCharacterIds, injection FROM world_book_entries WHERE bookId = $1;',
      [preset.id]
    );

    const plan = planBuiltinBookSync(preset.id, preset.entries, existingEntries);

    // 1) 删除：内置定义里已经没有的条目（升级第一次会把旧的随机 id 整批换掉，属正常）
    if (plan.deletes.length > 0) {
      await getDb().execute(
        "INSERT INTO sync_tombstones (id, tableName, deletedAt) SELECT id, 'world_book_entries', $2 FROM world_book_entries WHERE id IN (SELECT value FROM json_each($1)) ON CONFLICT(id) DO UPDATE SET deletedAt = excluded.deletedAt WHERE excluded.deletedAt >= sync_tombstones.deletedAt;",
        [JSON.stringify(plan.deletes), now]
      );
      await getDb().execute(
        "DELETE FROM world_book_entries WHERE id IN (SELECT value FROM json_each($1));",
        [JSON.stringify(plan.deletes)]
      );
    }

    // 2) 更新：只写真正变了的列
    for (const update of plan.updates) {
      const columns: string[] = [];
      const values: (string | number)[] = [];
      for (const [key, value] of Object.entries(update.fields)) {
        const column = key === "order" ? '"order"' : key === "insertionDepth" ? "insertion_depth" : key === "key" ? '"key"' : key;
        values.push(value as string | number);
        columns.push(`${column} = $${values.length}`);
      }
      values.push(now);
      columns.push(`updatedAt = $${values.length}`);
      values.push(update.id);
      await getDb().execute(
        `UPDATE world_book_entries SET ${columns.join(", ")} WHERE id = $${values.length};`,
        values
      );
    }

    // 3) 插入：新条目用固定 id
    for (const insert of plan.inserts) {
      const f = insert.fields;
      await getDb().execute(
        'INSERT INTO world_book_entries (id, bookId, uid, category, title, "key", keysecondary, content, constant, selective, "order", position, insertion_depth, disable, linkedCharacterIds, injection, createdAt, updatedAt) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18);',
        [insert.id, preset.id, insert.uid, f.category, f.title, f.key, f.keysecondary, f.content, f.constant, f.selective, f.order, f.position, f.insertionDepth, f.disable, f.linkedCharacterIds, f.injection, now, now]
      );
    }
  }
}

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

/** 数值型列：导入时强制转数字 */
const NUMERIC_SETTING_COLUMNS = new Set([
  "uid", "order", "insertion_depth", "createdAt", "updatedAt",
  "isBuiltin", "isActive", "constant", "selective", "disable",
  "deleted", "thinkingEnabled", "opening", "turnCount", "arcClearedAt",
  "isExtracted", "summaryUpdatedAt", "summaryCount",
]);

function normalizeSettingValue(col: string, v: unknown): string | number | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (NUMERIC_SETTING_COLUMNS.has(col)) {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  }
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

/* ---------- 兼容导入 helper ---------- */

// 归一化函数本体在 lib/legacySessionRow（纯函数，单测直接跑）；这里转出去给老调用点用
export { normalizeLegacySessionRow } from "./legacySessionRow";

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

const SQL_QUOTED_COLS = new Set(["key", "order", "position", "value", "constant", "selective", "disable"]);
function sqlColName(c: string): string {
  return SQL_QUOTED_COLS.has(c) ? `"${c}"` : c;
}

/** 多行 INSERT OR IGNORE 批量写入（每批受变量上限约束）。返回受影响行数。 */
async function batchInsertIgnore(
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

/* ---------- 同步墓碑与按行合并（P0-11 中期） ---------- */

/** 允许墓碑删除的表 → 用于判断本地行是否比墓碑新的时间列 */
const TOMBSTONE_TABLES: Record<string, string> = {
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

/** 记录墓碑（同 id 保留最新删除时间）。 */
async function recordTombstones(list: SyncTombstone[]): Promise<void> {
  const d = getDb();
  for (const t of list) {
    if (!t.id || !TOMBSTONE_TABLES[t.tableName]) continue;
    await d.execute(
      "INSERT INTO sync_tombstones (id, tableName, deletedAt) VALUES ($1, $2, $3) ON CONFLICT(id) DO UPDATE SET tableName = excluded.tableName, deletedAt = excluded.deletedAt WHERE excluded.deletedAt >= sync_tombstones.deletedAt;",
      [t.id, t.tableName, Number(t.deletedAt) || 0]
    );
  }
}

/** 记录单条墓碑（删除消息等硬删除时调用）。 */
export async function addSyncTombstone(id: string, tableName: string): Promise<void> {
  await recordTombstones([{ id, tableName, deletedAt: Date.now() }]);
}

/** 会话级联删除前，把关联表里的行全部记为墓碑。 */
async function recordSessionTombstones(sessionId: string): Promise<void> {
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

/** SQLite 单语句变量上限按 900 保守取值（实际常见上限 999） */
const MAX_SQL_VARS = 900;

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

/** 创建分支会话：把 sourceId 会话中 upToMessageId（含）及之前的所有消息复制到新会话（消息重新生成 id），并复制会话角色绑定；返回新会话 id。 */
export async function createBranchSession(
  sourceId: string,
  upToMessageId: string,
  newSession: Session
): Promise<string> {
  await insertSession(newSession);
  const rows = await getDb().select<MessageRow[]>(
    "SELECT * FROM messages WHERE sessionId = $1 ORDER BY createdAt ASC, rowid ASC;",
    [sourceId]
  );
  const idx = rows.findIndex((r) => r.id === upToMessageId);
  const copy = idx < 0 ? rows : rows.slice(0, idx + 1);
  // 多行批量写入（每批不超过 SQLite 变量上限），万条消息也不至于一条一次 IPC
  const insertRows = async (table: string, cols: string[], data: unknown[][], ignore = false) => {
    if (data.length === 0) return;
    const perBatch = Math.max(1, Math.floor(MAX_SQL_VARS / cols.length));
    for (let i = 0; i < data.length; i += perBatch) {
      const chunk = data.slice(i, i + perBatch);
      const values: unknown[] = [];
      const tuples = chunk.map((vals) =>
        `(${vals.map((v) => { values.push(v); return `$${values.length}`; }).join(", ")})`
      );
      await getDb().execute(
        `INSERT ${ignore ? "OR IGNORE " : ""}INTO ${table} (${cols.map(sqlColName).join(", ")}) VALUES ${tuples.join(", ")};`,
        values
      );
    }
  };

  await insertRows(
    "messages",
    ["id", "sessionId", "role", "content", "thinking", "images", "opening", "tools", "sceneAnalysis", "tokenUsage", "createdAt", "updatedAt"],
    copy.map((r) => [crypto.randomUUID(), newSession.id, r.role, r.content, r.thinking, r.images, r.opening ?? 0, r.tools, r.sceneAnalysis, r.tokenUsage, r.createdAt, r.updatedAt ?? r.createdAt])
  );
  const binds = await getDb().select<{ characterId: string; worldContext: string; arcClearedAt: number | null; createdAt: number }[]>(
    "SELECT characterId, worldContext, arcClearedAt, createdAt FROM session_characters WHERE sessionId = $1;",
    [sourceId]
  );
  await insertRows(
    "session_characters",
    ["id", "sessionId", "characterId", "worldContext", "arcClearedAt", "createdAt"],
    binds.map((b) => [crypto.randomUUID(), newSession.id, b.characterId, b.worldContext, b.arcClearedAt, b.createdAt]),
    true
  );
  // 复制提取角色卡绑定
  const cardBinds = await getDb().select<{ characterCardId: string; worldBookId: string | null; createdAt: number }[]>(
    "SELECT characterCardId, worldBookId, createdAt FROM session_character_cards WHERE sessionId = $1;",
    [sourceId]
  );
  await insertRows(
    "session_character_cards",
    ["id", "sessionId", "characterCardId", "worldBookId", "createdAt"],
    cardBinds.map((b) => [crypto.randomUUID(), newSession.id, b.characterCardId, b.worldBookId, b.createdAt]),
    true
  );
  return newSession.id;
}
