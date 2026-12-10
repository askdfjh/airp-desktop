// Node 测试用的解析钩子：让 tests/*.test.mjs 能直接 import src 下的 TS 模块。
// 两件事：1) 把 `@/xxx` 映射到 src/xxx；2) 给无扩展名的相对/别名导入补 .ts/.tsx/index。
// 只在 `npm test`（scripts/test.mjs）里通过 --import 注册，不影响 vite 构建。
import { stat } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join, resolve as resolvePath } from "node:path";

const rootDir = resolvePath(dirname(fileURLToPath(import.meta.url)), "..");
const srcDir = join(rootDir, "src");
const CANDIDATES = ["", ".ts", ".tsx", ".mjs", ".js", ".json", "/index.ts", "/index.tsx", "/index.mjs", "/index.js"];

async function exists(path) {
  try {
    const s = await stat(path);
    return s.isFile();
  } catch {
    return false;
  }
}

export async function resolve(specifier, context, nextResolve) {
  let base = null;
  if (specifier.startsWith("@/")) {
    base = join(srcDir, specifier.slice(2));
  } else if ((specifier.startsWith("./") || specifier.startsWith("../")) && context.parentURL?.startsWith("file:")) {
    base = fileURLToPath(new URL(specifier, context.parentURL));
  }
  if (base) {
    for (const suffix of CANDIDATES) {
      const candidate = base + suffix;
      if (await exists(candidate)) {
        return { url: pathToFileURL(candidate).href, shortCircuit: true };
      }
    }
  }
  return nextResolve(specifier, context);
}
