// 验证本轮 UI：正文排版（段落/旁白块）、顶栏只显示标题、搜索框焦点样式
const TARGET = process.env.CDP_TARGET || "change-me";

async function getTarget() {
  const res = await fetch("http://127.0.0.1:9222/json");
  const list = await res.json();
  const page = list.find((t) => t.type === "page");
  return page.webSocketDebuggerUrl;
}

const wsUrl = await getTarget();
const ws = new WebSocket(wsUrl);
let id = 0;
const pending = new Map();
ws.addEventListener("message", (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    pending.get(msg.id)(msg);
    pending.delete(msg.id);
  }
});
const send = (method, params = {}) =>
  new Promise((resolve) => {
    const mid = ++id;
    pending.set(mid, resolve);
    ws.send(JSON.stringify({ id: mid, method, params }));
  });
const evaluate = async (expr) => {
  const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
  return r.result?.result?.value;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

await new Promise((r) => ws.addEventListener("open", r));
await send("Page.enable");
await send("Emulation.setDeviceMetricsOverride", { width: 412, height: 915, deviceScaleFactor: 2.6, mobile: true });
await send("Emulation.setUserAgentOverride", {
  userAgent:
    "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36",
});
await send("Page.reload", { ignoreCache: true });
await wait(2200);

const platform = await evaluate("document.documentElement.dataset.platform");
console.log("platform:", platform);

// 进入第一个故事
const opened = await evaluate(`(() => {
  const btn = document.querySelector('.nx-continue') || document.querySelectorAll('.nx-row')[0];
  if (!btn) return 'no-session';
  btn.click();
  return 'clicked';
})()`);
console.log("open session:", opened);
await wait(1400);

const probe = await evaluate(`(() => {
  const head = document.querySelector('.nx-chat-head-title');
  const sub = document.querySelector('.nx-chat-sub');
  const title = document.querySelector('.nx-chat-title');
  const texts = [...document.querySelectorAll('.nx-msg-text--serif')];
  const paras = document.querySelectorAll('.nx-novel-p').length;
  const sys = document.querySelectorAll('.nx-novel-sys').length;
  const raw = texts.map(t => t.textContent || '').join('\\n');
  const backtick = raw.includes(String.fromCharCode(96));
  let rect = null;
  if (title) {
    const r = title.getBoundingClientRect();
    rect = { left: Math.round(r.left), right: Math.round(r.right), center: Math.round((r.left + r.right) / 2) };
  }
  return {
    hasHead: !!head,
    subText: sub ? sub.textContent.trim() : '(none)',
    titleRect: rect,
    viewportCenter: Math.round(window.innerWidth / 2),
    serifBlocks: texts.length,
    paragraphs: paras,
    sysBlocks: sys,
    hasBacktick: backtick,
    sample: raw.slice(0, 120),
  };
})()`);
console.log("chat probe:", JSON.stringify(probe, null, 2));

// 返回书架，检查搜索框焦点样式
await evaluate(`(() => {
  const back = document.querySelector('.nx-chat-head-row .nx-iconbtn');
  if (back) back.click();
  return true;
})()`);
await wait(900);
const search = await evaluate(`(() => {
  const btn = [...document.querySelectorAll('.nx-iconbtn')].find(b => b.getAttribute('aria-label') === '搜索故事');
  if (!btn) return 'no-search-btn';
  btn.click();
  return 'clicked';
})()`);
console.log("search open:", search);
await wait(600);
const searchProbe = await evaluate(`(() => {
  const bar = document.querySelector('.nx-searchbar');
  const inp = document.querySelector('.nx-search-input');
  if (!bar || !inp) return 'missing';
  inp.focus();
  const cs = getComputedStyle(inp);
  const bcs = getComputedStyle(bar);
  const r = bar.getBoundingClientRect();
  return { inputOutline: cs.outlineStyle + ' ' + cs.outlineWidth, barBorder: bcs.borderColor, barRadius: bcs.borderRadius, height: Math.round(r.height), width: Math.round(r.width) };
})()`);
console.log("search probe:", JSON.stringify(searchProbe));

// 书架 ⋯ 面板
const sheet = await evaluate(`(() => {
  const btn = [...document.querySelectorAll('.nx-iconbtn')].find(b => b.getAttribute('aria-label') === '更多');
  if (!btn) return 'no-more-btn';
  btn.click();
  return 'clicked';
})()`);
console.log("open more sheet:", sheet);
await wait(700);

const shot = await send("Page.captureScreenshot", { format: "png" });
const fs = await import("node:fs");
fs.writeFileSync("docs/ui/screens/android-safe/13-ui-batch7-sheet.png", Buffer.from(shot.result.data, "base64"));

ws.close();
console.log("done");
