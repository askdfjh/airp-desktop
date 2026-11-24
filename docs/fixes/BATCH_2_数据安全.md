# 第 2 批：数据安全（回收站 / 备份导入 / 保存记忆 / WebDAV / 会话持久化）

> 来源：`docs/CODE_REVIEW_FIXES.md`（2026-11-24 审查）。本文件可以单独交给执行 AI。
> **前置条件**：第 1 批已合并（本批的 P0-8 会修改 `openai.ts` 中的 `readStream`，与第 1 批改动的是同一个文件）。
> **完成后效果**：删除和恢复不丢数据；导入备份失败可以回滚；中止"保存记忆"不会改动会话；WebDAV 冲突不再覆盖丢失数据；会话设置重启后不丢失。

## 执行须知（每批通用）

1. **先读项目根目录的 `AGENTS.md`。** 本项目同时打包 Windows 与 Android：
   - 改前端后，Android 端必须重新编译 `.so`（`generate_context!` 在编译期嵌入 `dist`）；
   - 改 `tauri.conf.json` 或 `capabilities/*.json` 后必须重新编译 Rust 才生效。
2. **只做本批列出的任务。** 不要顺手重构无关代码，也不要提前做后续批次的内容。发现本文件没写到的问题，记录在回报里，不要直接改。
3. **一个任务一个提交**，提交信息带任务编号，例如 `fix(P0-1): 工具调用兜底移出读流循环`。合并实现的任务可以共用一个提交，信息里列出全部编号。
4. **每个任务完成后都要通过：**
   ```powershell
   npm run build                 # tsc + vite
   cd src-tauri; cargo check     # Rust 编译检查（仅改前端时可跳过）
   ```
5. **行号是审查当时的位置，仅作参考。** 前面的批次可能已经改动过代码，请以函数名或代码片段定位。
6. **不修改数据库已有列的语义。** 新增列走迁移，并保持旧数据可读。
7. 某个修复方案和现有代码对不上（例如函数已改名）时，**按问题的根因自行调整实现**，并在回报中说明。

## 本批任务清单

- [ ] P0-6
- [ ] P0-7
- [ ] P0-8
- [ ] P0-11（仅短期部分）
- [ ] P1-19
- [ ] P1-21

**涉及文件**：`src/lib/db.ts`、`src/lib/settingsBackup.ts`、`src/lib/webdavClient.ts`、`src/lib/webdavSync.ts`、`src/lib/contextCompress.ts`、`src/lib/characterExtract.ts`、`src/providers/openai.ts`（只改 `readStream` 的中止语义）、`src/hooks/useChat.ts`（只改 `startStream` 的 AbortError 分支）、`src/stores/sessionStore.ts`、`src/components/Settings/DataPanel.tsx`（WebDAV 冲突的界面文案）

**建议顺序**：P1-21 → P0-6 → P0-7 → P0-8 → P1-19 → P0-11

## 本批协调说明（重要）

- **P0-8 会改变中止的行为，请同时修复一个隐藏 bug**：`useChat.ts` 中 `startStream` 的 `catch` 里，遇到 `AbortError` 时保存了部分内容，然后直接 `return`，**没有调用 `resolve(...)`**。目前中止不会抛异常，所以这个分支从来没走到。P0-8 让 `readStream` 在中止时抛出 AbortError 之后，`sendMessage`、`regenerate`、`editAndSend` 里的 `await startStream(...)` 会**永远挂起**。修改方法：在这个分支里加上
  `resolve({ content: finalContent, thinking: finalThinking })`，并确认 `setMessages` 中这条消息保留了已生成的部分内容。
- P0-8 第 1 步说的"函数开头的检查（P0-3）"：P0-3 在第 3 批，**本批直接在 `readStream` 开头加上**
  `if (signal?.aborted) throw new DOMException("Aborted", "AbortError");`，第 3 批会保留这个写法。
- **P0-11 本批只做修复第 1、3、4 项**（先合并再上传、`Math.max` 改用 `reduce`、http 明文提示）。第 2 项（`messages.updatedAt`、upsert、删除记录表）依赖第 5 批的迁移版本化（P2-4），在第 5 批中做。
- P0-7 的"导入前快照"会调用 `exportAllData`。注意 P0-7 第 1 步已经排除了 `sync_config` 和 `sync_state`，快照回滚时不会误恢复 WebDAV 配置，这是预期行为。

---

## 任务详情

### P1-21　会话类型和思考开关重启后丢失（表格条目）

| 编号 | 文件 / 位置 | 问题 | 修复 |
|---|---|---|---|
| P1-21 | `sessionStore.setSessionKind` 和 `updateSessionModel` | ① `kind` 不在 `db.ts` 的 `SESSION_FIELDS` 白名单里，`updateSession` 会**静默丢弃**，重启后会话类型恢复原样；② `updateSessionModel` 在 `thinkingSupported` 为 undefined 时仍然传入 `thinkingEnabled: undefined` 这个键，经过布尔字段转换后**被写成 0**，重启后思考模式被关闭 | ① 把 `kind` 加入 `SESSION_FIELDS`；② 只在有值时才放入这个键：`...(thinkingSupported !== undefined ? { thinkingEnabled: ... } : {})`；③ 去掉 5 处 `as any`，让类型检查能发现这类问题 |

### P0-6　从回收站恢复规则书，词条全部丢失
- **文件**：`src/lib/db.ts` 中的 `deleteWorldBook()`（约第 1481 行）和 `restoreFromTrash()`（约第 1587 行）
- **根因**：删除时，词条单独存在 `data.entries` 中（`data.book` 的 entries 为空）。恢复时只调用了 `insertWorldBook(parsed.book)`，**`parsed.entries` 被忽略**。
- **修复**：
  ```ts
  if (parsed.book) {
    const entries = Array.isArray(parsed.entries) && parsed.entries.length ? parsed.entries : (parsed.book.entries ?? []);
    await insertWorldBook({ ...parsed.book, entries });
  }
  ```
  另外：
  - `deleteWorldBook` 中写入回收站改用 `INSERT OR REPLACE`，避免同一 id 第二次删除时因主键冲突而整体失败。
  - 修复后需要处理已经损坏的数据：在 `restoreFromTrash` 中同时兼容旧格式，以上代码已经覆盖。
- **验收**：删除一个有 20 条词条的规则书，从回收站恢复后，仍是 20 条词条。

### P0-7　导入备份没有事务保护；导入或导出会连带覆盖 WebDAV 账号和同步状态
- **文件**：`src/lib/db.ts` 中的 `restoreSettingsTables()`、`SETTINGS_TABLE_SELECTS`；`src/lib/settingsBackup.ts` 中的 `importAllData()`
- **根因**：
  1. 先 `DELETE` 整张表，再逐行插入。任何一行失败或中途崩溃，原数据就全部丢失。
  2. "工具设置"组对应**整张** `app_settings` 表，而 `sync_config`（WebDAV 账号和明文密码）与 `sync_state` 也存放在这张表里：
     - 导出时，WebDAV 密码会被一起导出；
     - 导入其他设备的备份时，本机 WebDAV 配置和同步时间戳会被清掉或覆盖。
- **修复**：
  1. 定义本机专属的键并排除：
     ```ts
     export const LOCAL_ONLY_SETTING_KEYS = ["sync_config", "sync_state"];
     // SELECT：
     appSettings: "SELECT * FROM app_settings WHERE key NOT IN ('sync_config','sync_state') ORDER BY key;",
     // restore：
     await db.execute("DELETE FROM app_settings WHERE key NOT IN ('sync_config','sync_state');");
     // 插入时跳过 LOCAL_ONLY_SETTING_KEYS 中的行
     ```
     如果以后还会新增本机专属键，可以统一加前缀 `local.`，再用 `key NOT LIKE 'local.%'` 过滤。
  2. **导入前自动快照，失败时回滚**。在 `importAllData` 中：
     ```ts
     const rollback = await exportAllData(groupsToImport);      // 内存快照
     try { /* 原导入逻辑 */ }
     catch (e) { await importAllDataUnsafe(rollback, groupsToImport); throw e; }
     ```
     同时把快照写一份到 `$APPDATA/backups/pre-import-<时间戳>.json`，保留最近 5 份。
  3. 删除前先做**预校验**：所有行必须是对象并且有 `id`（`app_settings` 用 `key`）。校验不通过时直接拒绝，不要删除任何数据。
  4. （长期）把整个恢复过程移到 Rust 端，用单一连接和事务执行。`plugin-sql` 底层是连接池，在前端分别执行 `BEGIN` 和 `COMMIT` **不可靠**，不要这样做。
- **验收**：
  - 构造一个第 50 行损坏的备份并导入：报错，原数据完好。
  - 导入后 WebDAV 配置不变。
  - 导出的 JSON 里不含 `sync_config`。

### P0-8　保存记忆（压缩）在点停止或超时后仍然"成功"，原会话被锁定，档案为空
- **文件**：`src/providers/openai.ts` 中的 `readStream`；`src/lib/contextCompress.ts`；`src/lib/characterExtract.ts` 中的 `extractCharacters`
- **根因**：中止时，`readStream` 让 `next()` 返回 `done`，**不会抛出 AbortError**。于是出现下面的连锁反应：
  - `generateArchive` 收到不完整的输出，或者返回 `"（档案为空）"`；
  - `extractCharacters` 解析失败后改用场景字段兜底；
  - `compressSession` 认为一切正常，**创建续集会话并锁定原会话**；
  - 用户看到的提示是"整理超时，已中止（未保存任何变更）"，而实际上会话已经被改动。
- **修复（统一中止语义）**：
  1. `readStream`：在 `next()` 返回 done 之后、`finally` 之前，加一句 `if (signal?.aborted) throw new DOMException("Aborted", "AbortError");`。函数开头的检查（P0-3）也改为抛出这个异常。
  2. 检查所有调用方：
     - `useChat.startStream` 已经有 AbortError 分支，**确认会保存已生成的部分内容**；
     - `sceneAnalyzer` 的 catch 中已经判断 `signal?.aborted`，无需修改；
     - `characterExtract.extractCharacters` 的 catch 里，如果是中止，要先 `throw e`，再考虑兜底；
     - `contextCompress` 的 `isAbort` 已经匹配 DOMException，无需修改。
  3. `compressSession` 在第 4 步（创建续集）之前再检查一次 `signal?.aborted`，作为双保险。
- **验收**：整理过程中点停止，或者把超时改成 3 秒测试：不产生续集会话，原会话保持未锁定。

> ⚠️ **本批注意**：见上方协调说明：必须同时修复 `startStream` 中 AbortError 分支没有调用 resolve 的问题。

### P1-19　续集会话创建失败后留下幽灵会话（表格条目）

| 编号 | 文件 / 位置 | 问题 | 修复 |
|---|---|---|---|
| P1-19 | `sessionStore.createContinuationSession` 和 `compressSession` 的回滚逻辑 | `insertSession` 没有 await；回滚时只调用 `hardDeleteSession` 删除数据库记录，**store 中的 `sessions` 和 `activeId` 仍指向已删除的会话**（幽灵会话）；`lockSession` 同样没有 await | `await insertSession(session)`；在 store 中新增 `removeLocal(id)`，回滚时调用并把 `activeId` 恢复为原会话；`lockSession` 改为 async 并 await |

### P0-11　WebDAV 同步：冲突时选"上传"会覆盖并丢失另一台设备的数据；编辑和删除永远不会同步
- **文件**：`src/lib/webdavClient.ts` 中的 `runSync`；`src/lib/webdavSync.ts`；`db.ts` 中的 `merge*` 和 `restoreConversations`
- **根因**：
  - 冲突时选"上传"会直接用本地全量数据 PUT 覆盖云端，云端独有的数据（另一台设备新建的会话等）**永久丢失**。
  - 合并全部使用 `INSERT OR IGNORE`：已有 id 的行**不会更新**，所以在 A 设备修改词条或消息，B 设备永远看不到。
  - 没有删除标记（墓碑）：在 A 设备删除的内容，下次从云端合并时又会被插回来。
  - 消息没有 `updatedAt`，编辑消息不会让分组时间戳变化。
- **修复**：
  1. **短期（必须）**：冲突时的"上传"改为**先下载合并，再上传**（download → merge → 重新构建本地数据 → upload）。原来的"强制覆盖云端"作为二次确认的高级选项保留。
  2. **中期**：
     - 给 `messages` 增加 `updatedAt` 列（走迁移，旧数据用 `createdAt` 填充），所有 update 函数同步写入这一列；
     - 合并改为按行 upsert，规则是谁新用谁：`INSERT ... ON CONFLICT(id) DO UPDATE SET ... WHERE excluded.updatedAt > table.updatedAt`；
     - 新增 `sync_tombstones(id, tableName, deletedAt)` 表，记录删除操作；同步时一起上传，合并时按删除标记执行删除。
  3. `computeGroupUpdatedAt` 中的 `Math.max(0, ...array)`：数组超过约 10 万个元素时会抛出 `RangeError`（参数个数超限），消息多的用户会触发。改用 `reduce`。
  4. 同步地址是 `http://` 时，在界面上提示"密码将以明文传输"。
- **验收**：
  - A、B 两台设备各自新建会话后，触发冲突并选上传，云端同时包含两边的数据。
  - 在 A 设备修改一条词条并同步，B 设备能看到修改后的内容。

> ⚠️ **本批注意**：本批只做修复第 1、3、4 项；第 2 项（中期）在第 5 批中做。

---

## 回归清单

- [ ] 删除一个有 20 条词条的规则书并从回收站恢复：仍然是 20 条词条
- [ ] 同一个规则书删除、恢复、再删除：第二次删除不报主键冲突
- [ ] 构造第 50 行损坏的备份并导入：报错，原数据完好；`$APPDATA/backups/` 中有 pre-import 快照
- [ ] 导出备份：JSON 里不含 `sync_config` 和 `sync_state`；导入后本机 WebDAV 配置不变
- [ ] 保存记忆进行中点停止，或把超时临时改成 3 秒：不产生续集会话，原会话没有被锁定，会话列表里没有幽灵会话
- [ ] 正常保存记忆：成功生成续集，原会话被锁定，重启后状态一致
- [ ] 生成过程中点停止：已经生成的部分内容保留，发送按钮恢复可用（检查 Promise 没有挂起）
- [ ] 把会话从空白切换为冒险后重启：类型保持不变
- [ ] 切换模型（不改思考设置）后重启：思考开关保持原值
- [ ] WebDAV：A、B 两台设备各自新建会话，触发冲突后选"上传"：云端同时包含两边的会话

## 完成后的回报格式

请按以下格式输出（直接贴给审查方用于验收）：

```text
批次：第 N 批
分支 / 提交：<分支名>，<提交哈希列表>
| 编号 | 状态（完成/部分/跳过） | 改动文件 | 验收结果 | 备注 |
|---|---|---|---|---|
| P0-x | 完成 | src/... | 通过：<怎么验证的> | |
构建：npm run build ✅/❌；cargo check ✅/❌
回归清单：逐项 ✅/❌
未解决或新发现的问题：...
```
