import { ChevronRight } from "lucide-react";
import type { Session } from "@/types";
import { useUIStore } from "@/stores/uiStore";
import { useProviderStore } from "@/stores/providerStore";
import { Sheet } from "@/components/motion";
import {
  FONT_OPTIONS, READER_FONT_OPTIONS, REPLY_OPTIONS, THEME_OPTIONS,
  fontStateOf,
} from "@/lib/simpleSettingsMap";

/**
 * 阅读设置面板（对话页 ⋯ 打开）：
 * 换当前会话模型、调整阅读外观（主题 / 正文字号 / 阅读字体）、回复长度（故事模式下）与常用操作。
 * 主题/字号/字体/回复长度均与「我的」设置同源对齐，即时生效。
 */
export function ReadingSheet({
  open,
  session,
  styleBlank,
  onClose,
  onOpenSetup,
  onOpenModel,
  onNewVolume,
  onRename,
  onSearch,
  onExport,
  onOpenSettings,
  onDelete,
  isChat,
}: {
  open: boolean;
  session: Session;
  styleBlank: boolean;
  onClose: () => void;
  onOpenSetup: () => void;
  onOpenModel: () => void;
  onNewVolume: () => void;
  onRename: () => void;
  onSearch: () => void;
  onExport: () => void;
  onOpenSettings: () => void;
  onDelete: () => void;
  isChat: boolean;
}) {
  const messageFontSize = useUIStore((s) => s.messageFontSize);
  const setMessageFontSize = useUIStore((s) => s.setMessageFontSize);
  const readerFont = useUIStore((s) => s.readerFont);
  const setReaderFont = useUIStore((s) => s.setReaderFont);
  const theme = useUIStore((s) => s.theme);
  const setTheme = useUIStore((s) => s.setTheme);
  const replyLength = useUIStore((s) => s.replyLength);
  const setReplyLength = useUIStore((s) => s.setReplyLength);
  const activeModel = useProviderStore((s) => s.activeModel);
  const providers = useProviderStore((s) => s.providers);
  const activeProviderId = useProviderStore((s) => s.activeProviderId);
  const effProviderId = session.providerId || activeProviderId;
  const effProvider =
    providers.find((p) => p.id === effProviderId) ??
    providers.find((p) => p.id === activeProviderId);
  const effModel = session.model || activeModel;
  const fontState = fontStateOf(messageFontSize);

  return (
    <Sheet
      open={open}
      onClose={onClose}
      className="nx-sheet nx-actionsheet nx-readsheet"
      maskClassName="nx-sheetmask nx-sheetmask--top"
      labelledBy="nr-readsheet-title"
    >
      <div className="nx-actionsheet-head">
        <h3 id="nr-readsheet-title">阅读设置</h3>
        <p>
          {isChat
            ? "调整阅读外观与当前聊天模型，外观偏好全局生效。"
            : "调整阅读外观与当前故事模型，外观偏好全局生效。"}
        </p>
      </div>

        <button type="button" className="nx-readsheet-row" onClick={onOpenModel}>
          <span className="nx-readsheet-k">AI 模型</span>
          <span className="nx-readsheet-v">
            {effProvider ? `${effProvider.name} · ${effModel || "未设置"}` : effModel || "未设置"}
          </span>
          <ChevronRight size={15} />
        </button>

        <div className="nx-readsheet-card">
          <div className="nx-readsheet-group">
            <span className="nx-readsheet-k">主题</span>
            <div className="nx-readsheet-seg">
              {THEME_OPTIONS.map((o) => (
                <button
                  key={o.id}
                  type="button"
                  className={theme === o.id ? "on" : ""}
                  onClick={() => setTheme(o.id)}
                >
                  {o.label}
                </button>
              ))}
            </div>
          </div>

          <div className="nx-readsheet-group">
            <span className="nx-readsheet-k">正文字号</span>
            <div className="nx-readsheet-seg">
              {FONT_OPTIONS.map((o) => (
                <button
                  key={o.id}
                  type="button"
                  className={fontState === o.id ? "on" : ""}
                  onClick={() => setMessageFontSize(o.size)}
                >
                  {o.label}
                </button>
              ))}
            </div>
          </div>

          <div className="nx-readsheet-group">
            <span className="nx-readsheet-k">阅读字体</span>
            <div className="nx-readsheet-seg">
              {READER_FONT_OPTIONS.map((o) => (
                <button
                  key={o.id}
                  type="button"
                  className={readerFont === o.id ? "on" : ""}
                  onClick={() => setReaderFont(o.id)}
                  title={o.hint}
                >
                  {o.label}
                </button>
              ))}
            </div>
          </div>

          {!isChat && !styleBlank && (
            <div className="nx-readsheet-group">
              <span className="nx-readsheet-k">回复长度</span>
              <div className="nx-readsheet-seg">
                {REPLY_OPTIONS.map((o) => (
                  <button
                    key={o.id}
                    type="button"
                    className={replyLength === o.id ? "on" : ""}
                    onClick={() => setReplyLength(o.id)}
                    title={o.hint}
                  >
                    {o.label}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="nx-readsheet-ops">
          {!isChat && (
            <button type="button" onClick={onOpenSetup}>故事档案</button>
          )}
          {!isChat && (
            <button type="button" onClick={onNewVolume}>整理成新卷</button>
          )}
          <button type="button" onClick={onSearch}>搜索消息</button>
          <button type="button" onClick={onRename}>重命名</button>
          {!isChat && (
            <button type="button" onClick={onExport}>导出这个故事</button>
          )}
          <button type="button" onClick={onOpenSettings}>更多设置</button>
          <button type="button" className="nx-readsheet-danger" onClick={onDelete}>
            {isChat ? "删除这个聊天" : "删除这个故事"}
          </button>
        </div>

        <button type="button" className="nx-actionsheet-cancel" onClick={onClose}>关闭</button>
    </Sheet>
  );
}
