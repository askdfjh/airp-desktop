/**
 * 兼容 0.3.4 及更早的会话行（结构特征是**没有 `worldBookId` 这一列**）：
 * - 故事：`formatEnabled` 补 1。那时这一列对故事不起作用、行里都是 0；用户在 0.3.5 里主动关排版才会有 0。
 * - 聊天：`worldBookId` / `stylePresetId` 补 `'blank'`。那时聊天没有底座与文风的概念。
 * 带 `worldBookId` 键的行是 0.3.5 之后的格式，原样保留（用户自己关的排版不能被掰回来）。
 *
 * 单独放一个纯函数模块：备份恢复 / 会话导入 / WebDAV 合并三条路共用，也方便单测直接跑旧格式行（R4）。
 */
export function normalizeLegacySessionRow(row: Record<string, unknown>): Record<string, unknown> {
  if (!row || typeof row !== "object" || Array.isArray(row)) return row;
  if ("worldBookId" in row) return row;
  const kind = String(row.kind ?? "adventure");
  const out = { ...row };
  if (kind === "blank") {
    if (out.worldBookId === undefined || out.worldBookId === null) out.worldBookId = "blank";
    if (out.stylePresetId === undefined || out.stylePresetId === null) out.stylePresetId = "blank";
  } else if (kind === "adventure") {
    out.formatEnabled = 1;
  }
  return out;
}
