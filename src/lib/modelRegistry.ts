import { MODEL_CATALOG_RAW } from "./modelCatalogData.ts";

/**
 * 模型能力识别：能不能看图、能不能思考、上下文窗口多大。
 *
 * 做法照 rikkahub（ai/registry/ModelRegistry.kt + ModelsDevCatalog.kt）：
 *   1. 先查内置的 models.dev 快照（modelCatalogData.ts），查得到就以它为准；
 *   2. 查不到再按模型名分词，跟下面的规则表做「按顺序出现」匹配，取得分最高的规则；
 *   3. 名字里带 vl / vision、thinking / reasoner 的再额外补标；窗口按名字里的 32k / 1m、再按模型族兜底。
 *
 * 纯函数，不依赖 store、不发请求；用户手动改过的值在 modelCaps.ts 里叠加。
 */

export interface ModelInfo {
  vision: boolean;
  reasoning: boolean;
  /** 查不到就是 undefined，调用方自己兜底 */
  contextWindow?: number;
  /** catalog = 快照命中；rules = 规则命中；none = 都没认出来 */
  source: "catalog" | "rules" | "none";
}

/** 规则里的一个位置："a|b" 表示几个候选词之一，"/正则/" 表示整词匹配正则 */
type Spec = string;

interface Rule {
  n: string;
  /** 每一组都要按顺序出现在分词结果里（中间可以夹别的词），得分 = 各组长度之和 */
  all?: Spec[][];
  /** 任何一组按顺序出现就不算命中 */
  none?: Spec[][];
  /** 整个 id 完全相等（不分大小写），得分额外 +1000 */
  exact?: string;
  v?: boolean;
  r?: boolean;
  ctx?: number;
}

/* 规则表：前面是 rikkahub ModelRegistry 的全部规则（照抄，只去掉了工具/画图能力），最后是灵叙补的 */
const RULES: Rule[] = [
  { n: "GPT4O", all: [["gpt", "4", "o"]], v: true },
  { n: "GPT_4_1", all: [["gpt", "4", "1"]], v: true },
  { n: "OPENAI_O_MODELS", all: [["/^o$/", "/^\\d+$/"]], v: true, r: true },
  { n: "GPT_OSS", all: [["gpt", "oss"]], r: true },
  { n: "GPT_5", all: [["gpt", "5"]], none: [["gpt", "5", "."], ["gpt", "5", "chat"]], v: true, r: true },
  { n: "GPT_5_1", all: [["gpt", "5", "1"]], v: true, r: true },
  { n: "GPT_5_2", all: [["gpt", "5", "2"]], v: true, r: true },
  { n: "GPT_5_3", all: [["gpt", "5", "3"]], v: true },
  { n: "GPT_5_4", all: [["gpt", "5", "4"]], v: true, r: true },
  { n: "GPT_5_4_MINI", all: [["gpt", "5", "4", "mini"]], v: true, r: true },
  { n: "GPT_5_4_NANO", all: [["gpt", "5", "4", "nano"]], v: true, r: true },
  { n: "GPT_5_5", all: [["gpt", "5", "5"]], v: true, r: true },
  { n: "GPT_5_6", all: [["gpt", "5", "6"]], v: true, r: true },
  { n: "GPT_6", all: [["gpt", "6"]], v: true, r: true },
  { n: "GEMINI_20_FLASH", all: [["gemini", "2", "0", "flash"]], v: true },
  { n: "GEMINI_2_5_FLASH", all: [["gemini", "2", "5", "flash"]], none: [["image"]], v: true, r: true },
  { n: "GEMINI_2_5_PRO", all: [["gemini", "2", "5", "pro"]], v: true, r: true },
  { n: "GEMINI_2_5_IMAGE", all: [["gemini", "2", "5", "flash", "image"]], v: true },
  { n: "GEMINI_3_PRO_IMAGE", all: [["gemini", "3", "pro", "image"]], v: true },
  { n: "GEMINI_NANO_BANANA", all: [["nano", "banana"]], v: true },
  { n: "GEMINI_3_PRO", all: [["gemini", "3", "pro"]], v: true, r: true },
  { n: "GEMINI_3_FLASH", all: [["gemini", "3", "flash"]], v: true, r: true },
  { n: "GEMINI_3_1_PRO_PREVIEW", all: [["gemini", "3", "1", "pro", "preview"]], v: true, r: true },
  { n: "GEMINI_3_1_PRO_PREVIEW_CUSTOMTOOLS", all: [["gemini", "3", "1", "pro", "preview", "customtools"]], v: true, r: true },
  { n: "GEMINI_3_1_FLASH_IMAGE", all: [["gemini", "3", "1", "flash", "image"]], v: true, r: true },
  { n: "GEMINI_3_5", all: [["gemini", "3", "5"]], v: true, r: true },
  { n: "GEMINI_4", all: [["gemini", "4"]], v: true, r: true },
  { n: "GEMINI_FLASH_LATEST", exact: "gemini-flash-latest", v: true, r: true },
  { n: "GEMINI_PRO_LATEST", exact: "gemini-pro-latest", v: true, r: true },
  { n: "CLAUDE_4", all: [["claude", "4"]], v: true, r: true },
  { n: "CLAUDE_4_5", all: [["claude", "4", "5"]], v: true, r: true },
  { n: "CLAUDE_SONNET_4_6", all: [["claude", "sonnet", "4", "6"]], v: true, r: true },
  { n: "CLAUDE_OPUS_4_6", all: [["claude", "opus", "4", "6"]], v: true, r: true },
  { n: "CLAUDE_OPUS_4_7", all: [["claude", "opus", "4", "7"]], v: true, r: true },
  { n: "CLAUDE_OPUS_4_8", all: [["claude", "opus", "4", "8"]], v: true, r: true },
  { n: "CLAUDE_SONNET_5", all: [["claude", "sonnet", "5"]], none: [["claude", "sonnet", "4"]], v: true, r: true, ctx: 1_000_000 },
  { n: "CLAUDE_OPUS_5", all: [["claude", "opus", "5"]], none: [["claude", "opus", "4"]], v: true, r: true, ctx: 1_000_000 },
  { n: "CLAUDE_SONNET_5_5", all: [["claude", "sonnet", "5", "5"]], none: [["claude", "sonnet", "4"]], v: true, r: true, ctx: 1_000_000 },
  { n: "CLAUDE_OPUS_5_5", all: [["claude", "opus", "5", "5"]], none: [["claude", "opus", "4"]], v: true, r: true, ctx: 1_000_000 },
  { n: "DEEPSEEK_V3_MODEL", all: [["deepseek", "v", "3"]] },
  { n: "DEEPSEEK_CHAT", all: [["deepseek", "chat"]] },
  { n: "DEEPSEEK_R1_MODEL", all: [["deepseek", "r", "1"]], r: true },
  { n: "DEEPSEEK_REASONER", all: [["deepseek", "reasoner"]], r: true },
  { n: "DEEPSEEK_FLASH", all: [["deepseek", "flash"]], v: true, r: true },
  { n: "DEEPSEEK_V4_FLASH", all: [["deepseek", "v", "4", "flash"]], r: true, ctx: 1_000_000 },
  { n: "DEEPSEEK_V4_FLASH_VISION_EXP", all: [["deepseek", "v", "4", "flash", "vision", "exp"]], v: true, r: true, ctx: 1_000_000 },
  { n: "DEEPSEEK_V4_1_FLASH", all: [["deepseek", "v", "4", "1", "flash"]], v: true, r: true, ctx: 1_000_000 },
  { n: "DEEPSEEK_V4_PRO", all: [["deepseek", "v", "4", "pro"]], r: true, ctx: 1_000_000 },
  { n: "DEEPSEEK_V3_1", all: [["deepseek", "v", "3", "1"]], r: true },
  { n: "DEEPSEEK_V3_2", all: [["deepseek", "v", "3", "2"]], r: true },
  { n: "QWEN_3", all: [["qwen", "3"]], r: true },
  { n: "QWEN_4", all: [["qwen", "4"]], r: true },
  { n: "QWEN_3_VL", all: [["qwen", "3", "vl"]], v: true, r: true },
  { n: "QWEN_3_5", all: [["qwen", "3", "5"]], v: true, r: true },
  { n: "QWEN_3_6", all: [["qwen", "3", "6"]], v: true, r: true },
  { n: "QWEN_3_7", all: [["qwen", "3", "7"]], v: true, r: true },
  { n: "QWEN_3_8", all: [["qwen", "3", "8"]], v: true, r: true },
  { n: "QWEN_3_5_MAX", all: [["qwen", "3", "5", "max"]], r: true },
  { n: "QWEN_3_6_MAX", all: [["qwen", "3", "6", "max"]], r: true },
  { n: "QWEN_3_7_MAX", all: [["qwen", "3", "7", "max"]], r: true },
  { n: "QWEN_3_8_MAX", all: [["qwen", "3", "8", "max"]], r: true },
  { n: "DOUBAO_1_6", all: [["doubao", "1", "6"]], v: true, r: true },
  { n: "DOUBAO_1_8", all: [["doubao", "1", "8"]], v: true, r: true },
  { n: "DOUBAO_2_0", all: [["doubao", "2", "0"]], v: true, r: true },
  { n: "DOUBAO_2_1", all: [["doubao", "2", "1"]], v: true, r: true },
  { n: "GROK_4", all: [["grok", "4"]], v: true, r: true },
  { n: "KIMI_K2", all: [["kimi", "k", "2"]], r: true },
  { n: "KIMI_K2_5", all: [["kimi", "k", "2", "5"]], v: true, r: true },
  { n: "KIMI_K2_6", all: [["kimi", "k", "2", "6"]], v: true, r: true },
  { n: "KIMI_K3", all: [["kimi", "k", "3"]], v: true, r: true },
  { n: "KIMI_K3_ALIAS", exact: "k3", v: true, r: true },
  { n: "STEP_3", all: [["step", "3"]], v: true, r: true },
  { n: "STEP_3_7_FLASH", all: [["step", "3", "7", "flash"]], v: true, r: true },
  { n: "STEP_5", all: [["step", "5"]], v: true, r: true },
  { n: "INTERN_S1", all: [["intern", "s", "1"]], v: true, r: true },
  { n: "GLM_4_5", all: [["glm", "4", "5"]], r: true },
  { n: "GLM_4_6", all: [["glm", "4", "6"]], r: true },
  { n: "GLM_4_7", all: [["glm", "4", "7"]], r: true },
  { n: "GLM_5", all: [["glm", "5"]], r: true },
  { n: "GLM_5_1", all: [["glm", "5", "1"]], r: true },
  { n: "GLM_5_2", all: [["glm", "5", "2"]], r: true },
  { n: "GLM_5_3", all: [["glm", "5", "3"]], r: true },
  { n: "GLM_5_3_FLASH", all: [["glm", "5", "3", "flash"]], v: true, r: true },
  { n: "MINIMAX_M2", all: [["minimax", "m", "2"]], r: true },
  { n: "MINIMAX_M2_5", all: [["minimax", "m", "2", "5"]], r: true },
  { n: "MINIMAX_M2_7", all: [["minimax", "m", "2", "7"]], r: true },
  { n: "MINIMAX_M3", all: [["minimax", "m", "3"]], v: true, r: true },
  { n: "XIAOMI_MIMO_V2", all: [["mimo", "v", "2"]], r: true },
  { n: "XIAOMI_MIMO_V2_PRO", all: [["mimo", "v", "2", "pro"]], r: true },
  { n: "XIAOMI_MIMO_V2_5", all: [["mimo", "v", "2", "5"]], v: true, r: true },
  { n: "XIAOMI_MIMO_V2_5_PRO", all: [["mimo", "v", "2", "5", "pro"]], r: true },
  { n: "XIAOMI_MIMO_V2_6", all: [["mimo", "v", "2", "6"]], v: true, r: true },
  { n: "XIAOMI_MIMO_V3", all: [["mimo", "v", "3"]], v: true, r: true },
  { n: "XIAOMI_MIMO_V3_PRO", all: [["mimo", "v", "3", "pro"]], v: true, r: true },
  { n: "HY3", all: [["hy", "3"]], r: true },
  { n: "HY4", all: [["hy", "4"]], r: true },
  { n: "LONGCAT_2", all: [["longcat", "2", "0"]], r: true },
  { n: "MUSE_SPARK", all: [["muse", "spark"]], v: true, r: true },
  { n: "MUSE_GLIMMER", all: [["muse", "glimmer"]], v: true, r: true },
  { n: "QWEN_MT", all: [["qwen", "mt"]] },
  // —— 以下是 rikkahub 表里没有、灵叙补的（旧型号 / 常见开源视觉模型）——
  { n: "GPT_4_TURBO", all: [["gpt", "4", "turbo"]], v: true },
  { n: "GPT_4_5", all: [["gpt", "4", "5"]], v: true },
  { n: "CLAUDE_3", all: [["claude", "3"]], v: true },
  { n: "CLAUDE_3_7", all: [["claude", "3", "7"]], v: true, r: true },
  { n: "GEMINI", all: [["gemini"]], v: true },
  { n: "GEMMA_3", all: [["gemma", "3"]], v: true },
  { n: "GLM_V", all: [["glm", "/^\\d+$/", "v"]], v: true },
  { n: "QVQ", all: [["qvq"]], v: true, r: true },
  { n: "QWQ", all: [["qwq"]], r: true },
  { n: "LLAVA", all: [["llava"]], v: true },
  { n: "INTERNVL", all: [["internvl"]], v: true },
  { n: "PIXTRAL", all: [["pixtral"]], v: true },
  { n: "GROK_3", all: [["grok", "3"]], r: true },
  { n: "DEEPSEEK_V4_GENERIC", all: [["deepseek", "v", "4"]], r: true, ctx: 1_000_000 },
];

/* ---------- 分词与匹配（与 rikkahub ModelDsl.kt 一致） ---------- */

const LETTER_RE = /\p{L}/u;
const isLetter = (c: string) => LETTER_RE.test(c);
const isDigit = (c: string) => c >= "0" && c <= "9";

/** 连续字母一段、连续数字一段，其余每个字符单独一段；全部转小写 */
export function tokenizeModelId(modelId: string): string[] {
  const s = modelId.toLowerCase();
  const out: string[] = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (isLetter(c)) {
      let j = i + 1;
      while (j < s.length && isLetter(s[j])) j++;
      out.push(s.slice(i, j));
      i = j;
    } else if (isDigit(c)) {
      let j = i + 1;
      while (j < s.length && isDigit(s[j])) j++;
      out.push(s.slice(i, j));
      i = j;
    } else {
      out.push(c);
      i++;
    }
  }
  return out;
}

type TokenTest = (token: string) => boolean;

function compileSpec(spec: Spec): TokenTest {
  if (spec.length > 2 && spec.startsWith("/") && spec.endsWith("/")) {
    const re = new RegExp(spec.slice(1, -1), "i");
    return (t) => re.test(t);
  }
  const options = new Set(
    spec
      .split("|")
      .map((x) => x.trim().toLowerCase())
      .filter((x) => x.length > 0),
  );
  return (t) => options.has(t);
}

/** 紧跟 b / k 的数字是参数量或上下文长度（8b、a3b、32k），不当版本号 */
function isMagnitude(tokens: string[], index: number): boolean {
  const next = tokens[index + 1];
  return isDigit(tokens[index][0]) && (next === "b" || next === "k");
}

function sequenceScore(specs: TokenTest[], tokens: string[]): number | null {
  if (specs.length === 0) return null;
  let k = 0;
  for (let i = 0; i < tokens.length; i++) {
    if (isMagnitude(tokens, i)) continue;
    if (specs[k](tokens[i])) {
      k++;
      if (k === specs.length) return specs.length;
    }
  }
  return null;
}

interface CompiledRule {
  rule: Rule;
  all: TokenTest[][];
  none: TokenTest[][];
}

let compiled: CompiledRule[] | null = null;

function compiledRules(): CompiledRule[] {
  if (!compiled) {
    compiled = RULES.map((rule) => ({
      rule,
      all: (rule.all ?? []).map((g) => g.map(compileSpec)),
      none: (rule.none ?? []).map((g) => g.map(compileSpec)),
    }));
  }
  return compiled;
}

function ruleScore(c: CompiledRule, id: string, tokens: string[]): number | null {
  let total = 0;
  let matched = false;
  if (c.rule.exact !== undefined) {
    if (id.toLowerCase() !== c.rule.exact.toLowerCase()) return null;
    total += 1000 + tokens.length;
    matched = true;
  }
  for (const g of c.all) {
    const s = sequenceScore(g, tokens);
    if (s === null) return null;
    total += s;
    matched = true;
  }
  for (const g of c.none) {
    if (sequenceScore(g, tokens) !== null) return null;
  }
  return matched ? total : null;
}

/** 得分最高的规则（并列的全部返回，能力取并集） */
function matchRules(id: string, tokens: string[]): Rule[] {
  let best: number | null = null;
  let hits: Rule[] = [];
  for (const c of compiledRules()) {
    const s = ruleScore(c, id, tokens);
    if (s === null) continue;
    if (best === null || s > best) {
      best = s;
      hits = [c.rule];
    } else if (s === best) {
      hits.push(c.rule);
    }
  }
  return hits;
}

/* ---------- models.dev 快照 ---------- */

let catalog: Map<string, [number, number]> | null = null;

function getCatalog(): Map<string, [number, number]> {
  if (!catalog) {
    let obj: Record<string, [number, number]> = {};
    try {
      obj = JSON.parse(MODEL_CATALOG_RAW) as Record<string, [number, number]>;
    } catch {
      obj = {};
    }
    catalog = new Map(Object.entries(obj));
  }
  return catalog;
}

/** 快照里的键：去掉 vendor/ 前缀和 :free 之类的后缀，转小写 */
export function catalogKey(modelId: string): string {
  const x = modelId.trim().toLowerCase();
  const name = x.slice(x.lastIndexOf("/") + 1);
  const colon = name.indexOf(":");
  return colon >= 0 ? name.slice(0, colon) : name;
}

function findInCatalog(modelId: string): [number, number] | undefined {
  const cat = getCatalog();
  const key = catalogKey(modelId);
  const hit = cat.get(key);
  if (hit) return hit;
  // 带日期 / -latest 的别名退回基础名再查一次（claude-xxx-20250929、gpt-4o-2024-08-06）
  const base = key.replace(/-(latest|20\d{6}|20\d{2}-\d{2}-\d{2})$/, "");
  return base !== key ? cat.get(base) : undefined;
}

/* ---------- 上下文窗口兜底 ---------- */

/** 快照、规则都没给窗口时按模型族猜（取各家主流型号的值；查不到就留空，交给调用方兜底） */
const FAMILY_CONTEXT: Array<[RegExp, number]> = [
  [/claude/, 200_000],
  [/gemini/, 1_048_576],
  [/gpt-5/, 400_000],
  [/gpt-4\.1/, 1_047_576],
  [/gpt-4o/, 128_000],
  [/(^|[^a-z])o[134]([^a-z0-9]|$)/, 200_000],
  [/deepseek-v4/, 1_000_000],
  [/deepseek/, 128_000],
  [/qwen/, 131_072],
  [/kimi/, 262_144],
  [/glm-5/, 204_800],
  [/glm-4/, 131_072],
  [/grok-4/, 256_000],
  [/doubao/, 256_000],
  [/minimax/, 204_800],
];

/** 名字里写明的窗口（moonshot-v1-32k、xxx-1m）优先，其次按模型族 */
function contextFromName(name: string): number | undefined {
  const k = name.match(/(\d+)\s*k\b/);
  if (k) {
    const n = Number(k[1]) * 1000;
    if (n > 0) return n;
  }
  const m = name.match(/(\d+(?:\.\d+)?)\s*m\b/);
  if (m) {
    const n = Math.round(Number(m[1]) * 1_000_000);
    if (n > 0) return n;
  }
  for (const [re, tokens] of FAMILY_CONTEXT) {
    if (re.test(name)) return tokens;
  }
  return undefined;
}

/* ---------- 对外入口 ---------- */

const VISION_WORDS = new Set(["vl", "vision", "vlm"]);
const REASONING_WORDS = new Set(["thinking", "reasoner", "reasoning"]);

function resolve(id: string): ModelInfo {
  const name = catalogKey(id);
  const hit = findInCatalog(id);
  if (hit) {
    const [flags, ctx] = hit;
    return {
      vision: (flags & 1) !== 0,
      reasoning: (flags & 2) !== 0,
      contextWindow: ctx > 0 ? ctx : contextFromName(name),
      source: "catalog",
    };
  }

  const tokens = tokenizeModelId(id);
  const rules = matchRules(id, tokens);
  let vision = rules.some((r) => !!r.v);
  let reasoning = rules.some((r) => !!r.r);
  if (tokens.some((t) => VISION_WORDS.has(t))) vision = true;
  if (tokens.some((t) => REASONING_WORDS.has(t))) reasoning = true;
  const ruleCtx = rules.find((r) => typeof r.ctx === "number")?.ctx;
  return {
    vision,
    reasoning,
    contextWindow: ruleCtx ?? contextFromName(name),
    source: rules.length > 0 || vision || reasoning ? "rules" : "none",
  };
}

const cache = new Map<string, ModelInfo>();

/** 按模型名识别能力（结果缓存，同一个名字只算一次） */
export function lookupModel(modelId: string): ModelInfo {
  const id = (modelId || "").trim();
  if (!id) return { vision: false, reasoning: false, source: "none" };
  const cached = cache.get(id);
  if (cached) return cached;
  const info = resolve(id);
  cache.set(id, info);
  return info;
}
