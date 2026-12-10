import { useState, type ReactNode } from "react";
import { Copy, Check } from "lucide-react";

/**
 * 统一的代码块外壳：和状态面板（nx-rp-panel）同一套视觉。
 * 浅底、12px 圆角、标题栏左边语言名右边复制按钮，正文等宽 + 横向滚动不换行。
 * 高亮由 rehype-highlight 生成 span.hljs-*，配色写在 narra.css（浅/深两套）。
 */
export function CodePanel({
  lang,
  code,
  children,
}: {
  lang?: string;
  code: string;
  /** rehype-highlight 处理过的节点；没有就用原始文本 */
  children?: ReactNode;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="nx-code-panel">
      <div className="nx-code-head">
        <span className="nx-code-lang">{lang || ""}</span>
        <button
          type="button"
          className="nx-rp-copy"
          onClick={() => {
            void navigator.clipboard.writeText(code).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            });
          }}
        >
          {copied ? <Check size={12} /> : <Copy size={12} />}
          {copied ? "已复制" : "复制"}
        </button>
      </div>
      <pre className="nx-code-body">
        <code className={lang ? `language-${lang}` : undefined}>{children ?? code}</code>
      </pre>
    </div>
  );
}
