const res = await fetch("http://127.0.0.1:9222/json");
const page = (await res.json()).find((t) => t.type === "page");
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0;
const pending = new Map();
ws.addEventListener("message", (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
});
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const evaluate = async (expr) => (await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true })).result?.result?.value;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
await new Promise((r) => ws.addEventListener("open", r));

await send("Emulation.setDeviceMetricsOverride", { width: 412, height: 915, deviceScaleFactor: 2.2, mobile: true });
await evaluate(`window.scrollTo(0,0)`);
await wait(300);

const opened = await evaluate(`(() => {
  const b = document.querySelector('.nx-continue');
  if (!b) return 'no-session';
  b.click();
  return 'clicked';
})()`);
await wait(1500);

// 仅用于视觉核对的临时样例节点（刷新页面即消失）
const injected = await evaluate(`(() => {
  const body = document.querySelector('.nx-chat-body');
  if (!body) return 'no-body';
  const demo = document.createElement('div');
  demo.className = 'nx-msg-text nx-msg-text--serif';
  demo.style.fontSize = '18px';
  demo.innerHTML = '<p class="nx-novel-p">他推开门，雨声一下子涌了进来。院子里积着水，灯笼在风里晃，光影在墙上缩成一团又散开。</p>' +
    '<p class="nx-novel-p">“你终于来了。”老人没有抬头，只把手里的木牌翻了个面。</p>' +
    '<div class="nx-novel-sys"><span>[距副本开启：00:03:00]</span><span>[主线任务：存活至撤离点开启。]</span></div>' +
    '<p class="nx-novel-p">他攥紧木牌，指节发白。<strong>这一次，他不想再输。</strong></p>';
  const wrap = document.createElement('div');
  wrap.className = 'nx-msg';
  wrap.appendChild(demo);
  body.appendChild(wrap);
  body.scrollTop = body.scrollHeight;
  document.querySelector('.nx-chat-scroll')?.scrollTo({ top: 999999 });
  return 'injected';
})()`);
console.log("opened:", opened, "inject:", injected);
await wait(500);

const probe = await evaluate(`(() => {
  const head = document.querySelector('.nx-chat-head-title');
  const title = document.querySelector('.nx-chat-title');
  const sys = document.querySelector('.nx-novel-sys');
  const r = title?.getBoundingClientRect();
  const sy = sys?.getBoundingClientRect();
  return {
    title: title?.textContent?.trim(),
    titleCenter: r ? Math.round(r.left + r.width / 2) : null,
    viewportCenter: Math.round(window.innerWidth / 2),
    subShown: !!document.querySelector('.nx-chat-sub'),
    sysBox: sy ? { w: Math.round(sy.width), h: Math.round(sy.height) } : null,
    sysStyle: sys ? getComputedStyle(sys).fontSize + ' / ' + getComputedStyle(sys).color : null,
    paraCount: document.querySelectorAll('.nx-novel-p').length,
    backtickInPage: (document.querySelector('.nx-chat-body')?.textContent || '').includes(String.fromCharCode(96)),
  };
})()`);
console.log(JSON.stringify(probe, null, 2));

const shot = await send("Page.captureScreenshot", { format: "png" });
const fs = await import("node:fs");
fs.writeFileSync("docs/ui/screens/android-safe/15-novel-typography.png", Buffer.from(shot.result.data, "base64"));
ws.close();
