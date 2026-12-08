import { useEffect, useState } from "react";
import { keyboardInset, subscribeKeyboard } from "@/lib/motion/keyboardInset";

/**
 * 手机软键盘高度偏移（M4-3 起统一走 lib/motion/keyboardInset 的基准算法）。
 * 返回值仍是「键盘挡住了多少 px」，用于 fixed 元素让位。
 */
export function useKeyboardShift(): number {
  const [shift, setShift] = useState(0);

  useEffect(() => {
    setShift(keyboardInset());
    return subscribeKeyboard(() => setShift(keyboardInset()));
  }, []);

  return shift;
}
