import { useState } from "react";
import { Copy, Check } from "lucide-react";

/**
 * 模型常在回复里自己写一块「状态面板」，多放在代码围栏里，逐段「【标签】值」。
 * 这种内容不该当代码显示：统一渲染成浅色卡片（标签列 + 值列），并在卡片头保留复制原文。
 */
export function parseStatusPanel(text: string): Array<[string, string]> | null {
  const lines = text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2 || lines.length > 10) return null;
  const rows: Array<[string, string]> = [];
  for (const line of lines) {
    if (!line.startsWith("【")) return null;
    // 一行里可能并排写好几段：影响值】12　【心境】…
    const re = /【([^】\n]{1,12})】([^【\n]*)/g;
    let consumed = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(line))) {
      rows.push([m[1].trim(), m[2].trim().replace(/^[：:]\s*/, "")]);
      consumed += m[0].length;
    }
    if (consumed !== line.length) return null;
  }
  if (rows.length < 2 || rows.length > 24) return null;
  return rows;
}

export function StatusPanel({ rows, raw }: { rows: Array<[string, string]>; raw: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="nx-rp-panel">
      <div className="nx-rp-head">
        <span className="nx-rp-title">状态</span>
        <button
          type="button"
          className="nx-rp-copy"
          onClick={() => {
            void navigator.clipboard.writeText(raw).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            });
          }}
        >
          {copied ? <Check size={12} /> : <Copy size={12} />}
          {copied ? "已复制" : "复制"}
        </button>
      </div>
      <div className="nx-rp-rows">
        {rows.map(([k, v], i) => (
          <div className="nx-rp-row" key={`${k}-${i}`}>
            <span className="nx-rp-key">【{k}】</span>
            <span className="nx-rp-val">{v || "—"}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
