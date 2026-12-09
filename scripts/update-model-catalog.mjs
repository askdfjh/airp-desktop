// 更新内置的模型能力快照 src/lib/modelCatalogData.ts（看图 / 思考 / 上下文窗口）。
// 数据来自 models.dev，合并规则与 rikkahub ModelsDevCatalog 一致：
//   按「去掉 vendor/ 前缀和 :后缀、转小写」后的名字（以及 canonical_model_id）合并同一模型的多条记录，
//   看图 / 思考按多数投票（持平算支持），上下文窗口取出现次数最多的值（持平取大的）。
//
// 用法：
//   node scripts/update-model-catalog.mjs                 # 直接拉 https://models.dev/api.json
//   node scripts/update-model-catalog.mjs path/to/api.json  # 用本地文件（models.dev 的 api.json，或 rikkahub 的 models_dev.json）
// Node 自带的 fetch 不走系统代理；连不上就先用浏览器下载 api.json，再用第二种写法。

import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUTPUT = join(root, "src", "lib", "modelCatalogData.ts");
const MIN_SIZE = 100;

const src = process.argv[2];
const api = src
  ? JSON.parse(readFileSync(src, "utf8"))
  : await (async () => {
      const res = await fetch("https://models.dev/api.json");
      if (!res.ok) throw new Error(`models.dev 返回 ${res.status}`);
      return res.json();
    })();

const keyOf = (id) => {
  const x = String(id).trim().toLowerCase();
  const name = x.slice(x.lastIndexOf("/") + 1);
  const colon = name.indexOf(":");
  return colon >= 0 ? name.slice(0, colon) : name;
};

const votes = new Map();
for (const provider of Object.values(api)) {
  for (const [id, model] of Object.entries(provider?.models ?? {})) {
    const keys = new Set([keyOf(id)]);
    if (model?.canonical_model_id) keys.add(keyOf(model.canonical_model_id));
    for (const key of keys) {
      if (!key) continue;
      let v = votes.get(key);
      if (!v) {
        v = { total: 0, image: 0, reasoning: 0, contexts: new Map() };
        votes.set(key, v);
      }
      v.total += 1;
      if ((model?.modalities?.input ?? ["text"]).includes("image")) v.image += 1;
      if (model?.reasoning) v.reasoning += 1;
      const ctx = model?.limit?.context;
      if (typeof ctx === "number" && ctx > 0) v.contexts.set(ctx, (v.contexts.get(ctx) ?? 0) + 1);
    }
  }
}

const out = {};
for (const key of [...votes.keys()].sort()) {
  const v = votes.get(key);
  const flags = (v.image * 2 >= v.total ? 1 : 0) | (v.reasoning * 2 >= v.total ? 2 : 0);
  let ctx = 0;
  let best = -1;
  for (const [c, n] of v.contexts) {
    if (n > best || (n === best && c > ctx)) {
      best = n;
      ctx = c;
    }
  }
  out[key] = [flags, ctx];
}

const size = Object.keys(out).length;
if (size < MIN_SIZE) throw new Error(`只有 ${size} 条，数据不像是完整的 models.dev，未写入`);

const today = new Date().toISOString().slice(0, 10);
const raw = JSON.stringify(out);
const file = `// 自动生成，不要手改。更新：node scripts/update-model-catalog.mjs
// 来源：models.dev 模型数据。
// 同一模型在各服务商下的记录按「去掉 vendor/ 前缀和 :后缀、转小写」后的名字合并，能力按多数投票（持平算支持），
// 上下文窗口取出现次数最多的值（持平取大的）——和 rikkahub ModelsDevCatalog 的规则一致。
// 值：[能力位, 上下文窗口]；能力位 1 = 能看图，2 = 能思考；窗口 0 = 没有数据。

export const MODEL_CATALOG_UPDATED = "${today}";

export const MODEL_CATALOG_RAW =
  ${JSON.stringify(raw)};
`;
writeFileSync(OUTPUT, file, "utf8");
console.log(`${size} 个模型 → ${OUTPUT}`);
