/**
 * 人物计数（N1）：从场景分析的「本段出场角色」里取名字，算「新增了几个人」。
 * 只做字符串处理，不碰 store，方便单测。
 */

/** 去掉括号注释、书名号、多余空格；空串返回 "" */
export function cleanPersonName(raw: string): string {
  if (!raw) return "";
  let s = String(raw).trim();
  // 全角 / 半角括号及其内容（「沈嬷嬷（府里老人）」→「沈嬷嬷」）
  s = s.replace(/[（(【\[][^）)】\]]*[）)】\]]/g, "");
  // 「主角」「我」这种不是人名，交给调用方过滤；这里只去空白与首尾标点
  s = s.replace(/\s+/g, "");
  s = s.replace(/^[、，,。.;；:：·]+|[、，,。.;；:：·]+$/g, "");
  return s;
}

/** 名字列表：按「、，,；;/」切分，逐个清洗，去重保序 */
export function splitCastNames(raw: string | string[] | undefined | null): string[] {
  if (!raw) return [];
  const list = Array.isArray(raw) ? raw : String(raw).split(/[、，,;；/]/);
  const out: string[] = [];
  for (const item of list) {
    const name = cleanPersonName(item);
    if (name && !out.includes(name)) out.push(name);
  }
  return out;
}

/** 这一轮新增了几个人（不在已见名单里的） */
export function newCastCount(names: string[], seen: string[]): number {
  const set = new Set(seen);
  return names.filter((n) => !set.has(n)).length;
}

export interface CastVerdict {
  overload: boolean;
  /** 触发原因（调试导出用） */
  reason: "" | "new-per-round" | "too-many-on-screen";
}

/**
 * 人物过多（计划 1.5 最后一行）：
 * - 连续两轮各新增 > 1 人；
 * - 或者同屏 > 4 人。
 */
export function castVerdict(recentNewCast: number[], lastCastCount: number): CastVerdict {
  const lastTwo = recentNewCast.slice(-2);
  if (lastTwo.length === 2 && lastTwo.every((n) => n > 1)) {
    return { overload: true, reason: "new-per-round" };
  }
  if (lastCastCount > 4) return { overload: true, reason: "too-many-on-screen" };
  return { overload: false, reason: "" };
}
