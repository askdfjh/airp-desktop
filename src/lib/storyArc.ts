// N4b/B1：整理（压缩）时顺带写本卷卷记录 —— 档案请求末尾多出一块 JSON，解析后追加进 storyArc.volumes。
// 纯函数，不碰 store：解析、清洗、追加都能单测。

import type { StoryArc, StoryArcVolume } from "@/types";
import { pickArray, pickKey } from "./jsonPick";

/** 没到收束就整理时，ending 固定写这个 */
export const UNFINISHED_ENDING = "未完";
/** 解析失败 / 模型没给时的兜底主线描述 */
const DEFAULT_UNFINISHED = "本卷主线尚未收束";
/** 字段长度上限，防止小模型灌进整段散文 */
const MAX_FIELD = 120;
const MAX_LIST_ITEMS = 6;

const KEYS = {
  goal: ["goal", "本卷目标", "目标", "卷目标", "主线目标"],
  antagonists: ["antagonists", "antagonist", "keyPeople", "keyPerson", "对手", "主要对手", "敌人", "反派", "关键人物", "焦点人物", "核心人物"],
  places: ["places", "place", "地点", "关键地点", "场景", "主要地点"],
  climax: ["climax", "高潮", "高潮场面", "卷末高潮"],
  ending: ["ending", "结局", "本卷结局", "收束", "结尾"],
  unfinished: ["unfinished", "未完", "未完成", "未解决", "未解决主线", "遗留", "本卷没解决的主线"],
} as const;

export interface VolumeRecordDraft {
  goal: string;
  antagonists: string[];
  places: string[];
  climax: string;
  ending: string;
  unfinished: string;
}

function text(v: unknown): string {
  return typeof v === "string" ? v.trim().slice(0, MAX_FIELD) : "";
}

function list(v: unknown): string[] {
  if (!Array.isArray(v)) {
    const one = text(v);
    return one ? [one] : [];
  }
  const out: string[] = [];
  for (const item of v) {
    const s = text(item);
    if (s && !out.includes(s)) out.push(s);
    if (out.length >= MAX_LIST_ITEMS) break;
  }
  return out;
}

/** 从 JSON 对象读卷记录（中文键名也认）；拿不到返回空草稿 */
export function readVolumeDraft(obj: unknown): VolumeRecordDraft {
  return {
    goal: text(pickKey(obj, KEYS.goal)),
    antagonists: list(pickArray(obj, KEYS.antagonists) ?? pickKey(obj, KEYS.antagonists)),
    places: list(pickArray(obj, KEYS.places) ?? pickKey(obj, KEYS.places)),
    climax: text(pickKey(obj, KEYS.climax)),
    ending: text(pickKey(obj, KEYS.ending)),
    unfinished: text(pickKey(obj, KEYS.unfinished)),
  };
}

/**
 * 从档案请求输出里切出「档案正文 + 卷记录 JSON」。
 * JSON 取最后一个能配平的 {...}（档案正文里也可能出现花括号，从尾部找更稳）；
 * 解析失败时 json 为 null，head 保持原文（档案不受损）。
 */
export function splitArchiveReply(raw: string): { head: string; json: unknown | null } {
  const clean = (raw || "").trim();
  if (!clean) return { head: "", json: null };
  const end = clean.lastIndexOf("}");
  if (end === -1) return { head: clean, json: null };
  // 从右往左找与 end 配平的 '{'
  let depth = 0;
  let inString = false;
  let escaped = false;
  let start = -1;
  for (let i = end; i >= 0; i -= 1) {
    const ch = clean[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === "}") depth += 1;
    else if (ch === "{") {
      depth -= 1;
      if (depth === 0) {
        start = i;
        break;
      }
    }
  }
  if (start === -1) return { head: clean, json: null };
  const jsonText = clean.slice(start, end + 1).replace(/```json/gi, "").replace(/```/g, "");
  try {
    const parsed = JSON.parse(jsonText) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { head: clean, json: null };
    }
    // 剥掉 JSON 前的代码块标记与「卷记录：」引语，别让它们留在档案正文里
    const head = clean
      .slice(0, start)
      .replace(/```(?:json)?\s*$/i, "")
      .replace(/(?:本卷)?卷记录\s*[：:]\s*$/, "")
      .trim();
    return { head, json: parsed };
  } catch {
    return { head: clean, json: null };
  }
}

/** 草稿 → 卷记录：没到收束时 ending 强制「未完」并带 unfinished；收束后不带 unfinished */
export function buildVolumeRecord(
  draft: VolumeRecordDraft | null,
  opts: { no: number; resolved: boolean },
): StoryArcVolume {
  const d = draft ?? { goal: "", antagonists: [], places: [], climax: "", ending: "", unfinished: "" };
  const vol: StoryArcVolume = {
    no: opts.no,
    goal: d.goal,
    antagonists: d.antagonists,
    places: d.places,
    climax: d.climax,
    ending: opts.resolved ? d.ending : UNFINISHED_ENDING,
  };
  if (!opts.resolved) vol.unfinished = d.unfinished || DEFAULT_UNFINISHED;
  return vol;
}

/** 解析档案输出并生成卷记录；解析失败写一条只有 no + ending「未完」的记录，不挡整理 */
export function parseArchiveWithVolume(
  raw: string,
  opts: { no: number; resolved: boolean },
): { archive: string; volume: StoryArcVolume; parsed: boolean } {
  const { head, json } = splitArchiveReply(raw);
  const volume = buildVolumeRecord(json ? readVolumeDraft(json) : null, opts);
  return { archive: head || "", volume, parsed: !!json };
}

/** 追加/替换同卷号的记录（重整理同一卷时覆盖，不重复堆叠），按卷号排序，保留 current */
export function appendVolume(arc: StoryArc | undefined, vol: StoryArcVolume): StoryArc {
  const volumes = (arc?.volumes ?? []).filter((v) => v.no !== vol.no);
  volumes.push(vol);
  volumes.sort((a, b) => a.no - b.no);
  return { ...(arc ?? {}), volumes, current: arc?.current };
}

/** 续集继承：本次整理写出的记录优先，否则原样继承来源卷的 storyArc */
export function continuationStoryArc(
  source: StoryArc | undefined,
  incoming?: StoryArc,
): StoryArc | undefined {
  return incoming ?? source;
}
