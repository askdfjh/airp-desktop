/**
 * 可叠加设定：重生 / 穿越 / 系统。
 * 三个都是平台上的"标签"而不是分类，所以能叠在任何题材上（「宅斗 + 重生」「末世 + 系统」）。
 * 纯模块：不导入 store、UI 或热梗表；兼容性由调用方用 popularTropes 判断后传进来。
 */

export interface StoryHook {
  id: "rebirth" | "transmigration" | "system";
  label: string;
  tropeId: string;
}

export const STORY_HOOKS: readonly StoryHook[] = [
  { id: "rebirth", label: "重生", tropeId: "reincarnation" },
  { id: "transmigration", label: "穿越", tropeId: "transmigration" },
  { id: "system", label: "系统", tropeId: "system" },
];

/** 当前题材可用的设定：题材本身就是它时隐藏，背景不兼容的也不给 */
export function availableHooks(topicTropeId: string, isCompatible: (tropeId: string) => boolean): StoryHook[] {
  return STORY_HOOKS.filter((hook) => hook.tropeId !== topicTropeId && isCompatible(hook.tropeId));
}

/** 重生与穿越互斥，系统可以和任意一个叠加；再点一次取消 */
export function toggleHook(selected: StoryHook["id"][], id: StoryHook["id"]): StoryHook["id"][] {
  if (selected.includes(id)) return selected.filter((item) => item !== id);
  const next = new Set(selected);
  if (id === "rebirth") next.delete("transmigration");
  if (id === "transmigration") next.delete("rebirth");
  next.add(id);
  // 固定按 STORY_HOOKS 顺序返回，避免顺序漂移
  return STORY_HOOKS.map((hook) => hook.id).filter((hookId) => next.has(hookId));
}

/** 把选中的设定映射成热梗 id（提示词用） */
export function hookTropeIds(hooks: readonly StoryHook["id"][]): string[] {
  return hooks
    .map((id) => STORY_HOOKS.find((hook) => hook.id === id)?.tropeId)
    .filter((id): id is string => !!id);
}

/** 把热梗 id 反查回设定 id（用于把用户的选中还原成设定） */
export function hookFromTropeId(tropeId: string | null | undefined): StoryHook | undefined {
  return STORY_HOOKS.find((hook) => hook.tropeId === tropeId);
}
