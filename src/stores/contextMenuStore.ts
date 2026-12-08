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
  show: (p: { x: number; y: number; items: CtxMenuItem[]; source?: "mouse" | "longpress" }) => void;
  hide: () => void;
}

/** 全局唯一的上下文菜单状态：任何时刻只允许一个菜单存在。 */
export const useContextMenuStore = create<CtxMenuState>()((set) => ({
  open: false,
  x: 0,
  y: 0,
  items: [],
  source: "mouse",
  show: ({ x, y, items, source = "mouse" }) => {
    if (items.length === 0) return;
    set({ open: true, x, y, items, source });
  },
  hide: () => set({ open: false, items: [] }),
}));

/** 各界面接线用的极薄入口：只关心"在哪儿、弹什么" */
export function openContextMenu(
  e: { clientX: number; clientY: number; preventDefault?: () => void },
  items: CtxMenuItem[],
) {
  e.preventDefault?.();
  useContextMenuStore.getState().show({ x: e.clientX, y: e.clientY, items });
}

/** 触屏长按用：坐标来自 touch 事件 */
export function openContextMenuAt(x: number, y: number, items: CtxMenuItem[]) {
  useContextMenuStore.getState().show({ x, y, items, source: "longpress" });
}
