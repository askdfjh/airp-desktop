// 无限流副本维度真随机抽样与落地作品冷却（14 天窗口）：
// 维度由软件真随机种子 + 衰减权重决定，绝不让模型自己随机；
// 落地过的经典作品按维度持久化冷却，下一次撞到同维度时自动从提示词排除。

import { createRng } from "./rng.ts";
import { decayWeight, weightedSampleWithoutReplacement } from "./sampler.ts";

export interface InfiniteWorldArchetype {
  id: string;
  label: string;
  hint: string;
  stages: readonly string[];
}

/** 无限流跨媒介副本维度池：只给方向与质感，绝不列举具体作品名，避免模型锚定在固定几部上 */
export const INFINITE_WORLD_ARCHETYPES: readonly InfiniteWorldArchetype[] = [
  { id: "wuxia", label: "经典武侠江湖", hint: "门派恩怨、镖局客栈、侠义与暗器交锋的传统武侠世界", stages: ["wuxia"] },
  { id: "disaster", label: "现代丧尸与末日灾难片", hint: "传染爆发、封闭交通或城市封锁下的极限逃生电影世界", stages: ["apocalypse", "modern"] },
  { id: "magic", label: "西方魔幻与魔法学院", hint: "剑与魔法、魔药咒语、奇幻种族与古老秘境的世界", stages: ["western", "fantasy"] },
  { id: "scifi", label: "硬核科幻与星际战舰", hint: "宇宙航行、异形威胁、人工智能或太空殖民地危机", stages: ["scifi"] },
  { id: "history-mystery", label: "古代权谋与探案", hint: "朝堂暗涌、市井奇案、宵禁追凶与礼制森严的古风世界", stages: ["history", "palace", "mystery"] },
  { id: "myth", label: "古典神话与仙魔传说", hint: "天庭妖界、封神降魔、神通法宝与劫数交织的神话世界", stages: ["cultivation", "fantasy"] },
  { id: "cyberpunk", label: "赛博朋克与近未来都市", hint: "义体改造、巨型企业、霓虹贫民窟与黑客意识潜入", stages: ["cyber"] },
  { id: "anime", label: "经典热血动漫世界", hint: "独特异能法则、团体试炼、宿命对决与鲜明势力阵营", stages: ["infinite", "fantasy", "modern"] },
  { id: "steampunk", label: "蒸汽朋克与维多利亚怪谈", hint: "齿轮飞艇、雾都教会、超凡序列与秘密结社", stages: ["steampunk", "mythos"] },
  { id: "thriller", label: "经典悬疑推理与密室电影", hint: "孤岛庄园、暴风雪山庄、心理博弈与致命规则倒计时", stages: ["mystery", "rulehorror"] },
  { id: "republic", label: "民国谍战与风云年代", hint: "十里洋场、地下情报网、租界暗战与乱世家国抉择", stages: ["history", "mystery"] },
  { id: "game", label: "经典奇幻与生存游戏世界", hint: "地牢探索、篝火赐福、阵营声望与冷兵器Boss战", stages: ["western", "fantasy", "infinite"] },
  { id: "folklore", label: "中式民俗灵异电影", hint: "老宅祠堂、纸扎赶尸、山村禁忌与阴阳法则", stages: ["folklore", "rulehorror"] },
  { id: "epic-war", label: "史诗战争与乱世争霸", hint: "冷兵器攻城、军阵谋略、名将对垒与天下大势节点", stages: ["history", "wuxia"] },
  { id: "superhero", label: "现代都市异能与超英世界", hint: "超级反派袭击、秘密特工组织与变种能力冲突", stages: ["modern", "cyber"] },
  { id: "wasteland", label: "废土末世与公路求生", hint: "资源枯竭、改装车队、避难所秩序与辐射荒原", stages: ["apocalypse"] },
];

/** 最近多少局参与维度权重衰减 */
export const ARCHETYPE_COOLDOWN_WINDOW = 12;
/** 落地作品冷却时长：14 天 */
export const WORK_COOLDOWN_MS = 14 * 24 * 60 * 60 * 1000;
/** 单维度最多排除多少部近期作品 */
export const MAX_EXCLUDED_WORKS = 8;
/** 历史记录总上限 */
export const INFINITE_HISTORY_LIMIT = 40;

export interface InfiniteWorldRecord {
  archetypeId: string;
  work?: string;
  at: number;
}

export interface StoredInfiniteWorldHistory {
  version: 1;
  records: InfiniteWorldRecord[];
}

export function emptyInfiniteWorldHistory(): StoredInfiniteWorldHistory {
  return { version: 1, records: [] };
}

function cleanWorkTitle(raw: string): string {
  return (raw ?? "")
    .replace(/[《》「」『』【】]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 24);
}

export function parseInfiniteWorldHistory(raw: string | null | undefined): StoredInfiniteWorldHistory {
  if (!raw) return emptyInfiniteWorldHistory();
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return emptyInfiniteWorldHistory();
  }
  const obj = data as Partial<StoredInfiniteWorldHistory> | null;
  if (!obj || obj.version !== 1 || !Array.isArray(obj.records)) return emptyInfiniteWorldHistory();
  const validIds = new Set(INFINITE_WORLD_ARCHETYPES.map((a) => a.id));
  const records: InfiniteWorldRecord[] = [];
  for (const item of obj.records) {
    const rec = item as Partial<InfiniteWorldRecord> | null;
    if (!rec || typeof rec.archetypeId !== "string" || !validIds.has(rec.archetypeId)) continue;
    const work = typeof rec.work === "string" ? cleanWorkTitle(rec.work) : undefined;
    records.push({
      archetypeId: rec.archetypeId,
      work: work || undefined,
      at: typeof rec.at === "number" && Number.isFinite(rec.at) ? rec.at : 0,
    });
  }
  return { version: 1, records: records.slice(Math.max(0, records.length - INFINITE_HISTORY_LIMIT)) };
}

export function appendArchetypeRecord(
  history: StoredInfiniteWorldHistory,
  archetypeId: string,
  at = Date.now(),
): StoredInfiniteWorldHistory {
  const records = [...history.records, { archetypeId, at }];
  return { version: 1, records: records.slice(Math.max(0, records.length - INFINITE_HISTORY_LIMIT)) };
}

/**
 * 写入或补录本局实际落地的作品名：
 * - 优先回填最近一条同维度且尚未记录 work 的开局记录；
 * - 同维度同名作品更新时间与位置到最新；
 * - 否则追加新记录。
 */
export function appendLandedWork(
  history: StoredInfiniteWorldHistory,
  archetypeId: string,
  work: string,
  at = Date.now(),
): StoredInfiniteWorldHistory {
  const cleaned = cleanWorkTitle(work);
  if (!cleaned) return history;
  const records = history.records.map((r) => ({ ...r }));

  // 去掉同维度旧的同名记录，确保冷却时间刷新为最新
  const filtered = records.filter((r) => !(r.archetypeId === archetypeId && r.work === cleaned));

  // 找到最近一条同维度且还没有 work 的记录回填
  let filled = false;
  for (let i = filtered.length - 1; i >= 0; i--) {
    if (filtered[i].archetypeId === archetypeId && !filtered[i].work) {
      filtered[i] = { archetypeId, work: cleaned, at };
      filled = true;
      break;
    }
  }
  if (!filled) {
    filtered.push({ archetypeId, work: cleaned, at });
  }
  return { version: 1, records: filtered.slice(Math.max(0, filtered.length - INFINITE_HISTORY_LIMIT)) };
}

/** 获取指定维度在冷却期内已落地过的作品列表（最近优先、去重、上限 MAX_EXCLUDED_WORKS） */
export function getExcludedWorksForArchetype(
  history: StoredInfiniteWorldHistory,
  archetypeId: string,
  now = Date.now(),
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (let i = history.records.length - 1; i >= 0; i--) {
    const rec = history.records[i];
    if (rec.archetypeId !== archetypeId || !rec.work) continue;
    if (rec.at > 0 && now - rec.at > WORK_COOLDOWN_MS) continue;
    if (seen.has(rec.work)) continue;
    seen.add(rec.work);
    out.push(rec.work);
    if (out.length >= MAX_EXCLUDED_WORKS) break;
  }
  return out;
}

function randomSeed(): string {
  const c = globalThis.crypto;
  if (c && typeof c.getRandomValues === "function") {
    const arr = new Uint32Array(2);
    c.getRandomValues(arr);
    return `${arr[0].toString(36)}${arr[1].toString(36)}`;
  }
  return `${Date.now().toString(36)}${Math.floor(Math.random() * 1e9).toString(36)}`;
}

export interface InfiniteArchetypeDraw {
  seed: string;
  archetype: InfiniteWorldArchetype;
  excludedWorks: string[];
}

/**
 * 真随机 + 历史衰减抽选无限流副本维度，并计算该维度冷却期内的排除作品名单。
 * 维度完全由软件真随机决定；模型只在选定维度下做“选哪部未冷却的作品”和正文演绎。
 */
export function drawInfiniteArchetype(options: {
  seed?: string;
  history?: StoredInfiniteWorldHistory;
  now?: number;
  archetypeId?: string;
} = {}): InfiniteArchetypeDraw {
  const seed = options.seed ?? randomSeed();
  const history = options.history ?? emptyInfiniteWorldHistory();
  const now = options.now ?? Date.now();

  if (options.archetypeId) {
    const fixed = INFINITE_WORLD_ARCHETYPES.find((a) => a.id === options.archetypeId);
    if (fixed) {
      return {
        seed,
        archetype: fixed,
        excludedWorks: getExcludedWorksForArchetype(history, fixed.id, now),
      };
    }
  }

  const recent = history.records.slice(-ARCHETYPE_COOLDOWN_WINDOW);
  const counts: Record<string, number> = {};
  for (const r of recent) counts[r.archetypeId] = (counts[r.archetypeId] ?? 0) + 1;
  const lastId = recent[recent.length - 1]?.archetypeId;

  const rng = createRng(seed);
  const [archetype] = weightedSampleWithoutReplacement(
    rng,
    INFINITE_WORLD_ARCHETYPES,
    1,
    (item) => {
      const n = (counts[item.id] ?? 0) + (item.id === lastId ? 2 : 0);
      return decayWeight(1, n);
    },
  );
  const chosen = archetype ?? INFINITE_WORLD_ARCHETYPES[0];
  return {
    seed,
    archetype: chosen,
    excludedWorks: getExcludedWorksForArchetype(history, chosen.id, now),
  };
}

export function formatInfiniteWorldDirective(
  archetype: InfiniteWorldArchetype,
  excludedWorks: readonly string[] = [],
): string {
  const base =
    `【本次副本世界方向·落地真实熟知作品】本局副本随机落入「${archetype.label}」（${archetype.hint}）。` +
    "请直接选定一部该方向下真实存在、大众熟知的经典作品世界观作为本局副本，并在第一段明确点出该作品原名、标志性地标或剧情开端节点；" +
    "严禁自造虚构副本名或泛化空壳世界，且避免反复落回最常见的同一两部作品。把主神任务、倒计时与生存代价自然嵌进该作品的原有世界与人物关系中。\n" +
    "【人物语言与认知严格分层】轮回小队队友/资深者私下或队内交流必须用现代口语与实用思维（直说任务、积分、剧情线、防团灭），只有伪装接触土著时才临时压低口吻；" +
    "副本原住民与原著人物严守该作品本身的世界观与时代腔调，完全不知道主神、任务或现代梗。";
  if (excludedWorks.length === 0) return base;
  return (
    `${base}\n【近期已用作品·本局禁止再选】本方向近期已落地过：${excludedWorks.map((w) => `《${w}》`).join("、")}。` +
    "本局严禁再选以上作品或其同系列衍生作，请换一部该方向下其他真实存在、大众熟知的经典作品。"
  );
}

/** 从会话 systemPrompt 反查本局无限流维度 id */
export function extractInfiniteArchetypeId(systemPrompt: string): string | null {
  const m = /本局副本随机落入「([^」]+)」/.exec(systemPrompt ?? "");
  if (!m) return null;
  const label = m[1].trim();
  return INFINITE_WORLD_ARCHETYPES.find((a) => a.label === label)?.id ?? null;
}

const NON_WORK_TITLE_RE = /主线任务|支线任务|隐藏任务|倒计时|系统提示|任务失败|抹杀|规则|警告|通告|副本任务|面板/;

/** 从首幕正文中提取模型实际落地的作品名（用于同维度冷却排除） */
export function extractLandedWorkTitle(replyText: string): string | null {
  const head = (replyText ?? "").slice(0, 600);
  if (!head) return null;
  const valid = (raw: string | undefined): string | null => {
    const title = cleanWorkTitle(raw ?? "");
    if (title.length < 2 || title.length > 18) return null;
    if (NON_WORK_TITLE_RE.test(title)) return null;
    return title;
  };

  // 优先匹配紧邻“世界/副本/作品/来到/进入”语境的书名号，避免把《xx案》之类子任务名误当作品名
  const contextPatterns = [
    /(?:经典|悬疑|克苏鲁|蒸汽朋克|热血|武侠|科幻|奇幻|末日|民俗|谍战|历史|动漫|影视|电影|游戏|小说|作品|来到|进入|置身于|身处|这里是|站在)[^《\n]{0,14}《([^《》\n]{2,18})》/g,
    /《([^《》\n]{2,18})》[^。\n]{0,12}(?:的世界|世界观|副本世界|副本中|里|中)/g,
  ];
  for (const re of contextPatterns) {
    for (const match of head.matchAll(re)) {
      const hit = valid(match[1]);
      if (hit) return hit;
    }
  }

  for (const match of head.matchAll(/《([^《》\n]{2,18})》/g)) {
    const hit = valid(match[1]);
    if (hit) return hit;
  }
  return null;
}
