const targets = await (await fetch("http://127.0.0.1:9222/json")).json();
const page = targets.find((t) => t.type === "page");
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0; const pend = new Map();
ws.addEventListener("message", (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } });
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
await new Promise((r) => ws.addEventListener("open", r));
const ev = async (expr) => { const r = await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true }); return r.result?.result?.value; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

console.log("before:", await ev(`JSON.stringify({
  varOnHtml: document.documentElement.style.getPropertyValue('--reader-font'),
  computedVar: getComputedStyle(document.documentElement).getPropertyValue('--reader-font'),
  bodyFont: document.querySelector('.nx-msg-text--serif') && getComputedStyle(document.querySelector('.nx-msg-text--serif')).fontFamily,
  pFont: document.querySelector('.nx-novel-p') && getComputedStyle(document.querySelector('.nx-novel-p')).fontFamily,
})`));

// 打开阅读设置，点「楷体」
await ev(`document.querySelector('.nx-chat-head-acts button')?.click()`);
await sleep(500);
console.log("click kai:", await ev(`(() => {
  const s = document.querySelector('.nx-readsheet'); if (!s) return 'no-sheet';
  const btn = [...s.querySelectorAll('.nx-readsheet-seg button')].find(b => b.textContent.trim() === '楷体');
  if (!btn) return 'no-btn'; btn.click(); return 'ok';
})()`));
await sleep(800);
console.log("after:", await ev(`JSON.stringify({
  varOnHtml: document.documentElement.style.getPropertyValue('--reader-font'),
  computedVar: getComputedStyle(document.documentElement).getPropertyValue('--reader-font'),
  bodyFont: document.querySelector('.nx-msg-text--serif') && getComputedStyle(document.querySelector('.nx-msg-text--serif')).fontFamily,
  pFont: document.querySelector('.nx-novel-p') && getComputedStyle(document.querySelector('.nx-novel-p')).fontFamily,
})`));
ws.close();
