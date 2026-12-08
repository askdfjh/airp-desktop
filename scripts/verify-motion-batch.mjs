const targets = await (await fetch("http://127.0.0.1:9222/json")).json();
const page = targets.find((t) => t.type === "page");
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0; const pend = new Map();
ws.addEventListener("message", (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } });
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
await new Promise((r) => ws.addEventListener("open", r));
const ev = async (expr) => { const r = await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true }); return r.result?.result?.value; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 关掉当前书籍动作面板
await ev(`document.querySelector('.nx-sheetmask')?.click()`);
await sleep(400);
// 点「继续」进故事
console.log("enter:", await ev(`(() => { const b = document.querySelector('.nx-continue'); if (!b) return 'no'; b.click(); return 'ok'; })()`));
await sleep(2200);

console.log("chat:", await ev(`(() => {
  const acts = document.querySelector('.nx-chat-head-acts');
  return JSON.stringify({
    acts: acts ? [...acts.querySelectorAll('button')].map(b => b.getAttribute('aria-label')) : null,
    leftIcons: [...document.querySelectorAll('.nx-chat-head-row > button')].map(b => b.getAttribute('aria-label')),
    title: document.querySelector('.nx-chat-title')?.textContent?.trim(),
    sub: document.querySelector('.nx-chat-sub')?.textContent?.trim() ?? null,
    typing: !!document.querySelector('.nx-typing'),
  });
})()`));

await ev(`document.querySelector('.nx-chat-head-acts button')?.click()`);
await sleep(700);
console.log("sheet:", await ev(`(() => {
  const s = document.querySelector('.nx-readsheet');
  if (!s) return 'none';
  return JSON.stringify({
    model: s.querySelector('.nx-readsheet-row')?.textContent?.trim(),
    groups: [...s.querySelectorAll('.nx-readsheet-group')].map(g => (g.querySelector('.nx-readsheet-k')?.textContent || '') + ': ' + [...g.querySelectorAll('button')].map(b => (b.classList.contains('on') ? '[' + b.textContent + ']' : b.textContent)).join(' ')),
    ops: [...s.querySelectorAll('.nx-readsheet-ops button')].map(b => b.textContent.trim()),
  });
})()`));
const shot = await send("Page.captureScreenshot", { format: "png" });
const fs = await import("node:fs");
fs.writeFileSync("docs/ui/screens/android-safe/16-readsheet.png", Buffer.from(shot.result.data, "base64"));
ws.close();
