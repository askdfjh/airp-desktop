/**
 * 独立运行日志（错误/警告/关键信息）：
 * - 内存环形缓冲（最近 500 条），启动时从磁盘回读历史，无 DB/文件环境也能展示；
 * - 节流批量追加写入独立 LOG 文件（AppData/narra-runtime.log），与备份/同步/导入零交叉；
 * - 导出时先落盘再合并磁盘全部历史（最多 2000 行，按时间正序），绝不记录 API 密钥等敏感信息。
 */

export type LogLevel = "error" | "warn" | "info";

export interface RuntimeLogEntry {
  ts: number;
  level: LogLevel;
  tag: string;
  msg: string;
  meta?: unknown;
}

const MAX_MEM = 500;
const FLUSH_BATCH = 30;
const FLUSH_INTERVAL_MS = 30_000;
const MAX_FILE_LINES = 2000;

let memLogs: RuntimeLogEntry[] = [];
let pending: RuntimeLogEntry[] = [];
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let logPathPromise: Promise<string> | null = null;
let hydratePromise: Promise<void> | null = null;
// 串行化落盘：定时 flush 与退出 flush 可能并发，避免 append 交错丢行
let flushChain: Promise<void> = Promise.resolve();
// 日志文件行数（内存计数，-1 表示尚未探测）：避免每次落盘都读取整个文件
let fileLineCount = -1;

/** 规范化 tag：去掉外层重复的方括号（避免 [[motion-2b]]） */
function normalizeTag(tag: string): string {
  const trimmed = (tag || "").trim();
  if (/^\[[^\[\]]+\]$/.test(trimmed)) return trimmed.slice(1, -1);
  return trimmed || "app";
}

/** 惰性解析 LOG 文件绝对路径（AppData 下，落在 fs:scope $APPDATA/** 允许范围） */
async function resolveLogPath(): Promise<string> {
  if (logPathPromise) return logPathPromise;
  logPathPromise = (async () => {
    try {
      const { appDataDir } = await import("@tauri-apps/api/path");
      const dir = await appDataDir();
      return `${dir.replace(/[\\/]+$/, "")}/narra-runtime.log`;
    } catch {
      return "";
    }
  })();
  return logPathPromise;
}

export function formatLogLine(e: RuntimeLogEntry): string {
  const d = new Date(e.ts);
  const pad = (n: number) => String(n).padStart(2, "0");
  const time = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${String(d.getMilliseconds()).padStart(3, "0")}`;
  const meta = e.meta === undefined ? "" : ` | ${safeStringify(e.meta)}`;
  return `[${time}] [${e.level.toUpperCase()}] [${normalizeTag(e.tag)}] ${e.msg}${meta}`;
}

/** 解析单行落盘日志（兼容历史 [[tag]] 双括号写法） */
export function parseLogLine(line: string): RuntimeLogEntry | null {
  const m =
    /^\[(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d{1,3})?)\]\s+\[(ERROR|WARN|INFO)\]\s+\[(\[[^\]]+\][^\]]*|[^\]]+)\]\s?(.*)$/.exec(
      line.trimEnd(),
    );
  if (!m) return null;
  const ts = Date.parse(m[1].replace(" ", "T"));
  if (!Number.isFinite(ts)) return null;
  const level = m[2].toLowerCase() as LogLevel;
  const tag = normalizeTag(m[3]);
  const rest = m[4] ?? "";
  const sep = rest.indexOf(" | ");
  if (sep < 0) {
    return { ts, level, tag, msg: rest };
  }
  const msg = rest.slice(0, sep);
  const rawMeta = rest.slice(sep + 3);
  try {
    return { ts, level, tag, msg, meta: JSON.parse(rawMeta) };
  } catch {
    return { ts, level, tag, msg, meta: rawMeta };
  }
}

/** 把多行日志文本解析为条目数组（无时间头部的续行如 stack trace 归并到上一条的 msg） */
export function parseLogText(raw: string): RuntimeLogEntry[] {
  const entries: RuntimeLogEntry[] = [];
  for (const line of (raw || "").split(/\r?\n/)) {
    if (!line.trim()) continue;
    const parsed = parseLogLine(line);
    if (parsed) {
      entries.push(parsed);
    } else if (entries.length > 0) {
      entries[entries.length - 1].msg += `\n${line}`;
    }
  }
  return entries;
}

export function formatMetaText(meta: unknown): string {
  if (meta === undefined) return "";
  return safeStringify(meta);
}

function safeStringify(v: unknown): string {
  try {
    // Error 的 message / stack 是不可枚举属性，直接序列化只会得到 "{}"
    return JSON.stringify(v, (_key, value: unknown) =>
      value instanceof Error ? { name: value.name, message: value.message, stack: value.stack } : value,
    );
  } catch {
    return String(v);
  }
}

/** 部分调用方把 Error 直接当 msg 传进来；类型上按字符串收口 */
function messageText(msg: unknown): string {
  if (msg instanceof Error) return `${msg.name}: ${msg.message}`;
  return String(msg);
}

function entryKey(e: RuntimeLogEntry): string {
  return `${e.ts}|${e.level}|${normalizeTag(e.tag)}|${e.msg}`;
}

/** 把一批日志追加到 LOG 文件；行数用内存计数维护，超过上限时才读取并截断 */
async function flushBatch(lines: string[]): Promise<void> {
  if (lines.length === 0) return;
  try {
    const path = await resolveLogPath();
    if (!path) return;
    const { writeTextFile, readTextFile, mkdir } = await import("@tauri-apps/plugin-fs");
    const dir = path.slice(0, path.lastIndexOf("/"));
    if (dir) {
      await mkdir(dir, { recursive: true }).catch(() => {});
    }
    await writeTextFile(path, lines.join("\n") + "\n", { append: true });
    if (fileLineCount < 0) {
      // 首次落盘探测一次文件行数，之后只在内存里累加
      try {
        const raw = await readTextFile(path);
        fileLineCount = raw.split("\n").length;
      } catch {
        fileLineCount = lines.length;
      }
    } else {
      fileLineCount += lines.length;
    }
    if (fileLineCount > MAX_FILE_LINES + 500) {
      try {
        const raw = await readTextFile(path);
        const all = raw.split("\n").filter((l) => l.length > 0);
        const tail = all.slice(-MAX_FILE_LINES);
        await writeTextFile(path, tail.join("\n") + (tail.length ? "\n" : ""));
        fileLineCount = tail.length;
      } catch {
        /* 截断失败不影响主流程 */
      }
    }
  } catch {
    /* LOG 写入失败不应影响应用 */
  }
}

function doFlush(): void {
  if (pending.length === 0) return;
  const batch = pending;
  pending = [];
  const lines = batch.map(formatLogLine);
  flushChain = flushChain.then(() => flushBatch(lines));
}

function scheduleFlush(): void {
  if (pending.length >= FLUSH_BATCH) {
    doFlush();
  }
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    doFlush();
  }, FLUSH_INTERVAL_MS);
}

function record(level: LogLevel, tag: string, msg: string, meta?: unknown): void {
  const entry: RuntimeLogEntry = { ts: Date.now(), level, tag: normalizeTag(tag), msg: messageText(msg), meta };
  memLogs.push(entry);
  if (memLogs.length > MAX_MEM) memLogs = memLogs.slice(-MAX_MEM);
  pending.push(entry);
  scheduleFlush();
}

export function logError(tag: string, msg: string, meta?: unknown): void {
  record("error", tag, msg, meta);
}

export function logWarn(tag: string, msg: string, meta?: unknown): void {
  record("warn", tag, msg, meta);
}

/** 正常事件（如动效分支选择、性能数据）：会进内存和日志文件，但不刷错误提示 */
export function logInfo(tag: string, msg: string, meta?: unknown): void {
  record("info", tag, msg, meta);
}

/** 从磁盘回读历史运行日志合并进内存（重启/安卓后台被杀后仍可查看与导出历史报错） */
export async function hydrateRuntimeLogs(): Promise<void> {
  if (hydratePromise) return hydratePromise;
  hydratePromise = (async () => {
    try {
      const path = await resolveLogPath();
      if (!path) return;
      const { readTextFile } = await import("@tauri-apps/plugin-fs");
      const raw = await readTextFile(path);
      if (!raw) return;
      const diskEntries = parseLogText(raw);
      fileLineCount = raw.split("\n").length;
      if (diskEntries.length === 0) return;
      // 合并磁盘历史 + 本次启动已入内存的新日志，按时间去重
      const seen = new Set<string>();
      const merged: RuntimeLogEntry[] = [];
      for (const e of [...diskEntries.slice(-MAX_MEM), ...memLogs]) {
        const k = entryKey(e);
        if (seen.has(k)) continue;
        seen.add(k);
        merged.push(e);
      }
      memLogs = merged.slice(-MAX_MEM);
    } catch {
      /* 首次启动尚无日志文件或非 Tauri 环境 */
    }
  })();
  return hydratePromise;
}

/** 取最近 n 条日志（倒序：最新在前，用于界面展示） */
export function getLogs(n = 200): RuntimeLogEntry[] {
  return memLogs.slice(-n).reverse();
}

/** 内存中已有的日志条数（日志面板/诊断用） */
export function getLogCount(): number {
  return memLogs.length;
}

/** 格式化日志文本（供导出/复制，不含任何密钥） */
export function logsToText(entries = memLogs): string {
  return entries.map(formatLogLine).join("\n") + (entries.length ? "\n" : "");
}

/**
 * 读取全部可导出的日志条目（按时间正序：旧 → 新）：
 * 先把内存待写日志落盘，再读磁盘完整日志（最多 2000 行）；无磁盘环境时回退内存。
 */
export async function readAllLogsChronological(filter: LogLevel | "all" = "all"): Promise<RuntimeLogEntry[]> {
  await hydrateRuntimeLogs();
  await flushLogsAsync();
  let list: RuntimeLogEntry[] = [...memLogs];
  try {
    const path = await resolveLogPath();
    if (path) {
      const { readTextFile } = await import("@tauri-apps/plugin-fs");
      const raw = await readTextFile(path);
      const diskEntries = parseLogText(raw);
      if (diskEntries.length > 0) {
        const seen = new Set(diskEntries.map(entryKey));
        list = [...diskEntries];
        for (const e of memLogs) {
          const k = entryKey(e);
          if (!seen.has(k)) {
            seen.add(k);
            list.push(e);
          }
        }
      }
    }
  } catch {
    /* 无文件或非 Tauri 环境直接回退内存 */
  }
  return filter === "all" ? list : list.filter((e) => e.level === filter);
}

/** 导出全部运行日志文本（按时间正序，含磁盘历史 + 当前内存） */
export async function exportAllLogsText(filter: LogLevel | "all" = "all"): Promise<string> {
  const entries = await readAllLogsChronological(filter);
  return logsToText(entries);
}

/** 立即落盘（保留内存日志，避免日志面板内容消失）；退出/切后台前调用 */
export function flushLogs(): void {
  doFlush();
}

/** 立即落盘并等待写入完成（窗口关闭前调用，确保最后一批日志不丢） */
export async function flushLogsAsync(): Promise<void> {
  doFlush();
  await flushChain;
}

export function clearLogs(): void {
  memLogs = [];
  pending = [];
  fileLineCount = 0;
  hydratePromise = Promise.resolve();
  // 同步清空磁盘日志文件，避免下次重启又把已清空的旧日志读回来
  flushChain = flushChain.then(async () => {
    try {
      const path = await resolveLogPath();
      if (!path) return;
      const { writeTextFile } = await import("@tauri-apps/plugin-fs");
      await writeTextFile(path, "");
    } catch {
      /* 忽略无文件或非 Tauri 环境 */
    }
  });
}

/** 挂全局错误捕获（StrictMode 防重）。DB 未就绪时日志先入内存，落盘自动延后无副作用。 */
export function initRuntimeLog(): void {
  if ((window as unknown as { __narraLogInit?: boolean }).__narraLogInit) return;
  (window as unknown as { __narraLogInit?: boolean }).__narraLogInit = true;

  void hydrateRuntimeLogs();

  window.addEventListener("error", (ev) => {
    const msg = ev.message || "脚本错误";
    const loc = ev.filename ? `${ev.filename}${ev.lineno ? `:${ev.lineno}` : ""}` : "";
    logError("global-error", loc ? `${msg} @ ${loc}` : msg);
  });

  window.addEventListener("unhandledrejection", (ev) => {
    const reason =
      ev.reason instanceof Error
        ? `${ev.reason.message}${ev.reason.stack ? `\n${ev.reason.stack}` : ""}`
        : String(ev.reason ?? "未捕获的 Promise 拒绝");
    logError("unhandled-rejection", reason);
  });

  // 关闭/切后台时把待写日志立即落盘，避免丢失最后一批（Android WebView 尤其容易直接被杀）
  const flushOnExit = () => flushLogs();
  window.addEventListener("pagehide", flushOnExit);
  window.addEventListener("beforeunload", flushOnExit);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flushLogs();
  });
}
