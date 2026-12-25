import type { Message, ProviderType, Session, SessionEntry, StoryArcVolume } from "@/types";
import { streamChat } from "@/providers";
import { loadMessages, hardDeleteSession, copyCharacterStates, loadSessionCharacterCards } from "@/lib/db";
import { bookForSession, sessionProfile } from "@/lib/sessionProfile";
import { extractCharacters, saveExtractedCharacters, estimateTokens, type ExistingCharacterBrief, type ExtractedCharacterInfo } from "@/lib/characterExtract";
import { extractSessionEntries, mergeSessionEntries } from "@/lib/sessionEntryExtract";
import { useProviderStore } from "@/stores/providerStore";
import { useSessionStore, ensureSessionHydrated } from "@/stores/sessionStore";
import { useUIStore, surfaceAiBlocker, type CompressHintKind } from "@/stores/uiStore";
import { useWorldStore } from "@/stores/worldStore";
import { useCharacterStore } from "@/stores/characterStore";
import { normalizePacing, volumeBudget, volumeProgress } from "@/lib/pacing";
import { appendVolume, parseArchiveWithVolume } from "@/lib/storyArc";
import { requestVolumePlan } from "./volumePlan";
import { applyCardThoughts } from "@/lib/people";
import { bg } from "@/lib/bg";
import { modelCaps } from "@/lib/modelCaps";

import {
  KEEP_RECENT,
  KEEP_RECENT_TURNS,
  MAX_CONTEXT_WINDOW,
  COMPRESS_HINT_PCT,
  COMPRESS_AUTO_PCT,
  COMPRESS_RESERVE_RATIO,
  getCompressThresholds,
  capContextWindow,
  sliceRecentTurns,
  computeCompressWindow,
} from "@/lib/contextBudget";

// 预算常量与阈值向外部保持原出口（FunctionBar / 设置页等按原路径引用）
export {
  KEEP_RECENT,
  KEEP_RECENT_TURNS,
  MAX_CONTEXT_WINDOW,
  COMPRESS_HINT_PCT,
  COMPRESS_AUTO_PCT,
  COMPRESS_RESERVE_RATIO,
  getCompressThresholds,
  sliceRecentTurns,
  computeCompressWindow,
};

/** 当前模型的原始上下文窗口（不封顶 300K，仅用于上下文硬溢出安全裁剪） */
export function getRawContextWindowTokens(): number {
  const ps = useProviderStore.getState();
  const p = ps.providers.find((x) => x.id === ps.activeProviderId);
  return modelCaps(p, ps.activeModel).contextWindow;
}

/** 当前模型的上下文窗口：手动设置优先，否则按模型识别（lib/modelCaps），并封顶 300K */
export function getContextWindowTokens(): number {
  return capContextWindow(getRawContextWindowTokens());
}
/** 压缩超时（毫秒） */
export const COMPRESS_TIMEOUT_MS = 90_000;
/** 「暂不整理」后再次提醒的冷却时间（毫秒） */
export const REMIND_COOLDOWN_MS = 30 * 60 * 1000;
/** 摘要窗口文本总字符上限 */
const SUMMARY_WINDOW_CHARS = 20000;
/** 分块摘要的单块字符上限（超出则分块 map-reduce，避免只总结窗口开头） */
const SUMMARY_CHUNK_CHARS = 15000;
/** 分块摘要并发数：串行时 20 块要跑十几分钟，必然撞超时 */
export const COMPRESS_CONCURRENCY = 3;
/** 除 map 分块外，压缩还含串行的角色提取与档案归并两段 LLM 调用（条目提取与归并并行计一次），计入超时预算 */
const COMPRESS_EXTRA_SERIAL_STAGES = 2;
/** 提取 + 摘要两段 prompt 的固定开销（token 粗估） */
const PROMPT_OVERHEAD_TOKENS = 1600;
/**
 * 每轮注入内容的固定开销粗估（token）：系统提示、规则书注入、角色卡、状态锚点、临时条目。
 * 这些都不在 messages 里，只按消息算百分比会明显低估真实占用。
 */
const INJECT_OVERHEAD_TOKENS = 6000;

export type CompressStage = "extracting" | "summarizing";

export interface CompressProvider {
  model: string;
  baseUrl: string;
  apiKey: string;
  type?: ProviderType;
  protocol?: "openai" | "anthropic" | "gemini";
  thinkingParam?: "auto" | "send" | "omit";
}

export interface CompressContext {
  session: Session;
  messages: Message[];
  playerCharacterName?: string;
  worldBookName?: string;
  worldBookId: string | null;
  provider: CompressProvider;
  signal?: AbortSignal;
  onStage?: (stage: CompressStage) => void;
}

export interface CompressResult {
  ok: boolean;
  reason?: string;
  charactersSaved: number;
  windowCount: number;
  keptCount: number;
  estimatedTokens: number;
  /** 新建的续集会话 id（成功时） */
  continuationSessionId?: string;
}

function isAbort(e: unknown): boolean {
  return e instanceof DOMException && e.name === "AbortError";
}

/** 计算增量压缩窗口（实现见 contextBudget，纯函数便于单测） */

/** 估算历史总 token（自动触发判断用） */
export function estimateHistoryTokens(messages: Message[]): number {
  return messages.reduce((t, m) => t + estimateTokens(m.content || ""), 0);
}

/** 估算每轮注入内容的 token（档案按实际长度，其余按固定开销） */
export function estimateInjectedTokens(session?: Session | null): number {
  const archive = session?.archive ? estimateTokens(session.archive) : 0;
  return INJECT_OVERHEAD_TOKENS + archive;
}

/** 真实占用估算：消息 + 注入内容，避免"界面说 88%、请求其实已经超窗" */
export function estimateOccupancyTokens(session: Session | null | undefined, messages: Message[]): number {
  return estimateHistoryTokens(messages) + estimateInjectedTokens(session);
}

/** 估算一次压缩的 token 消耗（输入 + 输出） */
export function estimateCompressTokens(session: Session, messages: Message[]): number {
  const { window } = computeCompressWindow(session, messages);
  const input = window.reduce((t, m) => t + estimateTokens(m.content || ""), 0) + PROMPT_OVERHEAD_TOKENS;
  return input + 1000;
}

function buildSummaryWindowText(window: Message[]): string {
  const lines: string[] = [];
  for (const m of window) {
    if (m.role === "system" || m.error) continue;
    const label = m.role === "user" ? "玩家" : "AI";
    const text = (m.content || "").slice(0, 800);
    if (!text.trim()) continue;
    lines.push(`${label}：${text}`);
  }
  const full = lines.join("\n");
  if (full.length <= SUMMARY_WINDOW_CHARS) return full;
  // 超长卷同时采样首段 + 尾段（7k + 13k），避免只看开头漏掉中后期新出现的地点/物品/势力
  const headBudget = Math.floor(SUMMARY_WINDOW_CHARS * 0.35);
  const tailBudget = SUMMARY_WINDOW_CHARS - headBudget - 16;
  return `${full.slice(0, headBudget)}\n…（中段已略）…\n${full.slice(-tailBudget)}`;
}

/** 把摘要窗口均匀切成多块（每块约 15000 字符），用于 map-reduce 摘要。 */
function buildSummaryWindowChunks(window: Message[]): string[] {
  const chunks: string[] = [];
  let lines: string[] = [];
  let total = 0;
  for (const m of window) {
    if (m.role === "system") continue;
    const label = m.role === "user" ? "玩家" : "AI";
    const text = (m.content || "").slice(0, 800);
    const line = `${label}：${text}`;
    if (total + line.length > SUMMARY_CHUNK_CHARS && lines.length > 0) {
      chunks.push(lines.join("\n"));
      lines = [];
      total = 0;
    }
    lines.push(line);
    total += line.length + 1;
  }
  if (lines.length > 0) chunks.push(lines.join("\n"));
  return chunks;
}

/** 单块摘要：把一段对话压缩成剧情要点。 */
async function summarizeChunk(
  chunkText: string,
  index: number,
  total: number,
  provider: CompressProvider,
  signal?: AbortSignal,
): Promise<string> {
  const user =
    `这是长对话的第 ${index}/${total} 段。请提取该段的剧情要点（300-500 字，按事件顺序，含角色行动与未解悬念），只输出要点正文：\n` +
    `====\n${chunkText}\n====`;
  let out = "";
  for await (const chunk of streamChat({
    provider,
    model: provider.model,
    messages: [
      { role: "system", content: "你是一位小说编辑，擅长把对话压缩成剧情要点。" },
      { role: "user", content: user },
    ],
    thinking: false,
    options: { thinkingParam: provider.thinkingParam === "omit" ? "omit" : "send" },
    signal,
  })) {
    out += chunk.content;
  }
  return out.trim();
}

/** 生成剧情档案（结构化：局势/角色现状/关键事件/伏笔），注入父卷档案做衔接。
 *  N4b/B1：同一次请求顺带产出本卷卷记录（档案正文后另起一块 JSON），不再多发请求。 */
async function generateArchive(
  chunks: string[],
  sessionTitle: string,
  parentArchive: string | undefined,
  provider: CompressProvider,
  opts: { no: number; resolved: boolean },
  signal?: AbortSignal,
): Promise<{ archive: string; volume: StoryArcVolume; parsed: boolean }> {
  // map：窗口较大时先分块摘要，再合并成整段要点；reduce：由要点生成最终档案
  let windowText: string;
  if (chunks.length > 1) {
    const parts: string[] = [];
    // 并发限流：每批 COMPRESS_CONCURRENCY 块，批内并行、批间串行，结果按原顺序拼接
    for (let start = 0; start < chunks.length; start += COMPRESS_CONCURRENCY) {
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      const batch = chunks.slice(start, start + COMPRESS_CONCURRENCY);
      const batchParts = await Promise.all(
        batch.map(async (text, offset) => {
          const index = start + offset;
          let part: string;
          try {
            part = await summarizeChunk(text, index + 1, chunks.length, provider, signal);
          } catch (e) {
            // 静默跳过会让该段剧情要点永久缺失且档案照常生成：重试一次，仍失败则整体失败
            //（档案生成发生在任何写库之前，整体失败不留脏状态）
            if (signal?.aborted) throw e;
            console.warn("[compress] chunk summary failed once, retrying:", e);
            part = await summarizeChunk(text, index + 1, chunks.length, provider, signal);
          }
          return part ? `第 ${index + 1} 段要点：${part}` : "";
        }),
      );
      parts.push(...batchParts.filter(Boolean));
    }
    windowText = parts.join("\n\n");
  } else {
    windowText = chunks[0] ?? "";
  }
  const sys =
    "你是一位小说编辑。把对话记录整理成「剧情档案」，用于续集会话保持剧情一致性。" +
    "只输出档案正文，正文结束后再输出一个卷记录 JSON 对象，不要任何解释。";
  const user =
    `会话标题：${sessionTitle}\n` +
    "输出结构（简体中文要点式，档案正文总篇幅 500-800 字）：\n" +
    "【当前局势】各方势力与人物当前状态、矛盾焦点、主角处境\n" +
    "【角色现状】每个主要角色一行：位置、处境、目标、恩怨\n" +
    "【关键事件】按时间顺序的剧情要点\n" +
    "【未解伏笔】尚未揭晓的悬念清单\n" +
    "要求：只写事实不评价；不要对话原文；不要【场景信息】等标签模板；" +
    (parentArchive ? "必须衔接上卷档案——上卷的重大事件结果与伏笔去向要纳入本卷（上卷档案见下）。\n上卷档案：\n" + parentArchive + "\n" : "（无上卷档案）\n") +
    "档案正文写完后，另起一块输出本卷卷记录（JSON 对象，不要 markdown 代码块），格式：\n" +
    '{"goal":"本卷主线目标（一句话）","antagonists":["本卷主要对手或关键人物（没有可留空数组）"],"places":["本卷关键地点"],"climax":"本卷最高潮或关键转折场面","ending":"本卷结局（怎么结束的）","unfinished":"本卷没解决的主线（一句话）"}\n' +
    (opts.resolved
      ? "本卷已到收束阶段：ending 写清本卷是怎么收的，unfinished 留空。\n"
      : "本卷还没到收束阶段：ending 写「未完」，unfinished 写清本卷还没解决的主线。\n") +
    "对话记录如下（==== 之间）：\n====\n" + windowText + "\n====";
  let out = "";
  for await (const chunk of streamChat({
    provider,
    model: provider.model,
    messages: [
      { role: "system", content: sys },
      { role: "user", content: user },
    ],
    thinking: false,
    options: { thinkingParam: provider.thinkingParam === "omit" ? "omit" : "send" },
    signal,
  })) {
    out += chunk.content;
  }
  const { archive, volume, parsed } = parseArchiveWithVolume(out, opts);
  if (!parsed) console.warn("[compress] 卷记录 JSON 解析失败，档案保留全文、写兜底卷记录");
  return { archive: archive || "（档案为空）", volume, parsed };
}

/** 构建关键词索引：角色名/别名（含人物表已知角色） → 窗口内包含该词的消息 id（触发式注入用）。 */
export function buildContextIndex(
  chars: ExtractedCharacterInfo[],
  window: Message[],
  extraKeywords: readonly string[] = [],
): string {
  const keywords = new Set<string>();
  for (const c of chars) {
    if (c.name && c.name.trim().length >= 2) keywords.add(c.name.trim());
    for (const a of c.aliases || []) {
      if (a && a.trim().length >= 2) keywords.add(a.trim());
    }
  }
  for (const kw of extraKeywords) {
    const trimmed = (kw || "").trim();
    if (trimmed.length >= 2) keywords.add(trimmed);
  }
  const index: Record<string, string[]> = {};
  for (const kw of keywords) {
    const ids = window
      .filter((m) => m.role !== "system" && m.content && m.content.includes(kw))
      .map((m) => m.id);
    if (ids.length > 0) index[kw] = ids.slice(0, 8);
  }
  return JSON.stringify(index);
}

/**
 * 压缩会话（保存记忆）：
 * ① 提取主要 NPC（保存到续集会话，与基线卡合并）② 生成剧情档案（衔接父卷）③ 建关键词索引
 * ④ 创建续集会话（继承设定 + 复制前卷基线卡 + 写入档案/索引）⑤ 原会话锁定只读。
 * 任一步失败（非中止）不阻塞整体：角色提取失败则只生成档案；续集创建失败则整体失败并回滚。
 */
export async function compressSession(ctx: CompressContext): Promise<CompressResult> {
  const { session, messages, provider, signal, onStage } = ctx;
  const { window, kept } = computeCompressWindow(session, messages);
  // 新卷是独立空会话（不复制旧卷消息），因此档案/角色/条目/索引必须覆盖本卷全部未摘要消息（含最后 10 轮的高潮与收尾），
  // 否则本卷末尾 10 轮既不会进新卷历史，又不在档案里，造成卷末剧情整段黑洞。
  const cutIdx = session.lastSummarizedMessageId
    ? messages.findIndex((m) => m.id === session.lastSummarizedMessageId)
    : -1;
  const unsummarized = (cutIdx >= 0 ? messages.slice(cutIdx + 1) : messages).filter((m) => !m.error);
  const effectiveWindow = unsummarized.length > 0 ? unsummarized : window;
  const nonSystemCount = effectiveWindow.filter((m) => m.role !== "system" && m.content?.trim()).length;
  const estimatedTokens =
    effectiveWindow.reduce((t, m) => t + estimateTokens(m.content || ""), 0) + PROMPT_OVERHEAD_TOKENS + 1000;
  if (nonSystemCount < 4) {
    return {
      ok: false,
      reason: "没有可整理的内容（已全部在最近保留范围内）",
      charactersSaved: 0,
      windowCount: 0,
      keptCount: kept.length,
      estimatedTokens,
    };
  }

  // 第 1 步：提取主要 NPC（底座空白就跳过：不提取角色、不关联规则书）
  // N4b/B2：人物表与已绑卡的名字进豁免名单——提取时路人规则不把这些真名当路人；
  // 同时汇总已知主要角色与前卷已绑定卡片摘要，供增量蒸馏、防拆名与合成卡保护。
  const peopleList = session.people?.people ?? [];
  let fullWhitelist = peopleList.flatMap((p) => [p.name, ...p.aliases]);
  const synthesizedNames: string[] = [];
  let chars: ExtractedCharacterInfo[] = [];
  const baseId = sessionProfile(session, null).baseId;
  if (baseId !== null) {
    onStage?.("extracting");
    try {
      const profileMap = new Map<string, ExistingCharacterBrief>();
      for (const p of peopleList) {
        if (!p.name) continue;
        const bits = [p.identity, p.want ? `想要：${p.want}` : "", p.redLine ? `底线：${p.redLine}` : ""].filter(Boolean);
        profileMap.set(p.name, {
          name: p.name,
          aliases: p.aliases,
          summary: bits.join("；"),
        });
      }
      try {
        const boundCards = await loadSessionCharacterCards(session.id);
        for (const c of boundCards) {
          if (!c.name) continue;
          let triggers: string[] = [];
          try {
            const parsed = JSON.parse(c.triggerWords || "[]");
            if (Array.isArray(parsed)) triggers = parsed.filter((x): x is string => typeof x === "string" && x !== c.name);
          } catch {}
          if (c.origin === "synthesized") {
            synthesizedNames.push(c.name, ...triggers);
          }
          const prev = profileMap.get(c.name);
          const cardSummary = (c.description || c.systemPrompt || "").replace(/\s+/g, " ").trim().slice(0, 90);
          profileMap.set(c.name, {
            name: c.name,
            aliases: [...new Set([...(prev?.aliases ?? []), ...triggers])],
            summary: prev?.summary || cardSummary,
            origin: c.origin === "synthesized" || c.origin === "extracted" ? c.origin : null,
          });
        }
      } catch {
        // 单测或离线环境无 DB 时降级只用人物表摘要
      }
      const existingProfiles = [...profileMap.values()];
      fullWhitelist = [...new Set([...fullWhitelist, ...existingProfiles.flatMap((p) => [p.name, ...(p.aliases ?? [])])])];
      chars = await extractCharacters({
        messages: effectiveWindow,
        playerCharacterName: ctx.playerCharacterName,
        worldBookName: ctx.worldBookName,
        whitelist: fullWhitelist,
        existingProfiles,
        provider,
        signal,
      });
    } catch (e) {
      if (isAbort(e)) throw e;
      console.warn("[compress] character extraction failed, continuing with archive only:", e);
      chars = [];
    }
  }

  // 第 2 步：生成剧情档案（注入上卷档案衔接）+ 提取会话临时世界条目（复用同一窗口文本）。
  // 两者并行（同一 windowText，互不依赖），降低串行 3 次 LLM 调用的超时风险。
  // 条目提取失败不阻塞压缩（与角色提取同模式）；仅在冒险会话提取（空白会话不关联世界设定）
  onStage?.("summarizing");
  const windowText = buildSummaryWindowText(effectiveWindow);
  const parent = session.parentId
    ? useSessionStore.getState().sessions.find((s) => s.id === session.parentId)
    : undefined;
  // 优先用当前卷自带的继承档案（即便父卷被删/分支也不断层），缺失再回落父卷档案
  const priorArchive = session.archive || parent?.archive;
  let archive: string;
  let sessionEntries: SessionEntry[] | undefined;
  // N4b/B1：卷号取当前卷；已到收束阶段（arcResolved 推进的 resolve）才写真实结局，否则「未完」
  const volumeNo = session.chainIndex ?? 1;
  const resolved = normalizePacing(session.pacing, { volume: volumeNo }).phase === "resolve";
  let volumeRecord: StoryArcVolume = parseArchiveWithVolume("", { no: volumeNo, resolved }).volume;
  try {
    const [a, entries] = await Promise.all([
      generateArchive(buildSummaryWindowChunks(effectiveWindow), session.title, priorArchive, provider, { no: volumeNo, resolved }, signal),
      baseId !== null
        ? extractSessionEntries({
            windowText,
            existing: session.sessionEntries,
            provider,
            signal,
          }).catch((e) => {
            if (isAbort(e)) throw e;
            console.warn("[compress] session entries extraction failed, continuing:", e);
            return [] as SessionEntry[];
          })
        : Promise.resolve([] as SessionEntry[]),
    ]);
    archive = a.archive;
    volumeRecord = a.volume;
    sessionEntries = mergeSessionEntries(session.sessionEntries, entries);
  } catch (e) {
    // 任一步中止（用户停止/超时）向上传播；其余失败已各自兜底，不会走到这里
    if (isAbort(e)) throw e;
    console.warn("[compress] archive/entries stage failed:", e);
    throw e;
  }

  // 第 3 步：原卷关键词索引（索引里的 messageId 属于原卷，因此必须回写到原卷 session 上，
  // 续集读取 parent.contextIndex 时才能与 parentMessages 对上号；同时纳入人物表与绑卡姓名/别名防漏人）
  const contextIndex = buildContextIndex(chars, effectiveWindow, fullWhitelist);

  // 第 4 步：创建续集会话（复制基线卡 + 继承临时条目）+ 在续集上保存提取 + 锁定原会话（原子：失败回滚）
  // 用户已停止时不要创建续集（否则会留下永远打不开的空续集）
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
  const ss = useSessionStore.getState();
  let continuationId = "";
  try {
    // N4b/B1：本卷记录先并进故事链，续集通过 storyArc 继承（含这一卷）
    const storyArc = appendVolume(session.storyArc, volumeRecord);
    // N4c：新卷在卷纲回来之前按「没有卷纲」走，不能继承上一卷的 current
    const inheritedArc = { volumes: storyArc.volumes, current: undefined };
    const created = await ss.createContinuationSession(session, { archive, contextIndex: "", sessionEntries, storyArc: inheritedArc });
    continuationId = created.id;
    const charactersSaved = chars.length > 0
      ? await saveExtractedCharacters(chars, continuationId, ctx.worldBookId)
      : 0;
    // N4b/B2 + R44：提取卡的心思并进续集人物表（合成卡只补空不覆写，普通角色非空更新、空值不覆盖）
    if (chars.length > 0) {
      const cont = useSessionStore.getState().sessions.find((s) => s.id === continuationId);
      if (cont?.people) {
        const merged = applyCardThoughts(cont.people, chars, { volume: volumeNo, protectedNames: synthesizedNames });
        if (merged.filled.length > 0) {
          ss.setSessionPeople(continuationId, merged.state);
          console.log("[compress] 提取卡更新心思：", merged.filled.join("、"));
        }
      }
    }
    // 角色状态迁移：续集里的卡是复制出来的新 id，不搬状态就会全部清零
    if (created.cardIdMap.length > 0) {
      try {
        await copyCharacterStates(session.id, continuationId, created.cardIdMap);
      } catch (e) {
        // 状态丢失不影响续集可用，只记录
        console.warn("[compress] copy character states failed:", e);
      }
    }
    // 关键同步：createContinuationSession 已先切到 continuationId，这里补发事件通知 useChat 热重载
    // 刚写好的提取卡与迁移后的角色状态，避免续集第 1 轮（forceAll）拿到竞态前的旧缓存；并刷新角色库 store。
    if (typeof globalThis.dispatchEvent === "function" && typeof CustomEvent === "function") {
      globalThis.dispatchEvent(new CustomEvent("narra:cast-updated", { detail: { sessionId: continuationId } }));
    }
    void useCharacterStore.getState().loadFromDb().catch(() => {});
    await ss.lockSession(session.id);
    // 全部写库步骤成功后再回写原卷（补档案快照 + 记录摘要断点 + 原卷关键词索引）
    await ss.backfillSourceArchive(session.id, archive, effectiveWindow[effectiveWindow.length - 1]?.id, contextIndex);
    // 卷记录也回写原卷（原卷只读，但卷记录属于整条故事链的历史）
    ss.setSessionStoryArc(session.id, storyArc);
    // N4c/C1：续集建好后后台生成下一卷卷纲；不挡玩家进续集，没回来前按「没有卷纲」走
    void requestVolumePlan(continuationId, { mode: "next" }).catch((e) =>
      console.warn("[compress] 卷纲生成失败（不影响续集）：", e),
    );
    return {
      ok: true,
      charactersSaved,
      windowCount: effectiveWindow.length,
      keptCount: kept.length,
      estimatedTokens,
      continuationSessionId: continuationId,
    };
  } catch (e) {
    if (isAbort(e)) throw e;
    console.warn("[compress] continuation creation failed, rolling back:", e);
    if (continuationId) {
      await bg(hardDeleteSession(continuationId), "contextCompress:rollbackDeleteContinuation");
      // 同步回滚内存：新建的续集会由 createContinuationSession 插入 store 并切为 active
      ss.removeLocal(continuationId, session.id);
    }
    return {
      ok: false,
      reason: "整理失败（续集会话创建异常），已回滚，原会话未改动",
      charactersSaved: 0,
      windowCount: effectiveWindow.length,
      keptCount: kept.length,
      estimatedTokens,
    };
  }
}

/* ---------- 上层编排：手动/自动触发、锁、超时 ---------- */

let compressAbort: AbortController | null = null;
/** 压缩完成 → 待强制注入角色卡（会话级一次性标志，消费即清除） */
const _pendingForceInject = new Set<string>();

/** 压缩完成后标记（下次发送 forceAll 注入角色卡） */
export function markCompressDone(sessionId: string) {
  _pendingForceInject.add(sessionId);
}

export function isPostCompress(sessionId: string): boolean {
  if (!_pendingForceInject.has(sessionId)) return false;
  _pendingForceInject.delete(sessionId);
  return true;
}

/** 中止当前压缩（停止按钮） */
export function stopCompress() {
  compressAbort?.abort();
}

/** N4a：提示条文案（按来由区分；同时满足多条只取最后一条） */
export const COMPRESS_HINT_TEXT: Record<CompressHintKind, string> = {
  arc: "这一卷可以收尾了，要整理成新的一卷吗？",
  long: "这一卷已经很长了，要整理成新的一卷吗？",
  full: "上下文快满了，再写下去 AI 会开始忘记前面的事。要整理成新的一卷吗？",
};

/** N4a：没有可整理内容（最近的轮次都要保留）时的提示 */
export const COMPRESS_EMPTY_TEXT = "最近几轮都要保留，再写几轮再整理";

/** N4e/R56：已有整理在跑时的统一提示（不再静默丢弃点击/发送） */
export const COMPRESS_BUSY_TEXT = "正在整理上一次，请稍等";

/** 窗口占用达到这个百分比就提示整理（A2 第三条） */
const COMPRESS_FULL_PCT = 80;

/**
 * N4a：当前该出哪条整理提示（不出返回 null）。
 * 优先级从高到低：窗口占用 ≥ 80% > p ≥ 1.0 > 收束阶段（arcResolved 已把阶段推进到 resolve）。
 * 前两条被玩家拒绝过就不再出；窗口那条只走冷却，由 maybePromptCompress 判断。
 */
export function compressHintFor(
  session: Session,
  messages: Message[],
  windowTokens: number = getContextWindowTokens(),
  opts: { fullCooled?: boolean } = {},
): CompressHintKind | null {
  const pacing = normalizePacing(session.pacing, { volume: session.chainIndex ?? 1 });
  const win = windowTokens > 0 ? windowTokens : 32_000;
  const pct = (estimateOccupancyTokens(session, messages) / win) * 100;
  // N4b/B0：「快满了」在冷却中时跳过这一条，继续判下面两条，而不是整条提示都不出
  if (pct >= COMPRESS_FULL_PCT && !opts.fullCooled) return "full";
  const budget = pacing.budget > 0 ? pacing.budget : volumeBudget(win);
  const p = volumeProgress(estimateHistoryTokens(messages), budget);
  const declined = pacing.hintsDeclined ?? [];
  if (p >= 1.0 && !declined.includes("long")) return "long";
  if (pacing.phase === "resolve" && !declined.includes("arc")) return "arc";
  return null;
}

/**
 * 长故事检查（N4a：只提示、不自动整理，也不拦截发送）：
 * - autoCompress = off：什么都不做，顺手清掉本会话的提示条；
 * - 其余情况按 compressHintFor 挑一条提示挂到 state；
 * - 只有「正在整理」才返回 true（表示本次不要发送）。
 */
export function maybePromptCompress(sessionId: string, messages: Message[]): boolean {
  const ui = useUIStore.getState();
  if (ui.compressing) {
    ui.notify(COMPRESS_BUSY_TEXT);
    return true;
  }
  const ss = useSessionStore.getState();
  const session = ss.sessions.find((x) => x.id === sessionId);
  if (!session) return false;
  if (session.locked) return false;

  const clearOwnHint = () => {
    if (useUIStore.getState().longStoryHint?.sessionId === sessionId) ui.setLongStoryHint(null);
  };
  if (ui.autoCompress === "off") {
    clearOwnHint();
    return false;
  }

  const cooled = Date.now() - ui.lastCompressDeclineAt < REMIND_COOLDOWN_MS;
  const kind = compressHintFor(session, messages, undefined, { fullCooled: cooled });
  if (!kind) {
    clearOwnHint();
    return false;
  }
  // 窗口那条只是提醒「快满了」，点过「以后再说」冷却期内不再打扰（冷却由 fullCooled 跳过，另外两条被拒绝后本卷不再出）
  if (ui.longStoryHint?.sessionId !== sessionId || ui.longStoryHint.kind !== kind) {
    ui.setLongStoryHint({ sessionId, kind });
  }
  return false;
}

/** N4a：玩家拒绝提示（前两条记进本卷 hintsDeclined，窗口那条走冷却） */
export function declineCompressHint(sessionId: string, kind: CompressHintKind) {
  const ui = useUIStore.getState();
  if (ui.longStoryHint?.sessionId === sessionId) ui.setLongStoryHint(null);
  if (kind === "full") {
    ui.markCompressDeclined();
    return;
  }
  const ss = useSessionStore.getState();
  const session = ss.sessions.find((s) => s.id === sessionId);
  if (!session) return;
  const pacing = normalizePacing(session.pacing, { volume: session.chainIndex ?? 1 });
  if (pacing.hintsDeclined.includes(kind)) return;
  ss.setSessionPacing(sessionId, { ...pacing, hintsDeclined: [...pacing.hintsDeclined, kind] });
}

function failedCompress(reason: string): CompressResult {
  return { ok: false, reason, charactersSaved: 0, windowCount: 0, keptCount: 0, estimatedTokens: 0 };
}

/** 加载消息加超时：SQLite/IPC 卡住时不能把「正在整理」永远挂住（N4e/R56）。 */
const LOAD_MESSAGES_TIMEOUT_MS = 20_000;
async function loadMessagesForCompress(sessionId: string): Promise<Message[]> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      loadMessages(sessionId),
      new Promise<Message[]>((_, reject) => {
        timer = setTimeout(
          () => reject(new DOMException("加载会话超时", "TimeoutError")),
          LOAD_MESSAGES_TIMEOUT_MS,
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * 压缩任务的统一锁与兜底（N4e/R56）：
 * - 已在整理时不再静默返回，明确提示「正在整理上一次」；
 * - 任何分支（成功/失败/超时/中止/抛错）都在 finally 复位 compressing；
 * - 失败一定有 toast，调用方不需要看返回值。
 */
export async function runCompressionJob(job: () => Promise<CompressResult>): Promise<CompressResult> {
  const ui = useUIStore.getState();
  if (ui.compressing) {
    ui.notify(COMPRESS_BUSY_TEXT);
    return failedCompress("正在整理上一次");
  }
  ui.setCompressing(true);
  ui.setCompressStage("extracting");
  try {
    return await job();
  } catch (e) {
    // 顺序不能反：超时也是 AbortError 的一种表现，先认 TimeoutError
    if (e instanceof Error && e.name === "TimeoutError") {
      console.warn("[compress] timed out:", e);
      ui.notify("整理超时，已中止（未保存任何变更）。手机弱网下整理可能需要较长时间，可稍后重试");
      return failedCompress("整理超时");
    }
    if (isAbort(e)) {
      console.warn("[compress] aborted:", e);
      ui.notify("已取消整理");
      return failedCompress("已取消");
    }
    console.warn("[compress] failed:", e);
    const detail = (e instanceof Error ? e.message : String(e)).slice(0, 120);
    ui.notify(`整理失败：${detail || "未知错误"}（未保存任何变更，可重试）`);
    return failedCompress("整理失败");
  } finally {
    if (compressAbort) compressAbort = null;
    useUIStore.getState().setCompressing(false);
    useUIStore.getState().setCompressStage("");
  }
}

/** 执行压缩（手动按钮 / 自动确认后）。targetSessionId 优先于当前活跃会话，避免弹窗期间切会话压缩错对象。 */
export async function runCompression(targetSessionId?: string): Promise<CompressResult> {
  return runCompressionJob(async () => {
    const ui = useUIStore.getState();

    // 模型服务检查（与发送拦截一致）
    const ps = useProviderStore.getState();
    const provider = ps.providers.find((p) => p.id === ps.activeProviderId);
    if (!provider || !provider.baseUrl || !provider.apiKey || !ps.activeModel) {
      // 规范 UI2-4：简洁模式下“未配置服务”走统一引导弹窗，其余维持 toast
      surfaceAiBlocker("未配置可用的模型服务，请先在设置中配置");
      return failedCompress("未配置模型服务");
    }
    if (ps.enabledProviders[provider.id] === false) {
      surfaceAiBlocker("当前模型服务已停用，请在设置中启用");
      return failedCompress("模型服务已停用");
    }

    const targetId = targetSessionId ?? useSessionStore.getState().activeId;
    if (targetId) await ensureSessionHydrated(targetId);
    const ss = useSessionStore.getState();
    const session = ss.sessions.find((x) => x.id === targetId);
    if (!session) {
      ui.notify("没有可整理的会话");
      return failedCompress("无活跃会话");
    }

    // 锁定会话不可再整理：手动入口此前绕过了 maybePromptCompress 的锁定拦截，
    // 会对已锁定卷再次生成 parentId/chainIndex 相同的重复续集
    if (session.locked) {
      ui.notify("该会话已锁定只读，无法再整理；请切换到续集会话继续");
      return failedCompress("会话已锁定");
    }

    let messages: Message[] = [];
    try {
      messages = await loadMessagesForCompress(session.id);
    } catch (e) {
      if (e instanceof Error && e.name === "TimeoutError") throw e;
      console.error("[compress] loadMessages failed:", e);
      ui.notify("加载会话失败，无法整理");
      return failedCompress("加载会话失败");
    }
    if (messages.length === 0) {
      ui.notify("该会话还没有消息，无需整理");
      return failedCompress("会话无消息");
    }

    const ws = useWorldStore.getState();
    // 超时预算 = map 分块轮数 + 串行的角色提取与档案归并两段（只按分块数放大时，
    // 单块会话 90 秒预算覆盖不了最坏 3 次串行调用，弱网必然提前超时）
    const cutForTimeout = session.lastSummarizedMessageId
      ? messages.findIndex((m) => m.id === session.lastSummarizedMessageId)
      : -1;
    const allForTimeout = cutForTimeout >= 0 ? messages.slice(cutForTimeout + 1) : messages;
    const plannedChunks = Math.max(1, buildSummaryWindowChunks(allForTimeout).length);
    const chunkRounds = Math.max(1, Math.ceil(plannedChunks / COMPRESS_CONCURRENCY));
    const timeoutMs = COMPRESS_TIMEOUT_MS * (chunkRounds + COMPRESS_EXTRA_SERIAL_STAGES);

    const ac = new AbortController();
    compressAbort = ac;
    let timedOut = false;
    const timer: ReturnType<typeof setTimeout> = setTimeout(() => {
      timedOut = true;
      ac.abort(new DOMException("整理超时", "TimeoutError"));
    }, timeoutMs);
    try {
      let result: CompressResult;
      try {
        result = await compressSession({
          session,
          messages,
          playerCharacterName: useUIStore.getState().selectedCharacterName ?? undefined,
          worldBookName: useUIStore.getState().selectedWorldName ?? undefined,
          worldBookId:
            bookForSession(sessionProfile(session, ws.activeBook?.id ?? null), ws.books, ws.activeBook)?.id ?? null,
          provider: {
            model: ps.activeModel,
            baseUrl: provider.baseUrl,
            apiKey: provider.apiKey,
            type: provider.type,
            protocol: provider.protocol,
            thinkingParam: provider.thinkingParam,
          },
          signal: ac.signal,
          onStage: (stage) => useUIStore.getState().setCompressStage(stage),
        });
      } catch (e) {
        // 有些 fetch 实现只会抛 AbortError，用计时器标记补回超时语义
        if (timedOut) throw new DOMException("整理超时", "TimeoutError");
        throw e;
      }
      if (result.ok) {
        const contId = result.continuationSessionId ?? session.id;
        markCompressDone(contId);
        // 整理完成后收起"故事很长了"提示条
        useUIStore.getState().setLongStoryHint(null);
        const cont = useSessionStore.getState().sessions.find((s) => s.id === contId);
        ui.notify(
          `整理完成：已新建续集会话（第 ${cont?.chainIndex ?? 1} 卷），记住 ${result.charactersSaved} 位角色；原会话已锁定只读，可创建分支继续`
        );
      } else {
        // A3：窗口为空（最近几轮都要保留）时不能静默失败，也不收掉提示条
        if (result.reason && result.reason.includes("没有可整理的内容")) {
          ui.notify(COMPRESS_EMPTY_TEXT);
          const cur = useSessionStore.getState().sessions.find((s) => s.id === session.id);
          const kind = cur ? compressHintFor(cur, messages) : null;
          if (cur && kind) useUIStore.getState().setLongStoryHint({ sessionId: cur.id, kind });
        } else {
          ui.notify(result.reason || "整理失败，请重试");
        }
      }
      return result;
    } finally {
      if (timer) clearTimeout(timer);
      if (compressAbort === ac) compressAbort = null;
    }
  });
}
