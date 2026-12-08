import { useEffect, useRef, useState } from "react";
import { useProviderStore } from "@/stores/providerStore";
import { registerBackHandler } from "@/lib/androidBack";
import { Modal } from "@/components/motion";
import {
  ERROR_ACTION_LABELS,
  ERROR_RATE_RETRY_LABEL,
  topupUrlOf,
  type ChatErrorAction,
  type ChatErrorInfo,
} from "@/lib/friendlyError";

/**
 * 请求失败 → 人话错误卡片（原型 docs/prototype/narra_ui_prototype.html 的 errcard）。
 *
 * - 标题 + 一句说明 + 按错误类型给的按钮；
 * - "查看详情"打开弹窗显示原始报错（规范 UI1-3：详情里才显示 raw）；
 * - 限流（429）允许自动重试一次：卡片显示 5 秒倒计时，到点自动点一次"立即重试"。
 */
export function ErrorCard({
  error,
  allowAutoRetry = false,
  onAction,
}: {
  error: ChatErrorInfo;
  /** 是否允许 429 自动重试一次（由 useChat 按"本轮用户消息"记账，避免无限重试） */
  allowAutoRetry?: boolean;
  onAction: (action: ChatErrorAction) => void;
}) {
  const providerType = useProviderStore((s) => s.providers.find((p) => p.id === s.activeProviderId)?.type);
  const topupUrl = topupUrlOf(providerType);
  const [showDetail, setShowDetail] = useState(false);
  const [countdown, setCountdown] = useState<number | null>(
    allowAutoRetry && error.kind === "rate" ? 5 : null,
  );
  const firedRef = useRef(false);

  // 倒计时（仅限流自动重试）
  useEffect(() => {
    if (countdown === null || countdown <= 0) return;
    const t = window.setTimeout(() => setCountdown((c) => (c === null ? null : c - 1)), 1000);
    return () => window.clearTimeout(t);
  }, [countdown]);

  // 倒计时归零：自动重试一次（firedRef 保证只触发一次）
  useEffect(() => {
    if (countdown === null || countdown > 0 || firedRef.current) return;
    firedRef.current = true;
    onAction("retry");
  }, [countdown, onAction]);

  // 详情弹窗：接入 Android 分层返回
  useEffect(() => {
    if (!showDetail) return;
    return registerBackHandler(() => {
      setShowDetail(false);
      return true;
    });
  }, [showDetail]);

  // 余额类：服务商没有充值页时隐藏"打开充值页"，避免点了没反应
  const actions = error.actions.filter((a) => (a === "topup" ? !!topupUrl : true));

  return (
    <>
      <div className="nx-errcard">
        <div className="nx-errcard-head">
          <div className="nx-errcard-icon">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
              <path d="M10.2 3.6 2.6 17a2 2 0 0 0 1.7 3h15.4a2 2 0 0 0 1.7-3L11.8 3.6a1 1 0 0 0-1.6 0Z" />
              <line x1="12" y1="9" x2="12" y2="13.5" />
              <line x1="12" y1="16.6" x2="12" y2="16.7" />
            </svg>
          </div>
          <b className="nx-errcard-title">{error.title}</b>
        </div>
        <div className="nx-errcard-body">
          <p className="nx-errcard-detail">{error.detail}</p>

          {countdown !== null && (
            <p className="nx-errcard-countdown">{countdown > 0 ? `${countdown} 秒后自动重试…` : "正在重试…"}</p>
          )}

          <div className="nx-errcard-ops">
            {actions.map((action) => (
              <button
                key={action}
                type="button"
                className={
                  action === "retry" || action === "switchModel" || action === "switchVisionModel"
                    ? "nx-errbtn nx-errbtn--primary"
                    : "nx-errbtn"
                }
                onClick={() => onAction(action)}
              >
                {action === "retry" && error.kind === "rate"
                  ? ERROR_RATE_RETRY_LABEL
                  : ERROR_ACTION_LABELS[action]}
              </button>
            ))}
            <button type="button" className="nx-errbtn nx-errbtn--ghost" onClick={() => setShowDetail(true)}>
              查看详情
            </button>
          </div>
        </div>
      </div>

      <Modal
        open={showDetail}
        onClose={() => setShowDetail(false)}
        className="nx-rawdialog"
        maskClassName="nx-rawdialog-mask"
        labelledBy="nr-errdetail-title"
      >
        <div className="nx-rawdialog-head">
          <span id="nr-errdetail-title">错误详情</span>
          <button type="button" className="nx-errbtn nx-errbtn--ghost" onClick={() => setShowDetail(false)}>
            关闭
          </button>
        </div>
        <pre className="nx-rawdialog-body">{error.raw || "（没有更多信息）"}</pre>
      </Modal>
    </>
  );
}
