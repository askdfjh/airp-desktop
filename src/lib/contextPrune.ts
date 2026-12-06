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

/**
 * 段落级去重：丢掉 reference 里已经出现过的段落，只返回新增部分。
 * 用于多卷档案注入——递归摘要会把前卷内容并进当前卷档案，
 * 整段比对会整份跳过（漏掉真正的新信息），逐段比对才能"只补缺的"。
 *
 * 判定对象是 reference 中最相似的**单个段落**（不是整篇），否则改写段落会被整篇稀释成低重叠率。
 * 另外只有"高度重合且没有明显更长"才丢弃：更长的版本通常保留了被摘要磨掉的细节，属于增量。
 */
export function dedupeParagraphs(
  source: string,
  reference: string,
  overlapThreshold = 0.6,
  lengthSlack = 1.2,
): string {
  const blocks = splitParagraphs(source);
  if (blocks.length === 0) return "";
  const refBlocks = splitParagraphs(reference);
  if (refBlocks.length === 0) return blocks.join("\n");
  return blocks
    .filter((block) => {
      let bestRatio = 0;
      let bestLen = 0;
      for (const ref of refBlocks) {
        const ratio = textOverlapRatio(block, ref);
        if (ratio > bestRatio) {
          bestRatio = ratio;
          bestLen = ref.length;
        }
      }
      const isPureDuplicate = bestRatio >= overlapThreshold && block.length <= bestLen * lengthSlack;
      return !isPureDuplicate;
    })
    .join("\n");
}

function splitParagraphs(text: string): string[] {
  return text
    .split(/\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
}
