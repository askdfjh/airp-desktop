import { readText as readNative, writeText as writeNative } from "@tauri-apps/plugin-clipboard-manager";

/**
 * 统一剪贴板读取：优先走 Tauri 原生插件（安卓 WebView 里 navigator.clipboard.readText
 * 经常被拒绝，表现为点「粘贴」没反应），失败再退回浏览器 API。
 */
export async function readClipboard(): Promise<string | null> {
  try {
    const t = await readNative();
    if (typeof t === "string") return t;
  } catch {
    /* 非 Tauri 环境或权限不足 → 退回 WebView API */
  }
  try {
    if (navigator.clipboard?.readText) return await navigator.clipboard.readText();
  } catch {
    /* 浏览器也不给读 → 交给调用方提示手动粘贴 */
  }
  return null;
}

/** 统一剪贴板写入，同样优先原生插件 */
export async function writeClipboard(text: string): Promise<boolean> {
  try {
    await writeNative(text);
    return true;
  } catch {
    /* 退回浏览器 API */
  }
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
