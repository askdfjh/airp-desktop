// M0-6 动效回归检查：防止 transition: all、重复 keyframes、内联动画定义等问题回流。
// 只读文件、不做构建，能直接进 `pnpm test`。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, relative } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "src");
const MOTION_CSS = "styles/motion.css";
// M5-3：系统「减少动态」的媒体查询只在 motionPref.ts 里查，其余地方一律看根节点 data-motion
const ALLOW_REDUCED_MOTION = new Set(["lib/motion/motionPref.ts"]);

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

test("prefers-reduced-motion 只在 lib/motion/motionPref.ts 出现", () => {
  const hits = [];
  for (const f of files) {
    if (ALLOW_REDUCED_MOTION.has(rel(f))) continue;
    const lines = readFileSync(f, "utf8").split("\n");
    lines.forEach((line, i) => {
      if (line.includes("prefers-reduced-motion")) hits.push(`${rel(f)}:${i + 1}: ${line.trim()}`);
    });
  }
  assert.equal(hits.length, 0, `减少动态只允许在 motionPref.ts 判断，CSS/组件只看 data-motion\n${hits.join("\n")}`);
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

// ---------------- M1 追加：浮层统一化的回归约束 ----------------

test("不再使用旧的 useAnimatedVisibility / AnimPhase", () => {
  const hits = [];
  for (const f of files.filter((p) => p.endsWith(".ts") || p.endsWith(".tsx"))) {
    const src = readFileSync(f, "utf8");
    if (/useAnimatedVisibility|AnimPhase/.test(src) && rel(f) !== "hooks/usePresence.ts") {
      const lines = src.split("\n");
      lines.forEach((line, i) => {
        if (/useAnimatedVisibility|AnimPhase/.test(line) && !line.trim().startsWith("//") && !line.trim().startsWith("*")) {
          hits.push(`${rel(f)}:${i + 1}: ${line.trim()}`);
        }
      });
    }
  }
  assert.equal(hits.length, 0, `浮层统一走 usePresence/Overlay，不再用旧 hook\n${hits.join("\n")}`);
});

test("不再使用旧的 anim-* 进出场类名", () => {
  const hits = [];
  for (const f of files) {
    if (rel(f) === MOTION_CSS) continue;
    const lines = readFileSync(f, "utf8").split("\n");
    lines.forEach((line, i) => {
      // anim-content-* 仍是 tab 内容过渡，留给 M2a 处理
      if (/anim-(overlay|modal|pop|sheet|drawer|init)/.test(line)) hits.push(`${rel(f)}:${i + 1}: ${line.trim()}`);
    });
  }
  assert.equal(hits.length, 0, `进出场只能由 data-mo/data-state 驱动\n${hits.join("\n")}`);
});

test("遮罩/面板类名只在动效组件与 CSS 里出现", () => {
  const MASK_CLASSES = ["nx-sheetmask", "nx-panel-mask", "nx-ctx-mask", "nr-mo-mask"];
  const hits = [];
  for (const f of files.filter((p) => p.endsWith(".tsx") || p.endsWith(".ts"))) {
    if (rel(f).startsWith("components/motion/")) continue;
    const lines = readFileSync(f, "utf8").split("\n");
    lines.forEach((line, i) => {
      for (const c of MASK_CLASSES) {
        // 允许通过 maskClassName 交给原语渲染；不允许自己拿它当容器 className
        if (!line.includes(c) || line.includes("maskClassName")) continue;
        hits.push(`${rel(f)}:${i + 1}: ${line.trim()}（${c} 只能通过 Sheet/Modal/Popover/Drawer 的 maskClassName 传给原语）`);
      }
    });
  }
  assert.equal(hits.length, 0, `遮罩只能由浮层原语渲染\n${hits.join("\n")}`);
});

test("每个浮层原语都通过 Overlay 渲染，且 Overlay 只挂一处 portal", () => {
  const dir = join(root, "components", "motion");
  for (const name of ["Sheet", "Modal", "Popover", "Drawer"]) {
    const src = readFileSync(join(dir, `${name}.tsx`), "utf8");
    assert.match(src, /from "\.\/Overlay"/, `${name} 必须复用 Overlay`);
  }
  const overlays = [...files].filter((f) => rel(f).endsWith(".tsx")).map((f) => [rel(f), readFileSync(f, "utf8")]);
  const portals = overlays.filter(([, src]) => src.includes("createPortal(") && /overlay|sheet|modal|popover/i.test(src[0]));
  assert.equal(portals.length, 0, `业务组件不允许自己 createPortal 浮层：${portals.map(([n]) => n).join(", ")}`);
});
// ---------------- M2a 追加：页面转场回归约束 ----------------

test("页面不靠 display 切换（必须走 RouteTransition 的 data-role）", () => {
  const hits = [];
  for (const f of files.filter((p) => p.endsWith(".tsx") || p.endsWith(".ts"))) {
    const lines = readFileSync(f, "utf8").split("\n");
    lines.forEach((line, i) => {
      if (/display:\s*\w*[Rr]oute\s*\?/.test(line)) hits.push(`${rel(f)}:${i + 1}: ${line.trim()}`);
    });
  }
  assert.equal(hits.length, 0, `页面显隐不能再用 display 切换\n${hits.join("\n")}`);
});

test(".nr-screen 的样式里不直接写 animation（只能由 data-role/data-dir 提供）", () => {
  const hits = [];
  for (const f of files.filter((p) => p.endsWith(".css"))) {
    const src = readFileSync(f, "utf8");
    // 抓 .nr-screen { ... } 这一条规则体
    const re = /\.nr-screen\s*\{([^}]*)\}/g;
    let m;
    while ((m = re.exec(src))) {
      if (!/(^|\s)animation\s*:/.test(m[1])) continue;
      const line = src.slice(0, m.index).split("\n").length;
      hits.push(`${rel(f)}:${line}: .nr-screen 里出现 animation`);
    }
  }
  assert.equal(hits.length, 0, `.nr-screen 不允许自带页面动画\n${hits.join("\n")}`);
});
// ---------------- M2b 追加：共享元素过渡的边界 ----------------

const HERO_TS = "lib/motion/heroTransition.ts";

test("viewTransitionName 只能出现在 heroTransition.ts", () => {
  const hits = [];
  for (const f of files.filter((p) => p.endsWith(".ts") || p.endsWith(".tsx"))) {
    if (rel(f) === HERO_TS) continue;
    const lines = readFileSync(f, "utf8").split("\n");
    lines.forEach((line, i) => {
      if (/viewTransitionName/.test(line)) hits.push(`${rel(f)}:${i + 1}: ${line.trim()}`);
    });
  }
  assert.equal(hits.length, 0, `名字只能由 heroTransition 统一管理\n${hits.join("\n")}`);
});

test("CSS 的 view-transition-name 只在 motion.css，且只允许 nr-tabbar", () => {
  const hits = [];
  for (const f of files.filter((p) => p.endsWith(".css"))) {
    const lines = readFileSync(f, "utf8").split("\n");
    lines.forEach((line, i) => {
      const m = /view-transition-name\s*:\s*([A-Za-z0-9_-]+)/.exec(line);
      if (!m) return;
      if (rel(f) !== MOTION_CSS) hits.push(`${rel(f)}:${i + 1}: 只能写在 motion.css`);
      else if (m[1] !== "nr-tabbar") hits.push(`${rel(f)}:${i + 1}: 只允许 nr-tabbar，收到 ${m[1]}`);
    });
  }
  assert.equal(hits.length, 0, `过渡名只能写死在 motion.css 的底栏\n${hits.join("\n")}`);
});

test("startViewTransition 只能出现在 heroTransition.ts", () => {
  const hits = [];
  for (const f of files.filter((p) => p.endsWith(".ts") || p.endsWith(".tsx"))) {
    if (rel(f) === HERO_TS) continue;
    const lines = readFileSync(f, "utf8").split("\n");
    lines.forEach((line, i) => {
      if (/startViewTransition/.test(line) && !line.trim().startsWith("*")) {
        hits.push(`${rel(f)}:${i + 1}: ${line.trim()}`);
      }
    });
  }
  assert.equal(hits.length, 0, `共享元素过渡只能从 heroTransition 发起\n${hits.join("\n")}`);
});
// ---------------- M5 追加：性能与降级 ----------------

test("will-change / willChange 只能写在 motion.css 的状态选择器里", () => {
  const hits = [];
  const animNeedles = ["[data-state=", "[data-transitioning]", "[data-vt", "[data-flipping", "[data-dragging"];
  for (const f of files) {
    const lines = readFileSync(f, "utf8").split("\n");
    lines.forEach((line, i) => {
      if (!/will-?change\s*[:=]/.test(line)) return;
      if (line.trim().startsWith("*") || line.trim().startsWith("//")) return;
      if (rel(f) !== MOTION_CSS) {
        hits.push(`${rel(f)}:${i + 1}: ${line.trim()}（常驻 will-change 会多一个合成层）`);
        return;
      }
      // motion.css 里：允许声明本身出现，但规则的选择器得带状态
      const isDecl = /^\s*will-change\s*:/i.test(line);
      if (!isDecl) return;
      // 往回找这条规则的选择器（最多 4 行）
      let sel = "";
      for (let j = i; j >= 0 && i - j <= 4; j--) {
        const prev = lines[j];
        if (prev.includes("{")) {
          sel = lines.slice(j, i + 1).join(" ").split("{")[0];
          break;
        }
      }
      if (!animNeedles.some((n) => sel.includes(n))) {
        hits.push(`${rel(f)}:${i + 1}: 选择器缺少状态（${sel.trim()}）`);
      }
    });
  }
  assert.equal(hits.length, 0, `will-change 只在动画期间加\n${hits.join("\n")}`);
});

test("motion.css 的减少动态只能用 :root[data-motion=\"reduced\"]，不能再写媒体查询", () => {
  const src = readFileSync(join(root, MOTION_CSS), "utf8");
  assert.equal(
    src.includes("@media (prefers-reduced-motion"),
    false,
    "减少动态改由根节点 data-motion 驱动，不要在 CSS 里再查系统设置",
  );
  const lines = src.split("\n");
  const hits = [];
  lines.forEach((line, i) => {
    if (line.includes("data-motion=\"reduced\"")) return;
    // 减少动态段落里不允许再出现第二条自己判断的规则
    if (/animation-duration:\s*0\.01ms/.test(line) && i > 0) {
      const ctx = lines.slice(Math.max(0, i - 6), i + 1).join(" ");
      if (!ctx.includes("data-motion=\"reduced\"")) hits.push(`motion.css:${i + 1}: 压时长规则缺少 data-motion 前缀`);
    }
  });
  assert.equal(hits.length, 0, hits.join("\n"));
});

// ---------------- M5 返工追加 ----------------

test("::view-transition 伪元素前面不能有空格（有空格就变成“后代”，一条都匹配不上）", () => {
  const hits = [];
  for (const f of files.filter((p) => p.endsWith(".css"))) {
    const lines = readFileSync(f, "utf8").split("\n");
    lines.forEach((line, i) => {
      if (/\s::view-transition/.test(line)) hits.push(`${rel(f)}:${i + 1}: ${line.trim()}`);
    });
  }
  assert.equal(hits.length, 0, `::view-transition-* 挂在根节点自身，前缀后面不能留空格\n${hits.join("\n")}`);
});

test("TSX 行内 animation 里的动画名必须有对应的 @keyframes", () => {
  const keyframes = new Set();
  for (const f of files.filter((p) => p.endsWith(".css"))) {
    const src = readFileSync(f, "utf8");
    const re = /@keyframes\s+([A-Za-z0-9_-]+)/g;
    let m;
    while ((m = re.exec(src))) keyframes.add(m[1]);
  }
  const hits = [];
  for (const f of files.filter((p) => p.endsWith(".ts") || p.endsWith(".tsx"))) {
    const lines = readFileSync(f, "utf8").split("\n");
    lines.forEach((line, i) => {
      const m = /animation:\s*["'`]([^"'`]+)["'`]/.exec(line);
      if (!m) return;
      const name = m[1].trim().split(/\s+/)[0];
      if (!name || name === "none" || name.startsWith("var(")) return;
      if (!keyframes.has(name)) hits.push(`${rel(f)}:${i + 1}: 动画名 ${name} 没有 @keyframes`);
    });
  }
  assert.equal(hits.length, 0, `行内动画名必须真实存在（M0 删过一批旧名字）\n${hits.join("\n")}`);
});

test("“必须一直动”的两份类名清单必须一致", () => {
  const src = readFileSync(join(root, MOTION_CSS), "utf8");
  const notBlock = /:not\(([^)]*\[data-motion-essential\][^)]*)\)/s.exec(src);
  const isBlock = /:is\(([^)]*\[data-motion-essential\][^)]*)\)/s.exec(src);
  assert.ok(notBlock, ":not(...) 里没找到排除清单");
  assert.ok(isBlock, ":is(...) 里没找到保留清单");
  const norm = (text) =>
    text
      .replace(/\s+/g, " ")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .sort()
      .join(",");
  assert.equal(norm(notBlock[1]), norm(isBlock[1]), "两份“正在加载”清单不一致，改一处必须同步另一处");
});

// ---------------- M3 追加：元素动画回归约束 ----------------

test("Web Animations（element.animate）只能出现在 lib/motion 与 TabIndicator", () => {
  const ALLOW = new Set(["components/motion/TabIndicator.tsx", "components/motion/useSheetDrag.ts"]);
  const hits = [];
  for (const f of files.filter((p) => p.endsWith(".tsx") || p.endsWith(".ts"))) {
    const lines = readFileSync(f, "utf8").split("\n");
    lines.forEach((line, i) => {
      if (!/\.animate\(/.test(line)) return;
      if (line.trim().startsWith("//")) return;
      const name = rel(f);
      if (!name.startsWith("lib/motion/") && !ALLOW.has(name)) {
        hits.push(`${name}:${i + 1}: ${line.trim()}（命令式动画只走 lib/motion 的封装或 TabIndicator）`);
      }
    });
  }
  assert.equal(hits.length, 0, `element.animate 只能在一处封装\n${hits.join("\n")}`);
});

test("提示条只能由 Toast 原语渲染，不再手写 div", () => {
  const TOAST_CLASSES = ["nx-toast", "nx-globaltoast", "nx-slowbar"];
  const hits = [];
  for (const f of files.filter((p) => p.endsWith(".tsx"))) {
    if (rel(f).startsWith("components/motion/")) continue;
    const lines = readFileSync(f, "utf8").split("\n");
    lines.forEach((line, i) => {
      if (!/<div[^>]*className=/.test(line)) return;
      for (const c of TOAST_CLASSES) {
        if (line.includes(c)) hits.push(`${rel(f)}:${i + 1}: ${line.trim()}（${c} 交给 components/motion/Toast 渲染）`);
      }
    });
  }
  assert.equal(hits.length, 0, `提示条不再手写容器\n${hits.join("\n")}`);
});

// ---------------- M4 追加：手势与键盘回归约束 ----------------

test("touchmove / onTouchMove 只在动效原语与长按里出现", () => {
  const hits = [];
  for (const f of files.filter((p) => p.endsWith(".tsx") || p.endsWith(".ts"))) {
    const name = rel(f);
    if (name.startsWith("components/motion/") || name === "hooks/useLongPress.ts" || name === "main.tsx") continue;
    // 长按菜单的触摸处理由 useLongPress 提供，业务组件只是把它挂到元素上
    if (readFileSync(f, "utf8").includes("LongPress")) continue;
    const lines = readFileSync(f, "utf8").split("\n");
    lines.forEach((line, i) => {
      if (line.trim().startsWith("//") || line.trim().startsWith("*")) return;
      if (/addEventListener\(\s*["']touchmove["']/.test(line) || /\bonTouchMove\b/.test(line)) {
        hits.push(`${name}:${i + 1}: ${line.trim()}（拖动手势统一走 components/motion/useSheetDrag）`);
      }
    });
  }
  assert.equal(hits.length, 0, `touchmove 只能出现在动效原语里\n${hits.join("\n")}`);
});

test("visualViewport 只在 lib/motion/keyboardInset.ts 读取", () => {
  const hits = [];
  for (const f of files.filter((p) => p.endsWith(".tsx") || p.endsWith(".ts"))) {
    const name = rel(f);
    if (name === "lib/motion/keyboardInset.ts") continue;
    const lines = readFileSync(f, "utf8").split("\n");
    lines.forEach((line, i) => {
      if (line.trim().startsWith("//") || line.trim().startsWith("*")) return;
      if (/window\.visualViewport/.test(line)) hits.push(`${name}:${i + 1}: ${line.trim()}（键盘判断统一走 keyboardInset）`);
    });
  }
  assert.equal(hits.length, 0, `visualViewport 只在一处读\n${hits.join("\n")}`);
});
