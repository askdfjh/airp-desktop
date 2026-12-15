/**
 * 软件层人物出身与语境分层：
 * 只对存在「跨世界 / 跨认知边界」的题材启用（无限流、穿越/穿书/系统、规则怪谈/灵异），
 * 由软件决定槽位出身或校验模型识别结果，并每轮按人头注入【在场人物】，防止 NPC 说话串味。
 */

export type StoryVoiceMode = "infinite" | "transmigration" | "rulehorror";

export type NpcOriginLayer =
  | "reincarnator" // 无限流：轮回小队队友 / 资深者
  | "world_native" // 跨世界副本/本土世界原住民
  | "fellow_traveler" // 穿越/穿书：同乡、同行穿书者或知情宿主
  | "insider" // 规则怪谈：知情调查员 / 局内守则执行者
  | "civilian" // 规则怪谈：普通路人 / 无超自然认知市民
  | "anomaly"; // 规则怪谈：异常存在 / 受规则污染者

export interface OriginMeta {
  id: NpcOriginLayer;
  badge: string;
  voiceRule: string;
  /** 允许出现在哪些跨层模式 */
  modes: readonly StoryVoiceMode[];
}

const ORIGIN_META: Readonly<Record<NpcOriginLayer, OriginMeta>> = {
  reincarnator: {
    id: "reincarnator",
    badge: "轮回队友",
    voiceRule: "现代口语，懂主神、任务与积分，仅在原住民前临时伪装",
    modes: ["infinite"],
  },
  world_native: {
    id: "world_native",
    badge: "本土原住民",
    voiceRule: "严守本地/原著时代口吻与认知，不知主神、穿书或现代梗",
    modes: ["infinite", "transmigration"],
  },
  fellow_traveler: {
    id: "fellow_traveler",
    badge: "穿越同行",
    voiceRule: "骨子里带现代实用逻辑，私下才露现代梗或知情破绽",
    modes: ["transmigration"],
  },
  insider: {
    id: "insider",
    badge: "局内知情者",
    voiceRule: "熟悉规则代价与异常忌讳，说话克制务实不讲空话",
    modes: ["rulehorror"],
  },
  civilian: {
    id: "civilian",
    badge: "普通市民",
    voiceRule: "按日常常识与直觉反应，不懂污染度或规则漏洞术语",
    modes: ["rulehorror"],
  },
  anomaly: {
    id: "anomaly",
    badge: "异常体",
    voiceRule: "表面言语寻常但逻辑违和，暗中试探主角是否触犯禁忌",
    modes: ["rulehorror"],
  },
};

const MODE_ORIGIN_OPTIONS: Readonly<Record<StoryVoiceMode, readonly NpcOriginLayer[]>> = {
  infinite: ["reincarnator", "world_native"],
  transmigration: ["world_native", "fellow_traveler"],
  rulehorror: ["insider", "civilian", "anomaly"],
};

export function originOptionsForMode(mode: StoryVoiceMode | null | undefined): readonly NpcOriginLayer[] {
  if (!mode) return [];
  return MODE_ORIGIN_OPTIONS[mode] ?? [];
}

/** 仅跨认知层级题材返回分层模式；普通单一世界题材返回 null（零额外 token 开销）。 */
export function resolveStoryVoiceMode(opts: {
  genre?: string | null;
  worldBaseId?: string | null;
  hooks?: readonly string[];
  isInfinite?: boolean;
}): StoryVoiceMode | null {
  if (opts.isInfinite) return "infinite";
  const text = `${opts.genre ?? ""} ${(opts.hooks ?? []).join(" ")}`;
  if (/无限流|主神|轮回/.test(text)) return "infinite";
  if (/规则怪谈|诡异|怪谈|灵异/.test(text) || opts.worldBaseId === "rulehorror") return "rulehorror";
  if (/穿越|穿书|系统/.test(text)) return "transmigration";
  return null;
}

/**
 * 开局抽签时由软件按题材和槽位职责分配出身层：
 * - 无限流：通常安排 1～2 名轮回队友（guide/partner/crisis/rival 按槽位区分）+ 其余本土原住民；
 * - 穿越/穿书：以本土原住民为主，仅保留 1 名潜在同乡/同行变量（如 info/rival）；
 * - 规则怪谈：区分知情调查员、普通市民与潜在异常体。
 */
export function assignCastOriginLayers(
  mode: StoryVoiceMode | null | undefined,
  castSlots: readonly { slot?: string }[],
): Array<NpcOriginLayer | undefined> {
  if (!mode || castSlots.length === 0) return castSlots.map(() => undefined);

  if (mode === "infinite") {
    let teammateCount = 0;
    return castSlots.map((c, idx) => {
      const slot = c.slot ?? "";
      if (teammateCount < 2 && (idx === 0 || slot === "info" || slot === "partner" || slot === "guide")) {
        teammateCount += 1;
        return "reincarnator";
      }
      return "world_native";
    });
  }

  if (mode === "transmigration") {
    let assignedTraveler = false;
    return castSlots.map((c, idx) => {
      if (!assignedTraveler && (c.slot === "info" || idx === castSlots.length - 1)) {
        assignedTraveler = true;
        return "fellow_traveler";
      }
      return "world_native";
    });
  }

  return castSlots.map((c, idx) => {
    const slot = c.slot ?? "";
    if (slot === "crisis" || slot === "rival" || idx === 0) return "anomaly";
    if (slot === "info" || slot === "order") return "insider";
    return "civilian";
  });
}

export function originBadgeLabel(origin: NpcOriginLayer | undefined, mode?: StoryVoiceMode | null): string {
  if (!origin) return "";
  if (origin === "world_native" && mode === "infinite") return "副本原住民";
  return ORIGIN_META[origin]?.badge ?? "";
}

/** 面向故事档案 UI 的自然文案：避免出现「异常体/出身层」等系统感或剧透词汇 */
export function originUiLabel(origin: NpcOriginLayer | undefined, mode?: StoryVoiceMode | null): string {
  if (!origin) return "";
  switch (origin) {
    case "reincarnator":
      return "队友口吻";
    case "world_native":
      return mode === "infinite" ? "副本人物" : "本土人物";
    case "fellow_traveler":
      return "现代视角";
    case "insider":
      return "知情者";
    case "civilian":
      return "普通人";
    case "anomaly":
      return "异样存在";
  }
}

export function originVoiceRule(origin: NpcOriginLayer | undefined, mode?: StoryVoiceMode | null): string {
  if (!origin) return "";
  if (origin === "world_native" && mode === "infinite") {
    return "严守原著副本口吻与世界观认知，不知主神与任务";
  }
  return ORIGIN_META[origin]?.voiceRule ?? "";
}

/** 校验并归一化模型或存档中的出身枚举（支持常见中文别名） */
export function normalizeNpcOrigin(raw: unknown, mode?: StoryVoiceMode | null): NpcOriginLayer | undefined {
  if (typeof raw !== "string") return undefined;
  const v = raw.trim().toLowerCase();
  if (!v || v === "unknown" || v === "未知") return undefined;

  let normalized: NpcOriginLayer | undefined;
  if (v === "reincarnator" || v === "轮回队友" || v === "轮回者" || v === "资深者" || v === "队友") {
    normalized = "reincarnator";
  } else if (v === "world_native" || v === "副本原住民" || v === "本土原住民" || v === "原住民" || v === "原著人物") {
    normalized = "world_native";
  } else if (v === "fellow_traveler" || v === "穿越同行" || v === "穿书者" || v === "同乡" || v === "穿越者") {
    normalized = "fellow_traveler";
  } else if (v === "insider" || v === "局内知情者" || v === "知情者" || v === "调查员") {
    normalized = "insider";
  } else if (v === "civilian" || v === "普通市民" || v === "普通人" || v === "路人") {
    normalized = "civilian";
  } else if (v === "anomaly" || v === "异常体" || v === "诡异" || v === "受污染者") {
    normalized = "anomaly";
  }

  if (!normalized) return undefined;
  if (mode && !ORIGIN_META[normalized].modes.includes(mode)) return undefined;
  return normalized;
}

/**
 * 新出场 NPC 或剧情揭晓身份时的安全更新规则：
 * - 已有人工/开局确定出身且仅剧情揭晓为更高层身份（如本土伪装者 → 轮回队友 / 穿越同行 / 异常体）才允许升级；
 * - 否则不随意把队友倒退覆盖成原住民。
 */
export function mergeNpcOrigin(
  prev: NpcOriginLayer | undefined,
  incoming: NpcOriginLayer | undefined,
): NpcOriginLayer | undefined {
  if (!incoming) return prev;
  if (!prev) return incoming;
  if (prev === incoming) return prev;
  if (prev === "world_native" && (incoming === "reincarnator" || incoming === "fellow_traveler")) {
    return incoming;
  }
  if (prev === "civilian" && (incoming === "insider" || incoming === "anomaly")) {
    return incoming;
  }
  return prev;
}
