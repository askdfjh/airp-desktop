// 上下文免费档：不调用模型的廉价瘦身（observation masking / 去重判断）
// 与 LLM 摘要（contextCompress）互补：先尽量便宜地省 token，再考虑整卷整理。

export interface PrunableMessage {
  id: string;
  role: string;
  content?: string | null;
  toolName?: string;
}

/**
 * 选出应折叠的旧工具结果：只保留最近 keepRecent 条全文。
 * 工具结果常是整篇网页或长文档，折叠后仍保留"调用发生过"与原文长度。
 */
export function pickCollapsibleToolIds(messages: PrunableMessage[], keepRecent = 2): string[] {
  const toolMessages = messages.filter((m) => m.role === "tool");
  if (toolMessages.length <= keepRecent) return [];
  return toolMessages.slice(0, toolMessages.length - keepRecent).map((m) => m.id);
}

/** 折叠后的占位文本 */
export function toolPlaceholder(m: PrunableMessage): string {
  const name = m.toolName ? ` ${m.toolName} ` : " ";
  return `[工具${name}的旧结果已省略，原文 ${(m.content ?? "").length} 字]`;
}

/** 去掉空白后的 n-gram 集合 */
function grams(text: string, n: number): Set<string> {
  const s = text.replace(/\s+/g, "");
  const out = new Set<string>();
  for (let i = 0; i + n <= s.length; i++) out.add(s.slice(i, i + n));
  return out;
}

/**
 * 4-gram 重叠率（|A∩B| / min(|A|,|B|)）。
 * 用于判断"祖先卷档案是否已并入当前卷档案"——递归摘要会让两者高度重合，
 * 再注入一份就是重复内容。
 */
export function textOverlapRatio(a: string, b: string, n = 4): number {
  const gramA = grams(a, n);
  const gramB = grams(b, n);
  if (gramA.size === 0 || gramB.size === 0) return 0;
  let hit = 0;
  for (const g of gramA) if (gramB.has(g)) hit++;
  return hit / Math.min(gramA.size, gramB.size);
}
