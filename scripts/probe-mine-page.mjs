const targets = await (await fetch("http://127.0.0.1:9222/json")).json();
const page = targets.find((t) => t.type === "page");
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0; const pend = new Map();
ws.addEventListener("message", (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } });
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
await new Promise((r) => ws.addEventListener("open", r));
const ev = async (expr) => { const r = await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true }); return r.result?.result?.value; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 关掉可能开着的阅读设置
await ev(`(() => { const c=[...document.querySelectorAll('.nx-actionsheet-cancel')].find(b=>b.textContent.trim()==='关闭'); c?.click(); return !!c; })()`);
await sleep(500);
// 回书架
await ev(`document.querySelector('.nx-chat-head-row button[aria-label="返回书架"]')?.click()`);
await sleep(900);
console.log("onShelf:", await ev(`!!document.querySelector('.nx-shelf')`));

console.log("click 我的:", await ev(`(() => { const b=[...document.querySelectorAll('.nr-rail-nav button')].find(x=>x.textContent.trim()==='我的'); if(!b) return 'no'; b.click(); return 'ok'; })()`));
console.log("frame0:", await ev(`(() => {
  const s=document.querySelector('.nx-settings'); if(!s) return 'not-mounted';
  const cs=getComputedStyle(s);
  return JSON.stringify({ cls: s.className, opacity: cs.opacity, anim: cs.animationName, dur: cs.animationDuration });
})()`));
await sleep(320);
console.log("after320:", await ev(`(() => {
  const s=document.querySelector('.nx-settings'); if(!s) return 'gone';
  const cs=getComputedStyle(s);
  return JSON.stringify({ cls: s.className, opacity: cs.opacity, anim: cs.animationName });
})()`));
const shot = await send("Page.captureScreenshot", { format: "png" });
const fs = await import("node:fs");
fs.writeFileSync("docs/motion/mine-page.png", Buffer.from(shot.result.data, "base64"));
ws.close();
