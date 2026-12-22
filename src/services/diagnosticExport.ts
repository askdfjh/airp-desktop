import { save as saveDialog } from "@tauri-apps/plugin-dialog";
import { writeExportTextFile } from "@/lib/saveTextFile";
import { buildDebugExport } from "@/services/debugExport";

/** 反馈问题：导出诊断信息（不含密钥），返回是否写出文件（规范 UI5-5） */
export async function exportDiagnosticFile(): Promise<boolean> {
  const data = await buildDebugExport();
  const stamp = new Date().toISOString().replace(/[:]/g, "-").slice(0, 19);
  const path = await saveDialog({
    title: "导出诊断信息",
    defaultPath: `灵叙诊断-${stamp}.json`,
    filters: [{ name: "JSON", extensions: ["json"] }],
  });
  if (!path) return false;
  await writeExportTextFile(path, JSON.stringify(data, null, 2));
  return true;
}
