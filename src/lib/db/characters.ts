import type { CharacterCard, Character, CharacterArc, SessionCharacter, WorldBookEntry } from "@/types";
import {
  getDb,
  parseJsonSafe,
  safeStringArray,
  addSyncTombstone,
  TRASH_RETENTION_MS,
} from "./client";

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

export async function updateCharacterCard(id: string, fields: { name?: string; description?: string; systemPrompt?: string; emoji?: string; tags?: string[]; updatedAt?: number; personality?: string; scenario?: string; firstMes?: string; mesExample?: string; worldBookId?: string | null; characterBookEntries?: WorldBookEntry[]; isExtracted?: boolean; origin?: "synthesized" | "extracted"; triggerWords?: string[] }): Promise<void> {
  const sets: string[] = [];
  const values: (string | number | null)[] = [];
  if (fields.name !== undefined) { sets.push("name = $" + (sets.length + 1)); values.push(fields.name); }
  if (fields.description !== undefined) { sets.push("description = $" + (sets.length + 1)); values.push(fields.description); }
  if (fields.systemPrompt !== undefined) { sets.push("systemPrompt = $" + (sets.length + 1)); values.push(fields.systemPrompt); }
  if (fields.emoji !== undefined) { sets.push("emoji = $" + (sets.length + 1)); values.push(fields.emoji); }
  if (fields.tags !== undefined) { sets.push("tags = $" + (sets.length + 1)); values.push(JSON.stringify(fields.tags)); }
  if (fields.personality !== undefined) { sets.push("personality = $" + (sets.length + 1)); values.push(fields.personality); }
  if (fields.scenario !== undefined) { sets.push("scenario = $" + (sets.length + 1)); values.push(fields.scenario); }
  if (fields.firstMes !== undefined) { sets.push("firstMes = $" + (sets.length + 1)); values.push(fields.firstMes); }
  if (fields.mesExample !== undefined) { sets.push("mesExample = $" + (sets.length + 1)); values.push(fields.mesExample); }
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
): Promise<(SessionCharacterCardRow & { name: string; triggerWords: string; systemPrompt: string; description: string; tags: string; origin: string | null; mesExample?: string | null })[]> {
  return await getDb().select(
    `SELECT scc.*, cc.name, cc.triggerWords, cc.systemPrompt, cc.description, cc.tags, cc.origin, cc.mesExample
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
    "INSERT INTO character_cards (id, name, description, systemPrompt, emoji, tags, isBuiltin, createdAt, updatedAt, personality, scenario, firstMes, mesExample, worldBookId, characterBookEntries, isExtracted, triggerWords, origin) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18);",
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
      json(row.firstMes, ""),
      json(row.mesExample, ""),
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

