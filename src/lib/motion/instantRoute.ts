/**
 * 一次性标记：下一次页面切换直接切、不播 M2a 动画（M2b 共享元素过渡用）
 * 单独成文件，避免 heroTransition 依赖 React 组件。
 */
let instantNext = false;

export function setNextRouteInstant() {
  instantNext = true;
}

/** RouteTransition 每次切换时调用：取走标记（取完即失效） */
export function takeNextRouteInstant(): boolean {
  if (!instantNext) return false;
  instantNext = false;
  return true;
}

export function __resetInstantRoute() {
  instantNext = false;
}
