import type { ProviderConfig } from "@/types";
import { inferVisionModels } from "@/lib/vision";

/**
 * v0 → v1 的一次性数据迁移。
 * Zustand persist 的 migrate 拿到的就是内层 state，不能再取 `.state`，返回值也必须是扁平 state。
 */
export function migrateProviderState(persistedState: unknown): Record<string, unknown> {
  const st = (persistedState && typeof persistedState === "object" ? persistedState : {}) as Record<string, unknown>;
  const providers: unknown[] = Array.isArray(st.providers) ? st.providers : [];
  const migratedProviders = providers.map((raw) => {
    const p = (raw ?? {}) as Partial<ProviderConfig>;
    const vm = inferVisionModels(Array.isArray(p.models) ? p.models : []);
    const { supportsImages: _drop, ...rest } = p;
    return { ...rest, visionModels: vm };
  });
  return { ...st, providers: migratedProviders };
}
