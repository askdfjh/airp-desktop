import { createContext, useContext } from "react";

/**
 * 浮层挂载点：必须放在 .nr-app 内部，主题变量（theme-*）和
 * data-platform 才会一起继承下来（直接挂 body 会丢主题）。
 */
export const OVERLAY_ROOT_ID = "nr-overlay-root";

export function OverlayHost() {
  return <div id={OVERLAY_ROOT_ID} />;
}

export const OverlayHostContext = createContext<HTMLElement | null>(null);

export function useOverlayHost(): HTMLElement | null {
  return useContext(OverlayHostContext);
}
