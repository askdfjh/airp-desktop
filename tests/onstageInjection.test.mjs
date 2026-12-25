// N2 第 5 节：【在场人物】注入（合并旧的「角色状态」锚点）
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildFor, HISTORY } from "./helpers/builderFixture.mjs";
import { normalizePeople } from "../src/lib/people.ts";

const withCast = HISTORY.map((m) =>
  m.role === "assistant"
    ? {
        ...m,
        sceneAnalysis: JSON.stringify({
          location: "青云山石阶",
          time: "清晨",
          characters: "我、守门弟子",
          cause: "寻师",
          hiddenProgress: "守门弟子已通报内门",
          cast: [{ name: "守门弟子", toward: "yield" }],
          extras: [],
        }),
      }
    : m,
);

const PEOPLE = normalizePeople({
  people: [
    { name: "守门弟子", identity: "守山门的外门弟子", want: "调进内门", redLine: "不放不明身份的人上山", refusal: "提条件", temper: "hard" },
    { name: "沈砚舟", want: "保住世子位" },
  ],
});

const STATES = [
  { cardId: "c1", name: "守门弟子", address: "姑娘", known: ["主角在寻师"], pending: ["要不要放行"] },
];

const hintOf = (list) => {
  const idx = list.findIndex((m) => m.role === "system" && String(m.content).includes("【在场人物】"));
  return idx >= 0 ? String(list[idx].content) : "";
};

test("有 cast 时用【在场人物】，旧的「角色状态」块不再出现", async () => {
  const list = await buildFor("adventureBlankStyle", { history: withCast, people: PEOPLE, sessionStates: STATES });
  const hint = hintOf(list);
  assert.ok(hint, "本轮提示里应该有【在场人物】");
  assert.match(hint, /守门弟子（交流意愿：客套）/);
  assert.match(hint, /称主角为「姑娘」/);
  assert.doesNotMatch(hint, /沈砚舟/, "没出场的人不能写进来");
  assert.doesNotMatch(hint, /hard/, "不写 temper");
  const all = list.map((m) => String(m.content)).join("\n");
  assert.doesNotMatch(all, /称 \{\{user\}\} 为/, "旧锚点应被取代");
});

test("人物表为空时退回旧的「角色状态」锚点", async () => {
  const list = await buildFor("adventureBlankStyle", { history: withCast, people: undefined, sessionStates: STATES });
  const all = list.map((m) => String(m.content)).join("\n");
  assert.match(all, /称 \{\{user\}\} 为「姑娘」/);
  assert.doesNotMatch(all, /【在场人物】/);
});

test("人物开关关掉时也退回旧锚点", async () => {
  const { useSessionStore } = await import("../src/stores/sessionStore.ts");
  const { useUIStore } = await import("../src/stores/uiStore.ts");
  const { buildApiMessageList } = await import("../src/services/apiMessageBuilder.ts");
  const { SESSIONS, BOOK } = await import("./helpers/builderFixture.mjs");
  const session = SESSIONS.adventureBlankStyle;
  useSessionStore.setState({ sessions: [session], activeSessionId: session.id, messages: {} });
  useUIStore.setState({ webSearchOn: false, pacingOn: true, peopleOn: false, hiddenProgressOn: true });
  const list = await buildApiMessageList({
    sessionId: session.id,
    history: withCast,
    lastUserContent: "我抬头看山门。",
    fallbackSession: session,
    activeWorldBook: BOOK,
    sessionCards: [],
    sessionStates: STATES,
    people: PEOPLE,
    stageState: null,
    parentMessages: [],
    activeInjections: [],
  });
  const all = list.map((m) => String(m.content)).join("\n");
  assert.match(all, /称 \{\{user\}\} 为「姑娘」/);
  assert.doesNotMatch(all, /【在场人物】/);
});
