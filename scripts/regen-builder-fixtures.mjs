// 重新生成 tests/fixtures/builder-*.json 回归快照。
// 用法：node --import ./scripts/test-loader.mjs scripts/regen-builder-fixtures.mjs
// 只在确认请求组装的变化是有意为之（例如 0.3.6 叙事导演改造）后运行，并在回执里列出差异。
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildFor, CASES } from "../tests/helpers/builderFixture.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dir = join(root, "tests", "fixtures");
mkdirSync(dir, { recursive: true });
for (const name of CASES) {
  const list = await buildFor(name);
  const file = join(dir, `builder-${name}.json`);
  writeFileSync(file, JSON.stringify(list, null, 2) + "\n", "utf8");
  console.log("wrote", file, `${list.length} messages`);
}
