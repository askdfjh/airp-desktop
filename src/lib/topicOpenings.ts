import type { OpeningScenario } from "@/stores/onboardingStore";
import { getTopicScheme, type TopicAudience } from "@/lib/topicSchemes";
import { topicSeedsFor } from "@/lib/topicBases";
import { worldFoundationLabel } from "@/lib/worldFoundations";

export function getTopicOpeningScenarios(
  topicSchemeId: string | null | undefined,
  worldBaseId?: string | null,
  audience?: TopicAudience,
): OpeningScenario[] {
  const topic = getTopicScheme(topicSchemeId);
  if (!topic) return [];
  const base = worldBaseId ?? topic.worldBaseId;
  const worldLabel = worldFoundationLabel(base);
  // 种子过滤规则只留一份（topicBases.topicSeedsFor），这里只负责拼成场景对象
  const seeds = topicSeedsFor(topic, base, audience);

  return seeds.map((seed) => ({
    id: `topic:${topic.id}:${seed.id}`,
    name: seed.name,
    description: seed.focus,
    keywords: [topic.label, worldLabel, ...seed.tags].slice(0, 4),
    theme: base,
    audience: (seed.audiences as string[] | undefined)?.length ? ((seed.audiences as string[])[0] as "male" | "female") : undefined,
    sub: seed.sub,
    systemPromptTemplate:
      `你正在写一部发生在「${worldLabel}」中的沉浸式故事。题材是「${topic.label}」。` +
      `\n题材基础：${topic.description}` +
      `\n题材条目方向：${topic.entryHints.join("、")}` +
      `\n本次开局：${seed.name}。${seed.focus}` +
      (topic.tropeId === "infinite"
        ? "\n世界规则书负责守住主神空间与副本大框架；具体副本可直接进入大众熟知的影视、动漫、游戏、小说世界观，也可原创，并把任务、倒计时与代价落到具体剧情里。"
        : "\n世界规则书负责守住大框架不跑偏，题材条目负责驱动叙事冲突。"),
    openingMessage:
      `请从「${seed.name}」开始。` +
      `\n世界：${worldLabel}。题材：${topic.label}。` +
      `\n开局重点：${seed.focus}` +
      "\n请直接开始故事，不要列出选项，不要提问。",
  }));
}

export function getTopicOpeningScenario(
  topicSchemeId: string | null | undefined,
  scenarioId: string | null | undefined,
  worldBaseId?: string | null,
  audience?: TopicAudience,
) {
  return getTopicOpeningScenarios(topicSchemeId, worldBaseId, audience).find((scenario) => scenario.id === scenarioId);
}
