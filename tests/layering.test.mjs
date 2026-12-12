import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const LIB = join(ROOT, "src", "lib");
const SERVICES = join(ROOT, "src", "services");

// contextMenu.ts 是纯 UI 接线助手，openContextMenu 是命令式调用而非业务状态读取；
// 若要拆掉，需要给 5 个调用点逐个注入 opener，收益有限，暂列豁免。
const EXEMPT = new Set(["contextMenu.ts"]);

const MOVED = [
  "settingsBackup",
  "startAdventure",
  "debugExport",
  "contextCompress",
  "apiMessageBuilder",
  "styleScopeMigration",
  "volumePlan",
  "connectProvider",
];

function walk(dir) {
  const out = [];
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, ent.name);
    if (ent.isDirectory()) out.push(...walk(path));
    else if (ent.name.endsWith(".ts") || ent.name.endsWith(".tsx")) out.push(path);
  }
  return out;
}

function inspectStatement(statement) {
  const match = statement.match(/^\s*(import|export)\s+([\s\S]*?)\bfrom\s*["']@\/stores\/[^"']+["']/);
  if (!match) return false;
  const clause = match[2].trim();
  // 只允许 `import type ...` / `export type ...`；`import { type X }` 仍会生成运行时依赖。
  return !/^type\s+/.test(clause);
}

function runtimeStoreImports(source) {
  const hits = [];
  const lines = source.split(/\r?\n/);
  let statement = "";
  let startLine = 0;

  const check = (text, line) => {
    if (inspectStatement(text)) hits.push(line);
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!statement) {
      if (/^\s*(?:import|export)\b/.test(line)) {
        statement = line;
        startLine = i + 1;
        if (/;\s*$/.test(line)) {
          check(statement, startLine);
          statement = "";
        }
      }
      if (/\b(?:import|require)\s*\(\s*["']@\/stores\//.test(line)) {
        hits.push(i + 1);
      }
      continue;
    }

    statement += "\n" + line;
    if (/;\s*$/.test(line)) {
      check(statement, startLine);
      statement = "";
    }
  }
  if (statement) check(statement, startLine);
  return hits;
}

test("services 已承接有状态业务编排模块，lib 不再保留同名实现", () => {
  for (const name of MOVED) {
    assert.ok(existsSync(join(SERVICES, `${name}.ts`)), `缺少 src/services/${name}.ts`);
    assert.ok(!existsSync(join(LIB, `${name}.ts`)), `src/lib/${name}.ts 应已迁出`);
  }
});

test("src/lib 不允许运行时导入 @/stores（只允许 import type）", () => {
  const violations = [];
  for (const file of walk(LIB)) {
    const rel = relative(LIB, file).split(sep).join("/");
    if (EXEMPT.has(rel)) continue;
    const source = readFileSync(file, "utf8");
    for (const line of runtimeStoreImports(source)) {
      violations.push(`src/lib/${rel}:${line}`);
    }
  }
  assert.deepEqual(
    violations,
    [],
    `发现 lib → stores 运行时依赖，请移到 src/services 或改为参数注入：\n${violations.join("\n")}`,
  );
});
