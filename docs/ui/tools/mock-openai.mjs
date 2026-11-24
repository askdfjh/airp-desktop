// 本地假 OpenAI 服务：用于 UI1 回归实机测试（模型列表自动选择、错误卡片、429 自动重试、长故事占用、篇幅指令）
// 用法：node docs/ui/tools/mock-openai.mjs
// 端口 8710；接口：GET /v1/models、POST /v1/chat/completions、POST /__scenario、GET /__log
import http from "node:http";
import fs from "node:fs";
import path from "node:path";

const PORT = 8710;
const LOG = path.join(process.env.TEMP || ".", "narra-mock.jsonl");
let mode = "ok";      // ok | 401 | 429once | 404 | context | big85 | big95 | stall | nomodels | emptylist
let retryUsed = false;

function sse(res, obj) {
  res.write(`data: ${JSON.stringify(obj)}\n\n`);
}

const models = [
  "deepseek-chat",
  "deepseek-reasoner",
  "deepseek-chat-flash",
  "BAAI/bge-m3",
  "FunAudioLLM/CosyVoice2-0.5B",
];

function logReq(kind, payload) {
  fs.appendFileSync(LOG, JSON.stringify({ t: new Date().toISOString(), kind, mode, payload }) + "\n");
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);

  if (url.pathname === "/__scenario") {
    const next = url.searchParams.get("mode");
    if (next) mode = next;
    if (url.searchParams.get("reset") === "1") retryUsed = false;
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ mode, retryUsed }));
    return;
  }
  if (url.pathname === "/__status") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ mode, retryUsed }));
    return;
  }
  if (url.pathname === "/__log") {
    res.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
    res.end(fs.existsSync(LOG) ? fs.readFileSync(LOG, "utf8") : "");
    return;
  }

  if (url.pathname.endsWith("/models") && req.method === "GET") {
    // 第 2 批连接流程回归：/models 级错误场景
    // - 401：密钥错误（连接第 1 步“检查密钥”立即失败）
    // - nomodels：服务不支持 /models（404）→ 前端应改用预设模型继续
    // - emptylist：/models 返回空列表 → 前端应改用预设模型继续
    if (mode === "401") {
      res.writeHead(401, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: { message: "Authentication Fails, Your api key: ****abcd is invalid", type: "authentication_error", code: null } }));
      return;
    }
    if (mode === "nomodels") {
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: { message: "not found: no /models endpoint", type: null, code: null } }));
      return;
    }
    if (mode === "emptylist") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ object: "list", data: [] }));
      return;
    }
    // 模拟“中转只暴露 /v1/*”的服务：裸 /models 返回 404，必须补 /v1 才能连上（第 2 批回归③）
    if (url.pathname === "/models") {
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: { message: "not found: use /v1/models", type: null, code: null } }));
      return;
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ object: "list", data: models.map((id) => ({ id, object: "model" })) }));
    return;
  }

  if (url.pathname.endsWith("/chat/completions") && req.method === "POST") {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      let body = {};
      try { body = JSON.parse(raw); } catch {}
      logReq("chat", { model: body.model, max_tokens: body.max_tokens, stream: body.stream, messages: body.messages });

      const err = (status, message, type) => {
        logReq("resp", { status });
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { message, type: type || null, code: null } }));
      };

      if (mode === "401") return err(401, "Authentication Fails, Your api key: ****abcd is invalid", "authentication_error");
      if (mode === "404") return err(404, "Model Not Exist", "invalid_request_error");
      if (mode === "402") return err(402, "Insufficient Balance: your account balance is insufficient", "insufficient_quota");
      if (mode === "429") return err(429, "Rate limit reached for requests", "rate_limit_exceeded");
      if (mode === "context") return err(400, "This model's maximum context length is 65536 tokens. However, you requested 90000 tokens.", "invalid_request_error");
      if (mode === "429once") {
        if (!retryUsed) { retryUsed = true; return err(429, "Rate limit reached for requests", "rate_limit_exceeded"); }
      }
      if (mode === "stall") { /* 不返回，模拟断网挂起 */ return; }
      logReq("resp", { status: 200 });

      // 场景/角色/世界观分析类请求：返回合法 JSON，避免"场景生成失败"噪音
      const sysText = (body.messages || []).map((m) => (typeof m.content === "string" ? m.content : "")).join("\n").slice(0, 4000);
      const wantsSceneJson = sysText.includes("严格输出 JSON") && sysText.includes("suggestions");
      const isCompactJson = sysText.includes("剧情档案") || sysText.includes("世界观架构师") || sysText.includes("重要角色（NPC）");

      // 正常流式回复
      res.writeHead(200, {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache",
        connection: "keep-alive",
      });
      const promptTokens = mode === "big95" ? 62000 : mode === "big85" ? 56000 : 800;
      let chunks;
      if (wantsSceneJson) {
        // 规范 UI3-6：只有会话标题还是默认值时，客户端才会请求 storyTitle —— 按提示词里有无该字段模拟
        const wantsTitle = sysText.includes("storyTitle");
        chunks = [JSON.stringify({
          chapterTitle: "重门",
          location: "走廊尽头",
          time: "深夜",
          characters: "你、陌生人",
          cause: "你伸手推开了第二道门",
          suggestions: ["询问对方是谁", "退后一步观察", "举起灯照亮走廊"],
          ...(wantsTitle ? { storyTitle: "重门夜行" } : {}),
          hiddenProgress: "陌生人在等你先开口",
        })];
      } else if (isCompactJson) {
        chunks = [JSON.stringify({ characters: [], entries: [], summary: "剧情继续推进。" })];
      } else {
        chunks = ["【正文】", "夜色沉下来，风从城墙缝隙里钻过。", "你握紧手里的灯，听见身后有人轻声唤你的名字。"];
      }
      sse(res, { id: "mock-1", object: "chat.completion.chunk", choices: [{ index: 0, delta: { role: "assistant" } }] });
      for (const c of chunks) sse(res, { id: "mock-1", object: "chat.completion.chunk", choices: [{ index: 0, delta: { content: c } }] });
      sse(res, { id: "mock-1", object: "chat.completion.chunk", choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: promptTokens, completion_tokens: 120, total_tokens: promptTokens + 120 } });
      res.write("data: [DONE]\n\n");
      res.end();
    });
    return;
  }

  res.writeHead(404, { "content-type": "application/json" });
  res.end(JSON.stringify({ error: { message: "not found" } }));
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`mock openai on http://127.0.0.1:${PORT}/v1  log=${LOG}`);
});
