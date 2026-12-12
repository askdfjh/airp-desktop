// 生成长文打字卡顿测试用的备份文件：一本书、400 条消息（assistant 600~900 字，带 sceneAnalysis）
// 用法：node scripts/makePerfBackup.mjs
import { writeFileSync, mkdirSync } from "node:fs";
import { randomUUID } from "node:crypto";

const SESSION_ID = randomUUID();
const now = Date.now() - 400 * 60_000;

const places = ["青石镇", "渡口", "雨巷", "旧宅", "山道", "祠堂", "集市", "荒庙"];
const people = ["沈淮清", "陆文赋", "夜沧澜", "雷烈", "石生", "云中客"];
const seeds = [
  "雨丝压在瓦檐上，檐角的水一滴一滴砸进石槽，声音闷得像有人在门外轻轻敲门。",
  "巷口的灯被风吹得斜过去，光落在湿漉漉的青石板上，摊开一片晃动的金色。",
  "远处的钟声过了一息才传到，尾音散在雾里，连狗都没有叫。",
  "茶棚里只剩最后一盏灯，掌柜把抹布搭在肩上，眼睛却一直盯着门外那条路。",
  "山风从背后翻上来，带着松针和湿土的味儿，吹得人后颈发凉。",
];

function body(i) {
  const target = 600 + ((i * 97) % 301);
  let text = "";
  let k = 0;
  while (text.length < target) {
    const seed = seeds[(i + k) % seeds.length];
    text += `${seed}他把袖口往下压了压，指尖还残留着刚才那一下的凉意。第 ${i + 1} 段里，${people[(i + k) % people.length]}没有立刻开口，只把那句话在心里翻来覆去地过了一遍，像在验一件旧物的成色。\n\n`;
    k++;
  }
  return text.slice(0, target);
}

const session = {
  id: SESSION_ID,
  title: "长文打字压测·四百条",
  systemPrompt: "",
  providerId: "",
  model: "",
  thinkingEnabled: 0,
  createdAt: now,
  updatedAt: now + 400,
  deleted: 0,
  kind: "adventure",
  chainId: SESSION_ID,
  chainIndex: 1,
  locked: 0,
  formatEnabled: 1,
  sessionEntries: "[]",
  genre: "仙侠",
};

const messages = [];
for (let i = 0; i < 400; i++) {
  const assistant = i % 2 === 1 || i === 0;
  const at = now + i * 60_000;
  messages.push({
    id: randomUUID(),
    sessionId: SESSION_ID,
    role: assistant ? "assistant" : "user",
    content: assistant ? body(i) : `第 ${Math.floor(i / 2) + 1} 轮：我沿着巷子往里走，先看看那扇门后面有什么。`,
    thinking: null,
    images: null,
    opening: i === 0 ? 1 : 0,
    tools: null,
    sceneAnalysis: assistant
      ? JSON.stringify({
          chapterTitle: `第${Math.floor(i / 40) + 1}章 雨落青石`,
          location: places[i % places.length],
          time: i % 3 === 0 ? "清晨" : i % 3 === 1 ? "黄昏" : "深夜",
          characters: `${people[i % people.length]}、${people[(i + 1) % people.length]}`,
          cause: "追查那封没有落款的信",
          onArc: i % 2 === 1,
        })
      : null,
    tokenUsage: null,
    createdAt: at,
    updatedAt: at,
  });
}

const backup = {
  app: "AIRP",
  type: "airp-settings-backup",
  version: 1,
  exportedAt: new Date().toISOString(),
  device: "desktop",
  groups: ["conversations"],
  localStorage: {},
  database: {},
  conversations: {
    sessions: [session],
    messages,
    favorites: [],
    sessionCharacters: [],
    sessionCharacterCards: [],
    characterArcs: [],
    characterStates: [],
    tombstones: [],
  },
};

mkdirSync("release_test", { recursive: true });
const out = "release_test/perf-400.backup.json";
writeFileSync(out, JSON.stringify(backup));
console.log(out, "messages:", messages.length, "bytes:", JSON.stringify(backup).length);
