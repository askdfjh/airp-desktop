// 角色状态的运行时接线：从库读 → 调模型拿 diff → 合并 → 落库。

import { loadCharacterStates, saveCharacterStates } from "@/lib/db";
import { chatStream } from "@/providers/openai";
import { refreshCharacterStates, type RefreshResult } from "./stateService.ts";

export async function refreshStatesForTurn(params: {
  sessionId: string;
  recentText: string;
  model: string;
  provider: { baseUrl: string; apiKey: string };
}): Promise<RefreshResult> {
  const states = await loadCharacterStates(params.sessionId);
  if (states.length === 0) return { states: [], changed: [], errors: [] };

  return refreshCharacterStates({
    states,
    recentText: params.recentText,
    save: (changed) => saveCharacterStates(params.sessionId, changed),
    complete: async (system, user) => {
      let raw = "";
      for await (const chunk of chatStream(
        [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
        params.model,
        params.provider.baseUrl,
        params.provider.apiKey,
        false,
        undefined,
        undefined,
        { temperature: 0.3, max_tokens: 400 },
      )) {
        raw += chunk.content;
      }
      return raw;
    },
  });
}
