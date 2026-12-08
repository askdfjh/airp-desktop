/**
 * 浮层栈：只让最上层响应 Esc 与返回键，并保证关闭顺序自上而下。
 * 规划：M1-4 4.2
 */
export interface LayerEntry {
  id: string;
  dismissible: boolean;
}

const stack: LayerEntry[] = [];
const listeners = new Set<() => void>();

function emit() {
  for (const fn of listeners) fn();
}

export function pushLayer(id: string, dismissible = true): void {
  const at = stack.findIndex((l) => l.id === id);
  if (at >= 0) stack.splice(at, 1);
  stack.push({ id, dismissible });
  emit();
}

export function removeLayer(id: string): void {
  const at = stack.findIndex((l) => l.id === id);
  if (at >= 0) {
    stack.splice(at, 1);
    emit();
  }
}

export function updateLayerDismissible(id: string, dismissible: boolean): void {
  const layer = stack.find((l) => l.id === id);
  if (!layer) return;
  if (layer.dismissible !== dismissible) {
    layer.dismissible = dismissible;
    emit();
  }
}

export function topLayer(): LayerEntry | null {
  return stack.length ? stack[stack.length - 1] : null;
}

export function isTopLayer(id: string): boolean {
  return topLayer()?.id === id;
}

/** 栈内是否还有比 id 更上层的浮层（用于 Esc 只关最上层） */
export function hasLayerAbove(id: string): boolean {
  const at = stack.findIndex((l) => l.id === id);
  return at >= 0 && at < stack.length - 1;
}

/** 关掉栈顶：返回是否真的处理了（栈顶不可关闭时不处理） */
export function dismissTop(onDismiss: (id: string) => boolean): boolean {
  const top = topLayer();
  if (!top || !top.dismissible) return false;
  return onDismiss(top.id);
}

export function layerCount(): number {
  return stack.length;
}

export function __resetLayers(): void {
  stack.length = 0;
  emit();
}
