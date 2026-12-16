import type { Session, Message, SessionEntry } from "@/types";
import type { CastPackId } from "../randomness/castPacks";
import { parseThinkingLevel } from "../thinkingParams";
import {
  getDb,
  parseJsonSafe,
  safeStringArray,
  addSyncTombstone,
  recordSessionTombstones,
  TRASH_RETENTION_MS,
  MAX_SQL_VARS,
  sqlColName,
} from "./client";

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
    [s.id, s.title, s.systemPrompt, s.providerId, s.model, s.thinkingEnabled ? 1 : 0, s.thinkingLevel ?? (s.thinkingEnabled ? "low" : "off"), s.createdAt, s.updatedAt, s.kind === "blank" ? "blank" : "adventure", s.contextSummary ?? "", s.summaryUpdatedAt ?? null, s.summaryCount ?? 0, s.lastSummarizedMessageId ?? null, s.chainId ?? null, s.chainIndex ?? null, s.parentId ?? null, s.locked ? 1 : 0, s.archive ?? null, s.contextIndex ?? null, s.formatEnabled ? 1 : 0, s.sessionEntries ? JSON.stringify(s.sessionEntries) : "[]", s.webSearchOn === undefined ? null : s.webSearchOn ? 1 : 0, s.stylePresetId ?? null, s.worldBookId ?? null, s.genre ?? null, s.pacing ? JSON.stringify(s.pacing) : null, s.storyArc ? JSON.stringify(s.storyArc) : null, s.people ? JSON.stringify(s.people) : null]
  );
}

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

/* ---------- 舞台状态（局势）：核心资源 / 生存压力 / 场上筹码 ---------- */

export interface StageStateRecord {
  stageId: string;
  stageLabel: string;
  castPack?: CastPackId;
  currency: string;
  resource: number;
  pressure: number;
  pressureNotes: string[];
  chips: string[];
  updatedAt: number;
}

const VALID_CAST_PACKS = new Set<CastPackId>(["romance", "life", "power", "thriller"]);

export async function loadStageState(sessionId: string): Promise<StageStateRecord | null> {
  const rows = await getDb().select<
    {
      stageId: string;
      stageLabel: string;
      castPack?: string | null;
      currency: string;
      resource: number;
      pressure: number;
      pressureNotes: string;
      chips: string;
      updatedAt: number;
    }[]
  >(
    "SELECT stageId, stageLabel, castPack, currency, resource, pressure, pressureNotes, chips, updatedAt FROM session_stage_state WHERE sessionId = $1;",
    [sessionId],
  );
  const row = rows[0];
  if (!row) return null;
  const castPack = row.castPack && VALID_CAST_PACKS.has(row.castPack as CastPackId)
    ? (row.castPack as CastPackId)
    : undefined;
  return {
    stageId: row.stageId,
    stageLabel: row.stageLabel,
    castPack,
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
    "INSERT INTO session_stage_state (sessionId, stageId, stageLabel, castPack, currency, resource, pressure, pressureNotes, chips, updatedAt) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT(sessionId) DO UPDATE SET stageId = $2, stageLabel = $3, castPack = $4, currency = $5, resource = $6, pressure = $7, pressureNotes = $8, chips = $9, updatedAt = $10;",
    [
      sessionId,
      state.stageId,
      state.stageLabel,
      state.castPack ?? null,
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
  // 分支会话同步复制舞台局势（含 castPack），避免分支后丢失氛围/套系锚点
  await copyStageState(sourceId, newSession.id);
  return newSession.id;
}

