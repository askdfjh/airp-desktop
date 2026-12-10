/**
 * 小说正文的 Markdown 规则（故事 / 自由聊天两条路径共用）。
 *
 * 这里只做「文本层」和「mdast 层」的小插件，不引入新依赖：
 * - remarkNovelSystemLines：整行 [系统播报] → div.nx-novel-sys（连续多行合成一块）
 * - remarkSoftBreaks：单个换行保留成换行（等价 remark-breaks）
 * - escapeNovelMarkers：novel 模式渲染前的转义，避免编号行 / - / * / --- / # 被吃成列表、分割线、标题
 */

/** mdast 节点里我们用到的字段（不引 @types/mdast，保持零依赖） */
interface MdNode {
  type: string;
  value?: string;
  children?: MdNode[];
  data?: { hName?: string; hProperties?: Record<string, unknown> };
}

/** 整行是一段系统播报：例如 `[距副本开启：00:03:00]`，允许被反引号包着 */
export function isSystemLine(line: string): boolean {
  const t = line.trim().replace(/^`+/, "").replace(/`+$/, "").trim();
  return t.length > 2 && t.startsWith("[") && t.endsWith("]");
}

function isFenceLine(line: string): boolean {
  return /^\s*```/.test(line);
}

/**
 * novel 模式：让行首的编号、列表符号、分割线、标题按原文显示。
 * 只处理代码围栏之外的行，且只转义行首那一个字符（CommonMark 的反斜杠转义）。
 * `*动作*`（星号后紧跟文字）不是列表，不动；`**加粗**` 也不动。
 */
export function escapeNovelMarkers(text: string): string {
  let inFence = false;
  return text
    .split("\n")
    .map((line) => {
      if (isFenceLine(line)) {
        inFence = !inFence;
        return line;
      }
      if (inFence) return line;
      const m = /^(\s*)(.*)$/.exec(line);
      const indent = m?.[1] ?? "";
      const body = m?.[2] ?? "";
      // 单独一行的分割线
      if (/^(?:-{3,}|\*{3,})\s*$/.test(body)) return `${indent}\\${body}`;
      // 行首标题
      if (/^#{1,6}\s/.test(body)) return `${indent}\\${body}`;
      // 行首无序列表（必须是 "- " 这种带空格的）
      if (/^[-*+]\s/.test(body)) return `${indent}\\${body}`;
      // 行首有序列表（"1. " 才算列表；"1、"本来就不是）
      if (/^\d+\.\s/.test(body)) return `${indent}${body.replace(/^(\d+)\./, "$1\\.")}`;
      return line;
    })
    .join("\n");
}

/** 把一段纯文本按行拆开：系统播报行 → span，其余 → 普通段落 */
function splitParagraph(node: MdNode): MdNode[] {
  const kids = node.children ?? [];
  if (kids.length === 0) return [node];
  // 带行内格式的段落不拆（避免把 **加粗** 之类拆坏）
  if (kids.some((k) => k.type !== "text")) return [node];
  const text = kids.map((k) => k.value ?? "").join("");
  const lines = text.split("\n");
  if (!lines.some((line) => isSystemLine(line))) return [node];

  const out: MdNode[] = [];
  let prose: string[] = [];
  let system: string[] = [];

  const flushProse = () => {
    const body = prose.join("\n");
    if (body.trim()) out.push({ type: "paragraph", children: [{ type: "text", value: body }] });
    prose = [];
  };
  const flushSystem = () => {
    if (!system.length) return;
    out.push({
      type: "novelSystemBlock",
      data: { hName: "div", hProperties: { className: ["nx-novel-sys"] } },
      children: system.map((line) => ({
        type: "novelSystemLine",
        data: { hName: "span" },
        children: [{ type: "text", value: line.trim() }],
      })),
    });
    system = [];
  };

  for (const line of lines) {
    if (isSystemLine(line)) {
      flushProse();
      system.push(line);
    } else {
      flushSystem();
      prose.push(line);
    }
  }
  flushSystem();
  flushProse();
  return out;
}

function walk(node: MdNode, fn: (n: MdNode) => void) {
  fn(node);
  for (const child of node.children ?? []) walk(child, fn);
}

/** remark 插件：系统播报行 → div.nx-novel-sys > span * n */
export function remarkNovelSystemLines() {
  return (tree: MdNode) => {
    const transform = (node: MdNode) => {
      if (!node.children) return;
      const next: MdNode[] = [];
      for (const child of node.children) {
        if (child.type === "paragraph") {
          next.push(...splitParagraph(child));
        } else {
          transform(child);
          next.push(child);
        }
      }
      node.children = next;
    };
    transform(tree);
    return tree;
  };
}

/** remark 插件：段落里的单个换行 → <br>（code / inlineCode 没有 children，天然不受影响） */
export function remarkSoftBreaks() {
  return (tree: MdNode) => {
    walk(tree, (node) => {
      if (!node.children) return;
      const next: MdNode[] = [];
      for (const child of node.children) {
        if (child.type === "text" && (child.value ?? "").includes("\n")) {
          const parts = (child.value ?? "").split("\n");
          parts.forEach((part, i) => {
            if (i > 0) next.push({ type: "break" });
            if (part) next.push({ type: "text", value: part });
          });
        } else {
          next.push(child);
        }
      }
      node.children = next;
    });
    return tree;
  };
}

/** 流式切块：按空行切开（不切代码围栏内部），最后一块 = 还在写 */
export interface StreamBlock {
  text: string;
  /** 还在增长，或代码围栏没闭合 */
  live: boolean;
  /** 围栏没闭合：这一块先按纯文本显示 */
  unclosedFence: boolean;
}

export function splitStreamBlocks(text: string): StreamBlock[] {
  const lines = text.split("\n");
  const blocks: string[][] = [];
  let cur: string[] = [];
  let fence = false;
  for (const line of lines) {
    const fenceLine = isFenceLine(line);
    if (fenceLine) fence = !fence;
    if (!fenceLine && !fence && line.trim() === "") {
      if (cur.length) {
        blocks.push(cur);
        cur = [];
      }
      continue;
    }
    cur.push(line);
  }
  if (cur.length) blocks.push(cur);
  if (!blocks.length) return [];

  return blocks.map((block, i) => {
    const body = block.join("\n");
    const fences = (body.match(/^\s*```/gm) ?? []).length;
    const last = i === blocks.length - 1;
    return {
      text: body,
      live: last,
      unclosedFence: last && fences % 2 === 1,
    };
  });
}
