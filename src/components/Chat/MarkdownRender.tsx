import { lazy, Suspense } from "react";
import type { MarkdownMode } from "./MarkdownRenderer";

const MarkdownInner = lazy(() => import("./MarkdownRenderer"));

export function MarkdownRender({
  content,
  mode = "chat",
  highlight,
}: {
  content: string;
  mode?: MarkdownMode;
  highlight?: string;
}) {
  return (
    <Suspense fallback={<pre className="text-sm whitespace-pre-wrap break-words">{content}</pre>}>
      <MarkdownInner content={content} mode={mode} highlight={highlight} />
    </Suspense>
  );
}
