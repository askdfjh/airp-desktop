// 一次性生成 U1 回归快照（必须在改代码前跑；改完再跑这条命令结果应一字不差）。
// 用法：node --import ./scripts/test-loader.mjs scripts/gen-builder-fixtures.mjs
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildFor, CASES } from "../tests/helpers/builderFixture.mjs";

const outDir = join(dirname(fileURLToPath(import.meta.url)), "..", "tests", "fixtures");
mkdirSync(outDir, { recursive: true });

for (const name of CASES) {
  const messages = await buildFor(name);
  const file = join(outDir, `builder-${name}.json`);
  writeFileSync(file, JSON.stringify(messages, null, 2), "utf8");
  console.log(`${file}  ${messages.length} 条`);
}
