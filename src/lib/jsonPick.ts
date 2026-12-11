// R17：小模型常把约定好的英文键名翻成中文（bonds →「关系变化」），解析器统一用这个函数取键。
// 先精确匹配，再忽略大小写，最后做一次「去掉空格 / 下划线」的宽松匹配。

export function pickKey(obj: unknown, keys: readonly string[]): unknown {
  if (!obj || typeof obj !== "object") return undefined;
  const record = obj as Record<string, unknown>;
  for (const key of keys) {
    if (record[key] !== undefined) return record[key];
  }
  const normalized = new Map<string, unknown>();
  for (const [k, v] of Object.entries(record)) {
    normalized.set(k.toLowerCase().replace(/[\s_-]/g, ""), v);
  }
  for (const key of keys) {
    const hit = normalized.get(key.toLowerCase().replace(/[\s_-]/g, ""));
    if (hit !== undefined) return hit;
  }
  return undefined;
}

/** 取键并保证是数组；取不到返回 undefined，交给调用方报「缺少 xx 数组」 */
export function pickArray(obj: unknown, keys: readonly string[]): unknown[] | undefined {
  const value = pickKey(obj, keys);
  return Array.isArray(value) ? value : undefined;
}
