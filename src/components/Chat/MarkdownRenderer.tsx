import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeHighlight from "rehype-highlight";
import rehypeRaw from "rehype-raw";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import { visit, SKIP } from "unist-util-visit";
import type { Root, Element, Text } from "hast";
import "highlight.js/styles/github-dark.css";
import { useCallback, useState, isValidElement } from "react";
import { Copy, Check } from "lucide-react";
import { openExternalUrl } from "@/lib/friendlyError";
import { parseStatusPanel, StatusPanel } from "./StatusPanel";

// 允许的 style 属性值：只放开常见排版属性，禁止 url()/expression 等可执行或可追踪写法
const STYLE_ALLOWED =
  /^(?![\s\S]*(?:url\s*\(|expression\s*\(|@import|javascript:))(?:\s*(?:color|background(?:-color)?|font(?:-weight|-style|-size|-family)?|text-align|text-decoration|line-height|white-space|opacity|letter-spacing)\s*:[^;<]*(?:;\s*)?)+$/i;

const sanitizeSchema = {
  ...defaultSchema,
  tagNames: [
    ...(defaultSchema.tagNames ?? []),
    "span",
    "div",
    "details",
    "summary",
    "ruby",
    "rt",
    "font",
  ],
  attributes: {
    ...defaultSchema.attributes,
    "*": [...(defaultSchema.attributes?.["*"] ?? []), "className", ["style", STYLE_ALLOWED]],
    span: [...(defaultSchema.attributes?.span ?? []), "className", ["style", STYLE_ALLOWED]],
    div: [...(defaultSchema.attributes?.div ?? []), "className", ["style", STYLE_ALLOWED]],
    font: [...(defaultSchema.attributes?.font ?? []), "color", "size", "face"],
  },
};

/** rehype 插件：搜索结果关键词高亮（在 code 内不高亮）。 */
function rehypeMarkText(term?: string) {
  return () => (tree: Root) => {
    if (!term) return;
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`(${escaped})`, "ig");
    const lower = term.toLowerCase();
    visit(tree, "text", (node: Text, index, parent) => {
      if (!parent || index === undefined) return;
      if ((parent as Element).tagName === "code") return;
      const parts = node.value.split(re).filter(Boolean);
      if (parts.length <= 1 && parts[0]?.toLowerCase() !== lower) return;
      const kids = parts.map((p) =>
        p.toLowerCase() === lower
          ? ({
              type: "element",
              tagName: "mark",
              properties: { className: ["seed-hl"] },
              children: [{ type: "text", value: p }],
            } as Element)
          : ({ type: "text", value: p } as Text)
      );
      parent.children.splice(index, 1, ...(kids as never[]));
      return [SKIP, index + kids.length];
    });
  };
}

const fg = "var(--seed-fg)";
const muted = "var(--seed-muted)";
const accent = "var(--seed-accent)";
const border = "var(--seed-border)";
const inputBg = "var(--seed-input-bg)";
const hoverBg = "var(--seed-hover-bg)";

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const copy = useCallback(() => {
    navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  }, [text]);
  return (
    <button
      onClick={copy}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 4,
        padding: "3px 10px",
        fontSize: 11,
        fontFamily: "inherit",
        color: muted,
        background: "transparent",
        border: "1px solid transparent",
        borderRadius: 6,
        cursor: "pointer",
        transition: "color 0.15s, background 0.15s",
      }}
      onMouseEnter={(e) => { e.currentTarget.style.background = hoverBg; e.currentTarget.style.color = fg; }}
      onMouseLeave={(e) => { e.currentTarget.style.background = "transparent"; e.currentTarget.style.color = muted; }}
    >
      {copied ? <Check size={12} /> : <Copy size={12} />}
      {copied ? "已复制" : "复制"}
    </button>
  );
}

/** 从 highlight 后的 React children 中递归提取纯文本（用于复制按钮） */
function extractText(node: React.ReactNode): string {
  if (typeof node === "string") return node;
  if (typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(extractText).join("");
  if (isValidElement(node)) {
    return extractText((node.props as { children?: React.ReactNode }).children);
  }
  return "";
}

export default function MarkdownRenderer({ content, highlight }: { content: string; highlight?: string }) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      rehypePlugins={[
        rehypeRaw,
        [rehypeSanitize, sanitizeSchema],
        rehypeHighlight,
        rehypeMarkText(highlight),
      ]}
      components={{
        code({ node, className, children, ...props }) {
          const match = /language-(\w+)/.exec(className ?? "");
          const textContent = extractText(children);
          // 无语言标记也可能来自块级代码：用节点位置/换行判断，避免被当成行内代码
          const isBlock =
            !!match ||
            (node?.position && node.position.start.line !== node.position.end.line) ||
            String(children).includes("\n");
          if (isBlock) {
            const lang = (match?.[1] ?? "").toLowerCase();
            const plainLang = !lang || ["text", "txt", "plain", "plaintext", "md", "markdown", "rp", "panel", "status", "yaml"].includes(lang);
            const panel = plainLang ? parseStatusPanel(textContent) : null;
            if (panel) return <StatusPanel rows={panel} raw={textContent} />;
            return (
              <div
                style={{
                  margin: "10px 0",
                  borderRadius: 10,
                  overflow: "hidden",
                  border: `1px solid ${border}`,
                  background: "#0d1117",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    padding: "4px 8px 4px 14px",
                    fontSize: 11,
                    color: muted,
                    background: "rgba(255,255,255,0.04)",
                    borderBottom: `1px solid ${border}`,
                  }}
                >
                  <span style={{ fontFamily: "var(--font-mono)" }}>{match ? match[1] : "代码"}</span>
                  <CopyButton text={textContent} />
                </div>
                <pre
                  style={{
                    margin: 0,
                    padding: "12px 14px",
                    overflowX: "auto",
                    fontSize: 13,
                    lineHeight: 1.6,
                    background: "transparent",
                  }}
                >
                  <code className={className} {...props} style={{ color: "#c9d1d9" }}>{children}</code>
                </pre>
              </div>
            );
          }
          return (
            <code
              style={{
                fontFamily: "var(--font-mono)",
                fontSize: "0.9em",
                padding: "2px 6px",
                borderRadius: 6,
                background: inputBg,
                border: `1px solid ${border}`,
                color: fg,
              }}
              {...props}
            >
              {children}
            </code>
          );
        },
        pre({ children }) { return <>{children}</>; },
        a({ href, children }) {
          // WebView 默认丢弃新窗口请求，target="_blank" 的链接点了没有反应；统一交给系统浏览器
          return (
            <a
              href={href}
              onClick={(e) => {
                e.preventDefault();
                if (href) void openExternalUrl(href);
              }}
              style={{ color: accent, textDecoration: "underline", textUnderlineOffset: 2 }}
            >
              {children}
            </a>
          );
        },
        p({ children }) {
          return (
            <p style={{ margin: "4px 0", lineHeight: 1.75, color: fg }}>
              {children}
            </p>
          );
        },
        ul({ children }) {
          return (
            <ul style={{ margin: "6px 0", paddingLeft: 22, listStyle: "disc", color: fg }}>
              {children}
            </ul>
          );
        },
        ol({ children }) {
          return (
            <ol style={{ margin: "6px 0", paddingLeft: 22, listStyle: "decimal", color: fg }}>
              {children}
            </ol>
          );
        },
        li({ children }) {
          return <li style={{ margin: "3px 0", lineHeight: 1.7 }}>{children}</li>;
        },
        blockquote({ children }) {
          return (
            <blockquote
              style={{
                margin: "8px 0",
                padding: "8px 14px",
                borderLeft: `3px solid ${accent}`,
                borderRadius: "0 8px 8px 0",
                background: "var(--seed-accent-bg)",
                color: muted,
              }}
            >
              {children}
            </blockquote>
          );
        },
        h1({ children }) {
          return (
            <h1 style={{ fontSize: 20, fontWeight: 600, margin: "14px 0 8px", color: fg, lineHeight: 1.4 }}>
              {children}
            </h1>
          );
        },
        h2({ children }) {
          return (
            <h2 style={{ fontSize: 17, fontWeight: 600, margin: "12px 0 6px", color: fg, lineHeight: 1.4 }}>
              {children}
            </h2>
          );
        },
        h3({ children }) {
          return (
            <h3 style={{ fontSize: 15, fontWeight: 600, margin: "10px 0 6px", color: fg, lineHeight: 1.4 }}>
              {children}
            </h3>
          );
        },
        h4({ children }) {
          return (
            <h4 style={{ fontSize: 14, fontWeight: 600, margin: "8px 0 4px", color: fg, lineHeight: 1.4 }}>
              {children}
            </h4>
          );
        },
        table({ children }) {
          return (
            <div style={{ margin: "10px 0", overflowX: "auto", borderRadius: 8, border: `1px solid ${border}` }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13, color: fg }}>
                {children}
              </table>
            </div>
          );
        },
        th({ children }) {
          return (
            <th
              style={{
                padding: "8px 12px",
                textAlign: "left",
                fontWeight: 600,
                color: muted,
                background: inputBg,
                borderBottom: `1px solid ${border}`,
                whiteSpace: "nowrap",
              }}
            >
              {children}
            </th>
          );
        },
        td({ children }) {
          return (
            <td style={{ padding: "8px 12px", borderBottom: `1px solid ${border}`, lineHeight: 1.6 }}>
              {children}
            </td>
          );
        },
        hr() {
          return <hr style={{ margin: "14px 0", border: "none", borderTop: `1px solid ${border}` }} />;
        },
        strong({ children }) {
          return <strong style={{ fontWeight: 600, color: fg }}>{children}</strong>;
        },
        em({ children }) {
          return <em style={{ color: fg }}>{children}</em>;
        },
      }}
    >
      {content}
    </ReactMarkdown>
  );
}
