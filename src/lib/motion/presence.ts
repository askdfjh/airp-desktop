/**
 * 显隐状态机（纯函数，便于单测）
 * 规划：M1-1
 */
export type PresenceState = "unmounted" | "pre" | "entering" | "entered" | "exiting";

export type PresenceEvent =
  | { type: "open" }
  | { type: "close" }
  | { type: "framesReady" }
  | { type: "animDone" }
  | { type: "noAnimation" };

export const PRESENCE_TABLE: Array<[PresenceState, PresenceEvent["type"], PresenceState]> = [
  ["unmounted", "open", "pre"],
  ["pre", "framesReady", "entering"],
  ["entering", "animDone", "entered"],
  ["entering", "close", "exiting"],
  ["entered", "close", "exiting"],
  ["exiting", "open", "entering"],
  ["entering", "noAnimation", "entered"],
  ["exiting", "animDone", "unmounted"],
  ["exiting", "noAnimation", "unmounted"],
  ["pre", "close", "unmounted"],
];

export function presenceReducer(state: PresenceState, event: PresenceEvent): PresenceState {
  for (const [from, type, to] of PRESENCE_TABLE) {
    if (from === state && type === event.type) return to;
  }
  return state;
}
