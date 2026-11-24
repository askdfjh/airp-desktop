import { createPortal } from "react-dom";
import { Undo2, X } from "lucide-react";

/** 5 秒可撤销提示（规范 UI6-3）：删除/移出收藏后不弹确认，直接给一次后悔机会 */
export function UndoToast({
  message,
  onUndo,
  onClose,
  bottom = 20,
}: {
  message: string;
  onUndo: () => void;
  onClose: () => void;
  bottom?: number;
}) {
  return createPortal(
    <div className="nx-toast nx-toast--undo" role="status" style={{ bottom }}>
      <span className="nx-toast-msg">{message}</span>
      <button type="button" className="nx-toast-undo" onClick={onUndo}>
        <Undo2 size={14} /> 撤销
      </button>
      <button type="button" className="nx-iconbtn nx-toast-x" aria-label="关闭提示" onClick={onClose}>
        <X size={14} />
      </button>
    </div>,
    document.body,
  );
}
