/**
 * 对话页“准备好截图了没”的小信号（M2b-3.6）
 * SimpleChat 在 useLayoutEffect 里写入；展开过渡在回调里等它（最多 150ms）。
 * 只有模块级变量 + 订阅，不依赖 React / store，避免循环引用。
 */

let readyKey: string | null = null;
let readyDone = false;
let busy = false;
const listeners = new Set<() => void>();

function emit() {
  for (const fn of listeners) fn();
}

/** 过渡要切到这本书：先标记“还没准备好”，避免沿用上一本的状态 */
export function expectChat(key: string | null) {
  if (readyKey === key && !readyDone) {
    readyDone = false;
    return;
  }
  readyKey = key;
  readyDone = false;
  emit();
}

/** SimpleChat：当前会话 + 消息是否加载完 */
export function setChatReady(key: string | null, done: boolean) {
  if (readyKey === key && readyDone === done) return;
  readyKey = key;
  readyDone = done;
  emit();
}

/** SimpleChat：是否正在生成回复（展开过渡要退回普通转场） */
export function setChatBusy(v: boolean) {
  busy = v;
}

export function isChatBusy(): boolean {
  return busy;
}

/** 当前对话页对应的书的 key（收回时用来在书架上找目标） */
export function currentChatKey(): string | null {
  return readyKey;
}

/**
 * 等到某本书的消息加载完；已经加载完立即返回，最多等 timeoutMs。
 * 超时不算失败，照常继续过渡。
 */
export function waitChatReady(key: string | null, timeoutMs = 150): Promise<void> {
  if (readyKey === key && readyDone) return Promise.resolve();
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      listeners.delete(check);
      clearTimeout(timer);
      resolve();
    };
    const check = () => {
      if (readyKey === key && readyDone) finish();
    };
    const timer = setTimeout(finish, Math.max(0, timeoutMs));
    listeners.add(check);
  });
}

/** 仅测试用：清空状态 */
export function __resetChatReady() {
  readyKey = null;
  readyDone = false;
  busy = false;
  listeners.clear();
}
