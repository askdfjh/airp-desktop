import type { VolumePlan } from "../types";

/** 一轮 onArc 的三项程序命中情况（R50，导出到 pacing.rounds 便于调试） */
export interface ArcHits {
  /** 场景 location 命中本卷 newPlace 的关键词 */
  location: boolean;
  /** 玩家本轮输入提到对手名、卷纲 goal 或 newPlace 的关键词 */
  input: boolean;
  /** 在场人物里有对手本人（只认对手名字） */
  antagonist: boolean;
}

export interface OnArcDecision {
  /** 程序最终判定：模型初判 true 且三项至少一项命中才算 true */
  onArc: boolean;
  /** 模型初判（解析缺失时 undefined） */
  model: boolean | undefined;
  hits: ArcHits;
}

const STOP_WORDS = new Set([
  "同时",
  "利用",
  "以及",
  "进行",
  "开始",
  "准备",
  "自己",
  "一个",
  "这个",
  "那个",
  "什么",
  "怎么",
  "我们",
  "他们",
  "她们",
  "然后",
  "已经",
  "还是",
  "就是",
  "可以",
  "需要",
  "得到",
  "成为",
  "解决",
  "推进",
  "事情",
  "东西",
  "地方",
  "之后",
  "之前",
  "现在",
  "目前",
  "为了",
  "通过",
  "关于",
  "如果",
  "但是",
  "因为",
  "所以",
]);

/** 把一段中文切成 2 字片段；英文/数字按整词。去掉标点、连接词和明显的虚词片段。 */
function shingles(text: string): string[] {
  const out = new Set<string>();
  const normalized = (text ?? "").normalize("NFKC").toLowerCase();
  for (const segment of normalized.split(/[^\p{Script=Han}a-z0-9]+/u)) {
    if (!segment) continue;
    if (!/\p{Script=Han}/u.test(segment)) {
      if (segment.length >= 2) out.add(segment);
      continue;
    }
    // 中文里的「与 / 和 / 及 / 或 / 的」当作分隔，避免拼出「眼与」「与坊」这类噪声片段
    for (const piece of segment.split(/[与和及或的]/u)) {
      if (!piece) continue;
      if (piece.length === 1) {
        // 单字地名/人名也有信息量，但太容易误命中；只保留 2 字及以上
        continue;
      }
      for (let i = 0; i + 2 <= piece.length; i++) {
        const gram = piece.slice(i, i + 2);
        if (!STOP_WORDS.has(gram)) out.add(gram);
      }
      if (piece.length <= 4) out.add(piece);
    }
  }
  return [...out];
}

/** 本卷主线的地点关键词（newPlace 的 2 字片段） */
export function placeKeywords(place: string | undefined): string[] {
  return shingles(place ?? "");
}

/** 本卷目标/玩家输入共用的关键词（goal 的 2 字片段） */
export function goalKeywords(goal: string | undefined): string[] {
  return shingles(goal ?? "");
}

function mentions(text: string, keywords: string[]): boolean {
  if (!text) return false;
  const hay = text.normalize("NFKC").toLowerCase();
  return keywords.some((k) => k.length > 0 && hay.includes(k));
}

/**
 * R50：onArc 由程序最终决定。
 * 模型只做初判；地点、玩家输入、在场对手三项本地证据至少命中一项，才认这条主线。
 */
export function decideOnArc(input: {
  modelOnArc: boolean | undefined;
  location?: string;
  playerInput?: string;
  castNames?: string[];
  arc?: Pick<VolumePlan, "goal" | "newPlace" | "antagonist"> | null;
}): OnArcDecision {
  const model = input.modelOnArc;
  const arc = input.arc ?? null;
  if (!arc) {
    return {
      model,
      onArc: false,
      hits: { location: false, input: false, antagonist: false },
    };
  }
  const places = placeKeywords(arc.newPlace);
  const goals = goalKeywords(arc.goal);
  const antagonist = (arc.antagonist?.name ?? "").trim();
  const location = (input.location ?? "").trim();
  const playerInput = (input.playerInput ?? "").trim();
  const cast = (input.castNames ?? []).map((n) => n.trim()).filter(Boolean);

  const hits: ArcHits = {
    location: mentions(location, places),
    input:
      mentions(playerInput, places) ||
      mentions(playerInput, goals) ||
      (antagonist.length > 0 && playerInput.includes(antagonist)),
    antagonist: antagonist.length > 0 && cast.includes(antagonist),
  };
  return {
    model,
    onArc: model === true && (hits.location || hits.input || hits.antagonist),
    hits,
  };
}
