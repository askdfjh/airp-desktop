// 运行 tests/*.test.mjs。不依赖 shell 展开通配符（Windows cmd 不会展开），Node 20 起可用。
import { readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const testsDir = join(dirname(fileURLToPath(import.meta.url)), "..", "tests");
// 传相对路径：绝对 Windows 路径在 --import 钩子下会被当成 URL 解析（ERR_UNSUPPORTED_ESM_URL_SCHEME）
const files = readdirSync(testsDir)
  .filter((name) => name.endsWith(".test.mjs"))
  .map((name) => `tests/${name}`);

// 注册 src 解析钩子（@/ 别名 + 无扩展名导入），测试才能直接 import src 下的 TS 模块。
const loader = "./scripts/test-loader.mjs";
const result = spawnSync(process.execPath, ["--import", loader, "--test", ...files], { stdio: "inherit" });
process.exit(result.status ?? 1);
