// M0-6 动效回归检查：防止 transition: all、重复 keyframes、内联动画定义等问题回流。
// 只读文件、不做构建，能直接进 `pnpm test`。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, relative } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "src");
const MOTION_CSS = "styles/motion.css";
const ALLOW_REDUCED_MOTION = new Set(["styles/motion.css", "hooks/useAnimatedVisibility.ts"]);

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(path));
    else if (/\.(css|ts|tsx)$/.test(entry.name)) out.push(path);
  }
  return out;
}

const files = walk(root);
const rel = (p) => relative(root, p).split("\\").join("/");

test("不存在 transition: all（CSS 与 TSX 内联都要查）", () => {
  const hits = [];
  for (const f of files) {
    if (rel(f) === "styles/motion.css") continue;
    const lines = readFileSync(f, "utf8").split("\n");
    lines.forEach((line, i) => {
      if (/transition\s*:\s*(['"`])?all\b/.test(line) || /transition:all/.test(line)) {
        hits.push(`${rel(f)}:${i + 1}: ${line.trim()}`);
      }
    });
  }
  assert.equal(hits.length, 0, `仍有 transition: all\n${hits.join("\n")}`);
});

test("同名 keyframes 不允许定义两次", () => {
  const seen = new Map();
  const dups = [];
  for (const f of files.filter((p) => p.endsWith(".css"))) {
    const src = readFileSync(f, "utf8");
    const re = /@keyframes\s+([A-Za-z0-9_-]+)/g;
    let m;
    while ((m = re.exec(src))) {
      const name = m[1];
      const line = src.slice(0, m.index).split("\n").length;
      if (seen.has(name)) dups.push(`${name}: ${seen.get(name)} 与 ${rel(f)}:${line}`);
      else seen.set(name, `${rel(f)}:${line}`);
    }
  }
  assert.equal(dups.length, 0, `keyframes 重名\n${dups.join("\n")}`);
});

test("组件里不允许内联 @keyframes", () => {
  const hits = [];
  for (const f of files.filter((p) => p.endsWith(".tsx") || p.endsWith(".ts"))) {
    const lines = readFileSync(f, "utf8").split("\n");
    lines.forEach((line, i) => {
      if (line.includes("@keyframes")) hits.push(`${rel(f)}:${i + 1}: ${line.trim()}`);
    });
  }
  assert.equal(hits.length, 0, `动画定义只能放在 CSS 文件里\n${hits.join("\n")}`);
});

test("prefers-reduced-motion 只在 motion.css 出现", () => {
  const hits = [];
  for (const f of files) {
    if (ALLOW_REDUCED_MOTION.has(rel(f))) continue;
    const lines = readFileSync(f, "utf8").split("\n");
    lines.forEach((line, i) => {
      if (line.includes("prefers-reduced-motion")) hits.push(`${rel(f)}:${i + 1}: ${line.trim()}`);
    });
  }
  assert.equal(hits.length, 0, `减少动态只允许在 motion.css 定义\n${hits.join("\n")}`);
});

test("动效参数变量只在 motion.css 定义", () => {
  const re = /^\s*(--(?:dur|ease|motion|anim)-[A-Za-z0-9-]+)\s*:/;
  const hits = [];
  for (const f of files.filter((p) => p.endsWith(".css"))) {
    if (rel(f) === MOTION_CSS) continue;
    const lines = readFileSync(f, "utf8").split("\n");
    lines.forEach((line, i) => {
      if (re.test(line)) hits.push(`${rel(f)}:${i + 1}: ${line.trim()}`);
    });
  }
  assert.equal(hits.length, 0, `动效参数只允许在 motion.css 定义\n${hits.join("\n")}`);
});
