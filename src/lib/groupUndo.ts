/**
 * 删除整本书后的撤销交接（规范 UI4-2）：对话页删除故事后回到书架，
 * 把"刚删了什么"带过去，让书架弹出 5 秒可撤销提示。
 * 只存在内存，不持久化。
 */
export interface PendingGroupUndo {
  ids: string[];
  key: string;
  title: string;
  hadFavorite: boolean;
}

let pending: PendingGroupUndo | null = null;

export function setPendingGroupUndo(u: PendingGroupUndo): void {
  pending = u;
}

export function takePendingGroupUndo(): PendingGroupUndo | null {
  const p = pending;
  pending = null;
  return p;
}
