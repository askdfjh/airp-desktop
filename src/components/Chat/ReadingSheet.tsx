import { useEffect } from "react";
import { createPortal } from "react-dom";
import { ChevronRight } from "lucide-react";
import { useUIStore } from "@/stores/uiStore";
import { useProviderStore } from "@/stores/providerStore";
import { registerBackHandler } from "@/lib/androidBack";
import { FONT_OPTIONS, READER_FONT_OPTIONS, fontStateOf } from "@/lib/simpleSettingsMap";

/**
 * 阅读设置面板（对话页 ⋯ 打开）：只放“正在读这个故事时”真正会用到的东西——
 * 换模型、正文字号、字体、外观，再加几条与这个故事相关的操作。
 * 全局设置（密钥、同步、数据）不放这里，避免读小说时被一堆配置项打断。
 */
export function ReadingSheet({
  open,
  onClose,
  onOpenSetup,
  onOpenModel,
  onNewVolume,
  onRename,
  onExport,
  onDelete,
  isBlank,
}: {
  open: boolean;
  onClose: () => void;
  onOpenSetup: () => void;
  onOpenModel: () => void;
  onNewVolume: () => void;
  onRename: () => void;
  onExport: () => void;
  onDelete: () => void;
  isBlank: boolean;
}) {
  const messageFontSize = useUIStore((s) => s.messageFontSize);
  const setMessageFontSize = useUIStore((s) => s.setMessageFontSize);
  const readerFont = useUIStore((s) => s.readerFont);
  const setReaderFont = useUIStore((s) => s.setReaderFont);
  const theme = useUIStore((s) => s.theme);
  const setTheme = useUIStore((s) => s.setTheme);
  const activeModel = useProviderStore((s) => s.activeModel);
  const providers = useProviderStore((s) => s.providers);
  const activeProviderId = useProviderStore((s) => s.activeProviderId);
  const provider = providers.find((p) => p.id === activeProviderId);
  const fontState = fontStateOf(messageFontSize);

  useEffect(() => {
    if (!open) return;
    return registerBackHandler(() => {
      onClose();
      return true;
    });
  }, [open, onClose]);

  if (!open) return null;

  return createPortal(
    <div className="nx-sheetmask anim-overlay-in nx-sheetmask--top" onClick={onClose}>
      <div
        className="nx-sheet nx-sheet-in nx-actionsheet nx-readsheet"
        role="dialog"
        aria-label="阅读设置"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="nx-actionsheet-head">
          <h3>阅读设置</h3>
          <p>只影响这个故事的阅读体验，随时可以改。</p>
        </div>

        <button type="button" className="nx-readsheet-row" onClick={onOpenModel}>
          <span className="nx-readsheet-k">AI 模型</span>
          <span className="nx-readsheet-v">{provider ? `${provider.name} · ${activeModel}` : activeModel || "未设置"}</span>
          <ChevronRight size={15} />
        </button>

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
          <span className="nx-readsheet-k">字体</span>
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

        <div className="nx-readsheet-group">
          <span className="nx-readsheet-k">外观</span>
          <div className="nx-readsheet-seg">
            {([
              { id: "light", label: "浅色" },
              { id: "dark", label: "深色" },
              { id: "system", label: "跟随系统" },
            ] as const).map((o) => (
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

        <div className="nx-readsheet-ops">
          {!isBlank && (
            <button type="button" onClick={onOpenSetup}>故事设定</button>
          )}
          {!isBlank && (
            <button type="button" onClick={onNewVolume}>整理成新卷</button>
          )}
          <button type="button" onClick={onRename}>重命名</button>
          {!isBlank && (
            <button type="button" onClick={onExport}>导出这个故事</button>
          )}
          <button type="button" className="nx-readsheet-danger" onClick={onDelete}>
            {isBlank ? "删除这个聊天" : "删除这个故事"}
          </button>
        </div>

        <button type="button" className="nx-actionsheet-cancel" onClick={onClose}>关闭</button>
      </div>
    </div>,
    document.body,
  );
}
