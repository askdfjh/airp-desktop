// 受众层：男频 / 女频 / 通吃。
// 规则：女频舞台的主角默认女性；用户自定义主角时一律以用户为准。

export type Audience = "male" | "female" | "all";
export type ProtagonistGender = "male" | "female" | "unspecified";

/** 舞台受众。女频舞台默认女主角，男频默认男主角，all 由玩家决定（默认男）。 */
export const STAGE_AUDIENCE: Readonly<Record<string, Audience>> = {
  modern: "all",
  workplace: "all",
  mystery: "all",
  rural: "all",
  silver: "all",
  school: "all",
  esports: "all",
  entertainment: "all",
  romance: "female",
  retro: "all",
  cultivation: "male",
  fantasy: "male",
  western: "all",
  steampunk: "all",
  scifi: "male",
  cyber: "all",
  apocalypse: "male",
  infinite: "male",
  rulehorror: "all",
  mythos: "all",
  folklore: "all",
  palace: "female",
  zhaidou: "female",
  history: "male",
  wuxia: "male",
};

export function stageAudience(stageId: string): Audience {
  return STAGE_AUDIENCE[stageId] ?? "all";
}

/** 舞台是否属于该频道池：all 频道收录全部；male / female 只收同频与通吃。 */
export function stageFitsChannel(stageId: string, channel: Audience): boolean {
  return audienceFits(stageAudience(stageId), channel);
}

/**
 * 女频主角默认女性；自定义主角（用户填了性别）时不覆盖。
 * channel 是用户在「全部/男频/女频」里选的频道，优先于舞台自身受众：
 * 女频频道抽到通吃舞台（如现代都市）时，主角仍是女性。
 */
export function resolveProtagonistGender(params: {
  stageId: string;
  customGender?: ProtagonistGender;
  channel?: Audience;
}): ProtagonistGender {
  if (params.customGender && params.customGender !== "unspecified") return params.customGender;
  if (params.channel === "female") return "female";
  if (params.channel === "male") return "male";
  return stageAudience(params.stageId) === "female" ? "female" : "male";
}

/** 机制是否适配该受众：all 通吃，其余必须严格同频。 */
export function audienceFits(mechanicAudience: Audience, audience: Audience): boolean {
  if (mechanicAudience === "all" || audience === "all") return true;
  return mechanicAudience === audience;
}
