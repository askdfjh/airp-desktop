use serde::Deserialize;
use serde_json::{Map, Value};
use sqlx::{Executor, Pool, QueryBuilder, Sqlite, Transaction};
use std::collections::{HashMap, HashSet};
use tauri::State;
use tauri_plugin_sql::{DbInstances, DbPool};

const DB_KEY: &str = "sqlite:airp.db";
const MAX_SQL_VARS: usize = 900;

#[derive(Clone, Copy)]
enum DefaultValue {
    Null,
    Int(i64),
    Text(&'static str),
}

struct TableSpec {
    key: &'static str,
    table: &'static str,
    columns: &'static [&'static str],
    defaults: &'static [(&'static str, DefaultValue)],
}

macro_rules! spec {
    ($key:literal, $table:literal, [$($column:literal),+ $(,)?], [$($default_column:literal, $default:expr),+ $(,)?]) => {
        TableSpec {
            key: $key,
            table: $table,
            columns: &[$($column),+],
            defaults: &[$(($default_column, $default)),+],
        }
    };
}

use DefaultValue::{Int, Null, Text};

const TABLE_SPECS: &[TableSpec] = &[
    spec!(
        "appSettings",
        "app_settings",
        ["key", "value"],
        ["value", Text("")]
    ),
    spec!(
        "mcpServers",
        "mcp_servers",
        [
            "id",
            "name",
            "url",
            "transportType",
            "config",
            "status",
            "createdAt",
            "updatedAt"
        ],
        [
            "name",
            Text(""),
            "url",
            Text(""),
            "transportType",
            Text("http"),
            "config",
            Text("{}"),
            "status",
            Text("unknown"),
            "createdAt",
            Int(0),
            "updatedAt",
            Int(0)
        ]
    ),
    spec!(
        "promptTemplates",
        "prompt_templates",
        [
            "id",
            "title",
            "content",
            "category",
            "isBuiltin",
            "createdAt",
            "updatedAt"
        ],
        [
            "title",
            Text(""),
            "content",
            Text(""),
            "category",
            Text(""),
            "isBuiltin",
            Int(0),
            "createdAt",
            Int(0),
            "updatedAt",
            Int(0)
        ]
    ),
    spec!(
        "characterCards",
        "character_cards",
        [
            "id",
            "name",
            "description",
            "systemPrompt",
            "emoji",
            "tags",
            "isBuiltin",
            "createdAt",
            "updatedAt",
            "personality",
            "scenario",
            "firstMes",
            "mesExample",
            "worldBookId",
            "characterBookEntries",
            "isExtracted",
            "triggerWords",
            "origin",
            "deleted",
            "deletedAt"
        ],
        [
            "name",
            Text(""),
            "description",
            Text(""),
            "systemPrompt",
            Text(""),
            "emoji",
            Text("🎭"),
            "tags",
            Text("[]"),
            "isBuiltin",
            Int(0),
            "createdAt",
            Int(0),
            "updatedAt",
            Int(0),
            "personality",
            Text(""),
            "scenario",
            Text(""),
            "firstMes",
            Text(""),
            "mesExample",
            Text(""),
            "worldBookId",
            Null,
            "characterBookEntries",
            Text("[]"),
            "isExtracted",
            Int(0),
            "triggerWords",
            Text("[]"),
            "origin",
            Null,
            "deleted",
            Int(0),
            "deletedAt",
            Null
        ]
    ),
    spec!(
        "characters",
        "characters",
        [
            "id",
            "name",
            "appearance",
            "personality",
            "background",
            "tags",
            "avatar",
            "isBuiltin",
            "createdAt",
            "updatedAt"
        ],
        [
            "name",
            Text(""),
            "appearance",
            Text(""),
            "personality",
            Text(""),
            "background",
            Text(""),
            "tags",
            Text("[]"),
            "avatar",
            Text(""),
            "isBuiltin",
            Int(0),
            "createdAt",
            Int(0),
            "updatedAt",
            Int(0)
        ]
    ),
    spec!(
        "worldRules",
        "world_rules",
        [
            "id",
            "name",
            "description",
            "rules",
            "isActive",
            "isBuiltin",
            "createdAt",
            "updatedAt"
        ],
        [
            "name",
            Text(""),
            "description",
            Text(""),
            "rules",
            Text(""),
            "isActive",
            Int(0),
            "isBuiltin",
            Int(0),
            "createdAt",
            Int(0),
            "updatedAt",
            Int(0)
        ]
    ),
    spec!(
        "worldBooks",
        "world_books",
        [
            "id",
            "name",
            "theme",
            "description",
            "tags",
            "isActive",
            "isBuiltin",
            "violationWords",
            "worldBaseId",
            "customOpenings",
            "createdAt",
            "updatedAt"
        ],
        [
            "name",
            Text(""),
            "theme",
            Text(""),
            "description",
            Text(""),
            "tags",
            Text("[]"),
            "isActive",
            Int(0),
            "isBuiltin",
            Int(0),
            "violationWords",
            Text("[]"),
            "worldBaseId",
            Text(""),
            "customOpenings",
            Text("[]"),
            "createdAt",
            Int(0),
            "updatedAt",
            Int(0)
        ]
    ),
    spec!(
        "worldBookEntries",
        "world_book_entries",
        [
            "id",
            "bookId",
            "uid",
            "category",
            "title",
            "key",
            "keysecondary",
            "content",
            "constant",
            "selective",
            "order",
            "position",
            "insertion_depth",
            "disable",
            "linkedCharacterIds",
            "injection",
            "createdAt",
            "updatedAt"
        ],
        [
            "bookId",
            Text(""),
            "uid",
            Int(0),
            "category",
            Text(""),
            "title",
            Text(""),
            "key",
            Text("[]"),
            "keysecondary",
            Text("[]"),
            "content",
            Text(""),
            "constant",
            Int(0),
            "selective",
            Int(0),
            "order",
            Int(100),
            "position",
            Text("system"),
            "insertion_depth",
            Int(50),
            "disable",
            Int(0),
            "linkedCharacterIds",
            Text("[]"),
            "injection",
            Text("{}"),
            "createdAt",
            Int(0),
            "updatedAt",
            Int(0)
        ]
    ),
    spec!(
        "sessions",
        "sessions",
        [
            "id",
            "title",
            "systemPrompt",
            "providerId",
            "model",
            "thinkingEnabled",
            "thinkingLevel",
            "createdAt",
            "updatedAt",
            "deleted",
            "deletedAt",
            "kind",
            "contextSummary",
            "summaryUpdatedAt",
            "summaryCount",
            "lastSummarizedMessageId",
            "chainId",
            "chainIndex",
            "parentId",
            "locked",
            "archive",
            "contextIndex",
            "formatEnabled",
            "sessionEntries",
            "webSearchOn",
            "stylePresetId",
            "worldBookId",
            "genre",
            "pacing",
            "storyArc",
            "people"
        ],
        [
            "title",
            Text("会话"),
            "systemPrompt",
            Text(""),
            "providerId",
            Text(""),
            "model",
            Text(""),
            "thinkingEnabled",
            Int(1),
            "thinkingLevel",
            Null,
            "createdAt",
            Int(0),
            "updatedAt",
            Int(0),
            "deleted",
            Int(0),
            "deletedAt",
            Null,
            "kind",
            Text("adventure"),
            "contextSummary",
            Null,
            "summaryUpdatedAt",
            Null,
            "summaryCount",
            Int(0),
            "lastSummarizedMessageId",
            Null,
            "chainId",
            Null,
            "chainIndex",
            Null,
            "parentId",
            Null,
            "locked",
            Int(0),
            "archive",
            Null,
            "contextIndex",
            Null,
            "formatEnabled",
            Int(0),
            "sessionEntries",
            Text("[]"),
            "webSearchOn",
            Null,
            "stylePresetId",
            Null,
            "worldBookId",
            Null,
            "genre",
            Null,
            "pacing",
            Null,
            "storyArc",
            Null,
            "people",
            Null
        ]
    ),
    spec!(
        "messages",
        "messages",
        [
            "id",
            "sessionId",
            "role",
            "content",
            "thinking",
            "images",
            "opening",
            "tools",
            "sceneAnalysis",
            "tokenUsage",
            "createdAt",
            "updatedAt"
        ],
        [
            "sessionId",
            Text(""),
            "role",
            Text("assistant"),
            "content",
            Text(""),
            "thinking",
            Null,
            "images",
            Null,
            "opening",
            Int(0),
            "tools",
            Null,
            "sceneAnalysis",
            Null,
            "tokenUsage",
            Null,
            "createdAt",
            Int(0),
            "updatedAt",
            Int(0)
        ]
    ),
    spec!(
        "favorites",
        "favorites",
        ["id", "sessionId", "createdAt"],
        ["sessionId", Text(""), "createdAt", Int(0)]
    ),
    spec!(
        "sessionCharacters",
        "session_characters",
        [
            "id",
            "sessionId",
            "characterId",
            "worldContext",
            "arcClearedAt",
            "createdAt"
        ],
        [
            "sessionId",
            Text(""),
            "characterId",
            Text(""),
            "worldContext",
            Text(""),
            "arcClearedAt",
            Null,
            "createdAt",
            Int(0)
        ]
    ),
    spec!(
        "sessionCharacterCards",
        "session_character_cards",
        [
            "id",
            "sessionId",
            "characterCardId",
            "worldBookId",
            "createdAt"
        ],
        [
            "sessionId",
            Text(""),
            "characterCardId",
            Text(""),
            "worldBookId",
            Null,
            "createdAt",
            Int(0)
        ]
    ),
    spec!(
        "characterArcs",
        "character_arcs",
        [
            "id",
            "characterId",
            "sessionId",
            "worldContext",
            "event",
            "description",
            "turnCount",
            "createdAt"
        ],
        [
            "characterId",
            Text(""),
            "sessionId",
            Text(""),
            "worldContext",
            Text(""),
            "event",
            Text(""),
            "description",
            Text(""),
            "turnCount",
            Int(0),
            "createdAt",
            Int(0)
        ]
    ),
    // 角色状态锚点（称呼 / 态度 / 已知 / 未决）：复合主键 (sessionId, cardId)
    spec!(
        "characterStates",
        "character_states",
        [
            "sessionId",
            "cardId",
            "name",
            "address",
            "stance",
            "known",
            "pending",
            "updatedAt"
        ],
        [
            "name",
            Text(""),
            "address",
            Text("你"),
            "stance",
            Text("初次见面"),
            "known",
            Text("[]"),
            "pending",
            Text("[]"),
            "updatedAt",
            Int(0)
        ]
    ),
];

#[derive(Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct BackupDatabase {
    #[serde(default)]
    app_settings: Option<Vec<Map<String, Value>>>,
    #[serde(default)]
    mcp_servers: Option<Vec<Map<String, Value>>>,
    #[serde(default)]
    prompt_templates: Option<Vec<Map<String, Value>>>,
    #[serde(default)]
    character_cards: Option<Vec<Map<String, Value>>>,
    #[serde(default)]
    characters: Option<Vec<Map<String, Value>>>,
    #[serde(default)]
    world_rules: Option<Vec<Map<String, Value>>>,
    #[serde(default)]
    world_books: Option<Vec<Map<String, Value>>>,
    #[serde(default)]
    world_book_entries: Option<Vec<Map<String, Value>>>,
}

#[derive(Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ConversationsBackup {
    #[serde(default)]
    sessions: Vec<Map<String, Value>>,
    #[serde(default)]
    messages: Vec<Map<String, Value>>,
    #[serde(default)]
    favorites: Vec<Map<String, Value>>,
    #[serde(default)]
    session_characters: Vec<Map<String, Value>>,
    #[serde(default)]
    session_character_cards: Vec<Map<String, Value>>,
    #[serde(default)]
    character_arcs: Vec<Map<String, Value>>,
    #[serde(default)]
    character_states: Vec<Map<String, Value>>,
    /// 为兼容旧备份而接收，但恢复命令绝不应用或记录墓碑。
    #[serde(default, rename = "tombstones")]
    _tombstones: Vec<Value>,
}

#[derive(Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct BackupImportPayload {
    #[serde(default)]
    database: BackupDatabase,
    conversations: Option<ConversationsBackup>,
}

#[derive(Debug, Clone)]
enum DbValue {
    Null,
    Int(i64),
    Float(f64),
    Text(String),
}

struct NormalizedRow {
    primary_key: String,
    values: Vec<DbValue>,
}

struct NormalizedTable<'a> {
    spec: &'a TableSpec,
    rows: Vec<NormalizedRow>,
}

struct NormalizedPayload {
    tables: Vec<NormalizedTable<'static>>,
}

#[derive(Debug, Default, serde::Serialize)]
pub(crate) struct BackupImportSummary {
    pub(crate) affected_rows: u64,
    /// 每张表实际写入（新增或更新）的行数
    pub(crate) tables: std::collections::BTreeMap<String, u64>,
}

fn source_rows<'a>(
    payload: &'a BackupImportPayload,
    key: &str,
) -> Option<&'a Vec<Map<String, Value>>> {
    match key {
        "appSettings" => payload.database.app_settings.as_ref(),
        "mcpServers" => payload.database.mcp_servers.as_ref(),
        "promptTemplates" => payload.database.prompt_templates.as_ref(),
        "characterCards" => payload.database.character_cards.as_ref(),
        "characters" => payload.database.characters.as_ref(),
        "worldRules" => payload.database.world_rules.as_ref(),
        "worldBooks" => payload.database.world_books.as_ref(),
        "worldBookEntries" => payload.database.world_book_entries.as_ref(),
        "sessions" => payload.conversations.as_ref().map(|v| &v.sessions),
        "messages" => payload.conversations.as_ref().map(|v| &v.messages),
        "favorites" => payload.conversations.as_ref().map(|v| &v.favorites),
        "sessionCharacters" => payload
            .conversations
            .as_ref()
            .map(|v| &v.session_characters),
        "sessionCharacterCards" => payload
            .conversations
            .as_ref()
            .map(|v| &v.session_character_cards),
        "characterArcs" => payload.conversations.as_ref().map(|v| &v.character_arcs),
        "characterStates" => payload
            .conversations
            .as_ref()
            .map(|v| &v.character_states),
        _ => None,
    }
}

fn numeric_column(column: &str) -> bool {
    matches!(
        column,
        "uid"
            | "order"
            | "insertion_depth"
            | "createdAt"
            | "updatedAt"
            | "isBuiltin"
            | "isActive"
            | "constant"
            | "selective"
            | "disable"
            | "deleted"
            | "thinkingEnabled"
            | "opening"
            | "turnCount"
            | "arcClearedAt"
            | "isExtracted"
            | "summaryUpdatedAt"
            | "summaryCount"
            | "chainIndex"
            | "locked"
            | "formatEnabled"
            | "webSearchOn"
    )
}

fn normalize_value(
    column: &str,
    value: Option<&Value>,
    default: Option<DefaultValue>,
) -> Result<DbValue, String> {
    let value = match value {
        None | Some(Value::Null) => match default {
            Some(DefaultValue::Null) | None => return Ok(DbValue::Null),
            Some(DefaultValue::Int(v)) => Value::from(v),
            Some(DefaultValue::Text(v)) => Value::from(v),
        },
        Some(value) => value.clone(),
    };
    match value {
        Value::Null => Ok(DbValue::Null),
        Value::Bool(value) => Ok(DbValue::Int(if value { 1 } else { 0 })),
        Value::Number(value) if numeric_column(column) => {
            if let Some(value) = value.as_i64() {
                Ok(DbValue::Int(value))
            } else if let Some(value) = value.as_f64() {
                Ok(DbValue::Float(value))
            } else {
                Err(format!("{column} 不是有效数字"))
            }
        }
        Value::Number(value) => {
            // 非数值列的数字按 Display 落盘为 TEXT，与 primary_text / validate_references 的
            // 字符串化保持一致：按 REAL 绑定会在 TEXT 亲和列写出 "123.0"，与校验键 "123" 不一致，
            // 导致外键校验通过但插入失败、或绕过 ON CONFLICT 合并
            match value.as_f64() {
                Some(v) => Ok(DbValue::Text(v.to_string())),
                None => Err(format!("{column} 不是有效数字")),
            }
        }
        Value::String(value) if numeric_column(column) => {
            if let Ok(value) = value.parse::<i64>() {
                Ok(DbValue::Int(value))
            } else if let Ok(value) = value.parse::<f64>() {
                Ok(DbValue::Float(value))
            } else {
                Err(format!("{column} 不是有效数字"))
            }
        }
        Value::String(value) => Ok(DbValue::Text(value)),
        Value::Array(_) | Value::Object(_) => Ok(DbValue::Text(value.to_string())),
    }
}

fn primary_text(value: Option<&Value>) -> Result<String, String> {
    match value {
        Some(Value::String(value)) if !value.is_empty() => Ok(value.clone()),
        Some(Value::Number(value)) if value.as_f64().is_some() => Ok(value.to_string()),
        _ => Err("缺少有效主键".to_string()),
    }
}

/// 复合主键用单元分隔符拼成去重键；单列主键就是原值。
fn row_primary_key(row: &Map<String, Value>, columns: &[&'static str]) -> Result<String, String> {
    let mut parts = Vec::with_capacity(columns.len());
    for column in columns {
        parts.push(primary_text(row.get(*column))?);
    }
    Ok(parts.join("\u{1F}"))
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum ImportMode {
    /// 备份导入：设置类表整表覆盖；故事/素材类表按主键合并，本地已有行保留。
    Merge,
    /// 同步合并：不清表，带 updatedAt 的表谁新用谁，其余保留本地行；
    /// 引用已不存在的行直接丢弃（云端文件来自另一台设备，父行可能早已删除）。
    Sync,
}

/// 单表导入行数上限：防止超大备份在导入期内存放大（解析 + normalize 克隆约 2-3 倍）撑爆移动端
const MAX_IMPORT_ROWS_PER_TABLE: usize = 200_000;
/// 全部表合计行数上限
const MAX_IMPORT_ROWS_TOTAL: usize = 500_000;

fn normalize_payload(
    payload: &BackupImportPayload,
    mode: ImportMode,
) -> Result<NormalizedPayload, String> {
    let mut tables = Vec::new();
    let mut total_rows = 0usize;
    for spec in TABLE_SPECS {
        let Some(source) = source_rows(payload, spec.key) else {
            continue;
        };
        if source.len() > MAX_IMPORT_ROWS_PER_TABLE {
            return Err(format!(
                "{} 行数 {} 超过导入上限 {}，已拒绝导入",
                spec.table,
                source.len(),
                MAX_IMPORT_ROWS_PER_TABLE
            ));
        }
        total_rows += source.len();
        if total_rows > MAX_IMPORT_ROWS_TOTAL {
            return Err(format!(
                "备份总行数超过导入上限 {MAX_IMPORT_ROWS_TOTAL}，已拒绝导入"
            ));
        }
        let mut seen = HashSet::new();
        let mut rows = Vec::with_capacity(source.len());
        for (index, source_row) in source.iter().enumerate() {
            let primary_key = match row_primary_key(source_row, primary_columns(spec)) {
                Ok(primary_key) => primary_key,
                // 同步文件里的无主键行是坏数据，跳过即可；备份导入必须让用户知道文件有问题
                Err(_) if mode == ImportMode::Sync => continue,
                Err(error) => {
                    return Err(format!("{} 第 {} 行{}", spec.table, index + 1, error))
                }
            };
            if !seen.insert(primary_key.clone()) {
                return Err(format!("{} 存在重复主键 {primary_key}", spec.table));
            }
            if spec.key == "appSettings"
                && matches!(primary_key.as_str(), "sync_config" | "sync_state")
            {
                continue;
            }
            let mut values = Vec::with_capacity(spec.columns.len());
            for column in spec.columns {
                let default = spec
                    .defaults
                    .iter()
                    .find(|(name, _)| name == column)
                    .map(|(_, value)| *value);
                let mut raw_value = source_row.get(*column);
                // 旧数据没有 updatedAt：用 createdAt 兜底，否则同步时永远比不过本地行
                if *column == "updatedAt"
                    && matches!(raw_value, None | Some(Value::Null))
                    && spec.columns.contains(&"createdAt")
                {
                    raw_value = source_row.get("createdAt");
                }
                values.push(
                    normalize_value(column, raw_value, default).map_err(|error| {
                        format!("{} 第 {} 行 {column}: {error}", spec.table, index + 1)
                    })?,
                );
            }
            rows.push(NormalizedRow {
                primary_key,
                values,
            });
        }
        tables.push(NormalizedTable { spec, rows });
    }
    Ok(NormalizedPayload { tables })
}

fn quote_identifier(identifier: &str) -> String {
    // identifier 只来自编译期 TABLE_SPECS，绝不使用备份中的表名或列名。
    format!("\"{identifier}\"")
}

fn primary_columns(spec: &TableSpec) -> &'static [&'static str] {
    if spec.key == "appSettings" {
        &["key"]
    } else if spec.key == "characterStates" {
        &["sessionId", "cardId"]
    } else {
        &["id"]
    }
}

fn is_merge_table(spec: &TableSpec) -> bool {
    matches!(
        spec.key,
        "characterCards"
            | "characters"
            | "worldBooks"
            | "worldBookEntries"
            | "sessions"
            | "messages"
            | "favorites"
            | "sessionCharacters"
            | "sessionCharacterCards"
            | "characterArcs"
            | "characterStates"
    )
}

fn row_text(row: &NormalizedRow, spec: &TableSpec, column: &str) -> Option<String> {
    let index = spec.columns.iter().position(|name| *name == column)?;
    match row.values.get(index)? {
        DbValue::Null => None,
        DbValue::Int(value) => Some(value.to_string()),
        DbValue::Float(value) => Some(value.to_string()),
        DbValue::Text(value) => Some(value.clone()),
    }
}

async fn collect_ids(
    tx: &mut Transaction<'_, Sqlite>,
    table: &str,
) -> Result<HashSet<String>, String> {
    let sql = format!("SELECT id FROM {};", quote_identifier(table));
    let rows = sqlx::query_scalar::<_, String>(&sql)
        .fetch_all(&mut **tx)
        .await
        .map_err(|error| format!("读取 {table} 主键失败: {error}"))?;
    Ok(rows.into_iter().collect())
}

/// 校验引用完整性。
/// 备份导入遇到悬空引用直接报错回滚；同步合并只丢弃悬空的子行——
/// 云端文件来自另一台设备，对应的父行可能早已删除，不能让整组合并反复失败。
async fn validate_references(
    tx: &mut Transaction<'_, Sqlite>,
    payload: &mut NormalizedPayload,
    mode: ImportMode,
) -> Result<(), String> {
    let parents = ["sessions", "characters", "character_cards", "world_books"];
    let mut ids = HashMap::new();
    for parent in parents {
        ids.insert(parent, collect_ids(tx, parent).await?);
    }
    // 同一备份里允许「新父行 + 新子行」；写入顺序仍按 TABLE_SPECS 保证父表先提交。
    for (parent, incoming_ids) in ids.iter_mut() {
        for table in &payload.tables {
            if table.spec.table == *parent {
                incoming_ids.extend(table.rows.iter().map(|row| row.primary_key.clone()));
            }
        }
    }
    let dangling = |spec: &'static TableSpec, row: &NormalizedRow| -> Option<String> {
        let references: &[(&str, &str, bool)] = match spec.key {
            "worldBookEntries" => &[("world_books", "bookId", false)],
            "messages" | "favorites" => &[("sessions", "sessionId", false)],
            "characterStates" => &[("sessions", "sessionId", false)],
            // worldBookId / parentId 由 ALTER TABLE 追加、无外键约束，此处是唯一防线（均可空）
            "characterCards" => &[("world_books", "worldBookId", true)],
            "sessions" => &[("sessions", "parentId", true)],
            "sessionCharacters" => &[
                ("sessions", "sessionId", false),
                ("characters", "characterId", false),
            ],
            "sessionCharacterCards" => &[
                ("sessions", "sessionId", false),
                ("character_cards", "characterCardId", false),
            ],
            "characterArcs" => &[
                ("sessions", "sessionId", false),
                ("characters", "characterId", false),
            ],
            _ => &[],
        };
        for (parent, column, optional) in references {
            if let Some(value) = row_text(row, spec, column) {
                if !ids[parent].contains(&value) {
                    return Some(format!(
                        "{} 主键 {} 的 {column} 指向不存在的 {parent}: {value}",
                        spec.table, row.primary_key
                    ));
                }
            } else if !optional {
                return Some(format!(
                    "{} 主键 {} 缺少 {column}",
                    spec.table, row.primary_key
                ));
            }
        }
        if spec.key == "sessionCharacterCards" {
            if let Some(value) = row_text(row, spec, "worldBookId") {
                if !ids["world_books"].contains(&value) {
                    return Some(format!(
                        "session_character_cards 主键 {} 的 worldBookId 不存在: {value}",
                        row.primary_key
                    ));
                }
            }
        }
        None
    };
    for table in &mut payload.tables {
        let spec = table.spec;
        if mode == ImportMode::Sync {
            let rows = std::mem::take(&mut table.rows);
            table.rows = rows
                .into_iter()
                .filter(|row| dangling(spec, row).is_none())
                .collect();
            continue;
        }
        for row in &table.rows {
            if let Some(error) = dangling(spec, row) {
                return Err(error);
            }
        }
    }
    Ok(())
}

async fn clear_table(tx: &mut Transaction<'_, Sqlite>, spec: &TableSpec) -> Result<(), String> {
    let sql = if spec.key == "appSettings" {
        format!("DELETE FROM app_settings WHERE key NOT IN ('sync_config', 'sync_state');")
    } else {
        format!("DELETE FROM {};", quote_identifier(spec.table))
    };
    tx.execute(sql.as_str())
        .await
        .map_err(|error| format!("清空 {} 失败: {error}", spec.table))?;
    Ok(())
}

async fn insert_rows(
    tx: &mut Transaction<'_, Sqlite>,
    table: &NormalizedTable<'_>,
    mode: ImportMode,
) -> Result<u64, String> {
    let spec = table.spec;
    let has_updated_at = spec.columns.contains(&"updatedAt");
    let per_batch = (MAX_SQL_VARS / spec.columns.len()).max(1);
    let mut affected = 0;
    for chunk in table.rows.chunks(per_batch) {
        let mut query = QueryBuilder::<Sqlite>::new(format!(
            "INSERT INTO {} ({}) VALUES ",
            quote_identifier(spec.table),
            spec.columns
                .iter()
                .map(|column| quote_identifier(column))
                .collect::<Vec<_>>()
                .join(", ")
        ));
        for (row_index, row) in chunk.iter().enumerate() {
            if row_index > 0 {
                query.push(", ");
            }
            query.push("(");
            for (value_index, value) in row.values.iter().enumerate() {
                if value_index > 0 {
                    query.push(", ");
                }
                match value {
                    DbValue::Null => {
                        query.push_bind(Option::<String>::None);
                    }
                    DbValue::Int(value) => {
                        query.push_bind(*value);
                    }
                    DbValue::Float(value) => {
                        query.push_bind(*value);
                    }
                    DbValue::Text(value) => {
                        query.push_bind(value.clone());
                    }
                }
            }
            query.push(")");
        }
        let conflict_target = primary_columns(spec)
            .iter()
            .map(|column| quote_identifier(column))
            .collect::<Vec<_>>()
            .join(", ");
        query.push(format!(" ON CONFLICT({conflict_target}) DO "));
        // 备份导入：内容类表本地行优先。同步合并：没有 updatedAt 的关联表无法比较新旧，同样保留本地行。
        let keep_local = if mode == ImportMode::Merge {
            is_merge_table(spec)
        } else {
            !has_updated_at
        };
        if keep_local {
            query.push("NOTHING;");
        } else {
            let assignments = spec
                .columns
                .iter()
                .filter(|column| !primary_columns(spec).contains(column))
                .map(|column| {
                    format!(
                        "{} = excluded.{}",
                        quote_identifier(column),
                        quote_identifier(column)
                    )
                })
                .collect::<Vec<_>>()
                .join(", ");
            query.push(format!("UPDATE SET {assignments}"));
            if mode == ImportMode::Sync {
                query.push(format!(
                    " WHERE excluded.\"updatedAt\" > COALESCE({}.\"updatedAt\", 0)",
                    quote_identifier(spec.table)
                ));
            }
            query.push(";");
        }
        let result = query
            .build()
            .execute(&mut **tx)
            .await
            .map_err(|error| format!("写入 {} 失败: {error}", spec.table))?;
        affected += result.rows_affected();
    }
    Ok(affected)
}

async fn apply_in_transaction(
    tx: &mut Transaction<'_, Sqlite>,
    payload: &mut NormalizedPayload,
    mode: ImportMode,
) -> Result<BackupImportSummary, String> {
    let foreign_keys: i64 = sqlx::query_scalar("PRAGMA foreign_keys;")
        .fetch_one(&mut **tx)
        .await
        .map_err(|error| format!("检查外键设置失败: {error}"))?;
    if foreign_keys != 1 {
        return Err("数据库连接未启用外键约束，已终止导入".to_string());
    }
    validate_references(tx, payload, mode).await?;
    let mut summary = BackupImportSummary::default();
    for table in &payload.tables {
        if mode == ImportMode::Merge && !is_merge_table(table.spec) {
            // 设置类表保持原「整表覆盖」语义；同事务清空再写入，失败可完整回滚。
            clear_table(tx, table.spec).await?;
        }
        if !table.rows.is_empty() {
            let affected = insert_rows(tx, table, mode).await?;
            summary.affected_rows += affected;
            summary
                .tables
                .insert(table.spec.table.to_string(), affected);
        }
    }
    Ok(summary)
}

pub(crate) async fn import_backup(
    pool: &Pool<Sqlite>,
    payload: BackupImportPayload,
    mode: ImportMode,
) -> Result<BackupImportSummary, String> {
    // 所有结构和值校验均在事务前完成；事务内再校验引用，然后一次性提交。
    let mut normalized = normalize_payload(&payload, mode)?;
    let mut tx = pool
        .begin()
        .await
        .map_err(|error| format!("开启导入事务失败: {error}"))?;
    match apply_in_transaction(&mut tx, &mut normalized, mode).await {
        Ok(summary) => {
            tx.commit()
                .await
                .map_err(|error| format!("提交导入事务失败: {error}"))?;
            Ok(summary)
        }
        Err(error) => {
            let _ = tx.rollback().await;
            Err(error)
        }
    }
}

/// mode 省略或为 "merge"：备份导入（默认）；"sync"：WebDAV 同步合并。
#[tauri::command]
pub(crate) async fn backup_import_transaction(
    db_instances: State<'_, DbInstances>,
    payload: BackupImportPayload,
    mode: Option<String>,
) -> Result<BackupImportSummary, String> {
    let mode = match mode.as_deref() {
        None | Some("merge") => ImportMode::Merge,
        Some("sync") => ImportMode::Sync,
        Some(other) => return Err(format!("不支持的导入模式: {other}")),
    };
    let pool = {
        let instances = db_instances.0.read().await;
        match instances.get(DB_KEY) {
            Some(DbPool::Sqlite(pool)) => pool.clone(),
            None => return Err("数据库尚未初始化，请重启应用后重试".to_string()),
        }
    };
    import_backup(&pool, payload, mode).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use sqlx::sqlite::SqlitePoolOptions;

    async fn pool() -> Pool<Sqlite> {
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .unwrap();
        sqlx::query("CREATE TABLE app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);")
            .execute(&pool)
            .await
            .unwrap();
        sqlx::query("CREATE TABLE mcp_servers (id TEXT PRIMARY KEY, name TEXT NOT NULL, url TEXT NOT NULL, transportType TEXT NOT NULL DEFAULT 'http', config TEXT NOT NULL DEFAULT '{}', status TEXT NOT NULL DEFAULT 'disconnected', createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL);")
            .execute(&pool).await.unwrap();
        sqlx::query("CREATE TABLE character_cards (id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', systemPrompt TEXT NOT NULL DEFAULT '', emoji TEXT NOT NULL DEFAULT '', tags TEXT NOT NULL DEFAULT '[]', isBuiltin INTEGER NOT NULL DEFAULT 0, createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL, personality TEXT DEFAULT '', scenario TEXT DEFAULT '', firstMes TEXT DEFAULT '', mesExample TEXT DEFAULT '', worldBookId TEXT, characterBookEntries TEXT DEFAULT '[]', isExtracted INTEGER NOT NULL DEFAULT 0, triggerWords TEXT DEFAULT '[]', origin TEXT, deleted INTEGER NOT NULL DEFAULT 0, deletedAt INTEGER);")
            .execute(&pool).await.unwrap();
        sqlx::query("CREATE TABLE character_states (sessionId TEXT NOT NULL, cardId TEXT NOT NULL, name TEXT NOT NULL, address TEXT NOT NULL DEFAULT '你', stance TEXT NOT NULL DEFAULT '初次见面', known TEXT NOT NULL DEFAULT '[]', pending TEXT NOT NULL DEFAULT '[]', updatedAt INTEGER NOT NULL, PRIMARY KEY(sessionId, cardId));")
            .execute(&pool).await.unwrap();
        sqlx::query("CREATE TABLE characters (id TEXT PRIMARY KEY, name TEXT NOT NULL, appearance TEXT NOT NULL DEFAULT '', personality TEXT NOT NULL DEFAULT '', background TEXT NOT NULL DEFAULT '', tags TEXT NOT NULL DEFAULT '[]', avatar TEXT, isBuiltin INTEGER NOT NULL DEFAULT 0, createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL);")
            .execute(&pool).await.unwrap();
        sqlx::query("CREATE TABLE world_books (id TEXT PRIMARY KEY, name TEXT NOT NULL, theme TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '', tags TEXT NOT NULL DEFAULT '[]', isActive INTEGER NOT NULL DEFAULT 0, isBuiltin INTEGER NOT NULL DEFAULT 0, violationWords TEXT NOT NULL DEFAULT '[]', worldBaseId TEXT NOT NULL DEFAULT '', customOpenings TEXT NOT NULL DEFAULT '[]', createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL);")
            .execute(&pool).await.unwrap();
        sqlx::query("CREATE TABLE world_book_entries (id TEXT PRIMARY KEY, bookId TEXT NOT NULL, uid INTEGER NOT NULL, category TEXT NOT NULL DEFAULT '', title TEXT NOT NULL, \"key\" TEXT NOT NULL DEFAULT '[]', keysecondary TEXT NOT NULL DEFAULT '[]', content TEXT NOT NULL, constant INTEGER NOT NULL DEFAULT 0, selective INTEGER NOT NULL DEFAULT 0, \"order\" INTEGER NOT NULL DEFAULT 100, position TEXT NOT NULL DEFAULT 'system', insertion_depth INTEGER NOT NULL DEFAULT 50, disable INTEGER NOT NULL DEFAULT 0, linkedCharacterIds TEXT NOT NULL DEFAULT '[]', injection TEXT NOT NULL DEFAULT '{}', createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL, FOREIGN KEY(bookId) REFERENCES world_books(id) ON DELETE CASCADE);")
            .execute(&pool).await.unwrap();
        sqlx::query("CREATE TABLE session_character_cards (id TEXT PRIMARY KEY, sessionId TEXT NOT NULL, characterCardId TEXT NOT NULL, worldBookId TEXT, createdAt INTEGER NOT NULL, FOREIGN KEY(characterCardId) REFERENCES character_cards(id) ON DELETE CASCADE);")
            .execute(&pool).await.unwrap();
        sqlx::query("CREATE TABLE sessions (id TEXT PRIMARY KEY, title TEXT NOT NULL, systemPrompt TEXT NOT NULL DEFAULT '', providerId TEXT NOT NULL DEFAULT '', model TEXT NOT NULL DEFAULT '', thinkingEnabled INTEGER NOT NULL DEFAULT 0, thinkingLevel TEXT, createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0, deletedAt INTEGER, kind TEXT NOT NULL DEFAULT 'adventure', contextSummary TEXT, summaryUpdatedAt INTEGER, summaryCount INTEGER DEFAULT 0, lastSummarizedMessageId TEXT, chainId TEXT, chainIndex INTEGER, parentId TEXT, locked INTEGER NOT NULL DEFAULT 0, archive TEXT, contextIndex TEXT, formatEnabled INTEGER NOT NULL DEFAULT 0, sessionEntries TEXT DEFAULT '[]', webSearchOn INTEGER, stylePresetId TEXT, worldBookId TEXT, genre TEXT, pacing TEXT, storyArc TEXT, people TEXT);")
            .execute(&pool).await.unwrap();
        sqlx::query("CREATE TABLE messages (id TEXT PRIMARY KEY, sessionId TEXT NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL DEFAULT '', thinking TEXT, images TEXT, opening INTEGER NOT NULL DEFAULT 0, tools TEXT, sceneAnalysis TEXT, tokenUsage TEXT, createdAt INTEGER NOT NULL, updatedAt INTEGER, FOREIGN KEY(sessionId) REFERENCES sessions(id) ON DELETE CASCADE);")
            .execute(&pool).await.unwrap();
        pool
    }

    fn payload(value: Value) -> BackupImportPayload {
        serde_json::from_value(value).unwrap()
    }

    /// 备份文件导入（默认模式）
    async fn import(pool: &Pool<Sqlite>, payload: BackupImportPayload) -> Result<BackupImportSummary, String> {
        import_backup(pool, payload, ImportMode::Merge).await
    }

    /// WebDAV 同步合并
    async fn sync(pool: &Pool<Sqlite>, payload: BackupImportPayload) -> Result<BackupImportSummary, String> {
        import_backup(pool, payload, ImportMode::Sync).await
    }

    #[tokio::test]
    async fn sync_mode_keeps_newer_local_row_and_adds_remote_row() {
        let pool = pool().await;
        sqlx::query("INSERT INTO sessions (id,title,createdAt,updatedAt) VALUES ('s1','本地较新',1,200);")
            .execute(&pool).await.unwrap();
        sync(&pool, payload(json!({
            "conversations": {
                "sessions": [
                    {"id":"s1","title":"云端较旧","createdAt":1,"updatedAt":100},
                    {"id":"s2","title":"云端新增","createdAt":5,"updatedAt":5}
                ]
            }
        }))).await.unwrap();
        let local: String = sqlx::query_scalar("SELECT title FROM sessions WHERE id='s1'")
            .fetch_one(&pool).await.unwrap();
        let remote: String = sqlx::query_scalar("SELECT title FROM sessions WHERE id='s2'")
            .fetch_one(&pool).await.unwrap();
        assert_eq!((local.as_str(), remote.as_str()), ("本地较新", "云端新增"));
    }

    #[tokio::test]
    async fn sync_mode_drops_orphans_and_commits_the_rest() {
        let pool = pool().await;
        sync(&pool, payload(json!({
            "conversations": {
                "sessions": [{"id":"s1","title":"会话"}],
                "messages": [
                    {"id":"m1","sessionId":"s1","role":"user","content":"正常"},
                    {"id":"m2","sessionId":"deleted-elsewhere","role":"user","content":"孤儿"}
                ],
                "characterStates": [{"sessionId":"s1","cardId":"c1","name":"角色"}]
            }
        }))).await.unwrap();
        let messages: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM messages")
            .fetch_one(&pool).await.unwrap();
        let states: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM character_states")
            .fetch_one(&pool).await.unwrap();
        assert_eq!((messages, states), (1, 1));
    }

    #[tokio::test]
    async fn backup_import_keeps_local_character_state() {
        let pool = pool().await;
        sqlx::query("INSERT INTO sessions (id,title,createdAt,updatedAt) VALUES ('s1','会话',1,1); INSERT INTO character_states (sessionId,cardId,name,stance,updatedAt) VALUES ('s1','c1','本地','旧识',9);")
            .execute(&pool).await.unwrap();
        import(&pool, payload(json!({
            "conversations": {
                "sessions": [{"id":"s1","title":"会话"}],
                "characterStates": [{"sessionId":"s1","cardId":"c1","name":"备份","stance":"初见"}]
            }
        }))).await.unwrap();
        let stance: String = sqlx::query_scalar("SELECT stance FROM character_states WHERE sessionId='s1' AND cardId='c1'")
            .fetch_one(&pool).await.unwrap();
        assert_eq!(stance, "旧识");
    }

    #[tokio::test]
    async fn number_in_text_column_round_trips_as_text() {
        let pool = pool().await;
        import(&pool, payload(json!({
            "database": {
                "worldBooks": [{"id":"7","name":"规则书"}],
                "characterCards": [{"id":"c1","name":"卡"}]
            },
            "conversations": {
                "sessions": [{"id":"s1"}],
                "sessionCharacterCards": [{"id":"bind","sessionId":"s1","characterCardId":"c1","worldBookId":7}],
                "characterStates": [{"sessionId":"s1","cardId":"c1"}]
            }
        }))).await.unwrap();
        let (value, kind): (String, String) = sqlx::query_as(
            "SELECT worldBookId, typeof(worldBookId) FROM session_character_cards WHERE id='bind'",
        )
        .fetch_one(&pool).await.unwrap();
        assert_eq!((value.as_str(), kind.as_str()), ("7", "text"));
    }

    #[tokio::test]
    async fn dangling_optional_reference_rejected_in_backup_import() {
        let pool = pool().await;
        let result = import(&pool, payload(json!({
            "conversations": {"sessions": [{"id":"s1","parentId":"ghost"}]}
        })))
        .await;
        assert!(result.is_err());
    }

    #[tokio::test]
    async fn oversized_table_is_rejected() {
        let rows: Vec<Value> = (0..200_001).map(|i| json!({"id": format!("r{i}") })).collect();
        let result = import(&pool().await, payload(json!({"database": {"characters": rows}}))).await;
        assert!(result.is_err());
    }

    #[tokio::test]
    async fn merge_tables_keep_local_rows_and_session_bindings() {
        let pool = pool().await;
        sqlx::query("INSERT INTO character_cards (id,name,systemPrompt,createdAt,updatedAt) VALUES ('c1','本地卡','',1,1); INSERT INTO session_character_cards (id,sessionId,characterCardId,createdAt) VALUES ('bind','s1','c1',1); INSERT INTO world_books (id,name,createdAt,updatedAt) VALUES ('w1','本地书',1,1); INSERT INTO world_book_entries (id,bookId,uid,title,content,createdAt,updatedAt) VALUES ('e1','w1',1,'本地词条','x',1,1); INSERT INTO characters (id,name,createdAt,updatedAt) VALUES ('ch1','本地角色',1,1);")
            .execute(&pool).await.unwrap();
        import(&pool, payload(json!({
            "database": {
                "characterCards": [{"id":"c1","name":"备份卡"}, {"id":"c2","name":"新卡"}],
                "worldBooks": [{"id":"w1","name":"备份书"}, {"id":"w2","name":"新书"}],
                "worldBookEntries": [{"id":"e1","bookId":"w1","title":"备份词条"}, {"id":"e2","bookId":"w2","title":"新词条"}],
                "characters": [{"id":"ch1","name":"备份角色"}, {"id":"ch2","name":"新角色"}]
            }
        }))).await.unwrap();
        let card: String = sqlx::query_scalar("SELECT name FROM character_cards WHERE id='c1'")
            .fetch_one(&pool)
            .await
            .unwrap();
        let book: String = sqlx::query_scalar("SELECT name FROM world_books WHERE id='w1'")
            .fetch_one(&pool)
            .await
            .unwrap();
        let character: String = sqlx::query_scalar("SELECT name FROM characters WHERE id='ch1'")
            .fetch_one(&pool)
            .await
            .unwrap();
        let bindings: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM session_character_cards WHERE characterCardId='c1'",
        )
        .fetch_one(&pool)
        .await
        .unwrap();
        let counts: (i64, i64, i64, i64) = sqlx::query_as("SELECT (SELECT COUNT(*) FROM character_cards), (SELECT COUNT(*) FROM world_books), (SELECT COUNT(*) FROM world_book_entries), (SELECT COUNT(*) FROM characters)").fetch_one(&pool).await.unwrap();
        assert_eq!(
            (card.as_str(), book.as_str(), character.as_str()),
            ("本地卡", "本地书", "本地角色")
        );
        assert_eq!(bindings, 1);
        assert_eq!(counts, (2, 2, 2, 2));
    }

    #[tokio::test]
    async fn write_failure_rolls_back_overwrite() {
        let pool = pool().await;
        sqlx::query("INSERT INTO app_settings (key,value) VALUES ('theme','old'); CREATE TRIGGER reject_mcp BEFORE INSERT ON mcp_servers BEGIN SELECT RAISE(ABORT, 'blocked'); END;")
            .execute(&pool).await.unwrap();
        let result = import(
            &pool,
            payload(json!({
                "database": {
                    "appSettings": [{"key":"theme","value":"new"}],
                    "mcpServers": [{"id":"m1","name":"blocked"}]
                }
            })),
        )
        .await;
        assert!(result.is_err());
        let value: String = sqlx::query_scalar("SELECT value FROM app_settings WHERE key='theme'")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(value, "old");
    }

    #[tokio::test]
    async fn backup_ignores_tombstones_and_keeps_newer_local_session() {
        let pool = pool().await;
        sqlx::query("INSERT INTO sessions (id,title,createdAt,updatedAt) VALUES ('s1','本地新会话',200,200);")
            .execute(&pool).await.unwrap();
        import(&pool, payload(json!({
            "conversations": {
                "sessions": [{"id":"s1","title":"旧备份","createdAt":100,"updatedAt":100}, {"id":"s2","title":"备份新会话"}],
                "tombstones": [{"id":"s1","tableName":"sessions","deletedAt":999}]
            }
        }))).await.unwrap();
        let title: String = sqlx::query_scalar("SELECT title FROM sessions WHERE id='s1'")
            .fetch_one(&pool)
            .await
            .unwrap();
        let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM sessions")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(title, "本地新会话");
        assert_eq!(count, 2);
    }

    #[tokio::test]
    async fn unknown_columns_are_ignored_and_unknown_tables_rejected() {
        let pool = pool().await;
        import(&pool, payload(json!({
            "database": {"characterCards": [{"id":"c1","name":"安全卡","name); DROP TABLE character_cards; --":"ignored"}]}
        }))).await.unwrap();
        let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM character_cards")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(count, 1);
        assert!(
            serde_json::from_value::<BackupImportPayload>(json!({"database":{"evil":[]}})).is_err()
        );
    }

    #[tokio::test]
    async fn overwrite_tables_replace_rows_but_keep_local_only_settings() {
        let pool = pool().await;
        sqlx::query("INSERT INTO app_settings (key,value) VALUES ('theme','old'), ('sync_config','local-secret'); INSERT INTO mcp_servers (id,name,url,createdAt,updatedAt) VALUES ('old','old','',1,1);")
            .execute(&pool).await.unwrap();
        import(&pool, payload(json!({
            "database": {
                "appSettings": [{"key":"theme","value":"new"}, {"key":"sync_config","value":"backup-secret"}],
                "mcpServers": [{"id":"new","name":"new"}]
            }
        }))).await.unwrap();
        let theme: String = sqlx::query_scalar("SELECT value FROM app_settings WHERE key='theme'")
            .fetch_one(&pool)
            .await
            .unwrap();
        let sync: String =
            sqlx::query_scalar("SELECT value FROM app_settings WHERE key='sync_config'")
                .fetch_one(&pool)
                .await
                .unwrap();
        let servers: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM mcp_servers")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(theme, "new");
        assert_eq!(sync, "local-secret");
        assert_eq!(servers, 1);
    }

    #[tokio::test]
    async fn conversation_write_failure_rolls_back_earlier_session_insert() {
        let pool = pool().await;
        sqlx::query("CREATE TRIGGER reject_message BEFORE INSERT ON messages BEGIN SELECT RAISE(ABORT, 'blocked'); END;")
            .execute(&pool).await.unwrap();
        let result = import(
            &pool,
            payload(json!({
                "conversations": {
                    "sessions": [{"id":"s2","title":"应回滚会话"}],
                    "messages": [{"id":"m1","sessionId":"s2","role":"user","content":"x"}]
                }
            })),
        )
        .await;
        assert!(result.is_err());
        let sessions: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM sessions")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(sessions, 0);
    }

    #[tokio::test]
    async fn missing_parent_reference_rolls_back() {
        let pool = pool().await;
        let result = import(&pool, payload(json!({
            "database": {"worldBookEntries": [{"id":"orphan","bookId":"missing","title":"坏词条"}]}
        }))).await;
        assert!(result.is_err());
        let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM world_book_entries")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(count, 0);
    }

    #[tokio::test]
    async fn sessions_thinking_level_round_trips() {
        let pool = pool().await;
        import(&pool, payload(json!({
            "conversations": {
                "sessions": [{
                    "id": "s-think",
                    "title": "思考档位",
                    "thinkingLevel": "high",
                    "worldBookId": "wb-1",
                    "createdAt": 1,
                    "updatedAt": 2
                }]
            }
        }))).await.unwrap();
        let row: (Option<String>, Option<String>) = sqlx::query_as(
            "SELECT thinkingLevel, worldBookId FROM sessions WHERE id='s-think'",
        )
        .fetch_one(&pool)
        .await
        .unwrap();
        assert_eq!(row, (Some("high".to_string()), Some("wb-1".to_string())));
    }
}
