import { Component, type ErrorInfo, type ReactNode } from "react";
import { logError } from "@/lib/appLog";
import { writeClipboard } from "@/lib/clipboard";

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
  componentStack: string;
  copyState: "idle" | "done" | "failed";
}

/**
 * 全局渲染兜底：任何未捕获的渲染期异常都落到中文恢复页，
 * 避免整棵 React 树被卸载后只剩白屏。
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    error: null,
    componentStack: "",
    copyState: "idle",
  };

  private copyTimer: ReturnType<typeof setTimeout> | null = null;

  static getDerivedStateFromError(error: unknown): Partial<ErrorBoundaryState> {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  componentDidCatch(error: unknown, info: ErrorInfo): void {
    const normalized = error instanceof Error ? error : new Error(String(error));
    const componentStack = info.componentStack ?? "";
    this.setState({ componentStack });
    logError("react-error-boundary", `${normalized.name}: ${normalized.message}`, {
      stack: normalized.stack,
      componentStack,
    });
  }

  componentWillUnmount(): void {
    if (this.copyTimer) clearTimeout(this.copyTimer);
  }

  private errorText(): string {
    const { error, componentStack } = this.state;
    return [
      `时间：${new Date().toLocaleString("zh-CN")}`,
      `错误：${error ? `${error.name}: ${error.message}` : "未知错误"}`,
      error?.stack ? `堆栈：\n${error.stack}` : "",
      componentStack ? `组件栈：${componentStack}` : "",
    ]
      .filter(Boolean)
      .join("\n\n");
  }

  private async copyError(): Promise<void> {
    const copied = await writeClipboard(this.errorText());
    this.setState({ copyState: copied ? "done" : "failed" });
    if (this.copyTimer) clearTimeout(this.copyTimer);
    this.copyTimer = setTimeout(() => this.setState({ copyState: "idle" }), 2500);
  }

  render(): ReactNode {
    const { error, copyState } = this.state;
    if (!error) return this.props.children;

    const summary = `${error.name}: ${error.message || "未知错误"}`;
    const copyLabel =
      copyState === "done" ? "已复制" : copyState === "failed" ? "复制失败" : "复制错误信息";

    return (
      <div
        style={{
          position: "fixed",
          inset: 0,
          zIndex: 9999,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          overflow: "auto",
          padding: 24,
          background: "var(--seed-bg, #f7f4ee)",
          color: "var(--seed-fg, #24221e)",
        }}
      >
        <div
          style={{
            width: "100%",
            maxWidth: 560,
            padding: "28px 28px 24px",
            background: "var(--seed-surface, #fffdf8)",
            border: "1px solid var(--seed-border, rgba(0,0,0,0.12))",
            borderRadius: 16,
            boxShadow: "0 16px 64px rgba(0,0,0,0.22)",
          }}
        >
          <div
            style={{
              marginBottom: 10,
              fontSize: 12,
              letterSpacing: "0.08em",
              color: "var(--seed-muted, #77736b)",
            }}
          >
            灵叙 · 异常恢复
          </div>

          <h1 style={{ margin: "0 0 10px", fontSize: 20, lineHeight: 1.35, fontWeight: 600 }}>
            应用遇到了一点问题
          </h1>

          <p
            style={{
              margin: "0 0 18px",
              fontSize: 14,
              lineHeight: 1.65,
              color: "var(--seed-muted, #77736b)",
            }}
          >
            界面渲染时发生异常。你的本地数据不会因此丢失，重新加载通常可以恢复。
          </p>

          <div
            style={{
              padding: "12px 14px",
              borderRadius: 10,
              background: "var(--seed-accent-bg, rgba(120,100,70,0.08))",
              border: "1px solid var(--seed-border, rgba(0,0,0,0.08))",
            }}
          >
            <div
              style={{
                marginBottom: 6,
                fontSize: 11,
                letterSpacing: "0.05em",
                color: "var(--seed-muted, #77736b)",
              }}
            >
              错误摘要
            </div>
            <pre
              style={{
                margin: 0,
                maxHeight: 180,
                overflow: "auto",
                whiteSpace: "pre-wrap",
                wordBreak: "break-word",
                fontFamily: "ui-monospace, SFMono-Regular, Consolas, monospace",
                fontSize: 12,
                lineHeight: 1.6,
                color: "var(--seed-fg, #24221e)",
              }}
            >
              {summary}
            </pre>
          </div>

          <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginTop: 20 }}>
            <button
              type="button"
              onClick={() => window.location.reload()}
              style={{
                padding: "10px 18px",
                border: "1px solid var(--seed-accent, #6c5c45)",
                borderRadius: 9,
                background: "var(--seed-accent, #6c5c45)",
                color: "#fff",
                fontSize: 14,
                cursor: "pointer",
              }}
            >
              重新加载应用
            </button>

            <button
              type="button"
              onClick={() => void this.copyError()}
              style={{
                padding: "10px 18px",
                border: "1px solid var(--seed-border, rgba(0,0,0,0.16))",
                borderRadius: 9,
                background: "transparent",
                color: "var(--seed-fg, #24221e)",
                fontSize: 14,
                cursor: "pointer",
              }}
            >
              {copyLabel}
            </button>
          </div>

          {copyState === "failed" && (
            <p style={{ margin: "12px 0 0", fontSize: 12, lineHeight: 1.5, color: "var(--seed-muted, #77736b)" }}>
              复制失败，可手动选中上方错误信息。
            </p>
          )}
        </div>
      </div>
    );
  }
}
