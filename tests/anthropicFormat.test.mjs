// PU-C1 Claude Messages 协议：请求转换 + 流解析（纯逻辑）
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSync } from "esbuild";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = buildSync({
  entryPoints: [join(root, "src/providers/anthropicFormat.ts")],
  bundle: true,
  format: "esm",
  write: false,
  platform: "neutral",
  target: "es2022",
});
const mod = await import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString("base64")}`);

const { toAnthropicRequest, createAnthropicDecoder, anthropicThinkingStyle, pickAnthropicDegrade } = mod;

const req = (messages, extra = {}) =>
  toAnthropicRequest({ model: "claude-sonnet-4-6", messages, level: "auto", ...extra });

test("system 合并 + 中间 system 转 user + 首条 assistant 补 user", () => {
  const body = req([
    { role: "system", content: "规则一" },
    { role: "system", content: "规则二" },
    { role: "assistant", content: "我先说" },
    { role: "system", content: "世界书注入" },
    { role: "user", content: "你好" },
  ]);
  assert.deepEqual(body.system, [{ type: "text", text: "规则一\n\n规则二" }]);
  const msgs = body.messages;
  assert.equal(msgs[0].role, "user");
  assert.equal(msgs[0].blocks[0].text, "（开始）");
  assert.equal(msgs[1].role, "assistant");
  assert.equal(msgs[2].role, "user");
  // 相邻 user 合并（中间 system 与 user 文本）
  assert.equal(msgs[2].blocks.length, 2);
  assert.equal(msgs[2].blocks[0].text, "【系统提示】\n世界书注入");
  assert.equal(msgs[2].blocks[1].text, "你好");
});

test("相邻同角色合并、空文本丢弃", () => {
  const body = req([
    { role: "user", content: "a" },
    { role: "user", content: "b" },
    { role: "assistant", content: "  " },
  ]);
  assert.equal(body.messages.length, 1);
  assert.equal(body.messages[0].blocks.length, 2);
});

test("dataURL 图片转 base64，http 图片转 url 源", () => {
  const body = req([
    {
      role: "user",
      content: [
        { type: "text", text: "看图" },
        { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } },
        { type: "image_url", image_url: { url: "https://x.test/a.jpg" } },
      ],
    },
  ]);
  const b = body.messages[0].blocks;
  assert.deepEqual(b[1], { type: "image", source: { type: "base64", media_type: "image/png", data: "AAAA" } });
  assert.deepEqual(b[2], { type: "image", source: { type: "url", url: "https://x.test/a.jpg" } });
});

test("tool_calls 生成 tool_use；连续 tool 结果合并进同一条 user，且排在最前", () => {
  const body = req([
    { role: "user", content: "查天气" },
    {
      role: "assistant",
      content: null,
      tool_calls: [
        { id: "t1", type: "function", function: { name: "web_search", arguments: '{"q":"东京"}' } },
      ],
    },
    { role: "tool", content: "结果一", tool_call_id: "t1" },
    { role: "user", content: "补充一句" },
  ]);
  const msgs = body.messages;
  assert.equal(msgs[1].role, "assistant");
  assert.deepEqual(msgs[1].blocks[0], { type: "tool_use", id: "t1", name: "web_search", input: { q: "东京" } });
  assert.equal(msgs[2].role, "user");
  assert.equal(msgs[2].blocks[0].type, "tool_result");
  assert.equal(msgs[2].blocks[1].text, "补充一句");
});

test("_replay 原样回放（含 signature），忽略 content/tool_calls", () => {
  const replayData = [
    { type: "thinking", thinking: "想", signature: "sig" },
    { type: "tool_use", id: "t1", name: "web_search", input: { q: "x" } },
  ];
  const body = req([
    { role: "user", content: "hi" },
    { role: "assistant", content: "不该出现", tool_calls: [], _replay: { protocol: "anthropic", data: replayData } },
  ]);
  assert.deepEqual(body.messages[1].blocks, replayData);
});

test("adaptive / budget 两种思考 + 开思考删 temperature", () => {
  const adaptive = req([{ role: "user", content: "x" }], {
    model: "claude-sonnet-4-6",
    level: "high",
    params: { temperature: 0.7, top_p: 0.99, top_k: 40, max_tokens: 1000 },
  });
  assert.deepEqual(adaptive.thinking, { type: "adaptive", display: "summarized" });
  assert.deepEqual(adaptive.output_config, { effort: "high" });
  assert.equal(adaptive.temperature, undefined);
  assert.equal(adaptive.top_k, undefined);
  assert.equal(adaptive.top_p, 0.99);
  assert.ok(adaptive.max_tokens >= 1000);

  const budget = req([{ role: "user", content: "x" }], {
    model: "claude-sonnet-4-5",
    level: "low",
    params: { temperature: 0.7, top_p: 0.9, max_tokens: 1000 },
  });
  assert.deepEqual(budget.thinking, { type: "enabled", budget_tokens: 1024 });
  assert.equal(budget.temperature, undefined);
  assert.equal(budget.top_p, undefined);
  assert.equal(budget.max_tokens, Math.max(1000, 1024 + 2048));
  assert.equal(anthropicThinkingStyle("claude-sonnet-4-5"), "budget");
  assert.equal(anthropicThinkingStyle("claude-opus-5"), "adaptive");
});

test("level off 不发 thinking；tools 转 input_schema；promptCaching 加 cache_control", () => {
  const body = req(
    [{ role: "user", content: "x" }],
    {
      level: "off",
      tools: [{ type: "function", function: { name: "web_search", description: "搜索", parameters: { type: "object" } } }],
      promptCaching: true,
      params: { stop: "END" },
    },
  );
  assert.equal(body.thinking, undefined);
  assert.deepEqual(body.tools[0].input_schema, { type: "object" });
  assert.deepEqual(body.tool_choice, { type: "auto" });
  assert.deepEqual(body.cache_control, { type: "ephemeral" });
  assert.deepEqual(body.stop_sequences, ["END"]);
  assert.equal(body.stream, true);
  assert.equal(body.max_tokens, 8192);
});

/* ---------- 流解析：附录 A ---------- */

const SAMPLE = [
  '{"type":"message_start","message":{"id":"msg_1","usage":{"input_tokens":12,"output_tokens":1}}}',
  '{"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":"","signature":""}}',
  '{"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"先查一下"}}',
  '{"type":"content_block_delta","index":0,"delta":{"type":"signature_delta","signature":"sig-abc"}}',
  '{"type":"content_block_stop","index":0}',
  '{"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"toolu_1","name":"web_search","input":{}}}',
  '{"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\\"query\\":"}}',
  '{"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"\\"东京天气\\"}"}}',
  '{"type":"content_block_stop","index":1}',
  '{"type":"ping"}',
  '{"type":"message_delta","delta":{"stop_reason":"tool_use"},"usage":{"output_tokens":30}}',
  '{"type":"message_stop"}',
];

test("附录 A：thinking / usage / toolCalls / replay", () => {
  const d = createAnthropicDecoder();
  const chunks = [];
  for (const line of SAMPLE) chunks.push(...d.push(line));
  chunks.push(...d.finish());

  const thinking = chunks.filter((c) => c.thinking).map((c) => c.thinking).join("");
  assert.equal(thinking, "先查一下");

  const usage = chunks.find((c) => c.usage)?.usage;
  assert.deepEqual(usage, { input: 12, output: 30 });

  const done = chunks.find((c) => c.done && c.toolCalls);
  assert.equal(done.toolCalls.length, 1);
  assert.equal(done.toolCalls[0].id, "toolu_1");
  assert.equal(done.toolCalls[0].function.name, "web_search");
  assert.equal(done.toolCalls[0].function.arguments, '{"query":"东京天气"}');
  assert.equal(done.reasoning, "先查一下");
  assert.deepEqual(done.replay.data, [
    { type: "thinking", thinking: "先查一下", signature: "sig-abc" },
    { type: "tool_use", id: "toolu_1", name: "web_search", input: { query: "东京天气" } },
  ]);
});

test("错误帧抛错，信息含 overloaded_error；end_turn 正常结束", () => {
  const d = createAnthropicDecoder();
  assert.throws(
    () => d.push('{"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}'),
    /overloaded_error/,
  );

  const d2 = createAnthropicDecoder();
  d2.push('{"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}');
  const body = d2.push('{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"你好"}}');
  assert.equal(body[0].content, "你好");
  d2.push('{"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":3}}');
  const fin = d2.finish();
  assert.equal(fin[0].usage.output, 3);
  assert.equal(fin[fin.length - 1].done, true);
});
const baseState = (over = {}) => ({
  hasTools: true,
  level: "auto",
  applied: new Set(),
  hasStyleOverride: false,
  dropTopK: false,
  thinkingOff: false,
  toolsOff: false,
  thinkingWithToolsOff: false,
  thinkingWithToolsUnsupported: false,
  ...over,
});

test("R1 有工具+思考+错误含 adaptive → 第一步 style（具体字段优先）", () => {
  const msg = "API error 400 Bad Request: thinking.type adaptive is not supported";
  assert.equal(pickAnthropicDegrade(msg, baseState()), "style");
});

test("R1 有工具+思考+无关键字 → 第一步 thinkingWithTools", () => {
  assert.equal(pickAnthropicDegrade("API error 400 Bad Request: bad request", baseState()), "thinkingWithTools");
});

test("R1 unsupported 为真 → 候选里没有 thinkingWithTools", () => {
  const next = pickAnthropicDegrade("API error 400 Bad Request: bad request", baseState({ thinkingWithToolsUnsupported: true }));
  assert.equal(next, "thinking");
});

test("R1 错误指向 top_k → 先 topK；指向工具 → 先 tools", () => {
  assert.equal(pickAnthropicDegrade("API error 400: unknown field top_k", baseState()), "topK");
  assert.equal(pickAnthropicDegrade("API error 400: tools schema invalid", baseState()), "tools");
});
