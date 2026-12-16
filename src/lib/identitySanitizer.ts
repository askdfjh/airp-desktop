const INTERNAL_ROLE_TERMS = [
  // 旧版 6 个全局岗位标签（保留清洗以兼容旧存档）
  "秩序掌权者",
  "资源交易枢纽",
  "情报操盘手",
  "危机冲突制造者",
  "隐世上限锚点",
  "日常烟火连接者",
  "日常烟火连结者",
  // 新版 4 套系中偏抽象的内部功能位标签（避免模型误抄进 identity；日常职业/称谓类不列，防止误伤）
  "核心关系人",
  "关系变数",
  "共同交集",
  "圈内主事",
  "高位主事",
  "当值主事",
  "立场分歧者",
  "渠道经手",
  "物资经手",
  "见闻广博者",
  "基层熟手",
  "异常变数",
  "旧事见证",
  "圈外新客",
  "外部往来",
  // 跨认知出身层标签（提示词里作为口吻边界出现，防模型误抄进 identity）
  "轮回队友",
  "副本原住民",
  "本土原住民",
  "穿越同行",
  "局内知情者",
  "异常体",
] as const;

const ESCAPED = INTERNAL_ROLE_TERMS.join("|");
const WRAPPED_TERM_RE = new RegExp(`(?:[兼/·、|—\\-\\s]*)?(?:[（(]\\s*(?:${ESCAPED})\\s*[）)]|(?:${ESCAPED}))(?:\\s*[（(][^）)]*[）)])?`, "g");
const EDGE_CONNECTORS_RE = /^[兼/·、|—\-\s：:，,]+|[兼/·、|—\-\s：:，,]+$/g;

/**
 * 清洗人物身份中混入的内部功能位术语与分层标签：
 * - 例如「巷口旧货铺老板兼资源交易枢纽」→「巷口旧货铺老板」
 * - 纯内部标签如「秩序掌权者」→「」（留空，等待后续剧情由场景分析补回真实职业）
 */
export function sanitizeNpcIdentity(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const cleaned = trimmed
    .replace(WRAPPED_TERM_RE, "")
    .replace(EDGE_CONNECTORS_RE, "")
    .replace(/\s{2,}/g, " ")
    .trim();
  return cleaned;
}
