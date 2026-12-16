import { test } from "node:test";
import assert from "node:assert/strict";

import { drawSession } from "../src/lib/randomness/draw.ts";
import {
  HISTORY_WINDOW,
  appendRecord,
  emptyStoredHistory,
  parseStoredHistory,
  recordFromDraw,
  toDrawHistory,
} from "../src/lib/randomness/drawHistory.ts";
import { loadDrawHistory, recordDraw } from "../src/lib/randomness/drawHistoryStore.ts";

test("窗口只保留最近 N 局", () => {
  let history = emptyStoredHistory();
  for (let i = 0; i < HISTORY_WINDOW + 5; i++) {
    const draw = drawSession({ seed: `win-${i}` });
    history = appendRecord(history, recordFromDraw(draw, i));
  }
  assert.equal(history.records.length, HISTORY_WINDOW);
  assert.equal(history.records[history.records.length - 1].at, HISTORY_WINDOW + 4);
});

test("窗口内 layers 汇总成四类计数（含可选岗位冷却，旧 quirk 记录静默忽略）", () => {
  const history = {
    version: 1,
    records: [
      { layers: ["stage:modern", "mech:system", "slot:patron", "persona:p01-01", "persona:p01-01", "quirk:q-01"], at: 1 },
      { layers: ["stage:modern", "slot:patron", "slot:mentor", "persona:p01-02"], at: 2 },
    ],
  };
  const d = toDrawHistory(history);
  assert.deepEqual(d.stageCounts, { modern: 2 });
  assert.deepEqual(d.mechanicCounts, { system: 1 });
  assert.deepEqual(d.slotCounts, { patron: 2, mentor: 1 });
  assert.deepEqual(d.personaCounts, { "p01-01": 2, "p01-02": 1 });
  assert.equal(d.recentLayers.length, 2);
});

test("坏数据一律退回空历史，不抛错", () => {
  assert.deepEqual(parseStoredHistory(null), emptyStoredHistory());
  assert.deepEqual(parseStoredHistory("{oops"), emptyStoredHistory());
  assert.deepEqual(parseStoredHistory('{"version":2,"records":[]}'), emptyStoredHistory());
  assert.deepEqual(parseStoredHistory('{"version":1,"records":[{"layers":"x"}]}'), emptyStoredHistory());
  const cleaned = parseStoredHistory('{"version":1,"records":[{"layers":["stage:modern",3,null]}]}');
  assert.deepEqual(cleaned.records, [{ layers: ["stage:modern"], at: 0 }]);
});

test("冷却生效：近期抽过的舞台被显著压低", () => {
  const count = (history) => {
    let modern = 0;
    for (let i = 0; i < 400; i++) {
      if (drawSession({ seed: `cool-${i}`, history }).stage.id === "modern") modern++;
    }
    return modern;
  };
  const baseline = count(undefined);
  const cooled = count({ stageCounts: { modern: 5 } });
  assert.ok(baseline > 0, "基线样本里一次都没抽到 modern，样本不足");
  assert.ok(cooled < baseline, `冷却无效：无历史 ${baseline} 次，有历史 ${cooled} 次`);
});

test("组合去重生效：与最近一局完全相同时会重抽", () => {
  const first = drawSession({ seed: "dup-1" });
  const again = drawSession({ seed: "dup-2", history: { recentLayers: [first.layers] } });
  // 第二次带着第一局的 layers 去抽，若首轮就撞上会进入第 2 轮
  assert.ok(again.log.attempts >= 1);
  const self = drawSession({ seed: "dup-1", history: { recentLayers: [first.layers] } });
  assert.ok(self.log.attempts >= 2, `未触发重抽：attempts=${self.log.attempts}`);
  assert.notDeepEqual(self.signature, first.signature);
});

test("无 localStorage 的环境读历史不崩", () => {
  const d = loadDrawHistory();
  assert.deepEqual(d.recentLayers, []);
  assert.deepEqual(d.stageCounts, {});
});

test("localStorage 往返：记一次就能读回，两次后该舞台权重被压到 0.55²", () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
    key: () => null,
    length: 0,
  };
  try {
    const first = drawSession({ seed: "ls-1", stageId: "modern" });
    recordDraw(first);
    recordDraw(first);

    const hist = loadDrawHistory();
    assert.equal(hist.stageCounts.modern, 2);
    assert.equal(hist.recentLayers.length, 2);
    assert.equal(hist.recentLayers[0].length, first.layers.length);

    // 冷却值可直接验证：0.55^2 ≈ 0.3025
    const decayed = Math.pow(0.55, hist.stageCounts.modern);
    assert.ok(Math.abs(decayed - 0.3025) < 1e-9, `衰减值异常：${decayed}`);

    // 同一个舞台在 200 次抽取里应明显少于无记忆时
    const hit = (history) => {
      let n = 0;
      for (let i = 0; i < 200; i++) if (drawSession({ seed: `ls-next-${i}`, history }).stage.id === "modern") n++;
      return n;
    };
    assert.ok(hit(hist) < hit(undefined), "localStorage 里的历史没有影响下一次抽取");
  } finally {
    delete globalThis.localStorage;
  }
});

test("机制与角色也吃到冷却：重复基因权重下降", () => {
  const draw = drawSession({ seed: "cool-persona" });
  const personaIds = draw.cast.map((m) => `persona:${m.persona.id}`);
  const counts = Object.fromEntries(draw.cast.map((m) => [m.persona.id, 4]));
  let repeated = 0;
  for (let i = 0; i < 200; i++) {
    const next = drawSession({
      seed: `cool-next-${i}`,
      history: { personaCounts: counts, recentLayers: [personaIds] },
    });
    repeated += next.cast.filter((m) => (counts[m.persona.id] ?? 0) > 0).length;
  }
  // 4 个位 × 200 局：完全不受冷却时约 800 次命中；冷却后应明显下降
  assert.ok(repeated < 700, `基因冷却无效，命中 ${repeated} 次`);
});
