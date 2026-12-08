import { Fragment, type ReactNode } from "react";

/**
 * 小说正文的轻度排版：把纯文本正文拆成段落，并处理三类常见的“原始标记”——
 * 1) 系统播报行（形如 `[距副本开启：00:03:00]`，常被模型用反引号包起来）→ 弱化的旁白块；
 * 2) 行内反引号 `xxx` → 去掉反引号，正文里不该出现原始 Markdown；
 * 3) **加粗** → 真正的加粗。
 * 不使用 innerHTML，全部走 React 节点，正文内容不会被当作 HTML 解析。
 */

/** 系统播报行：去掉包裹的反引号后，整体被 [] 包住 */
function isSystemLine(line: string): boolean {
  const t = line.trim().replace(/^`+/, "").replace(/`+$/, "").trim();
  return t.length > 2 && t.startsWith("[") && t.endsWith("]");
}

/** 去掉首尾包裹的反引号（只处理整段包裹，不动行内正常使用） */
function stripWrappedTicks(text: string): string {
  let t = text.trim();
  if (t.startsWith("`")) t = t.slice(1);
  if (t.endsWith("`")) t = t.slice(0, -1);
  return t.trim();
}

/** 行内：去反引号 + **加粗** */
function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const cleaned = text.replace(/`([^`]+)`/g, "$1");
  const parts = cleaned.split(/(\*\*[^*\n]+\*\*)/g);
  const out: ReactNode[] = [];
  parts.forEach((p, i) => {
    if (!p) return;
    if (p.length > 4 && p.startsWith("**") && p.endsWith("**")) {
      out.push(<strong key={`${keyPrefix}-b${i}`}>{p.slice(2, -2)}</strong>);
    } else {
      out.push(<Fragment key={`${keyPrefix}-t${i}`}>{p}</Fragment>);
    }
  });
  return out;
}

/**
 * 把正文渲染成段落节点。
 * 空行分段；段内连续的系统播报行合并成一个旁白块，其余行按换行拼接。
 */
export function renderNovelText(content: string): ReactNode {
  const normalized = (content ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (!normalized) return null;

  const blocks = normalized.split(/\n{2,}/);
  const out: ReactNode[] = [];

  blocks.forEach((block, bi) => {
    const lines = block.split("\n").map((l) => l.replace(/\s+$/, "")).filter((l) => l.trim().length > 0);
    if (!lines.length) return;

    let pending: string[] = [];
    const flushText = () => {
      if (!pending.length) return;
      const key = `p-${bi}-${out.length}`;
      const items = pending;
      out.push(
        <p className="nx-novel-p" key={key}>
          {items.map((line, li) => (
            <Fragment key={`${key}-${li}`}>
              {li > 0 && <br />}
              {renderInline(line, `${key}-${li}`)}
            </Fragment>
          ))}
        </p>,
      );
      pending = [];
    };

    let i = 0;
    while (i < lines.length) {
      if (!isSystemLine(lines[i])) {
        pending.push(lines[i]);
        i += 1;
        continue;
      }
      flushText();
      const sysLines: string[] = [];
      while (i < lines.length && isSystemLine(lines[i])) {
        sysLines.push(stripWrappedTicks(lines[i]));
        i += 1;
      }
      out.push(
        <div className="nx-novel-sys" key={`sys-${bi}-${out.length}`}>
          {sysLines.map((line, li) => (
            <span key={li}>{line}</span>
          ))}
        </div>,
      );
    }
    flushText();
  });

  return out;
}
