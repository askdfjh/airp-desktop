import { open, writeTextFile } from "@tauri-apps/plugin-fs";

/**
 * 统一文本导出写入：
 * 安卓文档选择框返回的是 content:// URI，部分存储提供者不接受截断模式（wt），
 * 需用 truncate: false 打开刚创建的空文档写入；桌面端直接 writeTextFile。
 */
export async function writeExportTextFile(path: string, text: string): Promise<void> {
  const isAndroid = typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent);
  if (!isAndroid) {
    await writeTextFile(path, text);
    return;
  }
  const handle = await open(path, { write: true, create: true, truncate: false });
  try {
    await handle.write(new TextEncoder().encode(text));
  } finally {
    await handle.close();
  }
}
