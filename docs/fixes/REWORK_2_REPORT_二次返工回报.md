# 二次验收返工回报（H1–H2 + 实机测试）

> 回报格式：按 `docs/fixes/BATCH_*.md` 文末「完成后的回报格式」
> 执行日期：2026-11-24

```text
批次：二次验收返工 + 实机测试（H1–H2、R1/R2/R3、报告§7 第 8 项）
分支 / 提交：master，7f99d30(H1)、8e52a5d(H2)、986ddbf(docs)、f34b78d、d1a79e8
```

| 编号 | 状态 | 改动文件 | 验收结果 | 备注 |
|---|---|---|---|---|
| H1 | 完成 | src/stores/sessionStore.ts | 静态通过；导入备份场景未实机执行（需构造备份文件） | 已单独提交 |
| H2 | 完成 | src/hooks/useChat.ts | 静态通过；搜索跳转续集场景未实机执行 | 已单独提交 |
| R1 | 完成（实机） | src/hooks/useChat.ts、src/components/Chat/DialogueNovel.tsx、src/components/Chat/MessageBubble.tsx | ✅ 联网搜索后继续发普通消息正常；**重启后再发仍正常**；工具卡片正常展示；DB 中工具结果为 `system` + `[工具 web_search 返回]` | 空白会话实测 |
| R2 | 完成（实机，修了两次） | src/hooks/useChat.ts | ❌→✅ 首次实测仍连调 3 轮且不给答案；定位为 Gemini 中转忽略对话中段 system 提示（直连复现：只有把要求放进 tool 消息内容才生效）。修复后实测 **1 轮工具即回答**，并引用来源 | 已在 transcript 内嵌要求，落库内容保持干净 |
| R3 | 完成（实机） | src/lib/db.ts | ✅ 建 20 条词条（含 uid=0）→ 删除 → 恢复：20 条全回来，`updatedAt` 已刷新，`sync_tombstones` 已清除，回收站清空 | WebDAV 同步未执行（无云端配置），但墓碑已删 + 时间戳已更新 |
| R5 | 未实机 | src-tauri/capabilities/default.json | 需文件选择器，无法自动点选 50MB 文件 | 权限已随 Rust 重编生效 |
| R8 | 未实机 | src/components/Chat/AttachmentPicker.tsx | 需文件选择器 | |
| R9 | 未实机 | src/lib/settingsBackup.ts、src/components/Settings/DataPanel.tsx | 需文件选择器导入损坏备份 | |
| §7-8 停止生成 | 完成（实机） | src/hooks/useChat.ts | ✅ 立即停止、无后续请求、按钮恢复；**发现空占位消息残留**并修复，修复后停止 → 再发消息正常（回答“2”） | 额外提交 d1a79e8 |

**构建**：`npm run typecheck` ✅；`npm run build` ✅；`cargo check` ✅；`npm run tauri:build` ✅（installer + msi 已重新生成）

**测试中发现并修复的其他问题**：

1. **R2 更深层原因**：只在首条 system 追加提示不够，Gemini 中转会无视；已改为把「直接基于结果回答、不要再次调用」写进 `web_search` 工具结果末尾（仅 API 请求，不影响卡片显示）。
2. **`http_set_cookie` 每次都报 invalid args**：Rust 签名是 `fn http_set_cookie(args: SetCookieArgs)`，前端平铺传参；已改为 `{ args: {...} }`，DDG cookie 预置不再失败。
3. **停止生成留下空 assistant 消息**：首个 token 前停止会产生空回复入库，后续请求历史被污染（实测模型把下一条消息当续写）；已在无正文无思考时删除占位。

**未执行**：H1/H2 场景、R5、R8、R9、报告 §7 第 4/6/12/13/15 项的完整人工流程（文件选择器、导入导出、跳转续集会话）。测试产生的 3 个空白会话和测试规则书已全部清理。

**注意**：当前运行的是 `src-tauri/target/release` 新构建；已安装的 0.2.2 需重新运行安装包才会带上 R2 / 停止 / Cookie 三项修复。
