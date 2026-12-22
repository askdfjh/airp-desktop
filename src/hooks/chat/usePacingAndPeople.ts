import { useCallback } from "react";
import type { Message, ProviderConfig, WorldBook } from "@/types";
import type { LoadedExtractedCard } from "@/lib/characterExtract";
import type { StageState } from "@/lib/randomness/stageState";
import { bookForSession, sessionProfile } from "@/lib/sessionProfile";
import { parseSceneAnalysis } from "@/lib/sceneAnalyzer";
import { estimateHistoryTokens } from "@/services/contextCompress";
import { modelCaps } from "@/lib/modelCaps";
import { normalizePacing, volumeBudget, volumeProgress } from "@/lib/pacing";
import { beginTurn } from "@/lib/director";
import { pickWorldEvent } from "@/lib/worldPulse";
import { filterEntriesByWorldScopes, resolveActiveWorldScopes } from "@/lib/worldBookEngine";
import { requestVolumePlan } from "@/services/volumePlan";
import { completeAgenda } from "@/lib/offstage";
import { splitCastNames, splitCastPersons, isGenericName } from "@/lib/castWatch";
import { collectPeople, normalizePeople, pickComplianceCard, promoteWatchedExtras, trackExtras, updateToward } from "@/lib/people";
import type { NpcOriginLayer } from "@/lib/randomness/npcVoiceLayer";
import { useSessionStore } from "@/stores/sessionStore";
import { useUIStore } from "@/stores/uiStore";
import { cardIdentity } from "./chatTools";

interface PacingAndPeopleArgs {
  messagesRef: { current: Message[] };
  pendingBeatRef: { current: { sessionId: string; card?: string } | null };
  pendingWorldEventRef: { current: { sessionId: string; line: string } | null };
  stageStateRef: { current: StageState | null };
  antiRepeatRef: { current: boolean };
  activeProvider: ProviderConfig | undefined;
  activeModel: string;
  activeWorldBook: WorldBook | null;
  worldBooks: WorldBook[];
  sessionCards: LoadedExtractedCard[];
}

export function usePacingAndPeople({
  messagesRef,
  pendingBeatRef,
  pendingWorldEventRef,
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
      const collected = collectPeople(state.people, split.names, turn, { cards, dropped: state.dropped, origins });
      // 阶段 B 卡点①：泛称出场满 2 次的这一轮就同步升格进人物表（每轮最多 1 人），
      // 不再等第 3/6/9 轮的模型起名，现代日常开局的【在场人物】因此从第 3 轮起就有内容。
      const promotedState = promoteWatchedExtras(
        { ...state, people: collected.people, extraWatch: tracked.watch },
        turn,
      );
      // N2 第 3 节：记下每个人这一段的姿态（让步检测用）
      const withToward = promotedState.people.map((p) =>
        updateToward(p, toward[p.name] ?? p.aliases.map((a) => toward[a]).find((t) => Boolean(t))),
      );
      const watchChanged = JSON.stringify(promotedState.extraWatch) !== JSON.stringify(state.extraWatch ?? {});
      if (
        collected.added.length === 0 &&
        promotedState.promoted.length === 0 &&
        !watchChanged &&
        JSON.stringify(withToward) === JSON.stringify(state.people)
      )
        return;
      ss.setSessionPeople(sessionId, { ...state, people: withToward, extraWatch: promotedState.extraWatch });
      if (collected.added.length > 0) {
        console.log(`[people] 第 ${turn} 轮收人：${collected.added.map((p) => p.name).join("、")}`);
      }
      if (promotedState.promoted.length > 0) {
        console.log(`[people] 第 ${turn} 轮泛称即时升格：${promotedState.promoted.join("、")}`);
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
      // N2 第 3 节：上一段一直在顺着主角的人，按概率点他一次「按自己的打算行事」
      let compliance: { name: string; card: string } | undefined;
      if (ui.peopleOn) {
        const peopleState = normalizePeople(session.people);
        if (peopleState.people.length > 0 && lastCastNames.length > 0) {
          const picked = pickComplianceCard(peopleState.people, lastCastNames, turn);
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
      const scopedBook = book ? { ...book, entries: scopedEntries } : null;
      const entries = scopedEntries.map((e) => ({ id: e.id, title: e.title, content: e.content }));
      const peopleForPulse = normalizePeople(session.people);
      const seenSet = new Set(state.seenNames);
      const castCandidates: Array<{ name: string; identity?: string; want?: string }> = [];
      for (const p of peopleForPulse.people) {
        if (!p.name || seenSet.has(p.name) || (!p.identity && !p.want)) continue;
        castCandidates.push({ name: p.name, identity: p.identity, want: p.want });
      }
      for (const c of sessionCards) {
        if (!c.name || seenSet.has(c.name) || castCandidates.some((x) => x.name === c.name)) continue;
        castCandidates.push({ name: c.name, identity: cardIdentity(c) });
      }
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
        plan: session.storyArc?.current,
      });
      // N4c/C1：第 1 卷没有卷纲时，熟悉阶段结束这一轮补跑一次（用开局简报 + 已写正文）
      if (!session.storyArc?.current && state.phase === "familiar" && result.phase === "rise" && (session.chainIndex ?? 1) === 1) {
        const recent = messagesRef.current.slice(-6).map((m) => m.content).join("\n");
        void requestVolumePlan(sessionId, { mode: "first", recent }).catch((e) =>
          console.warn("[volumePlan] 第 1 卷补写失败：", e),
        );
      }
      // 世界事件（N3）：和节拍卡同一轮算，来源按「浮出议程 → 局势 / 规则书轮流」
      const agendaForPulse = peopleForPulse.people
        .filter((person) => person.agenda)
        .map((person) => ({
          name: person.name,
          goal: person.agenda?.goal,
          move: person.agenda?.lastMove,
          surfaced: person.agenda?.surfaced,
        }));
      const actors = [
        ...[...peopleForPulse.people]
          .sort((a, b) => (b.lastSeenTurn ?? 0) - (a.lastSeenTurn ?? 0) || (b.want ? 1 : 0) - (a.want ? 1 : 0))
          .map((p) => p.name),
        ...sessionCards.map((c) => c.name),
      ].filter((name, idx, all) => !!name && all.indexOf(name) === idx);
      const recentText = [...messagesRef.current.slice(-2).map((m) => m.content)].join("\n");
      // N4c/C3：连续 6 轮偏离主线后，暂停对手议程推进，只按平淡 / 激烈规则调节奏
      const planPaused = !!session.storyArc?.current && result.state.offArcRounds >= 6;
      const pulse = pickWorldEvent({
        state: result.state,
        turn,
        phase: result.phase,
        flatRounds: result.state.flatRounds,
        hot: result.hot,
        // R33：只看开关——空白底座没有规则书，但局势 / 议程 / 风声照样能出事件
        enabled: ui.randomWorldEventOn,
        avoidNames: compliance ? [compliance.name] : [],
        castNames: lastCastNames,
        actors,
        location: result.state.recentLocations[result.state.recentLocations.length - 1] ?? "",
        recentText,
        agenda: planPaused ? [] : agendaForPulse,
        stage: stageStateRef.current,
        // 空白底座不传规则书（builder 也不再把 baseId 当注入条件）；互斥组按当前灾变分支过滤
        book: profile.baseId !== null ? scopedBook : null,
        rng: Math.random,
      });
      useSessionStore.getState().setSessionPacing(sessionId, pulse.state);
      pendingBeatRef.current = { sessionId, card: result.card };
      pendingWorldEventRef.current = pulse.line ? { sessionId, line: pulse.line } : null;
      // R32：浮出的议程被世界事件用掉 = 这件办完（清进度、记 doneGoal、进入 12 轮冷却）
      if (pulse.surfacedName) {
        const latest = normalizePeople(useSessionStore.getState().sessions.find((s) => s.id === sessionId)?.people);
        const cleared = latest.people.map((person) =>
          person.name === pulse.surfacedName && person.agenda ? completeAgenda(person, turn) : person,
        );
        useSessionStore.getState().setSessionPeople(sessionId, { ...latest, people: cleared });
      }
      console.log(
        `[pacing] 第 ${turn} 轮 · ${result.phase} · 目标 ${result.target} / 实际 ${result.actual} · ` +
          `${result.card ? `节拍卡「${result.card}」` : "无节拍卡"}（${result.reason}）`,
      );
      if (pulse.line) {
        console.log(
          `[pulse] 第 ${turn} 轮 · 概率 ${pulse.probability} · ` +
            `${pulse.fermenting ? "仍在发酵" : `来源 ${pulse.source ?? "?"}`} · ${pulse.line}`,
        );
      } else {
        console.log(
          `[pulse] 第 ${turn} 轮 · 概率 ${pulse.probability} · 不出事件（${pulse.blocked ?? "?"}${
            typeof pulse.roll === "number" ? ` · 掷出 ${pulse.roll.toFixed(2)}` : ""
          }）`,
        );
      }
    },
    [activeProvider, activeModel, activeWorldBook, worldBooks, sessionCards, messagesRef, pendingBeatRef, pendingWorldEventRef, stageStateRef, antiRepeatRef],
  );
  return { collectScenePeople, runPacingTurn };
}

