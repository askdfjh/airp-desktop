import { useCallback } from "react";
import type { Message, ProviderConfig, WorldBook } from "@/types";
import type { LoadedExtractedCard } from "@/lib/characterExtract";
import { resolveStatePack, type StageState } from "@/lib/randomness/stageState";
import type { CastPackId } from "@/lib/randomness/castPacks";
import { bookForSession, sessionProfile } from "@/lib/sessionProfile";
import { parseSceneAnalysis } from "@/lib/sceneAnalyzer";
import { estimateHistoryTokens } from "@/services/contextCompress";
import { modelCaps } from "@/lib/modelCaps";
import { normalizePacing, volumeBudget, volumeProgress } from "@/lib/pacing";
import { beginTurn, type DirectorAwayEvent, type DirectorCastCandidate } from "@/lib/director";
import { filterEntriesByWorldScopes, resolveActiveWorldScopes } from "@/lib/worldBookEngine";
import { requestVolumePlan } from "@/services/volumePlan";
import { splitCastNames, splitCastPersons, isGenericName } from "@/lib/castWatch";
import {
  collectPeople,
  isMainPerson,
  normalizePeople,
  personScore,
  pickComplianceCard,
  trackExtras,
  updateToward,
} from "@/lib/people";
import { recoverAwayPeople } from "@/lib/bond";
import type { NpcOriginLayer } from "@/lib/randomness/npcVoiceLayer";
import { useSessionStore } from "@/stores/sessionStore";
import { useUIStore } from "@/stores/uiStore";
import { cardIdentity } from "./chatTools";

interface PacingAndPeopleArgs {
  messagesRef: { current: Message[] };
  pendingBeatRef: { current: { sessionId: string; card?: string } | null };
  stageStateRef: { current: StageState | null };
  antiRepeatRef: { current: boolean };
  activeProvider: ProviderConfig | undefined;
  activeModel: string;
  activeWorldBook: WorldBook | null;
  worldBooks: WorldBook[];
  sessionCards: LoadedExtractedCard[];
}

/** 过滤规则书中的写作元指导条目（避免熟悉阶段把「现代都市背景」「情感基调」当场景事件派发） */
const META_WORLD_ENTRY_RE = /现代都市背景|情感基调|关系张力|恋爱设定|角色类型|文风|写作规范|写作指南/;

function inferPackFromGenre(genre?: string | null): CastPackId | undefined {
  if (!genre) return undefined;
  if (/恋爱|情感|言情|婚恋|甜宠/.test(genre)) return "romance";
  if (/日常|种田|经营|年代|校园|娱乐|职场|银发|乡土/.test(genre)) return "life";
  if (/末世|怪谈|悬疑|民俗|无限|克苏鲁/.test(genre)) return "thriller";
  return undefined;
}

function castSlotPriority(slot?: string): number {
  if (slot === "love_lead") return 100;
  if (slot === "confidant" || slot === "ex_or_rival" || slot === "ally" || slot === "rival" || slot === "team_partner") {
    return 60;
  }
  return slot ? 30 : 10;
}

export function usePacingAndPeople({
  messagesRef,
  pendingBeatRef,
  stageStateRef,
  antiRepeatRef,
  activeProvider,
  activeModel,
  activeWorldBook,
  worldBooks,
  sessionCards,
}: PacingAndPeopleArgs) {
  /**
   * 人物表（N2 第 1 节）：从这一轮的 cast 收人。
   * cast 里漏网的泛称由 castWatch 移进 extras（不进人物表、不参与让步统计）；
   * 泛称累计出现 2 次就由 promoteWatchedExtras 即时升格成「陌生档」占位（每轮最多 1 人）。
   */
  const collectScenePeople = useCallback(
    (
      sessionId: string,
      castNames: string[],
      extrasNames: string[],
      toward: Record<string, "yield" | "hold" | "none"> = {},
      origins: Record<string, NpcOriginLayer | undefined> = {},
    ) => {
      if (!useUIStore.getState().peopleOn) return;
      const ss = useSessionStore.getState();
      const session = ss.sessions.find((s) => s.id === sessionId);
      if (!session) return;
      const rounds = normalizePacing(session.pacing, { volume: session.chainIndex ?? 1 }).rounds;
      const turn = Math.max(1, rounds[rounds.length - 1]?.turn ?? 1);
      const state = normalizePeople(session.people);
      const cards = sessionCards.map((c) => ({ name: c.name, identity: cardIdentity(c) }));
      const whitelist = [
        ...state.people.map((p) => p.name),
        ...state.people.flatMap((p) => p.aliases),
        ...cards.map((c) => c.name),
      ];
      const split = splitCastPersons(castNames, extrasNames, { whitelist });
      const tracked = trackExtras(state.extraWatch, split.extras, turn);
      // 角色池/卷纲已标定主要角色（role="main"）；临场新出场人物标为 minor，不再把泛称路人强行升格进人物表
      const collected = collectPeople(state.people, split.names, turn, { cards, dropped: state.dropped, origins });
      // N2 第 3 节：记下每个人这一段的姿态（让步检测用）
      const withToward = collected.people.map((p) =>
        updateToward(p, toward[p.name] ?? p.aliases.map((a) => toward[a]).find((t) => Boolean(t))),
      );
      const watchChanged = JSON.stringify(tracked.watch) !== JSON.stringify(state.extraWatch ?? {});
      if (
        collected.added.length === 0 &&
        !watchChanged &&
        JSON.stringify(withToward) === JSON.stringify(state.people)
      )
        return;
      ss.setSessionPeople(sessionId, { ...state, people: withToward, extraWatch: tracked.watch });
      if (collected.added.length > 0) {
        console.log(`[people] 第 ${turn} 轮收人：${collected.added.map((p) => `${p.name}(${p.role ?? "minor"})`).join("、")}`);
      }
    },
    [sessionCards],
  );

  /**
   * 叙事节奏（N1）：本轮开场先算阶段/目标/节拍卡。
   * 只读已经回来的场景分析（不等后台），发送不被阻塞；节奏状态写库在后台。
   */
  const runPacingTurn = useCallback(
    (sessionId: string) => {
      pendingBeatRef.current = null;
      const ui = useUIStore.getState();
      const session = useSessionStore.getState().sessions.find((s) => s.id === sessionId);
      if (!session || !ui.pacingOn) return;
      const profile = sessionProfile(session, activeWorldBook?.id ?? null);
      // 节奏靠场景分析的报告，排版关掉 / 执行模型关掉时没有紧张度可用
      if (!profile.format || ui.formatModel.mode === "off") return;
      if (!activeProvider || !activeModel) return;
      const budget = volumeBudget(modelCaps(activeProvider, activeModel).contextWindow);
      // 本卷进度只算正文：注入（规则书 / 档案 / 摘要）随卷数增长，算进来会让新卷一开局 p 就虚高
      const used = estimateHistoryTokens(messagesRef.current);
      const p = volumeProgress(used, budget);
      const state = normalizePacing(session.pacing, { volume: session.chainIndex ?? 1 });
      // 轮次以节奏状态自己记的为准：不受 messagesRef 是否已同步到最新一条的影响
      const turn = Math.max(1, (state.rounds[state.rounds.length - 1]?.turn ?? 0) + 1);
      // 上一条场景分析的出场人数：判断「同屏太多人」（第 1 轮不看开局那一堆人）
      let lastCastCount = 0;
      let lastCastNames: string[] = [];
      if (state.rounds.length > 0) {
        for (let i = messagesRef.current.length - 1; i >= 0; i--) {
          const sa = messagesRef.current[i]?.sceneAnalysis;
          if (!sa) continue;
          const parsed = parseSceneAnalysis(sa);
          // R11：人数按 cast[]（有名字的人）算；characters 里混着「窗口工作人员」这类路人描述，
          // 只在没有 cast 的旧数据上兜底。
          // N2 第 0 节：cast 里漏网的泛称也不算人（在里的是人物表/角色卡名单，白名单放行）。
          const peopleState = normalizePeople(session.people);
          const whitelist = [
            ...peopleState.people.map((p) => p.name),
            ...peopleState.people.flatMap((p) => p.aliases),
            ...sessionCards.map((c) => c.name),
          ];
          const castNames = (parsed?.cast ?? [])
            .map((c) => (c?.name ?? "").trim())
            .filter((n) => n && n !== "你" && n !== "我" && n !== "主角")
            .filter((n) => !isGenericName(n, whitelist));
          lastCastCount = castNames.length > 0 ? castNames.length : splitCastNames(parsed?.characters).length;
          lastCastNames = castNames;
          break;
        }
      }
      const castPack = stageStateRef.current
        ? resolveStatePack(stageStateRef.current)
        : inferPackFromGenre(session.genre);
      // 回避冷却到期恢复 + N2 第 3 节让步检测
      let compliance: { name: string; card: string } | undefined;
      let awayEvents: DirectorAwayEvent[] | undefined;
      if (ui.peopleOn) {
        let peopleState = normalizePeople(session.people);
        const recovered = recoverAwayPeople(peopleState, turn);
        if (recovered.state !== peopleState) {
          peopleState = recovered.state;
          useSessionStore.getState().setSessionPeople(sessionId, peopleState);
          if (recovered.returned.length > 0) {
            console.log(`[people] 第 ${turn} 轮回避冷却结束：${recovered.returned.join("、")}`);
          }
        }
        const newlyAvoiding = peopleState.people.filter(
          (p) =>
            typeof p.awayUntilTurn === "number" &&
            p.awayUntilTurn >= turn &&
            lastCastNames.includes(p.name),
        );
        if (newlyAvoiding.length > 0) {
          awayEvents = newlyAvoiding.map((p) => ({
            name: p.name,
            reason: p.awayReason,
            solo: lastCastNames.length <= 1,
          }));
        }
        if (peopleState.people.length > 0 && lastCastNames.length > 0) {
          const picked = pickComplianceCard(peopleState.people, lastCastNames, turn, undefined, { castPack });
          if (JSON.stringify(picked.people) !== JSON.stringify(peopleState.people)) {
            useSessionStore.getState().setSessionPeople(sessionId, { ...peopleState, people: picked.people });
          }
          if (picked.card && picked.target) compliance = { name: picked.target, card: picked.card };
        }
      }
      const book = bookForSession(profile, worldBooks, activeWorldBook);
      const activeScopes = book
        ? resolveActiveWorldScopes(book, {
            systemPrompt: session.systemPrompt,
            archive: session.archive,
            contextSummary: session.contextSummary,
            historyTexts: messagesRef.current
              .filter((m) => m.role !== "system" && !m.error && m.content)
              .map((m) => m.content),
          })
        : {};
      const scopedEntries = book
        ? filterEntriesByWorldScopes(book.entries, activeScopes, { excludeUnresolvedExclusive: true })
        : [];
      // 熟悉阶段铺世界只选非恒定、非元指导的具体事件/地点条目，避免把常驻大背景当节拍卡派发
      const entries = scopedEntries
        .filter((e) => !e.constant && !META_WORLD_ENTRY_RE.test(`${e.category} ${e.title}`))
        .map((e) => ({ id: e.id, title: e.title, content: e.content }));
      const peopleForPulse = normalizePeople(
        useSessionStore.getState().sessions.find((s) => s.id === sessionId)?.people ?? session.people,
      );
      const seenSet = new Set(state.seenNames);
      const castCandidates: DirectorCastCandidate[] = [];
      for (const p of [...peopleForPulse.people]
        .filter((x) => isMainPerson(x))
        .sort((a, b) => castSlotPriority(b.slot) - castSlotPriority(a.slot))) {
        if (!p.name || seenSet.has(p.name) || (!p.identity && !p.want)) continue;
        castCandidates.push({ name: p.name, identity: p.identity, want: p.want, slot: p.slot });
      }
      for (const c of sessionCards) {
        if (!c.name || seenSet.has(c.name) || castCandidates.some((x) => x.name === c.name)) continue;
        castCandidates.push({ name: c.name, identity: cardIdentity(c) });
      }
      const engaged = peopleForPulse.people.some(
        (p) => isMainPerson(p) && p.lastSeenTurn > 0 && personScore(p) >= 40,
      );
      const stageSummary = stageStateRef.current
        ? {
            label: stageStateRef.current.stageLabel,
            currency: stageStateRef.current.currency,
            tightestPressure: stageStateRef.current.pressureNotes?.[0],
          }
        : undefined;
      const result = beginTurn(state, {
        p,
        turn,
        budget,
        antiRepeat: antiRepeatRef.current,
        worldEntries: entries,
        lastCastCount,
        castNames: lastCastNames,
        castCandidates,
        stageSummary,
        compliance,
        awayEvents,
        castPack,
        engaged,
        plan: session.storyArc?.current,
      });
      // N4c/C1：第 1 卷没有卷纲时，熟悉阶段结束这一轮补跑一次（用开局简报 + 已写正文）
      if (!session.storyArc?.current && state.phase === "familiar" && result.phase === "rise" && (session.chainIndex ?? 1) === 1) {
        const recent = messagesRef.current.slice(-6).map((m) => m.content).join("\n");
        void requestVolumePlan(sessionId, { mode: "first", recent }).catch((e) =>
          console.warn("[volumePlan] 第 1 卷补写失败：", e),
        );
      }
      useSessionStore.getState().setSessionPacing(sessionId, result.state);
      pendingBeatRef.current = { sessionId, card: result.card };
      console.log(
        `[pacing] 第 ${turn} 轮 · ${result.phase} · 目标 ${result.target} / 实际 ${result.actual} · ` +
          `${result.card ? `节拍卡「${result.card}」` : "无节拍卡"}（${result.reason}）`,
      );
    },
    [activeProvider, activeModel, activeWorldBook, worldBooks, sessionCards, messagesRef, pendingBeatRef, stageStateRef, antiRepeatRef],
  );
  return { collectScenePeople, runPacingTurn };
}

