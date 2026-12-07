// 运行 tests/*.test.mjs。不依赖 shell 展开通配符（Windows cmd 不会展开），Node 20 起可用。
import { readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const testsDir = join(dirname(fileURLToPath(import.meta.url)), "..", "tests");
const files = readdirSync(testsDir)
  .filter((name) => name.endsWith(".test.mjs"))
  .map((name) => join(testsDir, name));

const result = spawnSync(process.execPath, ["--test", ...files], { stdio: "inherit" });
process.exit(result.status ?? 1);
