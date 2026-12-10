import { Suspense, lazy, memo, useMemo } from "react";
import { escapeNovelMarkers, splitStreamBlocks } from "@/lib/markdown/novelPlugins";

const MarkdownInner = lazy(() => import("./MarkdownRenderer"));

/** 正文模式：novel = 故事排版（衬线、字号原样），chat = 自由聊天（无衬线、字号 −2） */
export type BodyMode = "novel" | "chat";

interface MessageBodyProps {
  content: string;
  mode?: BodyMode;
  /** 流式中：按空行切块，已闭合的块用 memo 缓存，只重渲染最后一块 */
  streaming?: boolean;
  /** 搜索结果关键词高亮 */
  highlight?: string;
  /** 基础字号（px）；chat 模式自动 −2。不传则用外层样式 */
  fontSize?: number;
  /** 是否套正文排版类名（经典界面自己有 seed-narration，传 false 只换渲染，不动字体） */
  typography?: boolean;
}

function MarkdownChunk({
  content,
  mode,
  highlight,
}: {
  content: string;
  mode: BodyMode;
  highlight?: string;
}) {
  return (
    <Suspense fallback={<pre className="text-sm whitespace-pre-wrap break-words">{content}</pre>}>
      <MarkdownInner content={content} mode={mode} highlight={highlight} />
    </Suspense>
  );
}

/** 流式里已经写完的块：props 不变就不重渲染 */
const FrozenChunk = memo(MarkdownChunk);

export function MessageBody({
  content,
  mode = "chat",
  streaming,
  highlight,
  fontSize,
  typography = true,
}: MessageBodyProps) {
  // novel 模式渲染前转义（不改存储内容），chat 模式不转义
  const text = useMemo(() => (mode === "novel" ? escapeNovelMarkers(content) : content), [content, mode]);
  const size = fontSize ? (mode === "novel" ? fontSize : fontSize - 2) : undefined;
  const className = typography
    ? `nx-msg-text ${mode === "novel" ? "nx-msg-text--serif" : "nx-msg-text--sans"}`
    : undefined;

  // 切块用原文：转义是渲染期的事，正在写的那一块显示原文才不会露出 `1\.`、`\---` 这类反斜杠
  const blocks = useMemo(() => (streaming ? splitStreamBlocks(content) : []), [streaming, content]);

  if (!streaming) {
    return (
      <div className={className} style={size ? { fontSize: size } : undefined}>
        <MarkdownChunk content={text} mode={mode} highlight={highlight} />
      </div>
    );
  }

  const liveIndex = blocks.length - 1;
  return (
    <div className={className} style={size ? { fontSize: size } : undefined}>
      {blocks.map((block, i) => {
        const raw = block.text;
        const escaped = mode === "novel" ? escapeNovelMarkers(raw) : raw;
        if (i !== liveIndex) {
          return <FrozenChunk key={`frozen-${i}`} content={escaped} mode={mode} highlight={highlight} />;
        }
        // 正在写的那一块：novel 按纯文本显示（不转义，也不必每帧解析 Markdown，
        // 顺带避免代码围栏没闭合时闪成半截代码块）；chat 按 Markdown 渲染，
        // 否则会先看到一堆 `**`、`###` 再跳变
        return mode === "novel" ? (
          <div key={`live-${i}`} className="nx-stream-plain">
            {raw}
          </div>
        ) : (
          <MarkdownChunk key={`live-${i}`} content={raw} mode={mode} highlight={highlight} />
        );
      })}
    </div>
  );
}
