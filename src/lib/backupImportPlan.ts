/** 备份导入的纯逻辑：先完整校验，再提交数据库，最后写 localStorage。 */

export const SETTINGS_TABLE_KEYS = [
  "appSettings",
  "mcpServers",
  "promptTemplates",
  "characterCards",
  "characters",
  "worldRules",
  "worldBooks",
  "worldBookEntries",
] as const;

export type SettingsTableKey = (typeof SETTINGS_TABLE_KEYS)[number];

/** UI 承诺：这四类按主键合并，本地同主键行保留；其余设置表覆盖。 */
export const MERGE_SETTINGS_TABLES: ReadonlySet<SettingsTableKey> = new Set([
  "characterCards",
  "characters",
  "worldBooks",
  "worldBookEntries",
]);

export const LOCAL_ONLY_SETTING_KEYS: ReadonlySet<string> = new Set(["sync_config", "sync_state"]);

const CONVERSATION_KEYS = [
  "sessions",
  "messages",
  "favorites",
  "sessionCharacters",
  "sessionCharacterCards",
  "characterArcs",
  "characterStates",
] as const;

/** 角色状态是复合主键 (sessionId, cardId)，其余表用 id（appSettings 用 key） */
function primaryColumnsOf(table: string): string[] {
  if (table === "appSettings") return ["key"];
  if (table === "characterStates") return ["sessionId", "cardId"];
  return ["id"];
}

export interface LocalStorageWrite {
  key: string;
  value: string | null;
}

export interface BackupImportPlan {
  database: Record<string, Record<string, unknown>[]>;
  conversations?: Record<string, Record<string, unknown>[]>;
  localStorageWrites: LocalStorageWrite[];
  previousLocalStorage: LocalStorageWrite[];
}

export interface BuildBackupImportPlanOptions {
  database: unknown;
  conversations: unknown;
  localStorage: unknown;
  selectedTables: readonly string[];
  selectedLocalStorageKeys: readonly string[];
  includeConversations: boolean;
  storage: Pick<Storage, "getItem">;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function validateRows(table: string, value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) throw new Error(`备份数据格式错误：${table} 不是数组`);
  const idColumns = primaryColumnsOf(table);
  const ids = new Set<string>();
  return value.map((row, index) => {
    if (!isRecord(row)) throw new Error(`备份数据已损坏：${table} 第 ${index + 1} 行不是对象`);
    const parts = idColumns.map((idColumn) => {
      const rawId = row[idColumn];
      if ((typeof rawId !== "string" && typeof rawId !== "number") || String(rawId).length === 0) {
        throw new Error(`备份数据已损坏：${table} 第 ${index + 1} 行缺少 ${idColumn}`);
      }
      return String(rawId);
    });
    const id = parts.join("\u0000");
    if (ids.has(id)) throw new Error(`备份数据已损坏：${table} 存在重复主键 ${parts.join(" / ")}`);
    ids.add(id);
    return row;
  });
}

/**
 * 会话备份永不携带墓碑进入恢复命令；同步路径仍单独走 restoreConversations 的墓碑语义。
 * 保留参数以明确表达调用契约，避免以后误把导出快照原样交给恢复命令。
 */
export function conversationImportPayload(snapshot: unknown, applyTombstones: boolean): Record<string, unknown> {
  if (!isRecord(snapshot)) throw new Error("备份数据格式错误：conversations 不是对象");
  const out: Record<string, unknown> = {};
  for (const key of CONVERSATION_KEYS) out[key] = validateRows(key, snapshot[key] ?? []);
  if (applyTombstones) out.tombstones = snapshot.tombstones ?? [];
  return out;
}

export function buildBackupImportPlan(options: BuildBackupImportPlanOptions): BackupImportPlan {
  if (!isRecord(options.database)) throw new Error("备份数据格式错误：database 不是对象");
  if (options.localStorage !== undefined && !isRecord(options.localStorage)) {
    throw new Error("备份数据格式错误：localStorage 不是对象");
  }

  const database: Record<string, Record<string, unknown>[]> = {};
  for (const table of options.selectedTables) {
    if (!(SETTINGS_TABLE_KEYS as readonly string[]).includes(table)) {
      throw new Error(`备份数据包含不支持的数据表：${table}`);
    }
    const rows = options.database[table];
    if (rows === undefined) continue;
    const valid = validateRows(table, rows).filter((row) =>
      table !== "appSettings" || !LOCAL_ONLY_SETTING_KEYS.has(String(row.key))
    );
    database[table] = valid;
  }

  const conversations = options.includeConversations && options.conversations !== undefined
    ? conversationImportPayload(options.conversations, false) as Record<string, Record<string, unknown>[]>
    : undefined;

  const source = (options.localStorage ?? {}) as Record<string, unknown>;
  const localStorageWrites: LocalStorageWrite[] = [];
  const previousLocalStorage: LocalStorageWrite[] = [];
  for (const key of options.selectedLocalStorageKeys) {
    const value = source[key];
    if (value !== undefined && value !== null && typeof value !== "string") {
      throw new Error(`备份数据已损坏：localStorage.${key} 不是字符串`);
    }
    if (typeof value === "string") {
      try {
        JSON.parse(value);
      } catch {
        throw new Error(`备份数据已损坏：localStorage.${key} 不是有效 JSON`);
      }
    }
    localStorageWrites.push({ key, value: value ?? null });
    previousLocalStorage.push({ key, value: options.storage.getItem(key) });
  }

  return { database, conversations, localStorageWrites, previousLocalStorage };
}

export interface CommitBackupImportOptions {
  snapshot: unknown;
  writeSnapshot: (snapshot: unknown) => Promise<void>;
  commitDatabase: (plan: BackupImportPlan) => Promise<void>;
  writeLocalStorage: (writes: LocalStorageWrite[]) => Promise<void>;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 数据库失败由 Rust 事务整体回滚；DB 提交后的 localStorage 失败无法撤销合并，必须明确告知。 */
export async function commitBackupImport(
  plan: BackupImportPlan,
  options: CommitBackupImportOptions,
): Promise<void> {
  try {
    await options.writeSnapshot(options.snapshot);
  } catch (error) {
    throw new Error(`导入前文件快照失败，已终止导入：${errorText(error)}`);
  }

  try {
    await options.commitDatabase(plan);
  } catch (error) {
    throw new Error(`数据库导入失败，已整体回滚：${errorText(error)}`);
  }

  try {
    await options.writeLocalStorage(plan.localStorageWrites);
  } catch (error) {
    let rollbackText = "已尝试恢复导入前的界面设置";
    try {
      await options.writeLocalStorage(plan.previousLocalStorage);
    } catch (rollbackError) {
      rollbackText = `界面设置回滚也失败：${errorText(rollbackError)}`;
    }
    throw new Error(
      `数据库已提交，但 localStorage 写入失败；${rollbackText}。数据库合并无法自动撤销，请从导入前快照恢复。原因：${errorText(error)}`,
    );
  }
}
