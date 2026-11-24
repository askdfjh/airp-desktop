# 二次验收结论（R1–R9）

> 验收日期：2026-11-24 ｜ 验收对象：`docs/fixes/REWORK_REPORT_验收返工回报.md`（提交 `94d8511`，只在本地，未推送）
> 方法：逐项阅读改动后的源码（**未做运行时测试**）
> 结论：**R1–R9 全部通过代码层验收。** 发现 1 个 P1 小遗漏（H1），以及 1 个 P2 竞态（H2），修完后进入实机测试。

---

## 1. R1–R9 核实结果

| 编号 | 结果 | 核实要点 |
|---|---|---|
| R1 | ✅ | 工具结果改回 `role:"system"` 加 `[工具 X 返回]` 前缀写入数据库；`buildApiMessages` 把历史中旧的 `role:"tool"` 降级为 system，并只放行 user、assistant、system 三种角色；内存中的 transcript 仍然使用真正的 `role:"tool"` 和 `tool_call_id`；`DialogueNovel` 和 `MessageBubble` 都能识别并显示两种格式的工具结果 |
| R2 | ✅ | 第一条 system 消息末尾改为追加"必须基于工具返回的内容回答……不足则说明" |
| R3 | ✅ | 恢复顺序改为：先补回或更新规则书（`updatedAt` 设为当前时间），再插入词条，最后清除 `world_books` 的墓碑；`uid == null` 时才跳过。另外核对了同步：旧词条的墓碑对应旧 id，恢复的词条用新 UUID，互不影响 |
| R4 | ⚠️ 基本完成 | `hydrateTasks` 按会话去重，会连带加载上一卷；`jumpToMessage` 会触发加载；三个发送入口都会先 await。还有两个遗留问题，见 H1、H2 |
| R5 | ✅ | `default.json` 已加 `fs:allow-stat`（需要重新编译 Rust 和 Android 的 `.so` 才生效） |
| R6 | ✅ | 正则开头用否定前瞻拦截 `url(`、`expression(`、`@import`、`javascript:` |
| R7 | ✅ | `split_whitespace().next()` 能正确取出 400 |
| R8 | ✅ | GIF 原样保留；没超过尺寸的 PNG、WebP、JPEG 不重新编码；超过尺寸的透明图优先输出 WebP，不支持时铺白底转 JPEG；`revokeObjectURL` 已放在 finally 中 |
| R9 | ✅ | 导入前快照失败时，提示用户并抛出异常终止导入；快照只在成功后才写入文件 |

---

## 2. 遗留项

### H1【P1】导入备份后，已经打开过的会话会丢失剧情档案和摘要，直到重启

- **文件**：`src/stores/sessionStore.ts` 中的 `hydrateTasks` 和 `loadFromDb`
- **根因**：`hydrateTasks` 会永久缓存每个会话"已加载"的状态。导入备份后，`settingsBackup.ts` 第 449 行调用 `loadFromDb()`，`sessions` 被替换成只有轻量字段的行，但缓存仍然显示这些会话已经加载过。之后的 `ensureSessionHydrated` 会直接返回，`archive`、`contextSummary`、`sessionEntries` 保持为空。另外，一次加载失败（`.catch`）也会被永久缓存，以后不会再重试。
- **修复**：
  ```ts
  // loadFromDb 中，set({ sessions, ... }) 之前：
  hydrateTasks.clear();
  // hydrateSessionHeavyFields 中，失败时不缓存：
  const task = (async () => { ... })().catch((e) => { hydrateTasks.delete(id); console.error(...); });
  ```
  - `loadFromDb` 结束时，如果有 `activeId`，立即为它执行一次 `hydrateSessionHeavyFields`。
- **验收**：打开一个续集会话，然后导入一个包含会话数据的备份，再发送消息：在诊断导出中看到请求里有【剧情档案】。

### H2【P2】`await ensureSessionHydrated()` 对当前会话自身的档案不起作用

- **文件**：`src/hooks/useChat.ts` 中的 `buildApiMessages`（约第 272、308、320 行）
- **根因**：`sendMessage`、`regenerate`、`editAndSend` 会先 await 加载完成，再调用 `buildApiMessages`。但 `buildApiMessages` 读取的是**发送那一刻组件闭包里的 `activeSession`**，也就是加载完成之前的旧对象。上一卷的档案是通过 `getState()` 读取的，能拿到最新值；但当前会话自己的 `archive`、`contextSummary`、`sessionEntries` 仍然是空的。正常打字时，界面在发送前已经重新渲染过，所以不会触发；只有切换会话后立刻重新生成，或者开局自动发送时，才可能出现。
- **修复**：在 `buildApiMessages` 开头改为读取最新的会话对象：
  ```ts
  const session = useSessionStore.getState().sessions.find((s) => s.id === sessionIdArg) ?? activeSession;
  ```
  - 函数内所有 `activeSession?.xxx` 都改用 `session?.xxx`，并给 `buildApiMessages` 增加 `sessionId` 参数，三个入口传入。
- **验收**：通过搜索跳转到一个续集会话后**立即**点击某条消息的"重新生成"，诊断导出的请求预览中有【剧情档案】。

---

## 3. 下一步

1. 修完 H1、H2 后，单独提交（`fix(H1)`、`fix(H2)`）。
2. **实机测试**（这一步无法再跳过）：
   - 先**重新编译 Rust**，否则 R5 和 R7 不生效。
   - 在桌面端依次测试：R1 联网提问后继续发两条消息并重启；R2 只调用 1 轮工具；R3 恢复规则书后同步；R5 选择 50MB 附件；R8 选择 GIF 和透明 PNG；R9 导入损坏的备份。
   - 再测试《全批次修复报告》第 7 节的第 4、6、8、12、13、15 项。
   - Android 端按 `AGENTS.md` 重新编译 `.so` 后抽测。
3. 实测通过后再 push。`94d8511` 是第 1–5 批和 R1–R9 合在一起的大提交，建议先打一个 tag（例如 `pre-review-fixes`）指向它的父提交，方便整体回滚。
