import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildFor, CASES } from "./helpers/builderFixture.mjs";

const fixturesDir = join(dirname(fileURLToPath(import.meta.url)), "fixtures");

// U1 起每批都跑：冒险 / 空白 / 空白+排版 三种旧会话的请求组装结果必须一字不差。
for (const name of CASES) {
  test(`buildApiMessageList 回归快照：${name}`, async () => {
    const actual = await buildFor(name);
    const expected = JSON.parse(readFileSync(join(fixturesDir, `builder-${name}.json`), "utf8"));
    assert.deepEqual(actual, expected);
  });
}
