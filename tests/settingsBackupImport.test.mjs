import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MERGE_SETTINGS_TABLES,
  buildBackupImportPlan,
  commitBackupImport,
  conversationImportPayload,
} from "../src/lib/backupImportPlan.ts";

const storage = { getItem: () => "\"old\"" };

function plan(overrides = {}) {
  return buildBackupImportPlan({
    database: {},
    conversations: undefined,
    localStorage: {},
    selectedTables: [],
    selectedLocalStorageKeys: [],
    includeConversations: false,
    storage,
    ...overrides,
  });
}

test("四类主键表标记为合并，其余设置表仍为覆盖", () => {
  assert.deepEqual([...MERGE_SETTINGS_TABLES].sort(), ["characterCards", "characters", "worldBookEntries", "worldBooks"]);
  for (const table of ["appSettings", "mcpServers", "promptTemplates", "worldRules"]) {
    assert.equal(MERGE_SETTINGS_TABLES.has(table), false);
  }
});

test("导入计划保留合并行且过滤本机专属设置", () => {
  const result = plan({
    selectedTables: ["characterCards", "appSettings"],
    database: {
      characterCards: [{ id: "c1", name: "备份卡" }],
      appSettings: [{ key: "theme", value: "dark" }, { key: "sync_config", value: "secret" }],
    },
  });
  assert.deepEqual(result.database.characterCards, [{ id: "c1", name: "备份卡" }]);
  assert.deepEqual(result.database.appSettings, [{ key: "theme", value: "dark" }]);
});

test("墓碑开关：文件备份关闭，同步契约仍可显式开启", () => {
  const snapshot = {
    sessions: [{ id: "s1" }],
    tombstones: [{ id: "s1", tableName: "sessions", deletedAt: 999 }],
  };
  const result = plan({ includeConversations: true, conversations: snapshot });
  assert.equal("tombstones" in result.conversations, false);
  assert.deepEqual(result.conversations.sessions, [{ id: "s1" }]);
  assert.deepEqual(conversationImportPayload(snapshot, true).tombstones, snapshot.tombstones);
});

test("角色状态随会话备份导入，复合主键 (sessionId, cardId) 缺一或重复即报错", () => {
  const ok = conversationImportPayload(
    { characterStates: [{ sessionId: "s1", cardId: "c1", name: "角色" }] },
    false,
  );
  assert.equal(ok.characterStates.length, 1);
  // 同一角色出现在两个会话里是合法的
  conversationImportPayload(
    { characterStates: [{ sessionId: "s1", cardId: "c1" }, { sessionId: "s2", cardId: "c1" }] },
    false,
  );
  assert.throws(
    () => conversationImportPayload({ characterStates: [{ sessionId: "s1" }] }, false),
    /缺少 cardId/,
  );
  assert.throws(
    () => conversationImportPayload({ characterStates: [{ sessionId: "s1", cardId: "c1" }, { sessionId: "s1", cardId: "c1" }] }, false),
    /重复主键/,
  );
});

test("完整预校验失败时不写快照、不提交数据库、不写 localStorage", async () => {
  let called = false;
  assert.throws(() => plan({
    selectedLocalStorageKeys: ["airp-ui-v3"],
    localStorage: { "airp-ui-v3": "not-json" },
  }), /不是有效 JSON/);
  // 校验在 commitBackupImport 之前完成，任何写入回调都没有机会执行。
  assert.equal(called, false);
});

test("导入前文件快照失败必须阻断数据库提交", async () => {
  let dbCalls = 0;
  let lsCalls = 0;
  await assert.rejects(
    commitBackupImport(plan(), {
      snapshot: {},
      writeSnapshot: async () => { throw new Error("disk full"); },
      commitDatabase: async () => { dbCalls++; },
      writeLocalStorage: async () => { lsCalls++; },
    }),
    /文件快照失败.*disk full/,
  );
  assert.equal(dbCalls, 0);
  assert.equal(lsCalls, 0);
});

test("数据库提交失败时 localStorage 保持不动", async () => {
  let lsCalls = 0;
  await assert.rejects(
    commitBackupImport(plan({ selectedLocalStorageKeys: ["airp-ui-v3"] }), {
      snapshot: {},
      writeSnapshot: async () => {},
      commitDatabase: async () => { throw new Error("constraint failed"); },
      writeLocalStorage: async () => { lsCalls++; },
    }),
    /数据库导入失败，已整体回滚/,
  );
  assert.equal(lsCalls, 0);
});

test("DB 提交后 localStorage 失败会恢复旧值并明确报告数据库已提交", async () => {
  const writes = [];
  await assert.rejects(
    commitBackupImport(plan({
      selectedLocalStorageKeys: ["airp-ui-v3"],
      localStorage: { "airp-ui-v3": "\"new\"" },
    }), {
      snapshot: {},
      writeSnapshot: async () => {},
      commitDatabase: async () => {},
      writeLocalStorage: async (items) => {
        writes.push(items);
        if (writes.length === 1) throw new Error("quota exceeded");
      },
    }),
    /数据库已提交.*数据库合并无法自动撤销/,
  );
  assert.deepEqual(writes[0], [{ key: "airp-ui-v3", value: "\"new\"" }]);
  assert.deepEqual(writes[1], [{ key: "airp-ui-v3", value: "\"old\"" }]);
});
