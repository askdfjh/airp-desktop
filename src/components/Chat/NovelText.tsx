import { Fragment, type ReactNode } from "react";
import { parseStatusPanel, StatusPanel } from "./StatusPanel";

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
 * 代码围栏（```…```）单独处理：像状态面板就渲染成卡片，其余按代码块显示。
 */
export function renderNovelText(content: string): ReactNode {
  const normalized = (content ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (!normalized) return null;

  return splitFences(normalized);
}

/** 把正文按代码围栏切开，围栏内再判断是不是状态面板 */
function splitFences(content: string): ReactNode[] {
  const chunks: ReactNode[] = [];
  const fence = /```[^\n`]*\n([\s\S]*?)```/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = fence.exec(content))) {
    if (m.index > last) chunks.push(...renderProse(content.slice(last, m.index), `t${last}`));
    const rows = parseStatusPanel(m[1]);
    if (rows) {
      chunks.push(<StatusPanel rows={rows} raw={m[1].trim()} key={`rp-${m.index}`} />);
    } else {
      chunks.push(
        <pre className="nx-novel-code" key={`code-${m.index}`}>
          {m[1].replace(/\s+$/, "")}
        </pre>,
      );
    }
    last = m.index + m[0].length;
  }
  if (last < content.length) chunks.push(...renderProse(content.slice(last), `t${last}`));
  return chunks;
}

function renderProse(text: string, keyBase: string): ReactNode[] {
  const blocks = text.split(/\n{2,}/);
  const out: ReactNode[] = [];

  blocks.forEach((block, bi) => {
    const lines = block
      .split("\n")
      .map((l) => l.replace(/\s+$/, ""))
      // 落单的围栏行（流式输出中途还没闭合）不要当正文显示
      .filter((l) => l.trim().length > 0 && !/^`{3,}/.test(l.trim()));
    if (!lines.length) return;

    let pending: string[] = [];
    const flushText = () => {
      if (!pending.length) return;
      const key = `p-${keyBase}-${bi}-${out.length}`;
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
        <div className="nx-novel-sys" key={`sys-${keyBase}-${bi}-${out.length}`}>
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
