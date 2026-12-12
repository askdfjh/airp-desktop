import {
  snapshotSettingsTables,
  restoreBackupData,
  snapshotConversations,
  type SettingsDbSnapshot,
  type ConversationsSnapshot,
} from "@/lib/db";
import { useProviderStore } from "@/stores/providerStore";
import { useUIStore } from "@/stores/uiStore";
import { useGenerationStore } from "@/stores/generationStore";
import { usePromptInjectionStore } from "@/stores/promptInjectionStore";
import { useWorldStore } from "@/stores/worldStore";
import { useTemplateStore } from "@/stores/templateStore";
import { useCharacterStore } from "@/stores/characterStore";
import { useMcpStore } from "@/stores/mcpStore";
import { useSessionStore } from "@/stores/sessionStore";
import { bg } from "@/lib/bg";
import { buildBackupImportPlan, commitBackupImport } from "@/lib/backupImportPlan";

/** 备份文件标识与版本 */
export const SETTINGS_BACKUP_TYPE = "airp-settings-backup";
export const SETTINGS_BACKUP_VERSION = 1;

/** 可独立勾选导出的数据项（设置 + 对话记录） */
export type BackupGroupKey =
  | "providers"
  | "ui"
  | "generation"
  | "promptInjection"
  | "tools"
  | "mcp"
  | "templates"
  | "characterCards"
  | "characters"
  | "worldRules"
  | "worldBooks"
  | "conversations";

export const ALL_BACKUP_GROUPS: BackupGroupKey[] = [
  "providers",
  "ui",
  "generation",
  "promptInjection",
  "tools",
  "mcp",
  "templates",
  "characterCards",
  "characters",
  "worldRules",
  "worldBooks",
  "conversations",
];

export const BACKUP_GROUP_LABELS: Record<BackupGroupKey, string> = {
  providers: "模型服务配置（含 API 密钥）",
  ui: "界面偏好（主题 / 字体 / 联网 / MCP 开关）",
  generation: "输出预设",
  promptInjection: "提示词注入规则",
  tools: "工具设置（搜索服务商 / API Key）",
  mcp: "MCP 服务器配置",
  templates: "Prompt 模板库",
  characterCards: "角色卡",
  characters: "角色设定",
  worldRules: "旧规则表（已废弃，仅兼容导入）",
  worldBooks: "规则书与词条",
  conversations: "会话与消息（含收藏 / 回收站 / 角色弧光 / 提取角色卡）",
};

/** 每个数据项对应的 localStorage 键 */
const GROUP_LOCAL_STORAGE_KEYS: Record<BackupGroupKey, string[]> = {
  providers: ["airp-providers"],
  ui: ["airp-ui-v3"],
  generation: ["airp-generation-v1"],
  promptInjection: ["airp-prompt-injection-v1"],
  tools: [],
  mcp: [],
  templates: [],
  characterCards: [],
  characters: [],
  worldRules: [],
  worldBooks: [],
  conversations: [],
};

/** 每个数据项对应的 SQLite 设置表 */
const GROUP_DB_TABLES: Record<BackupGroupKey, (keyof SettingsDbSnapshot)[]> = {
  providers: [],
  ui: [],
  generation: [],
  promptInjection: [],
  tools: ["appSettings"],
  mcp: ["mcpServers"],
  templates: ["promptTemplates"],
  characterCards: ["characterCards"],
  characters: ["characters"],
  worldRules: ["worldRules"],
  worldBooks: ["worldBooks", "worldBookEntries"],
  conversations: [],
};

export interface SettingsBackup {
  app: string;
  type: string;
  version: number;
  exportedAt: string;
  /** 导出设备：desktop（桌面端）/ android（安卓端）；兼容旧备份（无此字段） */
  device?: "desktop" | "android";
  groups: BackupGroupKey[];
  localStorage: Record<string, string | null>;
  database: Partial<SettingsDbSnapshot>;
  /** 勾选「会话与消息」时写入 */
  conversations?: ConversationsSnapshot;
}

export const DEVICE_LABELS: Record<string, string> = {
  desktop: "桌面端",
  android: "安卓端",
};

export function currentDevice(): "desktop" | "android" {
  return typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent) ? "android" : "desktop";
}

/** 按勾选收集数据（localStorage + SQLite 设置表 + 会话消息）；不传则导出全部 */
export async function exportAllData(
  groups: BackupGroupKey[] = ALL_BACKUP_GROUPS
): Promise<SettingsBackup> {
  const selected = new Set(groups);
  const localStorageData: Record<string, string | null> = {};
  const tables = new Set<keyof SettingsDbSnapshot>();
  for (const key of ALL_BACKUP_GROUPS) {
    if (!selected.has(key)) continue;
    for (const lsKey of GROUP_LOCAL_STORAGE_KEYS[key]) {
      localStorageData[lsKey] = localStorage.getItem(lsKey);
    }
    for (const t of GROUP_DB_TABLES[key]) {
      tables.add(t);
    }
  }
  const database = await snapshotSettingsTables([...tables]);
  const conversations = selected.has("conversations") ? await snapshotConversations() : undefined;
  return {
    app: "AIRP",
    type: SETTINGS_BACKUP_TYPE,
    version: SETTINGS_BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    device: currentDevice(),
    groups: ALL_BACKUP_GROUPS.filter((k) => selected.has(k)),
    localStorage: localStorageData,
    database,
    ...(conversations ? { conversations } : {}),
  };
}

/** 校验导入文件是否为合法的 AIRP 备份（兼容旧版本：app 标识、type、version、缺字段均放宽） */
export function validateSettingsBackup(data: unknown): data is SettingsBackup {
  if (!data || typeof data !== "object") return false;
  const d = data as Record<string, unknown>;
  // app 标识：新版 "AIRP"，兼容旧标识（含 airp）
  const appOk = d.app === "AIRP" || (typeof d.app === "string" && d.app.toLowerCase().includes("airp"));
  // type：必须为 AIRP 备份类型（兼容历史 type 前缀）
  const typeOk = typeof d.type === "string" && d.type.toLowerCase().includes("airp");
  if (!appOk || !typeOk) return false;
  // localStorage / database 允许缺失（旧版可能只存其一）
  if (d.localStorage !== undefined && (typeof d.localStorage !== "object" || d.localStorage === null)) return false;
  if (d.database !== undefined && (typeof d.database !== "object" || d.database === null)) return false;
  return true;
}

/** 加密备份文件的外层结构（密码加密导出，导入时需输入同一密码） */
export interface EncryptedBackupEnvelope {
  app: "AIRP";
  type: "encrypted-backup";
  version: 1;
  kdf: "PBKDF2-SHA256";
  iterations: number;
  salt: string;
  iv: string;
  data: string;
}

const PBKDF2_ITERATIONS = 210000;

function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function base64ToBytes(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function isEncryptedBackup(v: unknown): v is EncryptedBackupEnvelope {
  if (!v || typeof v !== "object") return false;
  const e = v as Record<string, unknown>;
  return e.type === "encrypted-backup" && typeof e.salt === "string" && typeof e.iv === "string" && typeof e.data === "string";
}

async function deriveBackupKey(password: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: salt as BufferSource, iterations, hash: "SHA-256" },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

/** 用密码加密备份（AES-256-GCM + PBKDF2-SHA256）。 */
export async function encryptBackup(data: SettingsBackup, password: string): Promise<EncryptedBackupEnvelope> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveBackupKey(password, salt, PBKDF2_ITERATIONS);
  const cipher = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: iv as BufferSource },
    key,
    new TextEncoder().encode(JSON.stringify(data)),
  );
  return {
    app: "AIRP",
    type: "encrypted-backup",
    version: 1,
    kdf: "PBKDF2-SHA256",
    iterations: PBKDF2_ITERATIONS,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    data: bytesToBase64(new Uint8Array(cipher)),
  };
}

/** 解密备份并校验结构；密码错误会抛出可读错误。 */
export async function decryptBackup(env: EncryptedBackupEnvelope, password: string): Promise<SettingsBackup> {
  // 迭代次数来自不可信的备份文件：恶意文件可把 iterations 设为极大值，
  // 让每次解密尝试占用数分钟 CPU 且不可取消。超出支持范围直接拒绝导入（在校验前，避免被误报为密码错误）
  const MAX_PBKDF2_ITERATIONS = 1_000_000;
  const iterations = env.iterations ?? PBKDF2_ITERATIONS;
  if (!Number.isFinite(iterations) || iterations < 1 || iterations > MAX_PBKDF2_ITERATIONS) {
    throw new Error("备份文件加密参数异常（迭代次数超出支持范围），已拒绝导入");
  }
  let plain: ArrayBuffer;
  try {
    const key = await deriveBackupKey(password, base64ToBytes(env.salt), iterations);
    plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: base64ToBytes(env.iv) as BufferSource },
      key,
      base64ToBytes(env.data) as BufferSource,
    );
  } catch {
    throw new Error("密码错误或备份文件已损坏");
  }
  const parsed: unknown = JSON.parse(new TextDecoder().decode(plain));
  if (!validateSettingsBackup(parsed)) throw new Error("解密后的内容不是有效的备份");
  return parsed;
}

/** 备份实际包含的数据项（兼容旧版备份文件：无 groups 字段时按内容推导；localStorage/database 可能缺失） */
export function getBackupGroups(data: SettingsBackup): BackupGroupKey[] {
  if (Array.isArray(data.groups) && data.groups.length > 0) {
    return ALL_BACKUP_GROUPS.filter((k) => (data.groups as string[]).includes(k));
  }
  const ls = data.localStorage ?? {};
  const dbSnap = data.database ?? {};
  const inferred = ALL_BACKUP_GROUPS.filter((key) => {
    const hasLs = GROUP_LOCAL_STORAGE_KEYS[key].some((k) => k in ls);
    const hasDb = GROUP_DB_TABLES[key].some((t) => dbSnap[t] !== undefined);
    return hasLs || hasDb;
  });
  if (data.conversations) inferred.push("conversations");
  return inferred;
}

function countGroupItems(data: SettingsBackup, key: BackupGroupKey): number {  let n = 0;
  const ls = data.localStorage ?? {};
  const dbSnap = data.database ?? {};
  for (const lsKey of GROUP_LOCAL_STORAGE_KEYS[key]) {
    const raw = ls[lsKey];
    if (!raw) continue;
    try {
      const st = JSON.parse(raw)?.state;
      if (lsKey === "airp-providers") n += Array.isArray(st?.providers) ? st.providers.length : 1;
      else if (lsKey === "airp-generation-v1") n += Array.isArray(st?.presets) ? st.presets.length : 1;
      else if (lsKey === "airp-prompt-injection-v1") n += Array.isArray(st?.items) ? st.items.length : 1;
      else n += 1;
    } catch {
      n += 1;
    }
  }
  for (const t of GROUP_DB_TABLES[key]) {
    const rows = dbSnap[t];
    if (Array.isArray(rows)) n += rows.length;
  }
  return n;
}

/** 某组在备份中的条目数（localStorage store 元素数 + SQLite 行数）；供列表预览使用 */
export function countBackupGroupItems(data: SettingsBackup, key: BackupGroupKey): number {
  return countGroupItems(data, key);
}

/** 按指定组生成摘要：每项一行「名称（数量）」 */
export function summarizeGroups(data: SettingsBackup, groups: BackupGroupKey[]): string[] {
  return groups.map((key) => {
    if (key === "worldBooks") {
      const books = data.database?.worldBooks?.length ?? 0;
      const entries = data.database?.worldBookEntries?.length ?? 0;
      return `规则书与词条（${books} 本 / ${entries} 词条）`;
    }
    if (key === "conversations") {
      const sessions = data.conversations?.sessions?.length ?? 0;
      const messages = data.conversations?.messages?.length ?? 0;
      const trash = data.conversations?.sessions?.filter((s) => Number(s.deleted) === 1).length ?? 0;
      const cards = data.conversations?.sessionCharacterCards?.length ?? 0;
      const trashText = trash > 0 ? `，含回收站 ${trash} 个` : "";
      const cardsText = cards > 0 ? `，提取角色卡 ${cards} 张` : "";
      return `会话与消息（${sessions} 个会话 / ${messages} 条消息${trashText}${cardsText}）`;
    }
    return `${BACKUP_GROUP_LABELS[key]}（${countGroupItems(data, key)} 项）`;
  });
}

/** 导入结果摘要：每项一行「名称（数量）」 */
export function summarizeImportedGroups(data: SettingsBackup): string[] {
  return summarizeGroups(data, getBackupGroups(data));
}

/** 按勾选组比较两份备份内容是否一致（忽略元数据与未勾选组；跨设备时 localStorage 差异不影响判断） */
export function backupContentEquals(a: SettingsBackup, b: SettingsBackup, groups?: BackupGroupKey[]): boolean {
  const selected = new Set(groups ?? getBackupGroups(a));
  const lsKeys = new Set<string>();
  const tables = new Set<keyof SettingsDbSnapshot>();
  for (const key of ALL_BACKUP_GROUPS) {
    if (!selected.has(key)) continue;
    for (const k of GROUP_LOCAL_STORAGE_KEYS[key]) lsKeys.add(k);
    for (const t of GROUP_DB_TABLES[key]) tables.add(t);
  }
  const normLs = (d: SettingsBackup) => {
    const out: Record<string, string | null> = {};
    for (const k of lsKeys) out[k] = d.localStorage?.[k] ?? null;
    return JSON.stringify(out);
  };
  const normDb = (d: SettingsBackup) => {
    const out: Record<string, unknown> = {};
    for (const t of tables) out[t] = d.database?.[t];
    return JSON.stringify(out);
  };
  if (normLs(a) !== normLs(b)) return false;
  if (normDb(a) !== normDb(b)) return false;
  if (selected.has("conversations") && JSON.stringify(a.conversations ?? null) !== JSON.stringify(b.conversations ?? null)) return false;
  return true;
}

/** 导入前快照留档：写入 $APPDATA/backups/pre-import-<时间戳>.json，仅保留最近 5 份。写文件失败必须阻断导入。返回快照文件名。 */
async function writePreImportSnapshot(data: SettingsBackup): Promise<string> {
  const { appDataDir } = await import("@tauri-apps/api/path");
  const { mkdir, writeTextFile, readDir, remove } = await import("@tauri-apps/plugin-fs");
  const base = (await appDataDir()).replace(/[\\/]+$/, "");
  const dir = `${base}/backups`;
  await mkdir(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const name = `pre-import-${stamp}.json`;
  await writeTextFile(`${dir}/${name}`, JSON.stringify(data, null, 2));
  // 保留策略清理失败不影响已经成功落盘的安全快照。
  try {
    const names = (await readDir(dir))
      .map((e) => e.name ?? "")
      .filter((n) => n.startsWith("pre-import-") && n.endsWith(".json"))
      .sort();
    while (names.length > 5) {
      const old = names.shift()!;
      await bg(remove(`${dir}/${old}`), "settingsBackup:removeOldSnapshot");
    }
  } catch (e) {
    console.warn("[backup] old snapshot cleanup failed:", e);
  }
  return name;
}

async function writeLocalStorage(writes: { key: string; value: string | null }[]): Promise<void> {
  for (const { key, value } of writes) {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  }
}

/** 导入备份：完整预校验 → 强制文件快照 → Rust 单事务提交 DB → 写 localStorage → 水合 store。 */
export async function importAllData(data: SettingsBackup, groups?: BackupGroupKey[]): Promise<void> {
  const selected = groups ?? getBackupGroups(data);
  const selectedSet = new Set(selected);
  const tables = new Set<keyof SettingsDbSnapshot>();
  const localStorageKeys = new Set<string>();
  for (const key of ALL_BACKUP_GROUPS) {
    if (!selectedSet.has(key)) continue;
    for (const table of GROUP_DB_TABLES[key]) tables.add(table);
    for (const lsKey of GROUP_LOCAL_STORAGE_KEYS[key]) localStorageKeys.add(lsKey);
  }

  // 在任何写入前校验全部选中数据，包括 localStorage JSON、DB 主键和备份结构。
  const plan = buildBackupImportPlan({
    database: data.database ?? {},
    conversations: data.conversations,
    localStorage: data.localStorage ?? {},
    selectedTables: [...tables],
    selectedLocalStorageKeys: [...localStorageKeys],
    includeConversations: selectedSet.has("conversations"),
    storage: localStorage,
  });

  let rollback: SettingsBackup;
  try {
    rollback = await exportAllData(selected);
  } catch (e) {
    const msg = `导入前备份失败，已终止导入以保护现有数据：${e instanceof Error ? e.message : String(e)}`;
    useUIStore.getState().notify(msg);
    throw new Error(msg);
  }

  await commitBackupImport(plan, {
    snapshot: rollback,
    writeSnapshot: async (snapshot) => {
      const name = await writePreImportSnapshot(snapshot as SettingsBackup);
      // 快照为明文 JSON：勾选 providers 组时含 API 密钥，必须让用户知情
      if (selectedSet.has("providers") && name) {
        useUIStore.getState().notify(`导入前快照已明文保存（含 API 密钥）：backups/${name}`);
      }
    },
    commitDatabase: async (validated) => {
      await restoreBackupData({
        database: validated.database as Partial<SettingsDbSnapshot>,
        conversations: validated.conversations as unknown as ConversationsSnapshot | undefined,
      });
    },
    writeLocalStorage,
  });

  // DB 和 localStorage 已提交；刷新失败必须明确提示，不能静默显示成功。
  try {
    await Promise.all([
      useProviderStore.persist.rehydrate(),
      useUIStore.persist.rehydrate(),
      useGenerationStore.persist.rehydrate(),
      usePromptInjectionStore.persist.rehydrate(),
      useWorldStore.getState().loadFromDb(),
      useTemplateStore.getState().loadFromDb(),
      useCharacterStore.getState().loadFromDb(),
      useCharacterStore.getState().loadCharactersFromDb(),
      useMcpStore.getState().loadFromDb(),
      useSessionStore.getState().loadFromDb(),
    ]);
  } catch (e) {
    throw new Error(`数据已写入，但界面刷新失败，请重启应用后查看；原因：${e instanceof Error ? e.message : String(e)}`);
  }
}
