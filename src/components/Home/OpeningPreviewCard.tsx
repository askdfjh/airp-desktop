import { RefreshCw, Sparkles, SlidersHorizontal } from "lucide-react";
import type { TopicScheme } from "@/lib/topicSchemes";
import { getWorldFoundation, worldFoundationLabel } from "@/lib/worldFoundations";
import type { SessionDraw } from "@/lib/randomness/draw";
import { describeTopicWorld, getStagePreviewCopy } from "@/lib/stagePreviewCopy";
import { STORY_HOOKS, type StoryHook } from "@/lib/storyHooks";
import type { RomanceWeightId, TopicOpeningPlanConfig } from "@/lib/openingPlans";
import type { WorldBook } from "@/types";

export type PreviewPhase = "idle" | "exiting" | "entering" | "swap";

interface OpeningPreviewCardProps {
  mode: "random" | "topic" | "book";
  phase: PreviewPhase;
  transitionKey: string;
  shimmerSeq: number;
  // 随机模式
  draw: SessionDraw | null;
  channel: "all" | "male" | "female";
  onRerollDraw: () => void;
  // 题材模式
  topic?: TopicScheme;
  effectiveBase?: string;
  baseOptions: string[];
  selectedScenario?: { name: string; description: string } | null;
  sceneMode: "ai" | "list";
  view: "player" | "novel";
  hooksSel: StoryHook["id"][];
  onSelectBase: (baseId: string) => void;
  onRerollBase: () => void;
  // 开局规划（场景单选 / 感情线比重单选 + 口味多选）
  planConfig?: TopicOpeningPlanConfig | null;
  openingSceneId?: string | null;
  openingRomanceWeight?: RomanceWeightId | null;
  openingFlavorIds?: string[];
  onSelectOpeningScene?: (sceneId: string | null) => void;
  onSelectOpeningRomanceWeight?: (weight: RomanceWeightId) => void;
  onToggleOpeningFlavor?: (flavorId: string) => void;
  onClearOpeningFlavors?: () => void;
  // 自建世界
  book?: WorldBook | null;
  bookBaseLabel?: string;
  onChangeBook: () => void;
}

const CHANNEL_LABELS: Record<"all" | "male" | "female", string> = {
  all: "全频道随机",
  male: "男频向",
  female: "女频向",
};

const HOOK_LABELS = Object.fromEntries(STORY_HOOKS.map((h) => [h.id, h.label])) as Record<StoryHook["id"], string>;

export function OpeningPreviewCard({
  mode,
  phase,
  transitionKey,
  shimmerSeq,
  draw,
  channel,
  onRerollDraw,
  topic,
  effectiveBase,
  baseOptions,
  selectedScenario,
  sceneMode,
  view,
  hooksSel,
  onSelectBase,
  onRerollBase,
  planConfig,
  openingSceneId = null,
  openingRomanceWeight = null,
  openingFlavorIds = [],
  onSelectOpeningScene,
  onSelectOpeningRomanceWeight,
  onToggleOpeningFlavor,
  onClearOpeningFlavors,
  book,
  bookBaseLabel,
  onChangeBook,
}: OpeningPreviewCardProps) {
  const activeBase =
    mode === "random"
      ? draw?.stage.base ?? "modern"
      : mode === "topic"
        ? effectiveBase ?? topic?.worldBaseId ?? "modern"
        : "custom";

  const foundation = getWorldFoundation(activeBase);
  const viewLabel = view === "player" ? "玩家视角" : "小说视角";
  const openingStyleLabel =
    mode === "random"
      ? "AI 即兴开篇"
      : sceneMode === "list"
        ? selectedScenario
          ? `${viewLabel} · 预设「${selectedScenario.name}」`
          : `${viewLabel} · 预设池随机`
        : `${viewLabel} · AI 即兴`;

  const stageCopy = draw ? getStagePreviewCopy(draw.stage.id) : null;

  return (
    <section
      className="nx-preview"
      data-preview-phase={phase}
      aria-live="polite"
    >
      {shimmerSeq > 0 && (
        <div
          key={`shimmer-${shimmerSeq}`}
          className="nx-preview-shimmer"
          data-shimmering="true"
          aria-hidden="true"
        />
      )}

      {mode === "random" && draw && stageCopy && (
        <div key={transitionKey} className="nx-preview-stagger">
          <div className="nx-preview-head">
            <div className="nx-preview-eyebrow">
              <Sparkles size={13} className="nx-preview-spark" />
              <span className="nx-preview-kicker">随机开局</span>
              <span className="nx-preview-pill">{CHANNEL_LABELS[channel]}</span>
              <span className="nx-preview-pill">{foundation.label}</span>
              <span className="nx-preview-pill">{draw.protagonistGender === "female" ? "女主" : "男主"}</span>
            </div>
            <button
              type="button"
              className="nx-preview-reroll"
              data-spinning={shimmerSeq > 0 ? "true" : undefined}
              onClick={onRerollDraw}
            >
              <RefreshCw key={`spin-${shimmerSeq}`} size={12.5} /> 换一个
            </button>
          </div>

          <div className="nx-preview-title-row nx-preview-stagger" data-step="2">
            <h3 className="nx-preview-title">{draw.stage.label}</h3>
            {draw.mechanics.length > 0 && (
              <div className="nx-preview-bases">
                {draw.mechanics.map((m) => (
                  <span key={m.id} className="nx-preview-tag nx-preview-tag--accent">
                    {m.label}
                  </span>
                ))}
              </div>
            )}
          </div>

          <p className="nx-preview-desc nx-preview-stagger" data-step="2">
            {stageCopy.intro}
          </p>

          <div className="nx-preview-footer nx-preview-stagger" data-step="3">
            <div className="nx-preview-tags">
              {stageCopy.tags.map((tag) => (
                <span key={tag} className="nx-preview-tag">{tag}</span>
              ))}
            </div>
            <span className="nx-preview-mode">{openingStyleLabel}</span>
          </div>
        </div>
      )}

      {mode === "topic" && topic && (
        <div key={transitionKey} className="nx-preview-stagger">
          <div className="nx-preview-head">
            <div className="nx-preview-eyebrow">
              <Sparkles size={13} className="nx-preview-spark" />
              <span className="nx-preview-kicker">开局预览</span>
            </div>
            {baseOptions.length > 1 && (
              <button
                type="button"
                className="nx-preview-reroll"
                data-spinning={shimmerSeq > 0 ? "true" : undefined}
                onClick={onRerollBase}
              >
                <RefreshCw key={`spin-${shimmerSeq}`} size={12.5} /> 换个背景
              </button>
            )}
          </div>

          <div className="nx-preview-title-row nx-preview-stagger" data-step="2">
            <h3 className="nx-preview-title">{topic.label}</h3>
            <div className="nx-preview-bases">
              {baseOptions.map((b) =>
                baseOptions.length > 1 ? (
                  <button
                    key={b}
                    type="button"
                    className={`nx-preview-base ${effectiveBase === b ? "on" : ""}`}
                    onClick={() => onSelectBase(b)}
                  >
                    {worldFoundationLabel(b)}
                  </button>
                ) : (
                  <span key={b} className="nx-preview-base on">{worldFoundationLabel(b)}</span>
                ),
              )}
            </div>
          </div>

          <p className="nx-preview-desc nx-preview-stagger" data-step="2">
            {(() => {
              const pickedScene = planConfig && openingSceneId
                ? planConfig.scenes.find((s) => s.id === openingSceneId)
                : null;
              return pickedScene ? pickedScene.hint : describeTopicWorld(topic.description, activeBase);
            })()}
          </p>

          {planConfig && (
            <div className="nx-preview-plans nx-preview-stagger" data-step="2">
              {planConfig.scenes.length > 0 && (
                <div className="nx-preview-plan-row">
                  <span className="nx-preview-plan-k">{planConfig.sceneLabel ?? "场景"}</span>
                  <div className="nx-preview-plan-chips" role="radiogroup" aria-label={`${planConfig.sceneLabel ?? "场景"}方向（单选）`}>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={openingSceneId === null}
                      className={`nx-preview-chip ${openingSceneId === null ? "on" : ""}`}
                      onClick={() => onSelectOpeningScene?.(null)}
                    >
                      随机
                    </button>
                    {planConfig.scenes.map((sc) => (
                      <button
                        key={sc.id}
                        type="button"
                        role="radio"
                        aria-checked={openingSceneId === sc.id}
                        className={`nx-preview-chip ${openingSceneId === sc.id ? "on" : ""}`}
                        title={sc.hint}
                        onClick={() => onSelectOpeningScene?.(sc.id)}
                      >
                        {sc.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {(() => {
                const activeWeight = openingRomanceWeight ?? planConfig.defaultRomanceWeight ?? "main";
                const isNoRomance = Boolean(planConfig.romanceWeights?.length) && activeWeight === "none";
                return (
                  <>
                    {planConfig.romanceWeights && planConfig.romanceWeights.length > 0 && (
                      <div className="nx-preview-plan-row">
                        <span className="nx-preview-plan-k">感情线</span>
                        <div className="nx-preview-plan-chips" role="radiogroup" aria-label="感情线比重（单选）">
                          {planConfig.romanceWeights.map((rw) => {
                            const active = activeWeight === rw.id;
                            return (
                              <button
                                key={rw.id}
                                type="button"
                                role="radio"
                                aria-checked={active}
                                className={`nx-preview-chip ${active ? "on" : ""}`}
                                title={rw.id === "main" ? "默认按题材自然展开感情线" : rw.hint}
                                onClick={() => onSelectOpeningRomanceWeight?.(rw.id)}
                              >
                                {rw.uiLabel ?? rw.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {!isNoRomance && planConfig.flavors.length > 0 && (
                      <div className="nx-preview-plan-row">
                        <span className="nx-preview-plan-k">
                          避雷
                          <em className="nx-preview-plan-sub">
                            {openingFlavorIds.length > 0 ? `已避 ${openingFlavorIds.length}` : "选了绝不出现"}
                          </em>
                        </span>
                        <div className="nx-preview-plan-chips" role="group" aria-label="雷点排除（可多选，未选默认进随机池）">
                          <button
                            type="button"
                            aria-pressed={openingFlavorIds.length === 0}
                            className={`nx-preview-chip ${openingFlavorIds.length === 0 ? "on" : ""}`}
                            onClick={() => onClearOpeningFlavors?.()}
                          >
                            无
                          </button>
                          {planConfig.flavors.map((fl) => {
                            const active = openingFlavorIds.includes(fl.id);
                            return (
                              <button
                                key={fl.id}
                                type="button"
                                aria-pressed={active}
                                className={`nx-preview-chip ${active ? "on" : ""}`}
                                title={fl.hint}
                                onClick={() => onToggleOpeningFlavor?.(fl.id)}
                              >
                                {fl.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </>
                );
              })()}
            </div>
          )}

          {sceneMode === "list" && selectedScenario && (
            <div className="nx-preview-scene-note nx-preview-stagger" data-step="3">
              <strong>第一幕 · {selectedScenario.name}</strong>
              <span>{selectedScenario.description}</span>
            </div>
          )}

          <div className="nx-preview-footer nx-preview-stagger" data-step="3">
            <div className="nx-preview-tags">
              {hooksSel.map((id) => (
                <span key={id} className="nx-preview-tag nx-preview-tag--accent">
                  +{HOOK_LABELS[id]}
                </span>
              ))}
              {planConfig
                ? (() => {
                    const pickedScene = openingSceneId
                      ? planConfig.scenes.find((s) => s.id === openingSceneId)
                      : null;
                    const pickedWeight = planConfig.romanceWeights?.find(
                      (rw) => rw.id === (openingRomanceWeight ?? planConfig.defaultRomanceWeight),
                    );
                    const pickedAvoids = pickedWeight?.id === "none"
                      ? []
                      : openingFlavorIds
                          .map((id) => planConfig.flavors.find((f) => f.id === id))
                          .filter((f): f is NonNullable<typeof f> => !!f);
                    const customWeight = pickedWeight && pickedWeight.id !== "main" ? pickedWeight : null;
                    if (pickedScene || pickedAvoids.length > 0) {
                      return (
                        <>
                          {pickedScene && (
                            <span className="nx-preview-tag nx-preview-tag--accent">{pickedScene.label}</span>
                          )}
                          {customWeight && (
                            <span className="nx-preview-tag nx-preview-tag--accent">
                              {customWeight.id === "none" ? customWeight.label : `感情·${customWeight.label}`}
                            </span>
                          )}
                          {pickedAvoids.map((f) => (
                            <span key={f.id} className="nx-preview-tag">避·{f.label}</span>
                          ))}
                        </>
                      );
                    }
                    if (customWeight) {
                      return (
                        <>
                          <span className="nx-preview-tag nx-preview-tag--accent">
                            {customWeight.id === "none" ? customWeight.label : `感情·${customWeight.label}`}
                          </span>
                          {topic.entryHints.slice(0, 3).map((hint) => (
                            <span key={hint} className="nx-preview-tag">{hint}</span>
                          ))}
                        </>
                      );
                    }
                    return topic.entryHints.slice(0, 4).map((hint) => (
                      <span key={hint} className="nx-preview-tag">{hint}</span>
                    ));
                  })()
                : topic.entryHints.slice(0, 4).map((hint) => (
                    <span key={hint} className="nx-preview-tag">{hint}</span>
                  ))}
            </div>
            <span className="nx-preview-mode">{openingStyleLabel}</span>
          </div>
        </div>
      )}

      {mode === "book" && book && (
        <div key={transitionKey} className="nx-preview-stagger">
          <div className="nx-preview-head">
            <div className="nx-preview-eyebrow">
              <Sparkles size={13} className="nx-preview-spark" />
              <span className="nx-preview-kicker">自建世界预览</span>
              {bookBaseLabel && <span className="nx-preview-pill">{bookBaseLabel}</span>}
              <span className="nx-preview-pill">{book.entries.filter((e) => !e.disable).length} 条设定</span>
            </div>
            <button type="button" className="nx-preview-reroll" onClick={onChangeBook}>
              <SlidersHorizontal size={12.5} /> 更换世界
            </button>
          </div>

          <div className="nx-preview-title-row nx-preview-stagger" data-step="2">
            <h3 className="nx-preview-title">{book.name}</h3>
          </div>

          <p className="nx-preview-desc nx-preview-stagger" data-step="2">
            {book.description || book.theme || "按你的自建世界设定与规则条目展开第一幕。"}
          </p>

          {sceneMode === "list" && selectedScenario && (
            <div className="nx-preview-scene-note nx-preview-stagger" data-step="3">
              <strong>第一幕 · {selectedScenario.name}</strong>
              <span>{selectedScenario.description}</span>
            </div>
          )}

          <div className="nx-preview-footer nx-preview-stagger" data-step="3">
            <div className="nx-preview-tags">
              {book.entries
                .filter((e) => !e.disable)
                .slice(0, 4)
                .map((entry) => (
                  <span key={entry.id} className="nx-preview-tag">{entry.title}</span>
                ))}
            </div>
            <span className="nx-preview-mode">{openingStyleLabel}</span>
          </div>
        </div>
      )}
    </section>
  );
}
