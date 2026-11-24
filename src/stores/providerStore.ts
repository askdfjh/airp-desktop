import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { ProviderConfig } from "@/types";
import { inferVisionModels } from "@/lib/vision";

interface ProviderState {
  providers: ProviderConfig[];
  activeProviderId: string | null;
  activeModel: string;
  enabledProviders: Record<string, boolean>;
  addProvider: (p: ProviderConfig) => void;
  removeProvider: (id: string) => void;
  updateProvider: (id: string, p: Partial<ProviderConfig>) => void;
  setActiveProvider: (id: string) => void;
  setActiveModel: (m: string) => void;
  setEnabledProvider: (id: string, enabled: boolean) => void;
  initEnabledProviders: (providers: ProviderConfig[]) => void;
}

// 当前持久化结构版本号。升级触发 migrate 做一次性数据净化。
const PROVIDER_STORE_VERSION = 1;

export const useProviderStore = create<ProviderState>()(
  persist(
    (set) => ({
      providers: [],
      activeProviderId: null,
      activeModel: "",
      enabledProviders: {},
      addProvider: (p) => set((st) => ({
        providers: [...st.providers, p],
        activeProviderId: st.activeProviderId ?? p.id,
        enabledProviders: { ...st.enabledProviders, [p.id]: true },
      })),
      removeProvider: (id) => set((st) => {
        const { [id]: _, ...rest } = st.enabledProviders;
        return {
          providers: st.providers.filter((p) => p.id !== id),
          activeProviderId: st.activeProviderId === id ? null : st.activeProviderId,
          enabledProviders: rest,
        };
      }),
      updateProvider: (id, partial) => set((st) => ({
        providers: st.providers.map((p) => (p.id === id ? { ...p, ...partial } : p)),
      })),
      setActiveProvider: (id) => set({ activeProviderId: id }),
      setActiveModel: (m) => set({ activeModel: m }),
      setEnabledProvider: (id, enabled) => set((st) => ({
        enabledProviders: { ...st.enabledProviders, [id]: enabled },
      })),
      initEnabledProviders: (providers) => set((st) => {
        const ep: Record<string, boolean> = {};
        for (const p of providers) {
          ep[p.id] = st.enabledProviders[p.id] ?? true;
        }
        return { enabledProviders: ep };
      }),
    }),
    {
      name: "airp-providers",
      version: PROVIDER_STORE_VERSION,
      /**
       * v0 → v1 一次性迁移（对旧数据重新净化，覆盖此前误标的视觉模型）：
       * 视觉能力统一按【模型名推断】收敛到模型级 visionModels，删除旧的 service 级 supportsImages。
       * 规则：visionModels = inferVisionModels(models)
       *   - deepseek-v4-flash 这类文本模型 → 从视觉列表移除（不再能传图）
       *   - gcli-gemini-* 等视觉模型 → 自动识别保留
       * 注意：用户此前在设置中手动勾选的「非标准视觉模型」会被清空，需重新勾选一次。
       */
      migrate: (persistedState: any, version: number) => {
        if (version >= PROVIDER_STORE_VERSION) return persistedState;
        const st = persistedState?.state ?? {};
        const providers: unknown[] = Array.isArray(st.providers) ? st.providers : [];
        const migratedProviders = providers.map((raw) => {
          const p = (raw ?? {}) as Partial<ProviderConfig>;
          const vm = inferVisionModels(Array.isArray(p.models) ? p.models : []);
          const { supportsImages: _drop, ...rest } = p;
          return { ...rest, visionModels: vm };
        });
        return {
          ...persistedState,
          version: PROVIDER_STORE_VERSION,
          state: { ...st, providers: migratedProviders },
        };
      },
    },
  ),
);
