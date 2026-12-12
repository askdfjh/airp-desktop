// 打字卡顿实测：CDP 6 倍降速，焦点放进输入框，逐字插入 60 个字符
// 用法：node scripts/perfTyping.mjs <simple|classic>
const mode = process.argv[2] || "simple";
const targets = await (await fetch("http://127.0.0.1:9222/json")).json();
const page = targets.find((t) => t.type === "page");
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0;
const pend = new Map();
ws.addEventListener("message", (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pend.has(m.id)) {
    pend.get(m.id)(m);
    pend.delete(m.id);
  }
});
const send = (method, params = {}) =>
  new Promise((r) => {
    const i = ++id;
    pend.set(i, r);
    ws.send(JSON.stringify({ id: i, method, params }));
  });
await new Promise((r) => ws.addEventListener("open", r));
const ev = async (expr) =>
  (await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true })).result?.result?.value;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

await send("Emulation.setCPUThrottlingRate", { rate: 6 });
await send("Performance.enable");
const sel = mode === "classic" ? ".seed-text-input" : ".nx-composer-input";
const ready = await ev(`!!document.querySelector(${JSON.stringify(sel)})`);
if (!ready) {
  console.log(JSON.stringify({ mode, error: "input not found", sel }));
  ws.close();
  process.exit(1);
}

await ev(`(() => {
  const el = document.querySelector(${JSON.stringify(sel)});
  el.focus();
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
  setter.call(el, "");
  el.dispatchEvent(new Event("input", { bubbles: true }));
  window.__perf = { lat: [], long: 0 };
  el.addEventListener("input", () => {
    const t = performance.now();
    requestAnimationFrame(() => window.__perf.lat.push(performance.now() - t));
  });
  window.__lt = new PerformanceObserver((l) => { window.__perf.long += l.getEntries().length; });
  window.__lt.observe({ type: "longtask", buffered: true });
  return true;
})()`);
const base = await send("Performance.getMetrics");
await sleep(200);
const chars = "雨落在青石板上声音很轻像有人在门外停了一下又走远了风从巷口吹进来灯影摇了摇他抬手压住袖口指尖还留着凉意远处钟声过了一息才传到尾音散在雾里连狗都没有叫茶棚最后".split("");
for (const ch of chars) {
  await send("Input.insertText", { text: ch });
  await sleep(24);
}
await sleep(400);
const after = await send("Performance.getMetrics");
const metrics = Object.fromEntries(after.result.metrics.map((m) => [m.name, m.value]));
const bmetrics = Object.fromEntries(base.result.metrics.map((m) => [m.name, m.value]));
const out = await ev(`window.__perf`);
const lat = (out?.lat || []).slice(-60).sort((a, b) => a - b);
const pick = (p) => (lat.length ? +lat[Math.min(lat.length - 1, Math.floor(lat.length * p))].toFixed(2) : null);
const report = {
  mode,
  samples: lat.length,
  p50: pick(0.5),
  p95: pick(0.95),
  max: lat.length ? +lat[lat.length - 1].toFixed(2) : null,
  longTasks: out?.long ?? 0,
  layoutMs: +(((metrics.LayoutDuration ?? 0) - (bmetrics.LayoutDuration ?? 0)) * 1000).toFixed(1),
  recalcStyleMs: +(((metrics.RecalcStyleDuration ?? 0) - (bmetrics.RecalcStyleDuration ?? 0)) * 1000).toFixed(1),
  scriptMs: +(((metrics.ScriptDuration ?? 0) - (bmetrics.ScriptDuration ?? 0)) * 1000).toFixed(1),
  domNodes: metrics.Nodes ?? null,
  messages: await ev(`document.querySelectorAll('.nx-msg,.seed-msg-wrapper').length`),
};
await ev(`window.__lt?.disconnect?.()`);
await send("Emulation.setCPUThrottlingRate", { rate: 1 });
console.log(JSON.stringify(report, null, 1));
ws.close();
