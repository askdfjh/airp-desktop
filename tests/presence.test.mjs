// M1-1 显隐状态机单测：状态流转必须闭合，不能出现“关了还挂着”或“开着就卸了”。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transformSync } from "esbuild";

const src = readFileSync(new URL("../src/lib/motion/presence.ts", import.meta.url), "utf8");
const code = transformSync(src, { loader: "ts", format: "esm" }).code;
const mod = await import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`);

const { presenceReducer, PRESENCE_TABLE } = mod;

function run(...events) {
  let state = "unmounted";
  for (const type of events) state = presenceReducer(state, { type });
  return state;
}

test("打开走 pre → entering → entered", () => {
  assert.equal(run("open"), "pre");
  assert.equal(run("open", "framesReady"), "entering");
  assert.equal(run("open", "framesReady", "animDone"), "entered");
});

test("关闭先退场再卸载，退场必须播完", () => {
  assert.equal(run("open", "framesReady", "animDone", "close"), "exiting");
  assert.equal(run("open", "framesReady", "animDone", "close", "animDone"), "unmounted");
});

test("进场未结束就关：不闪回，直接转退场", () => {
  assert.equal(run("open", "framesReady", "close"), "exiting");
  assert.equal(run("open", "framesReady", "close", "animDone"), "unmounted");
});

test("退场中重新打开：复用同一节点继续进场（不重新 pre）", () => {
  assert.equal(run("open", "framesReady", "animDone", "close", "open"), "entering");
  assert.equal(run("open", "framesReady", "animDone", "close", "open", "animDone"), "entered");
});

test("pre 阶段就关：直接卸载，不做退场", () => {
  assert.equal(run("open", "close"), "unmounted");
});

test("没有动画（减少动态）也要能收尾", () => {
  assert.equal(run("open", "framesReady", "noAnimation"), "entered");
  assert.equal(run("open", "framesReady", "animDone", "close", "noAnimation"), "unmounted");
});

test("非法事件不改状态", () => {
  assert.equal(run("framesReady"), "unmounted");
  assert.equal(run("open", "framesReady", "animDone", "framesReady"), "entered");
  assert.equal(run("open", "framesReady", "animDone", "noAnimation"), "entered");
});

test("迁移表里的每个目标态都合法", () => {
  const states = new Set(["unmounted", "pre", "entering", "entered", "exiting"]);
  for (const [from, , to] of PRESENCE_TABLE) {
    assert.ok(states.has(from), `未知起点 ${from}`);
    assert.ok(states.has(to), `未知终点 ${to}`);
  }
  // 任何状态都必须能回到 unmounted，否则浮层会永远挂着
  for (const s of states) {
    if (s === "unmounted") continue;
    const reach = new Set([s]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const [from, ev, to] of PRESENCE_TABLE) {
        if (reach.has(from) && !reach.has(to) && ev !== "open" && ev !== "framesReady") {
          reach.add(to);
          grew = true;
        }
      }
    }
    assert.ok(reach.has("unmounted"), `${s} 无法卸载`);
  }
});
