// PU-B2 思考参数映射（纯逻辑，不碰 DOM/网络）
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSync } from "esbuild";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = buildSync({
  entryPoints: [join(root, "src/lib/thinkingParams.ts")],
  bundle: true,
  format: "esm",
  write: false,
  platform: "neutral",
  target: "es2022",
});
const code = out.outputFiles[0].text;
const mod = await import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`);

const {
  buildOpenAICompatThinking,
  hostOf,
  isThinkingModel,
  normalizeThinkingLevel,
  parseThinkingLevel,
  shouldKeepReasoning,
  thinkingEffort,
  thinkingBudget,
} = mod;

const map = (baseUrl, model, level, mode = "send") =>
  buildOpenAICompatThinking({ baseUrl, model, level, mode });

test("基础换算：布尔旧值 / 数据库原值 / effort / budget", () => {
  assert.equal(normalizeThinkingLevel(true), "auto");
  assert.equal(normalizeThinkingLevel(false), "off");
  assert.equal(normalizeThinkingLevel("high"), "high");
  assert.equal(parseThinkingLevel(null, true), "auto");
  assert.equal(parseThinkingLevel("max", false), "max");
  assert.equal(parseThinkingLevel("乱写", true), "auto");
  assert.equal(thinkingEffort("high"), "high");
  assert.equal(thinkingEffort("off"), "none");
  assert.equal(thinkingEffort("auto"), undefined);
  assert.equal(thinkingBudget("low"), 1024);
  assert.equal(thinkingBudget("max"), 32768);
});

test("主机名解析：带路径与端口", () => {
  assert.equal(hostOf("https://api.deepseek.com:443/v1"), "api.deepseek.com");
  assert.equal(hostOf("https://OpenRouter.ai/api/v1"), "openrouter.ai");
  assert.equal(hostOf("不是URL"), "");
});

test("openrouter.ai：三档", () => {
  assert.deepEqual(map("https://openrouter.ai/api/v1", "x", "off"), { reasoning: { effort: "none" } });
  assert.deepEqual(map("https://openrouter.ai/api/v1", "x", "auto"), { reasoning: { enabled: true } });
  assert.deepEqual(map("https://openrouter.ai/api/v1", "x", "high"), { reasoning: { effort: "high" } });
});

test("api.deepseek.com：off/auto/档位 + reasoning_effort 夹紧", () => {
  assert.deepEqual(map("https://api.deepseek.com", "deepseek-v4", "off"), { thinking: { type: "disabled" } });
  assert.deepEqual(map("https://api.deepseek.com", "deepseek-v4", "auto"), { thinking: { type: "enabled" } });
  assert.deepEqual(map("https://api.deepseek.com", "deepseek-v4", "medium"), {
    thinking: { type: "enabled" },
    reasoning_effort: "high",
  });
  assert.deepEqual(map("https://api.deepseek.com", "deepseek-v4", "max"), {
    thinking: { type: "enabled" },
    reasoning_effort: "max",
  });
  assert.deepEqual(map("https://api.deepseek.com", "deepseek-v4", "low"), {
    thinking: { type: "enabled" },
    reasoning_effort: "low",
  });
});

test("api.moonshot.cn：kimi-k2.6 带 keep:all", () => {
  assert.deepEqual(map("https://api.moonshot.cn/v1", "kimi-k2.6", "high"), {
    thinking: { type: "enabled" },
    keep: "all",
  });
  assert.deepEqual(map("https://api.moonshot.cn/v1", "kimi-k1", "high"), { thinking: { type: "enabled" } });
  assert.deepEqual(map("https://api.moonshot.cn/v1", "kimi-k2.6", "off"), { thinking: { type: "disabled" } });
});

test("智谱 / 火山 / 小米：只开关", () => {
  for (const host of ["open.bigmodel.cn", "ark.cn-beijing.volces.com", "api.xiaomimimo.com", "token-plan-cn.xiaomimimo.com"]) {
    assert.deepEqual(map(`https://${host}/v1`, "glm-5", "off"), { thinking: { type: "disabled" } });
    assert.deepEqual(map(`https://${host}/v1`, "glm-5", "auto"), { thinking: { type: "enabled" } });
    assert.deepEqual(map(`https://${host}/v1`, "glm-5", "max"), { thinking: { type: "enabled" } });
  }
});

test("api.siliconflow.cn：白名单精确匹配，非白名单返回空", () => {
  assert.deepEqual(map("https://api.siliconflow.cn/v1", "Pro/zai-org/GLM-5", "off"), {
    enable_thinking: false,
  });
  assert.deepEqual(map("https://api.siliconflow.cn/v1", "Pro/zai-org/GLM-5", "auto"), {
    enable_thinking: true,
  });
  // 大小写不敏感匹配也要当成非白名单
  assert.deepEqual(map("https://api.siliconflow.cn/v1", "pro/zai-org/glm-5", "high"), {});
});

test("dashscope / opencode：reasoning_effort 三档", () => {
  assert.deepEqual(map("https://dashscope.aliyuncs.com/compatible-mode/v1", "qwen3-32b", "off"), {
    reasoning_effort: "none",
  });
  assert.deepEqual(map("https://dashscope.aliyuncs.com/compatible-mode/v1", "qwen3-32b", "auto"), {});
  assert.deepEqual(map("https://dashscope.aliyuncs.com/compatible-mode/v1", "qwen3-32b", "low"), {
    reasoning_effort: "low",
  });
  assert.deepEqual(map("https://opencode.ai/v1", "x", "off"), { reasoning_effort: "none" });
  assert.deepEqual(map("https://opencode.ai/v1", "x", "max"), { reasoning_effort: "max" });
});

test("intern / aiping：布尔式开关", () => {
  assert.deepEqual(map("https://chat.intern-ai.org.cn/v1", "intern", "off"), { thinking_mode: false });
  assert.deepEqual(map("https://chat.intern-ai.org.cn/v1", "intern", "high"), { thinking_mode: true });
  assert.deepEqual(map("https://aiping.cn/api/v1", "x", "off"), { enable_thinking: false });
  assert.deepEqual(map("https://aiping.cn/api/v1", "x", "medium"), { enable_thinking: true });
});

test("integrate.api.nvidia.com：deepseek-v4 特殊处理", () => {
  assert.deepEqual(map("https://integrate.api.nvidia.com/v1", "deepseek-v4-pro", "off"), {
    reasoning_effort: "none",
  });
  assert.deepEqual(map("https://integrate.api.nvidia.com/v1", "llama-3.1", "off"), {
    reasoning_effort: "low",
  });
  assert.deepEqual(map("https://integrate.api.nvidia.com/v1", "deepseek-v4-pro", "auto"), {});
  assert.deepEqual(map("https://integrate.api.nvidia.com/v1", "deepseek-v4-pro", "xhigh"), {
    reasoning_effort: "max",
  });
  assert.deepEqual(map("https://integrate.api.nvidia.com/v1", "deepseek-v4-pro", "low"), {
    reasoning_effort: "high",
  });
  assert.deepEqual(map("https://integrate.api.nvidia.com/v1", "llama-3.1", "high"), {
    reasoning_effort: "high",
  });
});

test("api.openai.com：off/auto 不发，xhigh/max 夹到 high", () => {
  assert.deepEqual(map("https://api.openai.com/v1", "gpt-5", "off"), {});
  assert.deepEqual(map("https://api.openai.com/v1", "gpt-5", "auto"), {});
  assert.deepEqual(map("https://api.openai.com/v1", "gpt-5", "medium"), { reasoning_effort: "medium" });
  assert.deepEqual(map("https://api.openai.com/v1", "gpt-5", "max"), { reasoning_effort: "high" });
});

test("其他主机按模型族：deepseek / qwen3 / 兜底", () => {
  assert.deepEqual(map("https://relay.example.com/v1", "deepseek-v3.2", "medium"), {
    thinking: { type: "enabled" },
    reasoning_effort: "high",
  });
  assert.deepEqual(map("https://relay.example.com/v1", "glm-5", "medium"), { thinking: { type: "enabled" } });
  assert.deepEqual(map("https://relay.example.com/v1", "qwen3-max", "off"), {
    enable_thinking: false,
    chat_template_kwargs: { enable_thinking: false },
  });
  // Qwen4（R16）：只带 enable_thinking 时 vLLM 不认，必须同时带 chat_template_kwargs
  assert.deepEqual(map("http://127.0.0.1:8000/v1", "qwen4-35b-a3b", "off"), {
    enable_thinking: false,
    chat_template_kwargs: { enable_thinking: false },
  });
  assert.deepEqual(map("http://127.0.0.1:8000/v1", "qwen4-35b-a3b", "auto"), {
    enable_thinking: true,
    chat_template_kwargs: { enable_thinking: true },
  });
  assert.equal(isThinkingModel("qwen4-35b-a3b"), true);
  assert.deepEqual(map("https://relay.example.com/v1", "some-model", "off"), { reasoning_effort: "none" });
  assert.deepEqual(map("https://relay.example.com/v1", "some-model", "auto"), {});
  assert.deepEqual(map("https://relay.example.com/v1", "some-model", "high"), { reasoning_effort: "high" });
});

test("omit 一律空；auto 模式非思考模型空；send 模式非思考模型也生效", () => {
  assert.deepEqual(map("https://api.deepseek.com", "deepseek-v4", "high", "omit"), {});
  assert.deepEqual(map("https://api.deepseek.com", "deepseek-flash", "high", "omit"), {});
  // 非 DeepSeek 主机仍受"模型名像不像思考模型"门控
  assert.deepEqual(map("https://relay.example.com/v1", "gpt-4o-mini", "high", "auto"), {});
  assert.deepEqual(map("https://relay.example.com/v1", "gpt-4o-mini", "high", "send"), {
    reasoning_effort: "high",
  });
});

test("R6：DeepSeek 官方接口不靠模型名判断，deepseek-flash 也能拿到思考参数", () => {
  // 修复前 deepseek-flash 不在模式列表里，auto 直接返回 {} —— 用户选的高档位被静默丢掉
  assert.deepEqual(map("https://api.deepseek.com", "deepseek-flash", "auto"), { thinking: { type: "enabled" } });
  assert.deepEqual(map("https://api.deepseek.com", "deepseek-flash", "high"), {
    thinking: { type: "enabled" },
    reasoning_effort: "high",
  });
  assert.deepEqual(map("https://api.deepseek.com", "deepseek-flash", "off"), { thinking: { type: "disabled" } });
  // 任意模型名（官方现有模型都支持开关），但 omit 仍为空
  assert.deepEqual(map("https://api.deepseek.com", "随便写的名字", "auto"), { thinking: { type: "enabled" } });
  assert.deepEqual(map("https://api.deepseek.com", "随便写的名字", "auto", "omit"), {});
  // deepseek-chat 是非思考模型：auto 模式下默认 low / auto / off 均不强开思考；手动标记支持思考或「总是发送」才发
  assert.deepEqual(map("https://api.deepseek.com", "deepseek-chat", "auto", "auto"), {});
  assert.deepEqual(map("https://api.deepseek.com", "deepseek-chat", "off", "auto"), {});
  assert.deepEqual(map("https://api.deepseek.com", "deepseek-chat", "low", "auto"), {});
  assert.deepEqual(
    buildOpenAICompatThinking({
      baseUrl: "https://api.deepseek.com",
      model: "deepseek-chat",
      level: "low",
      mode: "auto",
      reasoning: true,
    }),
    { thinking: { type: "enabled" }, reasoning_effort: "low" },
  );
  assert.deepEqual(map("https://api.deepseek.com", "deepseek-chat", "high"), {
    thinking: { type: "enabled" },
    reasoning_effort: "high",
  });
  assert.deepEqual(map("https://api.deepseek.com", "deepseek-chat", "auto", "send"), { thinking: { type: "enabled" } });
  // 中转站上的同名模型：靠新增的 deepseek-(flash|pro) 模式走 DeepSeek 分支
  assert.deepEqual(map("https://relay.example.com/v1", "deepseek-pro", "auto"), { thinking: { type: "enabled" } });
});

test("R6：shouldKeepReasoning —— DeepSeek 兜底保留，openai.com 与 off 不保留", () => {
  const fields = { thinking: { type: "enabled" } };
  const keep = (host, level, f = fields, omitThinking = false, model = "deepseek-v4") =>
    shouldKeepReasoning({ host, model, fields: f, level, omitThinking });
  assert.equal(keep("api.deepseek.com", "auto"), true);
  assert.equal(keep("api.deepseek.com", "auto", {}), true);
  assert.equal(keep("relay.example.com", "high"), true);
  assert.equal(keep("relay.example.com", "auto", {}), false);
  assert.equal(keep("api.openai.com", "high", fields, false, "gpt-5"), false);
  assert.equal(keep("api.deepseek.com", "off"), false);
  assert.equal(keep("api.deepseek.com", "auto", fields, true), false);
  // N4e/R57：中转 Gemini 不回传思考正文
  assert.equal(keep("relay.example.com", "high", { reasoning_effort: "high" }, false, "gemini-3.5-flash-lite"), false);
  assert.equal(keep("relay.example.com", "high", { reasoning_effort: "high" }, false, "gemini-3.8-flash"), false);
});

test("isThinkingModel 覆盖 claude 4/5", () => {
  assert.equal(isThinkingModel("claude-sonnet-4-6"), true);
  assert.equal(isThinkingModel("claude-opus-5"), true);
  assert.equal(isThinkingModel("gpt-4o"), false);
});

test("自定义中转 + gemini 模型：高/关闭带 reasoning_effort，高另有 reasoning.effort + include_thoughts", () => {
  const baseUrl = "https://relay.example.com/v1";
  assert.equal(hostOf(baseUrl), "relay.example.com");
  assert.equal(isThinkingModel("gemini-3.8-flash"), true);
  // 自动：opt-in 语义，不显式下发
  assert.deepEqual(map(baseUrl, "gemini-3.8-flash", "auto"), {});
  // 高：抓包证明只发 reasoning_effort 只思考不返回正文；要加 reasoning.effort + include_thoughts
  assert.deepEqual(map(baseUrl, "gemini-3.8-flash", "high"), {
    reasoning_effort: "high",
    reasoning: { effort: "high" },
    extra_body: { google: { thinking_config: { include_thoughts: true } } },
  });
  assert.deepEqual(map(baseUrl, "gemini-3.5-flash-lite", "max"), {
    reasoning_effort: "high",
    reasoning: { effort: "high" },
    extra_body: { google: { thinking_config: { include_thoughts: true } } },
  });
  assert.deepEqual(map(baseUrl, "gemini-3.8-flash", "xhigh"), {
    reasoning_effort: "high",
    reasoning: { effort: "high" },
    extra_body: { google: { thinking_config: { include_thoughts: true } } },
  });
  // N4e/R57 实测：自动档只发 include_thoughts、或再加 reasoning.enabled / effort low，
  // 都 200 但 thoughts=0、没有 reasoning_content；所以自动保持不发
  assert.deepEqual(map(baseUrl, "gemini-3.5-flash-lite", "auto"), {});
  assert.deepEqual(map(baseUrl, "gemini-3.8-flash", "off"), { reasoning_effort: "none" });
  // 其他模型请求体不变
  assert.deepEqual(map(baseUrl, "some-model", "high"), { reasoning_effort: "high" });
  assert.deepEqual(map(baseUrl, "gpt-4o-mini", "high", "send"), { reasoning_effort: "high" });
});
