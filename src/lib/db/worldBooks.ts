import type { WorldBook, WorldBookEntry, WorldRule } from "@/types";
import { PRESET_WORLD_BOOKS } from "../preset_worldbooks";
import { planBuiltinBookSync } from "../builtinBookSync";
import { normalizePromptInjection } from "../promptInjectionConfig.ts";
import { getDb, parseJsonSafe, batchInsertIgnore, addSyncTombstone } from "./client";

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

