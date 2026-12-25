// 主要角色默认后台批量生成：一次抽签 → 一次合成 → 落成角色卡，不阻塞开场。
// 模型调用由调用方注入，便于测试与切换供应商。

import type { CharacterCard } from "@/types";
import { buildCardPrompt, parseCardResponse, toCharacterCard, type CardDraft, type StoryCardContext } from "./cardPrompt.ts";
import type { Sketch } from "./skeleton.ts";
import type { SessionDraw } from "./draw.ts";

export interface GenerateCastOptions {
  draw: SessionDraw;
  /** 注入的模型调用：返回原始文本 */
  complete: (system: string, user: string) => Promise<string>;
  worldBookId?: string | null;
  context?: StoryCardContext;
  /** 可选：预渲染好的冷却骨架，不传则按 draw.seed 现场生成 */
  sketch?: Sketch;
  attempts?: number;
}

export interface GenerateCastResult {
  cards: CharacterCard[];
  drafts: CardDraft[];
  errors: string[];
  attempts: number;
}

export async function generateCastCards(options: GenerateCastOptions): Promise<GenerateCastResult> {
  const { draw, complete, worldBookId = null, context, sketch } = options;
  const maxAttempts = Math.max(1, options.attempts ?? 2);
  const prompt = buildCardPrompt(draw, sketch, context);

  let best: GenerateCastResult = { cards: [], drafts: [], errors: [], attempts: 0 };
  let lastError = "";

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let raw = "";
    try {
      raw = await complete(prompt.system, prompt.user);
    } catch (error) {
      const msg = (error as Error).message;
      lastError = `第 ${attempt} 次调用失败：${msg}`;
      best = { cards: [], drafts: [], errors: [lastError], attempts: attempt };
      if (attempt < maxAttempts && /429|rate.?limit|too many|quota|限流/i.test(msg)) {
        await new Promise((r) => setTimeout(r, 5000));
      }
      continue;
    }

    const parsed = parseCardResponse(raw, draw.cast.length);
    // 用 >= 让每次尝试的结果覆盖上一次：否则全程 0 张卡时，解析错误会被兜底文案冲掉
    if (parsed.cards.length >= best.cards.length) {
      best = {
        cards: parsed.cards.map((draft) => toCharacterCard(draft, draw, worldBookId)),
        drafts: parsed.cards,
        errors: parsed.errors,
        attempts: attempt,
      };
    }
    if (parsed.cards.length === draw.cast.length && parsed.errors.length === 0) break;
  }

  if (best.cards.length === 0 && best.errors.length === 0) {
    best.errors = [lastError || "模型没有产出可用的角色卡"];
  }
  return best;
}
