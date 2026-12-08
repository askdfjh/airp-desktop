// PU-D1 Gemini 协议：请求转换 + 流解析（纯逻辑）
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSync } from "esbuild";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = buildSync({
  entryPoints: [join(root, "src/providers/geminiFormat.ts")],
  bundle: true,
  format: "esm",
  write: false,
  platform: "neutral",
  target: "es2022",
});
const mod = await import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString("base64")}`);
const { toGeminiRequest, createGeminiDecoder, cleanGeminiSchema, geminiThinkingConfig, pickGeminiDegrade, downgradeGeminiThinkingLevel } = mod;

const body = (messages, extra = {}) => toGeminiRequest({ model: "gemini-2.5-flash", messages, level: "auto", ...extra });

test("system 合并成 systemInstruction；中间 system 转 user 文本", () => {
  const b = body([
    { role: "system", content: "规则一" },
    { role: "system", content: "规则二" },
    { role: "user", content: "写一段" },
    { role: "system", content: "世界书" },
  ]);
  assert.deepEqual(b.systemInstruction, { parts: [{ text: "规则一\n\n规则二" }] });
  const contents = b.contents;
  assert.equal(contents[0].role, "user");
  assert.equal(contents[0].parts[0].text, "写一段");
  // 中间 system 并入相邻 user
  assert.equal(contents[0].parts[1].text, "【系统提示】\n世界书");
});

test("首条不是 user 时补「（开始）」；相邻同角色合并", () => {
  const b = body([
    { role: "assistant", content: "先开口" },
    { role: "user", content: "a" },
    { role: "user", content: "b" },
  ]);
  assert.equal(b.contents[0].role, "user");
  assert.equal(b.contents[0].parts[0].text, "（开始）");
  assert.equal(b.contents[1].role, "model");
  assert.equal(b.contents[2].parts.length, 2);
});

test("图片：dataURL → inlineData；http 链接 → 文本", () => {
  const b = body([
    {
      role: "user",
      content: [
        { type: "text", text: "看图" },
        { type: "image_url", image_url: { url: "data:image/jpeg;base64,QUJD" } },
        { type: "image_url", image_url: { url: "https://x.test/a.png" } },
      ],
    },
  ]);
  const parts = b.contents[0].parts;
  assert.deepEqual(parts[1], { inlineData: { mimeType: "image/jpeg", data: "QUJD" } });
  assert.deepEqual(parts[2], { text: "[图片链接] https://x.test/a.png" });
});

test("functionResponse 按 tool_call_id 反查 name，自动 id 不回传", () => {
  const b = body([
    { role: "user", content: "查天气" },
    {
      role: "assistant",
      content: null,
      tool_calls: [{ id: "gemini_call_1", type: "function", function: { name: "web_search", arguments: "{}" } }],
    },
    { role: "tool", tool_call_id: "gemini_call_1", content: "晴天" },
  ]);
  const fr = b.contents[2].parts[0].functionResponse;
  assert.equal(fr.name, "web_search");
  assert.deepEqual(fr.response, { result: "晴天" });
  assert.equal(fr.id, undefined);
});

test("_replay 原样回放，thoughtSignature 不丢", () => {
  const replay = [
    { text: "想一下", thought: true },
    { functionCall: { name: "web_search", args: { q: "x" } }, thoughtSignature: "gsig" },
  ];
  const b = body([
    { role: "user", content: "hi" },
    { role: "assistant", content: "不该出现", _replay: { protocol: "gemini", data: replay } },
  ]);
  assert.deepEqual(b.contents[1].parts, replay);
});

test("generationConfig 键名映射 + safetySettings 五类 OFF", () => {
  const b = body([{ role: "user", content: "x" }], {
    params: {
      temperature: 0.8,
      top_p: 0.9,
      top_k: 40,
      max_tokens: 2048,
      presence_penalty: 0.1,
      frequency_penalty: 0.2,
      stop: "END",
      seed: 7,
      unknown_key: 1,
    },
  });
  assert.deepEqual(b.generationConfig, {
    temperature: 0.8,
    topP: 0.9,
    topK: 40,
    maxOutputTokens: 2048,
    presencePenalty: 0.1,
    frequencyPenalty: 0.2,
    stopSequences: ["END"],
    seed: 7,
    // level=auto 的 2.5 模型只发 includeThoughts
    thinkingConfig: { includeThoughts: true },
  });
  assert.equal(b.safetySettings.length, 5);
  for (const s of b.safetySettings) assert.equal(s.threshold, "OFF");
  assert.equal(b.safetySettings[4].category, "HARM_CATEGORY_CIVIC_INTEGRITY");
});

test("2.5 pro 关思考不发 thinkingConfig；flash 预算夹到 24576；flash-lite 下限 512", () => {
  assert.equal(geminiThinkingConfig("gemini-2.5-pro", "off"), undefined);
  assert.deepEqual(geminiThinkingConfig("gemini-2.5-flash", "off"), { thinkingBudget: 0, includeThoughts: false });
  assert.equal(geminiThinkingConfig("gemini-2.5-flash", "max").thinkingBudget, 24576);
  assert.equal(geminiThinkingConfig("gemini-2.5-flash-lite", "low").thinkingBudget, 1024);
  assert.equal(geminiThinkingConfig("gemini-2.5-pro", "max").thinkingBudget, 32768);
  assert.deepEqual(geminiThinkingConfig("gemini-2.0-flash", "high"), undefined);
});

test("Gemini 3：档位映射为 thinkingLevel，auto 只发 includeThoughts", () => {
  assert.deepEqual(geminiThinkingConfig("gemini-3.5-flash", "auto"), { includeThoughts: true });
  assert.deepEqual(geminiThinkingConfig("gemini-3.5-flash", "medium"), {
    includeThoughts: true,
    thinkingLevel: "medium",
  });
  assert.deepEqual(geminiThinkingConfig("gemini-3.5-flash", "max"), {
    includeThoughts: true,
    thinkingLevel: "xhigh",
  });
  assert.deepEqual(geminiThinkingConfig("gemini-3.5-flash", "off"), {
    includeThoughts: true,
    thinkingLevel: "minimal",
  });
});

test("cleanGeminiSchema 递归删除不支持的关键字", () => {
  const cleaned = cleanGeminiSchema({
    $schema: "http://x",
    type: "object",
    additionalProperties: false,
    properties: {
      q: { type: "string", format: "uri", enum: ["a"], const: "a" },
      n: { type: "number", exclusiveMinimum: 0, exclusiveMaximum: 10 },
    },
    required: ["q"],
  });
  assert.deepEqual(cleaned, {
    type: "object",
    properties: { q: { type: "string" }, n: { type: "number" } },
    required: ["q"],
  });
});

test("tools 走 functionDeclarations + AUTO", () => {
  const b = body([{ role: "user", content: "x" }], {
    tools: [
      {
        type: "function",
        function: { name: "web_search", description: "搜索", parameters: { type: "object", properties: {}, additionalProperties: false } },
      },
    ],
  });
  assert.deepEqual(b.tools[0].functionDeclarations[0].parameters, { type: "object", properties: {} });
  assert.deepEqual(b.toolConfig, { functionCallingConfig: { mode: "AUTO" } });
});

/* ---------- 流解析：附录 B ---------- */

const SAMPLE = [
  '{"candidates":[{"content":{"role":"model","parts":[{"text":"想一想","thought":true}]}}]}',
  '{"candidates":[{"content":{"role":"model","parts":[{"functionCall":{"name":"web_search","args":{"query":"东京天气"}},"thoughtSignature":"gsig"}]},"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":10,"candidatesTokenCount":5,"thoughtsTokenCount":7}}',
];

test("附录 B：thinking / usage / toolCalls / replay 保留签名", () => {
  const d = createGeminiDecoder();
  const chunks = [];
  for (const line of SAMPLE) chunks.push(...d.push(line));
  chunks.push(...d.finish());

  const thinking = chunks.map((c) => c.thinking ?? "").join("");
  assert.equal(thinking, "想一想");
  assert.deepEqual(chunks.find((c) => c.usage).usage, { input: 10, output: 12 });

  const done = chunks.find((c) => c.done && c.toolCalls);
  assert.equal(done.toolCalls.length, 1);
  assert.equal(done.toolCalls[0].id, "gemini_call_1");
  assert.equal(done.toolCalls[0].function.name, "web_search");
  assert.equal(done.toolCalls[0].function.arguments, '{"query":"东京天气"}');
  assert.equal(done.reasoning, "想一想");
  const fcPart = done.replay.data.find((p) => p.functionCall);
  assert.equal(fcPart.thoughtSignature, "gsig");
  assert.deepEqual(fcPart.functionCall.args, { query: "东京天气" });
});

test("blockReason 抛错；只有 SAFETY 无正文时 finish 抛错；正常结束", () => {
  const d = createGeminiDecoder();
  assert.throws(() => d.push('{"promptFeedback":{"blockReason":"PROHIBITED_CONTENT"}}'), /PROHIBITED_CONTENT/);

  const d2 = createGeminiDecoder();
  d2.push('{"candidates":[{"finishReason":"SAFETY"}]}');
  assert.throws(() => d2.finish(), /SAFETY/);

  const d3 = createGeminiDecoder();
  assert.equal(d3.push('{"candidates":[{"content":{"parts":[{"text":"你好"}]}}]}')[0].content, "你好");
  d3.push('{"candidates":[{"finishReason":"STOP"}]}');
  const fin = d3.finish();
  assert.equal(fin[fin.length - 1].done, true);
});

test("MALFORMED_FUNCTION_CALL 抛错", () => {
  const d = createGeminiDecoder();
  d.push('{"candidates":[{"finishReason":"MALFORMED_FUNCTION_CALL"}]}');
  assert.throws(() => d.finish(), /格式错误/);
});
const gState = (over = {}) => ({
  hasTools: true,
  level: "auto",
  applied: new Set(),
  safetyToBlockNone: false,
  levelFix: "none",
  paramsTrimmed: false,
  thinkingOff: false,
  toolsOff: false,
  thinkingWithToolsOff: false,
  thinkingWithToolsUnsupported: false,
  ...over,
});

test("R1 Gemini 错误含 safety → 第一步 safety", () => {
  assert.equal(pickGeminiDegrade("API error 400 INVALID_ARGUMENT safety threshold", gState()), "safety");
});

test("R1 Gemini 无关键字 → 第一步 thinkingWithTools；unsupported 时跳过它", () => {
  assert.equal(pickGeminiDegrade("API error 400 INVALID_ARGUMENT bad request", gState()), "thinkingWithTools");
  assert.equal(
    pickGeminiDegrade("API error 400 INVALID_ARGUMENT bad request", gState({ thinkingWithToolsUnsupported: true })),
    "thinking",
  );
});

test("R2 thinkingLevel 降级只降一档：minimal→low、xhigh→high、其余不动", () => {
  assert.deepEqual(downgradeGeminiThinkingLevel("minimal"), { level: "low", changed: true });
  assert.deepEqual(downgradeGeminiThinkingLevel("xhigh"), { level: "high", changed: true });
  assert.deepEqual(downgradeGeminiThinkingLevel("high"), { level: "high", changed: false });
  assert.deepEqual(downgradeGeminiThinkingLevel("medium"), { level: "medium", changed: false });
});
