// M3-6 新消息进场：只算“刚到的最后几条”，载入历史/切会话都不算新的
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSync } from "esbuild";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = buildSync({
  entryPoints: [join(root, "src/lib/motion/newMessages.ts")],
  bundle: true,
  format: "esm",
  write: false,
  platform: "neutral",
  target: "es2022",
});
const code = out.outputFiles[0].text;
const mod = await import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`);

const { diffNewIds, lastIdOf, NEW_MSG_LIMIT } = mod;

test("diffNewIds：首次载入（seen 为空）不播", () => {
  assert.deepEqual(diffNewIds(new Set(), ["a", "b", "c"]), []);
});

test("diffNewIds：只返回新出现的 id", () => {
  assert.deepEqual(diffNewIds(new Set(["a", "b"]), ["a", "b", "c"]), ["c"]);
});

test("diffNewIds：一次来很多条时只播最后几条", () => {
  const seen = new Set(["a"]);
  const ids = ["a", "b", "c", "d", "e", "f"];
  assert.deepEqual(diffNewIds(seen, ids), ids.slice(-NEW_MSG_LIMIT));
});

test("diffNewIds：往回翻（id 变少）不播", () => {
  assert.deepEqual(diffNewIds(new Set(["a", "b", "c"]), ["a", "b"]), []);
});

test("diffNewIds：limit <= 0 时不播", () => {
  assert.deepEqual(diffNewIds(new Set(["a"]), ["a", "b"], 0), []);
});

test("lastIdOf：空列表给 null", () => {
  assert.equal(lastIdOf([]), null);
  assert.equal(lastIdOf(["a", "b"]), "b");
});

test("R5：首次加载已完成、但当时一条消息都没有（新建会话）→ 之后来的算新", () => {
  assert.deepEqual(diffNewIds(new Set(), ["m1"], 3, true), ["m1"]);
  assert.deepEqual(diffNewIds(new Set(["m1"]), ["m1", "m2"], 3, true), ["m2"]);
});
