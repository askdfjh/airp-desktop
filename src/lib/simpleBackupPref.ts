/**
 * 简洁设置「备份到文件」是否每次先询问密码（规范 UI5-3）。
 * 只记"要不要问"，不记密码本身；高级设置（数据页）里可以改回来。
 */
const KEY = "airp-simple-backup-ask";

export function loadAskBackupPassword(): boolean {
  try {
    const v = localStorage.getItem(KEY);
    return v === null ? true : v === "1";
  } catch {
    return true;
  }
}

export function saveAskBackupPassword(v: boolean): void {
  try {
    localStorage.setItem(KEY, v ? "1" : "0");
  } catch {
    /* 隐私模式不可写：下次启动仍按默认询问 */
  }
}
