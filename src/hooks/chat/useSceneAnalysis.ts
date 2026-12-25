import { useCallback, useState } from "react";
import type { Message } from "@/types";
import type { LoadedExtractedCard } from "@/lib/characterExtract";
import { analyzeScene, parseSceneAnalysis, buildAnalyzePrompt, type AnalyzeSuggestionContext } from "@/lib/sceneAnalyzer";
import { estimateTokens } from "@/lib/characterExtract";
import { logError } from "@/lib/appLog";
import { isMainPerson, normalizePeople, setProtagonistArchive, tierOf } from "@/lib/people";
import { normalizeNpcOrigin, resolveStoryVoiceMode, type NpcOriginLayer } from "@/lib/randomness/npcVoiceLayer";
import { resolveStatePack, type StageState } from "@/lib/randomness/stageState";
import { splitCastPersons } from "@/lib/castWatch";
import { normalizePacing } from "@/lib/pacing";
import { decideOnArc } from "@/lib/arcWatch";
import { finishTurn } from "@/lib/director";
import { recordLandedOpening } from "@/lib/randomness/openingCooldownStore";
import { requestVolumePlan } from "@/services/volumePlan";
import { scheduleOnRelay } from "@/services/backgroundModel";
import { updateMessageSceneAnalysis, updateMessageTokenUsage } from "@/lib/db";
import { useProviderStore } from "@/stores/providerStore";
import { useSessionStore } from "@/stores/sessionStore";
import { useUIStore } from "@/stores/uiStore";
import { persistMessageWrite } from "./chatTools";

// 场景分析失败提示节流（模型服务不可用时避免每次回复都弹 toast）
let lastSceneFailNotifyAt = 0;

function inferPackFromGenre(genre?: string | null): AnalyzeSuggestionContext["castPack"] {
  if (!genre) return undefined;
  if (/恋爱|情感|言情|婚恋|甜宠/.test(genre)) return "romance";
  if (/日常|种田|经营|年代|校园|娱乐|职场|银发|乡土/.test(genre)) return "life";
  if (/末世|怪谈|悬疑|民俗|无限|克苏鲁/.test(genre)) return "thriller";
  return undefined;
}

interface SceneAnalysisArgs {
  messagesRef: { current: Message[] };
  stageStateRef: { current: StageState | null };
  isCurrentSession: (sessionId: string) => boolean;
  updateMessagesForSession: (sessionId: string, update: (prev: Message[]) => Message[]) => void;
  collectScenePeople: (
    sessionId: string,
    castNames: string[],
    extrasNames: string[],
    toward?: Record<string, "yield" | "hold" | "none">,
    origins?: Record<string, NpcOriginLayer | undefined>,
  ) => void;
  sessionCards: LoadedExtractedCard[];
}

export function useSceneAnalysis({
  messagesRef,
  stageStateRef,
  isCurrentSession,
  updateMessagesForSession,
  collectScenePeople,
  sessionCards,
}: SceneAnalysisArgs) {
  const [analysingScene, setAnalysingScene] = useState(false);

  const runSceneAnalysis = useCallback(async (
    sessionId: string,
    msgId: string,
    body: string,
    opts?: { beforeAnalyze?: () => Promise<void> },
  ) => {
    if (!isCurrentSession(sessionId)) return;
    const fm = useUIStore.getState().formatModel;
    if (fm?.mode === "off") return;
    const ps = useProviderStore.getState();
    let provider = ps.providers.find((p) => p.id === ps.activeProviderId);
    let model = ps.activeModel;
    // 指定了快速模型才视为「专用分析模型」：才生成幕后进展、才允许失败重试
    // auto：服务商配置了 fastModel（且在可用模型列表里）就用它；否则跟随正文模型
    let dedicated = false;
    if (fm?.mode === "custom") {
      const cp = ps.providers.find((p) => p.id === fm?.providerId);
      if (!cp || !fm?.model) return;
      provider = cp;
      model = fm.model;
      dedicated = true;
    } else if (fm?.mode === "auto") {
      const fast = provider?.fastModel;
      if (fast && provider && (provider.models.includes(fast) || fast === ps.activeModel)) {
        model = fast;
        dedicated = true;
      }
    }
    if (!provider || !model) return;

    // 当前章节名：最近一条带 sceneAnalysis 的消息
    let prevChapter: string | undefined;
    for (let i = messagesRef.current.length - 1; i >= 0; i--) {
      const sa = messagesRef.current[i]?.sceneAnalysis;
      if (sa) {
        const parsed = parseSceneAnalysis(sa);
        if (parsed?.chapterTitle) {
          prevChapter = parsed.chapterTitle;
          break;
        }
      }
    }

    setAnalysingScene(true);
    try {
      // 首幕需要先等角色池合成与首幕人物收编完成，再生成首轮推荐，确保首轮推荐与主要角色对齐
      if (opts?.beforeAnalyze) {
        try {
          await opts.beforeAnalyze();
        } catch (e) {
          console.warn("[sceneAnalyze] beforeAnalyze failed:", e);
        }
      }
      // 未配置专用快速模型时只生成推荐/章节等基础信息，不生成 hiddenProgress（省一半输出）
      const includeHidden = useUIStore.getState().hiddenProgressOn && dedicated;
      // 规范 UI3-6：会话标题还是默认值时，顺带让 AI 起一个故事书名
      const store = useSessionStore.getState();
      const sid = sessionId;
      if (!isCurrentSession(sid)) return;
      const sessionObj = store.sessions.find((s) => s.id === sid);
      const sessionTitle = sessionObj?.title ?? "";
      const isDefaultTitle = !sessionTitle || sessionTitle === "新冒险" || /^.+的冒险$/.test(sessionTitle);
      const existingPeople = normalizePeople(sessionObj?.people);
      const pacingObj = normalizePacing(sessionObj?.pacing, { volume: sessionObj?.chainIndex ?? 1 });
      const curTurn = Math.max(1, pacingObj.rounds[pacingObj.rounds.length - 1]?.turn ?? 1);
      const castPack = stageStateRef.current
        ? resolveStatePack(stageStateRef.current)
        : inferPackFromGenre(sessionObj?.genre);
      const activeMainPeople = [...existingPeople.people]
        .filter((p) => isMainPerson(p))
        .sort((a, b) => (b.lastSeenTurn ?? 0) - (a.lastSeenTurn ?? 0))
        .slice(0, 4)
        .map((p) => ({
          name: p.name,
          tier: tierOf(p),
          away: typeof p.awayUntilTurn === "number" && curTurn <= p.awayUntilTurn,
        }));
      const suggestionContext: AnalyzeSuggestionContext = {
        genre: sessionObj?.genre ?? undefined,
        castPack,
        activeMainPeople: activeMainPeople.length > 0 ? activeMainPeople : undefined,
        stuckRounds: pacingObj.stuckRounds,
      };
      const assistantCount = messagesRef.current.filter((m) => m.role === "assistant" && !m.error).length;
      const withProtagonist = !existingPeople.protagonist && assistantCount <= 1;
      const voiceMode = resolveStoryVoiceMode({
        genre: sessionObj?.genre,
        isInfinite: /无限流|本局副本随机落入/.test(sessionObj?.systemPrompt ?? ""),
        hooks: /穿越|穿书|系统|规则怪谈|怪谈/.test(sessionObj?.systemPrompt ?? "")
          ? [sessionObj?.systemPrompt ?? ""]
          : undefined,
      });
      const currentPlan = sessionObj?.storyArc?.current;
      const arcBrief = currentPlan
        ? { goal: currentPlan.goal, antagonist: currentPlan.antagonist.name, place: currentPlan.newPlace }
        : undefined;
      const analysisParams = {
        baseUrl: provider.baseUrl,
        apiKey: provider.apiKey,
        protocol: provider.protocol,
        body,
        currentChapterTitle: prevChapter,
        includeHiddenProgress: includeHidden,
        withTitle: isDefaultTitle,
        withArc: !!arcBrief,
        arc: arcBrief,
        withProtagonist,
        voiceMode,
        suggestionContext,
      };
      // auto 模式下快速模型是连接时自动选的；用户换掉正文模型后它可能已失效。
      // 快速模型失败时回落到当前正文模型，避免「换了模型，场景就不出」。
      const hasScene = (r: typeof result) =>
        !!r && (r.suggestions.length > 0 || Boolean(r.chapterTitle || r.location || r.characters));
      let { analysis: result, error: analyzeError } = await scheduleOnRelay(provider.baseUrl, () =>
        analyzeScene({
          ...analysisParams,
          model,
          retry: dedicated,
        }),
      );
      if (!hasScene(result) && fm?.mode === "auto" && model !== ps.activeModel) {
        const fallback = await scheduleOnRelay(provider.baseUrl, () =>
          analyzeScene({ ...analysisParams, model: ps.activeModel, retry: false }),
        );
        if (hasScene(fallback.analysis)) {
          console.warn(`[sceneAnalyze] 快速模型 ${model} 失败，已回落正文模型 ${ps.activeModel}`);
          result = fallback.analysis;
          analyzeError = undefined;
        } else if (fallback.error) {
          analyzeError = fallback.error;
        }
      }
      // 注意：正文请求结束后 runTurn 会立刻 releaseTurn 清空 busySessionRef，
      // 而场景分析是独立异步请求，此时通常还没返回；若在这里校验 busy，结果会被全部丢弃。
      // 只需要确认会话没被切走，结果按 msgId 回填即可。
      if (!isCurrentSession(sessionId)) return;
      const landedTitle = result?.storyTitle?.trim();
      if (result?.storyTitle && sid) {
        // 只在标题仍是默认值时写入（用户手动改过名就不覆盖）
        const current = useSessionStore.getState().sessions.find((s) => s.id === sid)?.title ?? "";
        const stillDefault = !current || current === "新冒险" || /^.+的冒险$/.test(current);
        if (stillDefault) {
          try {
            useSessionStore.getState().rename(sid, result.storyTitle);
          } catch (e) {
            console.warn("[useChat] 自动命名失败:", e);
          }
        }
        delete result.storyTitle;
      }
      if (result && (result.suggestions.length > 0 || result.chapterTitle || result.location || result.characters)) {
        // 首幕（标题原本为默认值）完成场景分析后，记录落地地点与主题到 14 天冷却历史
        if (isDefaultTitle) {
          const curForCooldown = useSessionStore.getState().sessions.find((s) => s.id === sid);
          const scope = curForCooldown?.genre || curForCooldown?.worldBookId || "";
          if (scope && (result.location || landedTitle)) {
            recordLandedOpening({ scope, location: result.location, title: landedTitle });
          }
        }
        const json = JSON.stringify(result);
        // 分析请求消耗并入该消息 tokenUsage（↑ 分析 prompt，↓ 分析输出）
        const prevUsage = messagesRef.current.find((m) => m.id === msgId)?.tokenUsage;
        const usage = {
          input: (prevUsage?.input ?? 0) + estimateTokens(buildAnalyzePrompt(body, prevChapter, includeHidden, isDefaultTitle, !!analysisParams.withArc, analysisParams.arc, withProtagonist, voiceMode, suggestionContext)),
          output: (prevUsage?.output ?? 0) + estimateTokens(json),
        };
        updateMessagesForSession(sessionId, (prev) => prev.map((m) => m.id === msgId ? { ...m, sceneAnalysis: json, tokenUsage: usage } : m));
        await persistMessageWrite(`message:${msgId}`, () => updateMessageSceneAnalysis(msgId, json), "useChat:saveSceneAnalysis");
        await persistMessageWrite(`message:${msgId}`, () => updateMessageTokenUsage(msgId, JSON.stringify(usage)), "useChat:saveTokenUsage");
        // 首幕主角档案动态回填：同步更新角色卡与仍打开着的主角提示框
        if (result.protagonist) {
          const curSession = useSessionStore.getState().sessions.find((s) => s.id === sessionId);
          if (curSession) {
            const nextPeople = setProtagonistArchive(normalizePeople(curSession.people), result.protagonist);
            useSessionStore.getState().setSessionPeople(sessionId, nextPeople);
          }
          const uiState = useUIStore.getState();
          if (uiState.pendingHeroIntro && uiState.pendingHeroIntro.sessionId === sessionId) {
            const bits = [
              result.protagonist.identity ? `身份：${result.protagonist.identity}` : "",
              result.protagonist.location ? `身处：${result.protagonist.location}` : "",
              result.protagonist.goal ? `目标：${result.protagonist.goal}` : "",
            ].filter(Boolean);
            if (bits.length > 0) {
              uiState.setPendingHeroIntro({
                ...uiState.pendingHeroIntro,
                premise: bits.join("；"),
              });
            }
          }
        }
        // 人物表（N2 第 1 节）：先按 cast/extras 口径过滤，再收人（路人只进 extras）
        const peopleBefore = normalizePeople(
          useSessionStore.getState().sessions.find((s) => s.id === sessionId)?.people,
        );
        const whitelist = [
          ...peopleBefore.people.map((p) => p.name),
          ...peopleBefore.people.flatMap((p) => p.aliases),
          ...sessionCards.map((c) => c.name),
        ];
        const split = splitCastPersons(
          (result.cast ?? []).map((c) => (c?.name ?? "").trim()),
          result.extras ?? [],
          { whitelist },
        );
        // 这一段的姿态（yield / hold / none）跟着名字一起记进人物（N2 第 3 节）
        const toward: Record<string, "yield" | "hold" | "none"> = {};
        const origins: Record<string, NpcOriginLayer | undefined> = {};
        for (const c of result.cast ?? []) {
          const name = (c?.name ?? "").trim();
          if (name && split.names.includes(name)) {
            toward[name] = c.toward ?? "none";
            if (voiceMode && c.origin) {
              const normOrigin = normalizeNpcOrigin(c.origin, voiceMode);
              if (normOrigin) origins[name] = normOrigin;
            }
          }
        }
        collectScenePeople(sessionId, split.names, split.extras, toward, origins);
        // 叙事节奏：把这一段的报告写进状态（紧张度 / 地点 / 出场人物 / 主线是否解决）
        // 只认「刚发出去那一轮」的报告：开局、重生分析、重复分析都不再改动节奏
        if (useUIStore.getState().pacingOn) {
          const ss = useSessionStore.getState();
          const cur = ss.sessions.find((s) => s.id === sessionId);
          if (cur) {
            const pacing = normalizePacing(cur.pacing, { volume: cur.chainIndex ?? 1 });
            const last = pacing.rounds[pacing.rounds.length - 1];
            if (last && last.tension === undefined) {
              // R50：模型初判 + 地点 / 玩家输入 / 对手本人三项本地证据，程序给最终 onArc
              const arc = cur.storyArc?.current ?? null;
              const playerInput =
                [...messagesRef.current].reverse().find((m) => m.role === "user")?.content ?? "";
              const decided = arc
                ? decideOnArc({
                    modelOnArc: result.onArc,
                    location: result.location,
                    playerInput,
                    castNames: split.names,
                    arc,
                  })
                : null;
              const finalOnArc = decided && decided.model !== undefined ? decided.onArc : undefined;
              const updated = finishTurn(pacing, {
                tension: result.tension,
                arcResolved: result.arcResolved,
                location: result.location,
                // 让步统计只算有名字的人（extras 里的路人不算）
                castNames: split.names,
                onArc: finalOnArc,
                onArcModel: decided?.model,
                arcHits: decided?.hits,
              });
              let final = updated;
              // N4c/C3：连续 12 轮偏离主线 → 以玩家现在做的事重排卷纲；每卷最多 2 次
              if (
                arc &&
                finalOnArc === false &&
                updated.offArcRounds >= 12 &&
                updated.offArcRounds % 12 === 0 &&
                updated.replans < 2
              ) {
                final = { ...updated, replans: updated.replans + 1 };
                const recent = messagesRef.current.slice(-10).map((m) => m.content).join("\n");
                void requestVolumePlan(sessionId, { mode: "replan", recent }).catch((e) =>
                  console.warn("[volumePlan] 重排失败，沿用旧卷纲：", e),
                );
              }
              ss.setSessionPacing(sessionId, final);
            }
          }
        }
      } else if (!result) {
        const now = Date.now();
        logError("useChat.runSceneAnalysis", "场景分析未产出结果", {
          model,
          provider: provider.baseUrl,
          reason: analyzeError ?? "模型未返回有效内容",
        });
        if (now - lastSceneFailNotifyAt > 60_000) {
          lastSceneFailNotifyAt = now;
          useUIStore.getState().notify(
            analyzeError
              ? `场景生成失败：${analyzeError}`
              : "场景生成失败：模型服务未返回结果，已跳过场景信息",
          );
        }
      }
    } finally {
      if (isCurrentSession(sessionId)) setAnalysingScene(false);
    }
  }, [isCurrentSession, updateMessagesForSession, collectScenePeople, sessionCards, messagesRef, stageStateRef]);
  return { analysingScene, runSceneAnalysis };
}

