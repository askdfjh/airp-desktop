// N4e/R56：整理入口不再静默失败
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const { runCompressionJob, maybePromptCompress, COMPRESS_BUSY_TEXT } = await import("../src/services/contextCompress.ts");
const { useUIStore } = await import("../src/stores/uiStore.ts");
const { useSessionStore } = await import("../src/stores/sessionStore.ts");

const okResult = { ok: true, charactersSaved: 0, windowCount: 1, keptCount: 1, estimatedTokens: 1 };

function resetUI(patch = {}) {
  useUIStore.setState({
    compressing: false,
    compressStage: "",
    toast: null,
    toastId: 0,
    longStoryHint: null,
    ...patch,
  });
}

test("R56 已在整理时再点：有提示，不重复执行", async () => {
  resetUI({ compressing: true });
  let calls = 0;
  const r = await runCompressionJob(async () => {
    calls += 1;
    return okResult;
  });
  assert.equal(calls, 0);
  assert.equal(r.ok, false);
  assert.equal(useUIStore.getState().toast, COMPRESS_BUSY_TEXT);
  resetUI();
});

test("R56 中途抛错：compressing 复位，再调用能真正执行", async () => {
  resetUI();
  const r = await runCompressionJob(async () => {
    throw new Error("boom");
  });
  assert.equal(r.ok, false);
  assert.equal(useUIStore.getState().compressing, false);
  assert.match(useUIStore.getState().toast ?? "", /整理失败：boom/);

  let calls = 0;
  const r2 = await runCompressionJob(async () => {
    calls += 1;
    return okResult;
  });
  assert.equal(calls, 1);
  assert.equal(r2.ok, true);
  assert.equal(useUIStore.getState().compressing, false);
});

test("R56 超时：提示超时并复位", async () => {
  resetUI();
  const err = new Error("timeout");
  err.name = "TimeoutError";
  const r = await runCompressionJob(async () => {
    throw err;
  });
  assert.equal(r.reason, "整理超时");
  assert.equal(useUIStore.getState().compressing, false);
  assert.match(useUIStore.getState().toast ?? "", /整理超时/);
});

test("R56 中止：提示已取消并复位", async () => {
  resetUI();
  const r = await runCompressionJob(async () => {
    throw new DOMException("Aborted", "AbortError");
  });
  assert.equal(r.reason, "已取消");
  assert.equal(useUIStore.getState().compressing, false);
  assert.match(useUIStore.getState().toast ?? "", /已取消整理/);
});

test("R56 整理中发送：提示正在整理，不静默拦下", () => {
  resetUI({ compressing: true });
  useSessionStore.setState({
    sessions: [{ id: "s-busy", title: "busy", chainIndex: 1, createdAt: 1, updatedAt: 1 }],
    activeId: "s-busy",
  });
  assert.equal(maybePromptCompress("s-busy", []), true);
  assert.equal(useUIStore.getState().toast, COMPRESS_BUSY_TEXT);
  resetUI();
});

test("R56 compressing 不持久化，启动时强制为 false", () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const src = readFileSync(join(root, "src/stores/uiStore.ts"), "utf8");
  const partialize = src.slice(src.indexOf("partialize:"), src.indexOf("migrate:"));
  assert.equal(partialize.includes("compressing"), false);
  assert.ok(src.includes("compressing: false"));
});
