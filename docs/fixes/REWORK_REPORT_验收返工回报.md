# 验收返工回报（R1–R9）

> 回报格式：按 `docs/fixes/BATCH_*.md` 文末「完成后的回报格式」
> 执行日期：2026-11-24

```text
批次：验收返工（R1–R9）
分支 / 提交：master，94d8511
```

| 编号 | 状态 | 改动文件 | 验收结果 | 备注 |
|---|---|---|---|---|
| R1 | 完成 | src/hooks/useChat.ts、src/components/Chat/DialogueNovel.tsx、src/components/Chat/MessageBubble.tsx | 通过（静态）：落库改为 role:"system" + "[工具 X 返回]" 前缀，DB 无需迁移；buildApiMessages 将历史 role:"tool" 降级为 system，并加 user/assistant/system 白名单；工具结果以可折叠卡片显示，重启后可恢复 | 顺带修复 MessageBubble 模板字符串里误转义的 `\${...}`（原会显示字面量） |
| R2 | 完成 | src/hooks/useChat.ts | 通过（静态）：工具后系统提示改为“必须基于工具返回内容回答、引用来源、不要编造，不足则说明” | 不再诱导重复调用 |
| R3 | 完成 | src/lib/db.ts | 通过（静态）：顺序改为 补/更新规则书（updatedAt=now）→ 插词条 → 删 world_books 墓碑；uid 用 `== null` 判断，uid=0 可恢复 | 会话为软删除、无其他回收站路径，已核对 |
| R4 | 完成 | src/stores/sessionStore.ts、src/hooks/useChat.ts | 通过（静态）：新增 ensureSessionHydrated（Map 去重、含父卷档案）；jumpToMessage 触发 hydrate；sendMessage / regenerate / editAndSend 请求前 await | 切换会话后立刻发送不会再丢档案 |
| R5 | 完成 | src-tauri/capabilities/default.json | 通过（静态）：已加 fs:allow-stat | 需重编 Rust / 安卓 .so 后才在安装包生效 |
| R6 | 完成 | src/components/Chat/MarkdownRenderer.tsx | 通过（实测正则）：`background:url(...)` 被拦截；`color:red` 与多属性样式保留 | node 等价用例验证 |
| R7 | 完成 | src-tauri/src/lib.rs | 通过（静态）：改 `split_whitespace().next()`，`400 Bad Request` 可解析为 400 | cargo check 通过 |
| R8 | 完成 | src/components/Chat/AttachmentPicker.tsx | 通过（静态）：GIF 原样；PNG/WebP 未超尺寸原样保留、超尺寸优先 WebP，不支持则白底 JPEG；BMP 仍转码 | 需真机确认动画/透明 |
| R9 | 完成 | src/lib/settingsBackup.ts、src/components/Settings/DataPanel.tsx | 通过（静态）：快照失败即 notify 并终止导入；弹窗补充“会话与消息合并导入，失败时只能回滚设置项” | 失败分支需构造快照异常验证 |

**构建**：`npm run typecheck` ✅；`npm run build` ✅；`cargo check` ✅（仅原有 `FetchArgs` dead_code 警告）；`npm run lint` ✅ 0 error / 17 warning（与改动前一致）

**回归清单**：

- [ ] R1 联网提问后继续发消息 / 重启后再发 / 工具卡片显示：未执行（需模型 API）
- [ ] R2 只调用 1 轮工具并引用搜索结果：未执行（需模型 API）
- [ ] R3 删除 20 条词条的书 → 恢复 → WebDAV 同步仍存在：未执行（需运行端 + 云端）
- [ ] R4 搜索跳转续集会话后发送，诊断中见【剧情档案】【上卷档案】：未执行
- [ ] R5 选择 50MB 附件立即提示超限：未执行（且需重编 Rust）
- [x] R6 style `url()` 被清除、`color:red` 保留：已用 node 等价验证
- [x] R7 `API error 400 Bad Request` 解析出 status=400：代码推演通过
- [ ] R8 GIF 动画 / PNG 透明保留、大图压缩：未执行
- [ ] R9 损坏备份导入报错、pre-import 快照存在：未执行
- [ ] 报告第 7 节第 4、6、8、12、13、15 项：均未执行（需桌面端 + 可用 API）

**未解决或新发现的问题**：

1. 运行时测试全部未执行——当前环境无法启动桌面端并配置可用模型 API，建议真机按上面清单补测。
2. R5 只改了权限声明，安装包需重编 Rust（安卓还需重编 .so）才会生效。
3. 本次提交为 R1–R9 与第 1–5 批的合并提交（同一批文件改动交织，无法按编号干净拆分），提交正文已逐条记录。
4. 提交仅在本地 master，未推送。
