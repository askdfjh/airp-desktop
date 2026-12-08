import { create } from "zustand";

export interface CtxMenuItem {
  label: string;
  onClick?: () => void | Promise<void>;
  danger?: boolean;
  disabled?: boolean;
  /** 收藏/启用类动作，显示对勾 */
  checked?: boolean;
}

interface CtxMenuState {
  open: boolean;
  x: number;
  y: number;
  items: CtxMenuItem[];
  /** 打开菜单的来源：鼠标右键 / 触屏长按 */
  source: "mouse" | "longpress";
  /** 被操作内容的摘要（长按时用于在菜单顶部提示"正在改哪一段"） */
  preview: string;
  show: (p: { x: number; y: number; items: CtxMenuItem[]; source?: "mouse" | "longpress"; preview?: string }) => void;
  hide: () => void;
}

/** 全局唯一的上下文菜单状态：任何时刻只允许一个菜单存在。 */
export const useContextMenuStore = create<CtxMenuState>()((set) => ({
  open: false,
  x: 0,
  y: 0,
  items: [],
  source: "mouse",
  preview: "",
  show: ({ x, y, items, source = "mouse", preview = "" }) => {
    if (items.length === 0) return;
    set({ open: true, x, y, items, source, preview });
  },
  hide: () => set({ open: false, items: [], preview: "" }),
}));

/** 各界面接线用的极薄入口：只关心"在哪儿、弹什么" */
export function openContextMenu(
  e: { clientX: number; clientY: number; preventDefault?: () => void },
  items: CtxMenuItem[],
) {
  e.preventDefault?.();
  useContextMenuStore.getState().show({ x: e.clientX, y: e.clientY, items });
}

/** 触屏长按用：坐标来自 touch 事件，preview 用于在菜单顶部标明操作对象 */
export function openContextMenuAt(x: number, y: number, items: CtxMenuItem[], preview = "") {
  useContextMenuStore.getState().show({ x, y, items, source: "longpress", preview });
}
