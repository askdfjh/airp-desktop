import type Database from "@tauri-apps/plugin-sql";
import { logError } from "../appLog";

interface MigrationOptions {
  onMigrationError?: (message: string) => void;
}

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
  {
    version: 14,
    description: "配角与局势套系：session_stage_state.castPack（跨底座情感/日常不再退回高危局势措辞）",
    up: async (d) => {
      await tryAlter(d, `ALTER TABLE session_stage_state ADD COLUMN castPack TEXT;`);
    },
  },
];

export async function runMigrations(d: Database, options: MigrationOptions = {}): Promise<void> {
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

